import { existsSync } from 'node:fs'
import path from 'node:path'
import { app } from 'electron'

export type UpdaterMode = 'electron-updater' | 'portable' | 'none'

/**
 * Decides how this build receives updates:
 * - `portable`: Windows folder/zip builds ship `updater.exe` next to
 *   `markdown-lite.exe`; updates are downloaded from GitHub Releases and
 *   applied by the external updater after the app exits.
 * - `electron-updater`: NSIS installs, macOS and AppImage builds.
 * - `none`: development builds and unpackaged/unsupported layouts.
 */
export const getUpdaterMode = (): UpdaterMode => {
  if (process.mas) return 'none'
  if (!app.isPackaged) return 'none'

  if (process.platform === 'win32') {
    try {
      const portableUpdater = path.join(path.dirname(app.getPath('exe')), 'updater.exe')
      if (existsSync(portableUpdater)) return 'portable'
    } catch {
      // Fall through to the other checks.
    }
  }

  // NSIS single-file portable builds unpack to a temporary directory and are
  // replaced manually, so electron-updater cannot safely update them.
  if (process.env.PORTABLE_EXECUTABLE_DIR) return 'none'
  if (process.platform === 'linux' && !process.env.APPIMAGE) return 'none'

  try {
    const config = path.join(process.resourcesPath, 'app-update.yml')
    if (existsSync(config)) return 'electron-updater'
  } catch {
    // Ignore unreadable resource paths.
  }
  return 'none'
}

export const isUpdaterSupported = (): boolean => getUpdaterMode() !== 'none'
