<template>
  <div class="pref-category minimal-settings">
    <h2>{{ t(`preferences.categories.${category}`) }}</h2>
    <template v-if="category === 'general'">
      <label class="setting-line setting-line--stacked">
        <span class="setting-copy">
          <span>{{ zh ? '退出时询问是否保存' : 'Ask to save on close' }}</span>
          <small>{{ zh ? '开启：退出时若有未保存修改会先询问。关闭：全程自动保存，定时保存并在退出前自动保存。' : 'On: ask before closing with unsaved changes. Off: auto-save on a timer and before exit.' }}</small>
        </span>
        <input
          type="checkbox"
          :checked="store.confirmSaveOnClose"
          @change="setChecked('confirmSaveOnClose', $event)"
        >
      </label>
      <label class="setting-line setting-line--stacked">
        <span class="setting-copy">
          <span>{{ zh ? '自动检查更新' : 'Check for updates automatically' }}</span>
          <small>{{ zh ? '启动时和运行期间自动检查新版本，下载与安装前都会先询问你。' : 'Check for new versions on startup and periodically. You decide before anything is downloaded or installed.' }}</small>
        </span>
        <input
          type="checkbox"
          :checked="store.autoCheckUpdates"
          @change="setChecked('autoCheckUpdates', $event)"
        >
      </label>
      <div class="setting-line">
        <span class="setting-copy">
          <span>{{ zh ? '版本与更新' : 'Version and updates' }}</span>
          <small>{{ t('update.currentVersion', { version: updateStore.state.currentVersion || '—' }) }}</small>
        </span>
        <button
          type="button"
          class="default-app-button"
          :disabled="!updateStore.state.supported || updateStore.state.status === 'checking' || updateStore.state.status === 'downloading'"
          @click="updateStore.check()"
        >
          {{ updateStore.state.status === 'checking' ? t('update.checking') : t('menu.help.checkUpdates') }}
        </button>
      </div>
      <label class="setting-line setting-line--stacked">
        <span class="setting-copy">
          <span>{{ zh ? '仅使用编辑模式（旧版）' : 'Edit mode only (classic)' }}</span>
          <small>{{ zh ? '开启：所有文档始终可编辑，不提供只读模式。关闭：使用新版模式，支持只读模式。' : 'On: documents are always editable and read-only mode is hidden. Off: use the new mode with read-only support.' }}</small>
        </span>
        <input
          type="checkbox"
          :checked="store.editOnlyMode"
          @change="setChecked('editOnlyMode', $event)"
        >
      </label>
      <label class="setting-line">
        <span>{{ zh ? '记住文档阅读位置' : 'Remember document reading position' }}</span>
        <input type="checkbox" :checked="restorePosition" :disabled="restorePosition === undefined"
          @change="savePosition">
      </label>
      <div v-if="canSetDefault" class="setting-line">
        <span>{{ associationCopy.setting }}</span>
        <button type="button" class="default-app-button" :disabled="settingDefault || isDevelopment" @click="setDefault">
          {{ associationCopy.action }}
        </button>
      </div>
    </template>
    <template v-else>
      <fieldset>
        <legend>{{ zh ? '外观主题' : 'Appearance theme' }}</legend>
        <div class="appearance-choices">
          <button v-for="choice in themes" :key="choice.value" type="button"
            :aria-pressed="selectedTheme === choice.value" @click="applyTheme(choice.value)">
            <span class="theme-swatch" :class="choice.value" aria-hidden="true">
              <i /><i /><i />
            </span>
            {{ zh ? choice.zh : choice.en }}
          </button>
        </div>
      </fieldset>
      <label class="setting-line">
        <span>{{ zh ? '正文字体' : 'Body font' }}</span>
        <select :value="store.editorFontFamily" @change="set('editorFontFamily', selectValue($event))">
          <option value="">{{ zh ? '系统默认' : 'System default' }}</option>
          <option v-for="font in fonts" :key="font">{{ font }}</option>
        </select>
      </label>
      <label class="setting-line">
        <span>{{ zh ? '默认页面缩放' : 'Page zoom' }}</span>
        <select :value="store.zoom" @change="set('zoom', Number(selectValue($event)))">
          <option v-for="value in zoomLevels" :key="value" :value="value">{{ Math.round(value * 100) }}%</option>
        </select>
      </label>
      <fieldset class="layout-field">
        <legend>{{ zh ? '正文排版' : 'Document layout' }}</legend>
        <div class="appearance-choices">
          <button v-for="layout in layouts" :key="layout.value" type="button"
            :aria-pressed="store.documentLayout === layout.value" @click="set('documentLayout', layout.value)">
            <span class="layout-swatch" :class="layout.value" aria-hidden="true">
              <span><i /><i /><i /></span>
            </span>
            {{ zh ? layout.zh : layout.en }}
          </button>
        </div>
      </fieldset>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePreferencesStore } from '@/store/preferences'
import { useAutoUpdatesStore } from '@/store/autoUpdates'
import type { PreferencesState } from '@/store/preferences'
import { isDarkThemeId } from 'common/theme'
import { defaultMarkdownCopy } from 'common/defaultMarkdownCopy'
import type { PreferenceCategoryId } from './categories'

defineProps<{ category: PreferenceCategoryId }>()
const { t, locale } = useI18n()
const zh = computed(() => locale.value.startsWith('zh'))
const store = usePreferencesStore()
const updateStore = useAutoUpdatesStore()
void updateStore.init()
const canSetDefault = /Mac|Win/.test(navigator.platform)
const isDevelopment = import.meta.env.DEV
const associationCopy = computed(() => defaultMarkdownCopy(locale.value))
const settingDefault = ref(false)
const setDefault = async (): Promise<void> => {
  settingDefault.value = true
  try {
    await window.electron.ipcRenderer.invoke('mt::default-markdown::request', false)
  } finally {
    settingDefault.value = false
  }
}
const themes = [
  { value: 'light', zh: '浅色', en: 'Light' },
  { value: 'dark', zh: '深色', en: 'Dark' },
  { value: 'system', zh: '跟随系统', en: 'System' }
] as const
const selectedTheme = computed(() => store.followSystemTheme ? 'system' : isDarkThemeId(store.theme) ? 'dark' : 'light')
const applyTheme = (value: (typeof themes)[number]['value']): void => {
  set('followSystemTheme', value === 'system')
  if (value !== 'system') set('theme', value)
}
const fonts = computed(() => [...new Set(['Open Sans', 'Arial', 'Georgia', ...(store.editorFontFamily ? [store.editorFontFamily] : [])])])
const layouts = [
  { value: 'comfortable', zh: '舒适阅读', en: 'Comfortable' },
  { value: 'full', zh: '全宽模式', en: 'Full width' },
  { value: 'paper', zh: '纸张模式', en: 'Paper' }
] as const
const zoomLevels = computed(() => [...new Set([0.75, 0.9, 1, 1.1, 1.25, 1.5, 2, store.zoom])].sort((a, b) => a - b))
const selectValue = (event: Event): string => (event.target as HTMLSelectElement).value
const set = (type: keyof PreferencesState, value: string | number | boolean): void => {
  store.SET_SINGLE_PREFERENCE({ type, value })
}
const setChecked = (type: keyof PreferencesState, event: Event): void => {
  set(type, (event.target as HTMLInputElement).checked)
}
const restorePosition = ref<boolean>()
onMounted(async () => {
  const preferences = await window.electron.ipcRenderer.invoke('mt::preferences::get')
  restorePosition.value = preferences.restoreViewState
})
const savePosition = async (): Promise<void> => {
  const result = await window.electron.ipcRenderer.invoke('mt::preferences::update', {
    restoreViewState: !restorePosition.value
  })
  if (result.status === 'persisted') restorePosition.value = result.preferences.restoreViewState
}
</script>

<style scoped>
.minimal-settings { color: var(--editorColor); font-size: 15px; }
.minimal-settings h2 { margin: 8px 0 28px; font-size: 24px; font-weight: 650; }
fieldset { border: 0; padding: 0; margin: 0 0 22px; min-width: 0; }
legend { padding: 0; margin-bottom: 12px; font-weight: 600; }
.mode-option { display: flex; align-items: center; gap: 10px; padding: 9px 0; cursor: pointer; }
input { accent-color: var(--editorColor); }
.setting-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-top: 1px solid color-mix(in srgb, var(--editorColor) 12%, transparent);
  min-height: 56px;
}
.setting-line--stacked { padding: 12px 0; }
.setting-copy { display: grid; gap: 4px; min-width: 0; }
.setting-copy small { color: color-mix(in srgb, var(--editorColor) 60%, transparent); font-size: 12px; line-height: 1.5; }
.setting-line input[type='checkbox'] { width: 16px; height: 16px; flex: 0 0 auto; }
.default-app-button { color: inherit; background: transparent; border: 1px solid #8887; border-radius: 20px; padding: 5px 10px; font: inherit; cursor: pointer; }
select { color: inherit; background: var(--editorBgColor); border: 1px solid #8887; border-radius: 20px; padding: 5px 10px; max-width: 55%; font: inherit; }
.appearance-choices { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.appearance-choices button { min-width: 0; padding: 5px 5px 8px; background: transparent; color: inherit; font: inherit; border: 1px solid #8887; border-radius: 10px; cursor: pointer; }
.appearance-choices button[aria-pressed='true'] { outline: 2px solid #4486dc; outline-offset: -1px; }
.theme-swatch { display: grid; align-content: center; gap: 8px; height: 80px; border-radius: 6px; margin-bottom: 7px; background: #eee; }
.theme-swatch.dark { background: #262626; }
.theme-swatch.system { background: linear-gradient(90deg, #eee 50%, #262626 50%); }
.theme-swatch i { display: block; width: 70%; margin: 0 auto; height: 4px; border-radius: 3px; background: #999; }

.layout-field { margin-top: 18px; }
.layout-swatch { display: grid; place-items: center; height: 66px; margin-bottom: 7px; border-radius: 6px; background: color-mix(in srgb, var(--editorColor) 9%, var(--editorBgColor)); }
.layout-swatch > span { width: 56%; display: grid; gap: 6px; padding: 8px 0; }
.layout-swatch.full > span { width: 86%; }
.layout-swatch.paper > span { width: 65%; padding: 10px; box-sizing: border-box; background: var(--editorBgColor); border: 1px solid #8888; }
.layout-swatch i { height: 3px; background: #888; border-radius: 2px; }
.layout-swatch i:last-child { width: 68%; }
</style>
