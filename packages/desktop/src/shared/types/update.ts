export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface UpdateProgress {
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

/** Snapshot of the auto-update state shared between main and renderer processes. */
export interface UpdateState {
  status: UpdateStatus
  currentVersion: string
  newVersion: string
  releaseName: string
  releaseDate: string
  releaseNotes: string
  progress: UpdateProgress | null
  error: string
  /** True when the check was triggered by the user instead of the background schedule. */
  manual: boolean
  /** Version the user chose to postpone; background checks stay quiet for it. */
  dismissedVersion: string
  /** True when the user postponed installing a fully downloaded update. */
  downloadedDismissed: boolean
  /** False in development builds and on targets electron-updater cannot update. */
  supported: boolean
}

export const createUpdateState = (
  currentVersion = '',
  supported = false
): UpdateState => ({
  status: 'idle',
  currentVersion,
  newVersion: '',
  releaseName: '',
  releaseDate: '',
  releaseNotes: '',
  progress: null,
  error: '',
  manual: false,
  dismissedVersion: '',
  downloadedDismissed: false,
  supported
})
