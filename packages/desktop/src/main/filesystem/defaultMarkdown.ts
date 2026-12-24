import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import log from 'electron-log'
import { defaultMarkdownCopy } from 'common/defaultMarkdownCopy'
import type Preference from '../preferences'

const runFile = promisify(execFile)
const supported = process.platform === 'darwin' || process.platform === 'win32'

const macAssociation = `
ObjC.import('AppKit');
ObjC.import('CoreServices');
ObjC.bindFunction('UTTypeCreatePreferredIdentifierForTag', ['id', ['id', 'id', 'id']]);
ObjC.bindFunction('LSCopyDefaultRoleHandlerForContentType', ['id', ['id', 'unsigned int']]);
ObjC.bindFunction('LSSetDefaultRoleHandlerForContentType', ['int', ['id', 'unsigned int', 'id']]);
ObjC.bindFunction('LSRegisterURL', ['int', ['id', 'bool']]);

function run(args) {
  const url = $.NSURL.fileURLWithPath(args[0]);
  const id = ObjC.unwrap($.NSBundle.bundleWithPath(args[0]).bundleIdentifier);
  if (!id) throw Error('Missing application bundle identifier');
  const types = [...new Set(['md'].map(ext => ObjC.unwrap(
    $.UTTypeCreatePreferredIdentifierForTag($('public.filename-extension'), $(ext), $('public.data'))
  )))];
  if (types.some(type => !type || !type.includes('markdown'))) throw Error('Missing Markdown content type');
  const allRoles = 0xffffffff;
  if (args[1] === 'set') {
    if ($.LSRegisterURL(url, true) !== 0) throw Error('Could not register application');
    for (const type of types) {
      if ($.LSSetDefaultRoleHandlerForContentType($(type), allRoles, $(id)) !== 0)
        throw Error('Could not set default application');
    }
  }
  return String(types.every(type =>
    ObjC.unwrap($.LSCopyDefaultRoleHandlerForContentType($(type), allRoles)) === id
  ));
}
`

const windowsQuery = String.raw`
Add-Type @'
using System.Runtime.InteropServices;
using System.Text;
public static class MarkdownAssociation {
  [DllImport("shlwapi.dll", CharSet=CharSet.Unicode)]
  public static extern int AssocQueryString(uint flags, uint str, string ext, string verb, StringBuilder result, ref uint length);
}
'@
foreach ($ext in '.md') {
  $buffer = New-Object Text.StringBuilder 32768
  $length = [uint32]$buffer.Capacity
  $status = [MarkdownAssociation]::AssocQueryString(0, 2, $ext, 'open', $buffer, [ref]$length)
  if ($status -eq 0) { Write-Output $buffer.ToString() } else { Write-Output '-' }
}
`

const windowsRegistration = String.raw`
$exe = $env:MARKDOWN_LITE_ASSOCIATION_EXE
$classes = 'Software\Classes'
$program = $env:MARKDOWN_LITE_ASSOCIATION_PROGID
$capabilities = 'Software\MarkdownLite\Capabilities'
$user = [Microsoft.Win32.Registry]::CurrentUser
function Set-Value($key, $name, $value) {
  $entry = $user.CreateSubKey($key)
  try { $entry.SetValue($name, $value) } finally { $entry.Dispose() }
}
Set-Value "$classes\$program" '' 'Markdown document'
Set-Value "$classes\$program\DefaultIcon" '' ('"' + $exe + '",0')
Set-Value "$classes\$program\shell\open\command" '' ('"' + $exe + '" "%1"')
Set-Value $capabilities 'ApplicationName' 'Markdown Lite'
Set-Value $capabilities 'ApplicationDescription' 'Read and edit Markdown files.'
foreach ($ext in '.md', '.markdown') {
  $entry = $user.CreateSubKey("$classes\$ext\OpenWithProgids")
  try { $entry.SetValue($program, [byte[]]@(), [Microsoft.Win32.RegistryValueKind]::None) }
  finally { $entry.Dispose() }
  Set-Value "$capabilities\FileAssociations" $ext $program
}
Set-Value 'Software\RegisteredApplications' 'Markdown Lite' $capabilities
`

// Chromium's default_apps_util.cc uses this Shell COM interface with an
// extension, so selecting a default never opens a temporary document.
const windowsPicker = String.raw`
Add-Type @'
using System;
using System.Runtime.InteropServices;

[ComImport, Guid("6A283FE2-ECFA-4599-91C4-E80957137B26")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IOpenWithLauncher {
  [PreserveSig]
  int Launch(IntPtr owner, [MarshalAs(UnmanagedType.LPWStr)] string extension, int flags);
}

public static class MarkdownDefaultPicker {
  [DllImport("ole32.dll")]
  static extern int CoCreateInstance(ref Guid clsid, IntPtr outer, uint context,
    ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IOpenWithLauncher launcher);

  [DllImport("ole32.dll")]
  static extern int CoAllowSetForegroundWindow(
    [MarshalAs(UnmanagedType.IUnknown)] object launcher, IntPtr reserved);

  public static int Show(Guid clsid, IntPtr owner, string extension) {
    var iid = typeof(IOpenWithLauncher).GUID;
    IOpenWithLauncher launcher;
    int status = CoCreateInstance(ref clsid, IntPtr.Zero, 4, ref iid, out launcher);
    if (status < 0) return status;
    try {
      CoAllowSetForegroundWindow(launcher, IntPtr.Zero);
      return launcher.Launch(owner, extension, 0x2004);
    } finally {
      Marshal.ReleaseComObject(launcher);
    }
  }
}
'@
$key = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\OpenWith'
$clsid = (Get-ItemProperty -LiteralPath $key -Name OpenWithLauncher).OpenWithLauncher
$owner = [IntPtr][long]$env:MARKDOWN_LITE_PICKER_OWNER
$result = [MarkdownDefaultPicker]::Show([Guid]$clsid, $owner, $env:MARKDOWN_LITE_PICKER_EXTENSION)
if ($result -lt 0 -and $result -ne [int]0x800704C7) {
  throw ('Could not launch the Windows default app picker: 0x{0:X8}' -f $result)
}
`

const windowsExtensions = ['.md'] as const
type WindowsExtension = typeof windowsExtensions[number]

const powershell = async(
  script: string,
  exe?: string,
  picker?: { extension: WindowsExtension, owner: string }
): Promise<string> => {
  const encoded = Buffer.from("$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8;\n" + script, 'utf16le').toString('base64')
  const executable = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const { stdout } = await runFile(executable, ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded], {
    env: {
      ...process.env,
      MARKDOWN_LITE_ASSOCIATION_EXE: exe,
      // Register each portable location separately so an existing choice keeps
      // pointing at the executable the user previously selected.
      MARKDOWN_LITE_ASSOCIATION_PROGID: exe
        ? 'MarkdownLite.Document.' + createHash('sha256').update(exe.toLowerCase()).digest('hex').slice(0, 16)
        : undefined,
      MARKDOWN_LITE_PICKER_EXTENSION: picker?.extension,
      MARKDOWN_LITE_PICKER_OWNER: picker?.owner
    },
    windowsHide: true,
    timeout: picker ? 0 : 10000
  })
  return stdout.trim()
}

const currentWindowsExecutable = (): Promise<string> =>
  realpath(process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe'))

const checkMac = async(action: 'check' | 'set' = 'check'): Promise<boolean> => {
  const bundle = path.resolve(process.resourcesPath, '..', '..')
  const result = await runFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', macAssociation, bundle, action], { timeout: 10000 })
  return result.stdout.trim() === 'true'
}

const pendingWindowsExtensions = async(exe: string): Promise<WindowsExtension[]> => {
  const handlers = (await powershell(windowsQuery)).split(/\r?\n/)
  if (handlers.length !== windowsExtensions.length) throw Error('Unexpected Windows association query result')
  const paths = await Promise.all(handlers.map(handler => realpath(handler).catch(() => '')))
  return windowsExtensions.filter((_, index) => paths[index].toLowerCase() !== exe.toLowerCase())
}

const isDefault = async(): Promise<boolean> =>
  process.platform === 'darwin'
    ? checkMac()
    : (await pendingWindowsExtensions(await currentWindowsExecutable())).length === 0

export const registerDefaultMarkdown = (preferences: Preference): void => {
  let asking = false
  let checkedThisRun = false
  let changing = false
  const copy = () => defaultMarkdownCopy(preferences.getItem<string>('language') || app.getLocale())
  const notify = async(win: BrowserWindow, success: boolean): Promise<void> => {
    if (win.isDestroyed()) return
    const labels = copy()
    await dialog.showMessageBox(win, {
      type: success ? 'info' : 'warning',
      message: success ? labels.success : labels.failed
    })
  }

  const setDefault = async(win: BrowserWindow): Promise<void> => {
    if (changing) return
    changing = true
    try {
      if (process.platform === 'darwin') {
        await notify(win, await checkMac('set'))
        return
      }
      const exe = await currentWindowsExecutable()
      let pending = await pendingWindowsExtensions(exe)
      if (pending.length === 0) {
        await notify(win, true)
        return
      }
      await powershell(windowsRegistration, exe)
      try {
        for (const extension of windowsExtensions) {
          if (win.isDestroyed()) return
          if (!pending.includes(extension)) continue
          const owner = win.getNativeWindowHandle().readUInt32LE().toString()
          await powershell(windowsPicker, undefined, { extension, owner })
          pending = await pendingWindowsExtensions(exe)
        }
        await notify(win, pending.length === 0)
        return
      } catch (error) {
        log.warn('Could not launch the Windows default app picker', error)
        if (win.isDestroyed()) return
      }

      const verifyOnReturn = (): void => {
        void isDefault().then(confirmed => {
          if (confirmed) return notify(win, true)
        }).catch(error => log.warn('Could not verify the Markdown association', error))
      }
      win.once('focus', verifyOnReturn)
      try {
        await shell.openExternal('ms-settings:defaultapps?registeredAppUser=Markdown%20Lite')
      } catch {
        try {
          await shell.openExternal('ms-settings:defaultapps')
        } catch (error) {
          win.removeListener('focus', verifyOnReturn)
          throw error
        }
      }
    } catch (error) {
      log.warn('Could not set the Markdown association', error)
      await notify(win, false)
    } finally {
      changing = false
    }
  }

  ipcMain.handle('mt::default-markdown::request', async(event, automatic: boolean) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    // Development runs use Electron's own executable, which must never be registered.
    if (!win || !app.isPackaged || !supported || typeof automatic !== 'boolean') return
    if (!automatic) {
      await setDefault(win)
      return
    }
    const version = app.getVersion()
    const askedVersion = preferences.getItem<string>('defaultMarkdownAskedVersion') || ''
    // Preferences written before the version was recorded still flag that the
    // prompt has been answered once, so treat them as an older-version answer.
    const askedBefore = !!askedVersion || !!preferences.getItem('defaultMarkdownAsked')
    // Ask once per application version. Updating keeps the same executable path
    // and Windows registration, so relying on those (or on a one-off flag) would
    // suppress the prompt on every later update.
    if (asking || checkedThisRun || askedVersion === version) return
    asking = true
    try {
      const alreadyDefault = await isDefault()
      if (win.isDestroyed()) return
      checkedThisRun = true
      // A fresh installation that is already the default app needs no prompt, but
      // a new version asks again so the choice is confirmed after each update.
      if (alreadyDefault && !askedBefore) return
      const labels = copy()
      const { response } = await dialog.showMessageBox(win, {
        type: 'question',
        message: labels.title,
        detail: labels.description,
        buttons: [labels.action, labels.cancel],
        defaultId: 0,
        cancelId: 1,
        noLink: true
      })
      preferences.setItems({
        defaultMarkdownAsked: true,
        defaultMarkdownAskedVersion: version
      })
      if (response === 0 && !win.isDestroyed()) await setDefault(win)
    } catch (error) {
      log.warn('Could not check the Markdown association', error)
    } finally {
      asking = false
    }
  })
}
