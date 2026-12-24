<template>
  <transition name="update-fade">
    <div
      v-if="updateStore.visible"
      class="update-overlay"
      role="presentation"
    >
      <section
        class="update-card"
        role="dialog"
        aria-modal="true"
        :aria-label="t('update.title')"
      >
        <header class="update-header">
          <span class="update-badge" aria-hidden="true">
            <svg v-if="status === 'downloaded'" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M20 6 9 17l-5-5" />
            </svg>
            <svg v-else-if="status === 'error'" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 8v5" />
              <path d="M12 16.5v.01" />
              <circle cx="12" cy="12" r="9" />
            </svg>
            <svg v-else width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 3v11" />
              <path d="m7 10 5 5 5-5" />
              <path d="M5 20h14" />
            </svg>
          </span>
          <div class="update-heading">
            <h2>{{ heading }}</h2>
            <p v-if="subtitle">{{ subtitle }}</p>
          </div>
        </header>

        <div v-if="showNotes" class="update-notes">
          <h3>{{ t('update.releaseNotes') }}</h3>
          <div class="update-notes-body">{{ notes }}</div>
        </div>

        <div v-if="status === 'downloading'" class="update-progress">
          <div
            class="update-progress-track"
            role="progressbar"
            :aria-label="t('update.downloadingTitle')"
            :aria-valuenow="percent"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div class="update-progress-bar" :style="{ width: percent + '%' }" />
          </div>
          <div class="update-progress-meta">
            <span>{{ t('update.downloadingDetail', { percent, transferred: formatBytes(transferred), total: formatBytes(total) }) }}</span>
            <span v-if="bytesPerSecond > 0">{{ t('update.downloadingSpeed', { speed: formatBytes(bytesPerSecond) }) }}</span>
          </div>
        </div>

        <p v-if="status === 'error'" class="update-error">{{ errorMessage }}</p>

        <footer v-if="status !== 'checking'" class="update-actions">
          <button v-if="status === 'downloading'" type="button" class="update-button" @click="updateStore.dismiss()">
            {{ t('update.later') }}
          </button>
          <template v-else-if="status === 'available'">
            <button type="button" class="update-button" @click="updateStore.dismiss()">
              {{ t('update.later') }}
            </button>
            <button type="button" class="update-button update-button--primary" :disabled="busy" @click="download">
              {{ t('update.download') }}
            </button>
          </template>
          <template v-else-if="status === 'downloaded'">
            <button type="button" class="update-button" :disabled="installing" @click="updateStore.dismiss()">
              {{ t('update.installLater') }}
            </button>
            <button type="button" class="update-button update-button--primary" :disabled="installing" @click="install">
              {{ installing ? t('update.installing') : t('update.installNow') }}
            </button>
          </template>
          <template v-else-if="status === 'error'">
            <button type="button" class="update-button" @click="updateStore.dismiss()">
              {{ t('update.close') }}
            </button>
            <button type="button" class="update-button update-button--primary" :disabled="busy" @click="runCheck">
              {{ busy ? t('update.checking') : t('update.retry') }}
            </button>
          </template>
        </footer>
      </section>
    </div>
  </transition>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAutoUpdatesStore } from '@/store/autoUpdates'

const { t } = useI18n()
const updateStore = useAutoUpdatesStore()
const busy = ref(false)
const installing = ref(false)

const status = computed(() => updateStore.state.status)
const progress = computed(() => updateStore.state.progress)
const percent = computed(() => Math.round(progress.value?.percent ?? 0))
const transferred = computed(() => progress.value?.transferred ?? 0)
const total = computed(() => progress.value?.total ?? 0)
const bytesPerSecond = computed(() => progress.value?.bytesPerSecond ?? 0)

const heading = computed(() => {
  if (status.value === 'downloaded') return t('update.downloadedTitle')
  if (status.value === 'downloading') return t('update.downloadingTitle')
  if (status.value === 'error') return t('update.errorTitle')
  return t('update.availableTitle')
})

const subtitle = computed(() => {
  const state = updateStore.state
  if (status.value === 'available') {
    return t('update.availableMessage', { version: state.newVersion, current: state.currentVersion })
  }
  if (status.value === 'downloaded') {
    return t('update.downloadedMessage', { version: state.newVersion })
  }
  return ''
})

const showNotes = computed(() => status.value === 'available' || status.value === 'downloaded')
const notes = computed(() => updateStore.state.releaseNotes || t('update.noReleaseNotes'))
const errorMessage = computed(() => updateStore.state.error || t('update.unknownError'))

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** index
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
}

const download = async(): Promise<void> => {
  if (busy.value) return
  busy.value = true
  try {
    await updateStore.download()
  } finally {
    busy.value = false
  }
}

const runCheck = async(): Promise<void> => {
  if (busy.value) return
  busy.value = true
  try {
    await updateStore.check()
  } finally {
    busy.value = false
  }
}

const install = async(): Promise<void> => {
  if (installing.value) return
  installing.value = true
  try {
    await updateStore.install()
  } finally {
    installing.value = false
  }
}

onMounted(() => {
  void updateStore.init()
})
</script>

<style scoped>
.update-overlay {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.3);
  -webkit-app-region: no-drag;
}

.update-card {
  width: min(520px, 100%);
  max-height: calc(100vh - 48px);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 24px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--editorColor) 14%, transparent);
  background: var(--editorBgColor);
  color: var(--editorColor);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.24);
  font-family: inherit;
}

.update-header {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}

.update-badge {
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--themeColor);
  background: color-mix(in srgb, var(--themeColor) 14%, transparent);
}

.update-heading {
  min-width: 0;
}

.update-heading h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
  line-height: 1.35;
  color: var(--editorColor80);
  user-select: none;
}

.update-heading p {
  margin: 4px 0 0;
  font-size: 13px;
  line-height: 1.5;
  color: color-mix(in srgb, var(--editorColor) 65%, transparent);
  user-select: none;
}

.update-notes {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
}

.update-notes h3 {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: color-mix(in srgb, var(--editorColor) 60%, transparent);
  user-select: none;
}

.update-notes-body {
  max-height: 200px;
  overflow: auto;
  padding: 12px 14px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--editorColor) 5%, transparent);
  font-size: 13px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--editorColor80);
  user-select: text;
}

.update-progress {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.update-progress-track {
  height: 8px;
  border-radius: 999px;
  overflow: hidden;
  background: color-mix(in srgb, var(--editorColor) 12%, transparent);
}

.update-progress-bar {
  height: 100%;
  border-radius: inherit;
  background: var(--themeColor);
  transition: width 0.2s ease;
}

.update-progress-meta {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  color: color-mix(in srgb, var(--editorColor) 60%, transparent);
  font-variant-numeric: tabular-nums;
}

.update-error {
  margin: 0;
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  color: var(--deleteColor);
  background: color-mix(in srgb, var(--deleteColor) 10%, transparent);
  user-select: text;
}

.update-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
}

.update-button {
  padding: 8px 16px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--editorColor) 20%, transparent);
  background: transparent;
  color: var(--editorColor);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.4;
  cursor: pointer;
  transition: background-color 0.15s ease, opacity 0.15s ease;
}

.update-button:hover:not(:disabled) {
  background: color-mix(in srgb, var(--editorColor) 8%, transparent);
}

.update-button--primary {
  border-color: transparent;
  background: var(--themeColor);
  color: #ffffff;
}

.update-button--primary:hover:not(:disabled) {
  background: var(--themeColor90);
}

.update-button:disabled {
  opacity: 0.55;
  cursor: default;
}

.update-fade-enter-active,
.update-fade-leave-active {
  transition: opacity 0.18s ease;
}

.update-fade-enter-active .update-card,
.update-fade-leave-active .update-card {
  transition: transform 0.18s ease;
}

.update-fade-enter-from,
.update-fade-leave-to {
  opacity: 0;
}

.update-fade-enter-from .update-card,
.update-fade-leave-to .update-card {
  transform: translateY(8px) scale(0.98);
}
</style>
