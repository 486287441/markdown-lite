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
  const types = [...new Set(['md', 'markdown'].map(ext => ObjC.unwrap(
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
foreach ($ext in '.md', '.markdown') {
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

const powershell = async(script: string, exe?: string): Promise<string> => {
  const encoded = Buffer.from("$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8;\n" + script, 'utf16le').toString('base64')
  const executable = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const { stdout } = await runFile(executable, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    env: {
      ...process.env,
      MARKDOWN_LITE_ASSOCIATION_EXE: exe,
      // Register each portable location separately so an existing choice keeps
      // pointing at the executable the user previously selected.
      MARKDOWN_LITE_ASSOCIATION_PROGID: exe
        ? 'MarkdownLite.Document.' + createHash('sha256').update(exe.toLowerCase()).digest('hex').slice(0, 16)
        : undefined
    },
    windowsHide: true,
    timeout: 10000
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

const isDefault = async(): Promise<boolean> => {
  if (process.platform === 'darwin') return checkMac()
  const executable = (await currentWindowsExecutable()).toLowerCase()
  const handlers = (await powershell(windowsQuery)).split(/\r?\n/)
  if (handlers.length !== 2) return false
  return (await Promise.all(handlers.map(handler => realpath(handler).catch(() => ''))))
    .every(handler => handler.toLowerCase() === executable)
}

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
      await powershell(windowsRegistration, await currentWindowsExecutable())
      if (await isDefault()) {
        await notify(win, true)
        return
      }
      // Chromium's per-extension chooser uses undocumented COM. Use the
      // supported app-specific Settings URI, with the generic page as fallback.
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
    if (asking || checkedThisRun || preferences.getItem('defaultMarkdownAsked')) return
    asking = true
    try {
      const alreadyDefault = await isDefault()
      if (win.isDestroyed()) return
      checkedThisRun = true
      if (alreadyDefault) return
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
      preferences.setItem('defaultMarkdownAsked', true)
      if (response === 0 && !win.isDestroyed()) await setDefault(win)
    } catch (error) {
      log.warn('Could not check the Markdown association', error)
    } finally {
      asking = false
    }
  })
}
