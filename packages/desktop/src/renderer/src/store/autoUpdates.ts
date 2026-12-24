import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { createUpdateState, type UpdateState } from '@shared/types/update'
import notice from '../services/notification'
import { t } from '../i18n'

export const useAutoUpdatesStore = defineStore('autoUpdates', () => {
  const state = ref<UpdateState>(
    createUpdateState(
      String(window.electron.process.env.MARKDOWN_LITE_VERSION ?? ''),
      !!window.electron.isUpdatable
    )
  )

  /** Whether the update dialog should be on screen. */
  const visible = computed<boolean>(() => {
    const current = state.value
    if (current.status === 'downloading') return current.manual
    if (current.status === 'available') {
      return !!current.newVersion && current.dismissedVersion !== current.newVersion
    }
    if (current.status === 'downloaded') return !current.downloadedDismissed
    if (current.status === 'error') return current.manual
    return false
  })

  let initialized = false
  let listening = false
  let lastStatus = ''
  let lastError = ''
  let lastManual = false

  function notifyTransition(next: UpdateState, prevStatus: string, prevError: string, prevManual: boolean): void {
    if (!next.manual) return
    if (next.status === 'not-available' && (prevStatus !== 'not-available' || !prevManual)) {
      notice.notify({
        title: t('update.upToDateTitle'),
        message: t('update.upToDateMessage', { version: next.currentVersion }),
        type: 'primary'
      })
    } else if (
      next.status === 'error' &&
      (prevStatus !== 'error' || !prevManual || prevError !== next.error)
    ) {
      notice.notify({
        title: t('update.errorTitle'),
        message: next.error || t('update.unknownError'),
        type: 'error',
        time: 10000
      })
    }
  }

  function handle(next: UpdateState): void {
    const prevStatus = lastStatus
    const prevError = lastError
    const prevManual = lastManual
    state.value = next
    lastStatus = next.status
    lastError = next.error
    lastManual = next.manual
    if (initialized) notifyTransition(next, prevStatus, prevError, prevManual)
  }

  async function invoke(promise: Promise<UpdateState>): Promise<UpdateState | undefined> {
    try {
      const next = await promise
      handle(next)
      return next
    } catch (error) {
      console.error('Update action failed:', error)
      return undefined
    }
  }

  async function init(): Promise<void> {
    if (listening) return
    listening = true
    window.electron.ipcRenderer.on('mt::update:state', (_event, next) => {
      handle(next)
    })
    try {
      const current = await window.electron.ipcRenderer.invoke('mt::update::get-state')
      handle(current)
    } catch (error) {
      console.error('Failed to read update state:', error)
    }
    initialized = true
  }

  async function check(): Promise<void> {
    await invoke(window.electron.ipcRenderer.invoke('mt::update::check', true))
  }

  async function download(): Promise<void> {
    await invoke(window.electron.ipcRenderer.invoke('mt::update::download'))
  }

  async function install(): Promise<void> {
    try {
      await window.electron.ipcRenderer.invoke('mt::update::install')
    } catch (error) {
      console.error('Failed to install update:', error)
    }
  }

  async function dismiss(): Promise<void> {
    await invoke(window.electron.ipcRenderer.invoke('mt::update::dismiss'))
  }

  return { state, visible, init, check, download, install, dismiss }
})
