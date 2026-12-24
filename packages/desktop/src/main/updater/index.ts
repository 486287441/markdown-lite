import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, autoUpdater as nativeUpdater, BrowserWindow, ipcMain, net } from 'electron'
import type { IpcMainEvent } from 'electron'
import log from 'electron-log'
import { autoUpdater, type ProgressInfo, type UpdateCheckResult, type UpdateInfo } from 'electron-updater'
import { createUpdateState, type UpdateState } from '../../shared/types/update'
import type { SessionHost } from '../applicationState/sessionHost'
import type Preference from '../preferences'
import { onInternalChannel } from '../utils/internalIpc'
import { t } from '../i18n'
import {
  fetchLatestPortableRelease,
  portableDownloadDirectory,
  type PortableRelease
} from './portable'
import { getUpdaterMode, type UpdaterMode } from './support'

const DOWNLOAD_IDLE_MS = 90_000
const AUTO_CHECK_DELAY_MS = 4000
const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

interface UpdateServiceDeps {
  preferences: Preference
  sessionHost: Pick<SessionHost, 'quitForUpdate'>
}

const errorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message || String(error)
  if (typeof error === 'string') return error
  return String(error ?? '')
}

const normalizeReleaseNotes = (info: UpdateInfo): string => {
  const notes = info.releaseNotes
  if (!notes) return ''
  if (typeof notes === 'string') return notes.trim()
  return notes
    .map((item) => item.note ?? '')
    .filter(Boolean)
    .join('\n\n')
    .trim()
}

/**
 * Owns the update lifecycle in the main process: background checks, download
 * and install. State changes are broadcast to every renderer window and the
 * renderer only renders prompts and forwards user choices back through IPC.
 *
 * Installed builds use electron-updater. Windows portable builds (ship with
 * `updater.exe` next to the executable) download the portable zip from GitHub
 * Releases and hand off to the external updater after the app exits.
 */
export class UpdateService {
  private _state: UpdateState
  private readonly _mode: UpdaterMode
  private readonly _supported: boolean
  private _manual = false
  private _dismissedVersion = ''
  private _downloadedDismissed = false
  private _autoCheckTimer: NodeJS.Timeout | null = null
  private _autoCheckInterval: NodeJS.Timeout | null = null
  private _portableRelease: PortableRelease | null = null
  private _portableZipPath = ''
  private _electronToken: UpdateCheckResult['cancellationToken']
  private _downloadTimer: NodeJS.Timeout | null = null
  private _portableAbort: AbortController | null = null
  private _portableInstalling = false

  constructor(private readonly _deps: UpdateServiceDeps) {
    this._mode = getUpdaterMode()
    this._supported = this._mode !== 'none'
    this._state = createUpdateState(app.getVersion(), this._supported)

    if (this._mode === 'electron-updater') {
      autoUpdater.logger = log
      autoUpdater.autoDownload = false
      // Once a downloaded update has been postponed, install it silently on the
      // next normal quit so the user does not have to download it again.
      autoUpdater.autoInstallOnAppQuit = true
      this._listenForUpdaterEvents()
    } else if (this._mode === 'portable') {
      app.on('will-quit', () => {
        // User chose "later (install on exit)" or quit while the update was
        // downloaded: apply it on this normal quit.
        if (this._portableInstalling) return
        if (this._state.status !== 'downloaded' || !this._portableZipPath) return
        if (!this._launchPortableUpdater()) {
          log.error('Portable update: failed to start updater on quit')
        }
      })
    }

    this._registerIpc()
    this._scheduleAutoCheck()
  }

  getState(): UpdateState {
    return this._state
  }

  /** Check for updates. Manual checks clear any postponed prompt and surface errors. */
  async check(manual = true): Promise<UpdateState> {
    if (!this._supported) {
      if (manual) {
        this._manual = true
        this._setState({
          status: 'error',
          error: t('update.unsupported'),
          manual: true,
          progress: null
        })
      }
      return this._state
    }

    if (this._state.status === 'checking') {
      if (manual) {
        this._manual = true
        this._setState({ manual: true })
      }
      return this._state
    }

    if (manual) {
      this._manual = true
      this._dismissedVersion = ''
      this._downloadedDismissed = false
      if (this._state.status === 'downloaded') {
        this._setState({
          manual: true,
          dismissedVersion: '',
          downloadedDismissed: false
        })
        return this._state
      }
      if (this._state.status === 'downloading') {
        this._setState({ manual: true })
        return this._state
      }
      this._setState({
        manual: true,
        dismissedVersion: '',
        downloadedDismissed: false,
        error: ''
      })
    } else {
      this._manual = false
      if (this._state.status === 'downloading' || this._state.status === 'downloaded') {
        return this._state
      }
    }

    if (this._mode === 'portable') {
      return this._checkPortable()
    }

    try {
      this._setState({ status: 'checking', error: '', progress: null, manual: this._manual })
      // The cancellation token is only available after the update-available event.
      const result = await autoUpdater.checkForUpdates()
      if (!result) throw new Error('Update check unavailable')
      if (!result.isUpdateAvailable) return this._state
      this._electronToken = result.cancellationToken
      const info = result.updateInfo
      if (this._dismissedVersion && this._dismissedVersion !== info.version) {
        this._dismissedVersion = ''
      }
      this._offerUpdate({
        newVersion: info.version ?? '',
        releaseName: info.releaseName ?? '',
        releaseDate: info.releaseDate ?? '',
        releaseNotes: normalizeReleaseNotes(info) || this._state.releaseNotes,
        progress: null,
        error: '',
        manual: this._manual,
        dismissedVersion: this._dismissedVersion,
        downloadedDismissed: false
      })
    } catch (error) {
      // The 'error' event normally reports this first; keep the state consistent
      // when an error happens before any event is emitted.
      if (this._state.status !== 'error') {
        this._setState({
          status: 'error',
          error: errorMessage(error) || t('update.unknownError'),
          manual: this._manual
        })
      }
    }
    return this._state
  }

  private _offerUpdate(patch: Partial<UpdateState>): void {
    const background = !this._manual && !this._dismissedVersion &&
      this._deps.preferences.getItem<boolean>('autoCheckUpdates') !== false
    const available = { ...this._state, ...patch, status: 'available' as const }
    if (background) {
      this._state = available
      this.download(false)
    } else {
      this._setState(available)
    }
  }

  download(manual = true): UpdateState {
    if (!this._supported) return this._state
    if (this._mode === 'portable') return this._downloadPortable(manual)
    if (this._state.status !== 'available') return this._state
    this._manual = manual
    this._downloadedDismissed = false
    this._setState({
      status: 'downloading',
      manual: this._manual,
      downloadedDismissed: false,
      error: '',
      progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 }
    })
    const token = this._electronToken
    this._downloadTimer = setTimeout(() => {
      token?.cancel()
      this._setState({ status: 'error', error: 'Update download timed out', manual: this._manual })
    }, DOWNLOAD_IDLE_MS)
    void autoUpdater.downloadUpdate(token).catch((error) => {
      if (token !== this._electronToken || token?.cancelled) return
      if (this._state.status !== 'error') {
        this._setState({
          status: 'error',
          error: errorMessage(error) || t('update.unknownError'),
          manual: this._manual
        })
      }
    })
    return this._state
  }

  install(): void {
    if (this._state.status !== 'downloaded') return
    if (this._mode === 'portable') {
      const problem = this._portableInstallProblem()
      if (problem) {
        this._setState({ status: 'error', error: problem, manual: true })
        return
      }
      log.info('Auto update: restarting to install downloaded portable update')
      // Let the normal quit transaction save or confirm every open document first.
      this._deps.sessionHost.quitForUpdate(() => {
        if (!this._launchPortableUpdater()) {
          log.error('Portable update: failed to start updater, quitting normally')
          app.quit()
          return
        }
        app.exit(0)
      })
      return
    }
    log.info('Auto update: restarting to install downloaded update')
    // Let the normal quit transaction save or confirm every open document first.
    this._deps.sessionHost.quitForUpdate(() => {
      autoUpdater.quitAndInstall(false, true)
    })
  }

  dismiss(): UpdateState {
    if (this._state.status === 'downloading') {
      this._manual = false
      this._setState({ manual: false })
    } else if (this._state.status === 'available') {
      this._dismissedVersion = this._state.newVersion
      this._setState({ dismissedVersion: this._dismissedVersion })
    } else if (this._state.status === 'downloaded') {
      this._downloadedDismissed = true
      this._setState({ downloadedDismissed: true })
    } else if (this._state.status === 'error' || this._state.status === 'not-available') {
      this._setState({ status: 'idle', error: '', progress: null, manual: false })
    }
    return this._state
  }

  private _stopDownloadTimer(): void {
    if (this._downloadTimer) clearTimeout(this._downloadTimer)
    this._downloadTimer = null
  }

  dispose(): void {
    this._stopDownloadTimer()
    this._electronToken?.cancel()
    if (this._autoCheckTimer) clearTimeout(this._autoCheckTimer)
    if (this._autoCheckInterval) clearInterval(this._autoCheckInterval)
    this._autoCheckTimer = null
    this._autoCheckInterval = null
    this._portableAbort?.abort()
    this._portableAbort = null
  }

  private async _checkPortable(): Promise<UpdateState> {
    this._setState({ status: 'checking', error: '', progress: null, manual: this._manual })
    try {
      const release = await fetchLatestPortableRelease(app.getVersion())
      if (!release) {
        this._setState({
          status: 'not-available',
          newVersion: '',
          releaseName: '',
          releaseDate: '',
          releaseNotes: '',
          progress: null,
          error: '',
          manual: this._manual
        })
        return this._state
      }
      if (this._dismissedVersion && this._dismissedVersion !== release.version) {
        this._dismissedVersion = ''
      }
      this._portableRelease = release
      this._offerUpdate({
        newVersion: release.version,
        releaseName: release.name,
        releaseDate: release.date,
        releaseNotes: release.notes || this._state.releaseNotes,
        progress: null,
        error: '',
        manual: this._manual,
        dismissedVersion: this._dismissedVersion,
        downloadedDismissed: false
      })
    } catch (error) {
      log.error('Portable update check error:', error)
      this._setState({
        status: 'error',
        error: errorMessage(error) || t('update.unknownError'),
        manual: this._manual
      })
    }
    return this._state
  }

  private _downloadPortable(manual: boolean): UpdateState {
    const release = this._portableRelease
    if (this._state.status !== 'available' || !release) return this._state
    this._manual = manual
    this._downloadedDismissed = false
    this._setState({
      status: 'downloading',
      manual: this._manual,
      downloadedDismissed: false,
      error: '',
      progress: { percent: 0, transferred: 0, total: release.size, bytesPerSecond: 0 }
    })
    this._portableAbort?.abort()
    const controller = new AbortController()
    this._portableAbort = controller
    void this._runPortableDownload(release, controller).catch((error) => {
      log.error('Portable update download error:', error)
      if (this._state.status !== 'error') {
        this._setState({
          status: 'error',
          error: errorMessage(error) || t('update.unknownError'),
          manual: this._manual
        })
      }
    })
    return this._state
  }

  private async _runPortableDownload(release: PortableRelease, controller: AbortController): Promise<void> {
    const directory = portableDownloadDirectory()
    await fs.promises.mkdir(directory, { recursive: true })
    const zipPath = path.join(directory, release.assetName)
    const partPath = `${zipPath}.part`
    await fs.promises.rm(partPath, { force: true })
    let handle: Awaited<ReturnType<typeof fs.promises.open>> | null = null
    try {
      this._downloadTimer = setTimeout(() => {
        controller.abort(new Error('Update download timed out'))
      }, DOWNLOAD_IDLE_MS)
      const response = await net.fetch(release.downloadUrl, {
        signal: controller.signal,
        redirect: 'follow'
      })
      if (!response.ok || !response.body) {
        throw new Error(`Update download failed (HTTP ${response.status})`)
      }
      const total = Number(response.headers.get('content-length')) || release.size || 0
      const reader = response.body.getReader()
      controller.signal.addEventListener('abort', () => {
        void reader.cancel().catch(() => undefined)
      }, { once: true })
      handle = await fs.promises.open(partPath, 'w')
      const hash = crypto.createHash('sha256')
      const started = Date.now()
      let transferred = 0
      let lastEmit = 0
      while (true) {
        const { done, value } = await reader.read()
        controller.signal.throwIfAborted()
        if (done) break
        if (!value.byteLength) continue
        this._downloadTimer?.refresh()
        const chunk = Buffer.from(value)
        transferred += chunk.length
        hash.update(chunk)
        await handle.writeFile(chunk)
        const now = Date.now()
        if (now - lastEmit >= 250) {
          lastEmit = now
          const seconds = Math.max(0.001, (now - started) / 1000)
          this._setState({
            status: 'downloading',
            progress: {
              percent: total > 0 ? Math.min(100, (transferred / total) * 100) : 0,
              transferred,
              total,
              bytesPerSecond: Math.round(transferred / seconds)
            }
          })
        }
      }
      this._stopDownloadTimer()
      await handle.close()
      handle = null
      const computed = hash.digest('hex')
      if ((release.size && transferred !== release.size) || release.sha256 !== computed) {
        throw new Error('Update package checksum mismatch')
      }
      await fs.promises.rm(zipPath, { force: true })
      await fs.promises.rename(partPath, zipPath)
      this._portableRelease = release
      this._portableZipPath = zipPath
      this._setState({
        status: 'downloaded',
        newVersion: release.version,
        releaseName: release.name || this._state.releaseName,
        releaseDate: release.date || this._state.releaseDate,
        releaseNotes: release.notes || this._state.releaseNotes,
        progress: { percent: 100, transferred, total: total || transferred, bytesPerSecond: 0 },
        error: '',
        manual: this._manual,
        downloadedDismissed: false
      })
    } catch (error) {
      if (handle) await handle.close().catch(() => undefined)
      await fs.promises.rm(partPath, { force: true }).catch(() => undefined)
      throw controller.signal.reason ?? error
    } finally {
      this._stopDownloadTimer()
      if (this._portableAbort === controller) this._portableAbort = null
    }
  }

  private _portableUpdaterPath(): string {
    return path.join(path.dirname(app.getPath('exe')), 'updater.exe')
  }

  private _portableInstallProblem(): string {
    if (!this._portableZipPath || !existsSync(this._portableZipPath)) {
      return 'Downloaded update package is missing. Please download it again.'
    }
    if (!existsSync(this._portableUpdaterPath())) {
      return 'updater.exe is missing next to markdown-lite.exe.'
    }
    return ''
  }

  private _launchPortableUpdater(): boolean {
    if (this._portableInstalling) return true
    const release = this._portableRelease
    const zipPath = this._portableZipPath
    if (!release || !zipPath || !existsSync(zipPath)) return false
    const updater = this._portableUpdaterPath()
    if (!existsSync(updater)) return false
    const exePath = app.getPath('exe')
    const args = [
      '--pid',
      String(process.pid),
      '--zip',
      zipPath,
      '--target',
      path.dirname(exePath),
      '--exe',
      path.basename(exePath),
      '--version',
      release.version
    ]
    args.push('--sha256', release.sha256)
    try {
      const child = spawn(updater, args, {
        cwd: os.tmpdir(),
        detached: true,
        stdio: 'ignore'
      })
      child.on('error', (error) => log.error('Portable update: updater spawn error:', error))
      if (!child.pid) return false
      child.unref()
      this._portableInstalling = true
      log.info(`Portable update: launched updater for ${release.version}`)
      return true
    } catch (error) {
      log.error('Portable update: failed to spawn updater:', error)
      return false
    }
  }

  private _listenForUpdaterEvents(): void {
    autoUpdater.on('checking-for-update', () => {
      this._setState({ status: 'checking', error: '', progress: null, manual: this._manual })
    })

    autoUpdater.on('update-not-available', () => {
      this._setState({
        status: 'not-available',
        newVersion: '',
        releaseName: '',
        releaseDate: '',
        releaseNotes: '',
        progress: null,
        error: '',
        manual: this._manual
      })
    })

    autoUpdater.on('download-progress', (progress: ProgressInfo) => {
      if (this._state.status !== 'downloading' || this._electronToken?.cancelled) return
      if (progress.transferred > (this._state.progress?.transferred ?? 0)) this._downloadTimer?.refresh()
      this._setState({
        status: 'downloading',
        progress: {
          percent: Math.max(0, Math.min(100, progress.percent ?? 0)),
          transferred: progress.transferred ?? 0,
          total: progress.total ?? 0,
          bytesPerSecond: progress.bytesPerSecond ?? 0
        }
      })
    })

    autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
      this._stopDownloadTimer()
      // On macOS the ZIP is only staged here. Wait for Squirrel to verify it.
      if (process.platform === 'darwin') {
        this._setState({ progress: { percent: 100, transferred: 0, total: 0, bytesPerSecond: 0 } })
        return
      }
      log.info(`Auto update: version ${info.version} downloaded and ready to install`)
      this._setState({
        status: 'downloaded',
        newVersion: info.version ?? this._state.newVersion,
        releaseName: info.releaseName ?? this._state.releaseName,
        releaseDate: info.releaseDate ?? this._state.releaseDate,
        releaseNotes: normalizeReleaseNotes(info) || this._state.releaseNotes,
        progress: { percent: 100, transferred: 0, total: 0, bytesPerSecond: 0 },
        error: '',
        manual: this._manual,
        downloadedDismissed: false
      })
    })

    if (process.platform === 'darwin') {
      nativeUpdater.on('update-downloaded', () => {
        this._setState({ status: 'downloaded', downloadedDismissed: false, error: '' })
      })
    }

    autoUpdater.on('error', (error: Error) => {
      log.error('Auto update error:', error?.stack ?? error)
      this._setState({
        status: 'error',
        error: errorMessage(error) || t('update.unknownError'),
        manual: this._manual
      })
    })
  }

  private _registerIpc(): void {
    ipcMain.handle('mt::update::get-state', () => this._state)
    ipcMain.handle('mt::update::check', (_event, manual?: boolean) => this.check(manual ?? true))
    ipcMain.handle('mt::update::download', () => this.download())
    ipcMain.handle('mt::update::install', () => this.install())
    ipcMain.handle('mt::update::dismiss', () => this.dismiss())

    // Legacy send channel used by the command palette entry.
    ipcMain.on('mt::check-for-update', (event: IpcMainEvent) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win && !win.isDestroyed()) win.focus()
      void this.check(true)
    })

    onInternalChannel('broadcast-preferences-changed', (patch: unknown) => {
      const prefs = patch as { autoCheckUpdates?: boolean } | null
      if (prefs?.autoCheckUpdates === true) {
        if (this._state.status === 'idle' || this._state.status === 'not-available') {
          void this.check(false)
        }
      }
    })
  }

  private _scheduleAutoCheck(): void {
    if (!this._supported) return
    const run = (): void => {
      if (this._deps.preferences.getItem<boolean>('autoCheckUpdates') === false) return
      if (this._state.status === 'downloading' || this._state.status === 'downloaded') return
      void this.check(false)
    }
    void app.whenReady().then(() => {
      this._autoCheckTimer = setTimeout(run, AUTO_CHECK_DELAY_MS)
      this._autoCheckTimer.unref?.()
      this._autoCheckInterval = setInterval(run, AUTO_CHECK_INTERVAL_MS)
      this._autoCheckInterval.unref?.()
    })
  }

  private _setState(patch: Partial<UpdateState>): void {
    if (patch.status && patch.status !== 'downloading') this._stopDownloadTimer()
    this._state = { ...this._state, ...patch }
    this._broadcast()
  }

  private _broadcast(): void {
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed()) continue
      window.webContents.send('mt::update:state', this._state)
    }
  }
}

let service: UpdateService | null = null

export const initUpdater = (deps: UpdateServiceDeps): UpdateService => {
  if (service) return service
  service = new UpdateService(deps)
  return service
}

export const getUpdateService = (): UpdateService | null => service
