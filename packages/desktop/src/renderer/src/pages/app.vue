<template>
  <div
    ref="editorContainer"
    class="editor-container"
    :class="{ 'reader-mode': currentFile }"
  >
    <div class="editor-middle">
      <title-bar
        :project="projectTree"
        :pathname="pathname"
        :filename="filename"
        :active="windowActive"
        :platform="platform"
        :is-saved="isSaved"
      />

      <div
        v-if="!init"
        class="editor-placeholder"
      />
      <recent v-if="!hasCurrentFile && init" />
      <editor-with-tabs
        v-if="hasCurrentFile && init"
        :markdown="markdown"
        :cursor="cursor"
        :muya-index-cursor="muyaIndexCursor"
        :source-code="sourceCode && !currentFile?.readOnly"
        :text-direction="textDirection"
        :platform="platform"
      >
        <template #document-overlay>
          <div v-show="zoomFeedbackVisible" class="zoom-feedback" aria-hidden="true">
            <span>{{ sliderZoom }}%</span>
            <small v-if="zoomBoundary">{{ zoomBoundaryLabel }}</small>
          </div>
        </template>
      </editor-with-tabs>
      <footer
        v-if="currentFile && init"
        class="document-controls"
      >
        <button
          type="button"
          class="outline-control"
          :aria-label="t(showToc ? 'sideBar.toc.collapse' : 'sideBar.toc.expand')"
          :title="t(showToc ? 'sideBar.toc.collapse' : 'sideBar.toc.expand')"
          :aria-expanded="showToc"
          aria-controls="document-outline-tree"
          @click="layoutStore.TOGGLE_LAYOUT_ENTRY('showToc')"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
            <rect x="2.5" y="4" width="19" height="16" rx="2.8" />
            <path d="M8.5 4v16" />
          </svg>
        </button>
        <span v-if="!editOnlyMode" class="control-divider" aria-hidden="true" />
        <button
          v-if="!editOnlyMode"
          type="button"
          class="mode-switch"
          :title="t(currentFile.readOnly ? 'readingMode.unlock' : 'readingMode.lock')"
          :disabled="currentFile.modeChanging"
          @click="editorStore.SET_READ_ONLY(currentFile.id, !currentFile.readOnly)"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <g v-if="currentFile.readOnly">
              <rect x="5" y="10" width="14" height="11" rx="2.5" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v1" />
            </g>
            <path v-else d="m4 16 12.2-12.2a2 2 0 0 1 2.8 0L20.2 5a2 2 0 0 1 0 2.8L8 20l-5 1zM14 6l4 4" />
          </svg>
          {{ modeLabel }}
        </button>
        <div class="zoom-controls">
          <button
            type="button"
            :aria-label="t('menu.window.zoomOut')"
            :disabled="zoom <= 0.5"
            @click="stepZoom('out')"
          >
            −
          </button>
          <input
            v-model.number="sliderZoom"
            type="range"
            min="50"
            max="200"
            step="1"
            :aria-label="t('preferences.general.window.zoom')"
            @input="showZoomFeedback()"
            @change="editorStore.EDIT_ZOOM(sliderZoom / 100)"
          >
          <button
            type="button"
            :aria-label="t('menu.window.zoomIn')"
            :disabled="zoom >= 2"
            @click="stepZoom('in')"
          >
            +
          </button>
          <button
            type="button"
            class="zoom-percentage"
            :aria-label="t('menu.window.resetZoom')"
            @click="resetWindowZoom"
          >
            {{ sliderZoom }}%
          </button>
        </div>
      </footer>
      <command-palette />
      <rename />
      <update-dialog />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, watch, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { useMainStore } from '@/store'
import { storeToRefs } from 'pinia'
import { addStyles, addThemeStyle, addCustomStyle, type AddStylesOptions } from '@/util/theme'
import Recent from '@/components/recent/index.vue'
import EditorWithTabs from '@/components/editorWithTabs/index.vue'
import TitleBar from '@/components/titleBar/index.vue'
import CommandPalette from '@/components/commandPalette/index.vue'
import Rename from '@/components/rename/index.vue'
import UpdateDialog from '@/components/updateDialog/index.vue'
import { DEFAULT_STYLE } from '@/config'
import { useLayoutStore } from '@/store/layout'
import { useListenForMainStore } from '@/store/listenForMain'
import { usePreferencesStore } from '@/store/preferences'
import { useEditorStore } from '@/store/editor'
import { useCommandCenterStore } from '@/store/commandCenter'
import { useProjectStore } from '@/store/project'
import { useAutoUpdatesStore } from '@/store/autoUpdates'
import { useNotificationStore } from '@/store/notification'
import { startWindowSession } from '@/services/windowSession'
import { captureReadingZoomAnchor } from '@/services/documentViewState'
import { documentZoomShortcut, stepWindowZoom } from 'common/windowZoom'
import { useI18n } from 'vue-i18n'
import bus from '@/bus'

const mainStore = useMainStore()
const editorStore = useEditorStore()
const preferencesStore = usePreferencesStore()
const layoutStore = useLayoutStore()
const { showToc } = storeToRefs(layoutStore)
const projectStore = useProjectStore()
const listenForMainStore = useListenForMainStore()
const autoUpdateStore = useAutoUpdatesStore()
const commandCenterStore = useCommandCenterStore()
const notificationStore = useNotificationStore()
const { t, locale } = useI18n()

const editorContainer = ref<HTMLElement | null>(null)

const { windowActive, platform, init } = storeToRefs(mainStore)
const { sourceCode, theme, customCss, textDirection, zoom, documentLayout, editOnlyMode } = storeToRefs(preferencesStore)
const { projectTree } = storeToRefs(projectStore)
const { currentFile } = storeToRefs(editorStore)

watch(
  () => [currentFile.value?.id, currentFile.value?.readOnly],
  () => {
    window.electron.ipcRenderer.send(
      'mt::update-document-mode',
      !!currentFile.value?.readOnly,
      !!currentFile.value
    )
  },
  { immediate: true }
)

const modeLabel = computed(() => {
  const reading = currentFile.value?.readOnly
  if (locale.value.startsWith('zh')) return reading ? '只读' : '编辑中'
  return t(reading ? 'readingMode.title' : 'readingMode.edit')
})
const pathname = computed(() => currentFile.value?.pathname)
const filename = computed(() => currentFile.value?.filename)
const isSaved = computed(() => currentFile.value?.isSaved)
// `markdown` is read by `<editor-with-tabs>` whose prop is `required: true`.
// In template space we render that subtree only when `hasCurrentFile` is set,
// but vue-tsc can't see through the v-if guard — coalesce to '' so the prop
// type is `string`. The `<editor-with-tabs>` mount is still gated.
const markdown = computed<string>(() => currentFile.value?.markdown ?? '')
const cursor = computed(() => currentFile.value?.cursor)
// `muyaIndexCursor` is loosely typed as `unknown` on the editor store; the
// downstream prop expects `Object | undefined`. Cast at the boundary.
const muyaIndexCursor = computed<Record<string, unknown> | undefined>(
  () => currentFile.value?.muyaIndexCursor as Record<string, unknown> | undefined
)

const hasCurrentFile = computed<boolean>(() => {
  return currentFile.value?.markdown !== undefined
})

watch(theme, (value, oldValue) => {
  if (value !== oldValue) {
    addThemeStyle(value)
  }
})

watch(customCss, (value, oldValue) => {
  if (value !== oldValue) {
    addCustomStyle({
      customCss: value
    })
  }
})

const sliderZoom = ref(Math.round(zoom.value * 100))
const zoomFeedbackVisible = ref(false)
const zoomBoundary = ref<'in' | 'out'>()
const zoomBoundaryLabel = computed(() => {
  if (locale.value.startsWith('zh')) return zoomBoundary.value === 'in' ? '已达上限' : '已达下限'
  return zoomBoundary.value === 'in' ? 'Maximum zoom' : 'Minimum zoom'
})
let zoomFeedbackTimer: ReturnType<typeof setTimeout> | undefined

const hideZoomFeedback = (): void => {
  clearTimeout(zoomFeedbackTimer)
  zoomFeedbackVisible.value = false
  zoomBoundary.value = undefined
}

const showZoomFeedback = (boundary?: 'in' | 'out'): void => {
  clearTimeout(zoomFeedbackTimer)
  zoomBoundary.value = boundary
  zoomFeedbackVisible.value = true
  zoomFeedbackTimer = setTimeout(hideZoomFeedback, 800)
}

const stepZoom = (direction: 'in' | 'out'): void => {
  const current = preview?.target ?? zoom.value
  const next = stepWindowZoom(current, direction)
  showZoomFeedback(next === current ? direction : undefined)
  if (next !== current) editorStore.EDIT_ZOOM(next)
}

let wheelZoomTimer: ReturnType<typeof setTimeout> | undefined
let previewFrame: number | undefined
let preview: { body: HTMLElement; target: number; origin: string; anchor: ReturnType<typeof captureReadingZoomAnchor> } | undefined

const clearZoomPreview = (): void => {
  clearTimeout(wheelZoomTimer)
  if (previewFrame !== undefined) cancelAnimationFrame(previewFrame)
  previewFrame = undefined
  preview?.body.style.removeProperty('transform')
  preview?.body.style.removeProperty('transform-origin')
  preview = undefined
}

const onZoomStep = (direction: unknown): void => {
  if (direction === 'in' || direction === 'out') stepZoom(direction)
}

watch(zoom, (value) => {
  const file = currentFile.value
  if (!preview) showZoomFeedback()
  const anchor = preview?.anchor ?? (file && !sourceCode.value ? captureReadingZoomAnchor(file.id) : undefined)
  const restore = anchor?.()
  clearZoomPreview()
  editorContainer.value?.style.setProperty('--document-zoom', String(value))
  sliderZoom.value = Math.round(value * 100)
  restore?.()
}, { flush: 'sync' })

watch(documentLayout, (layout) => {
  const file = currentFile.value
  const restore = file && !sourceCode.value ? captureReadingZoomAnchor(file.id, undefined, true)?.() : undefined
  if (editorContainer.value) editorContainer.value.dataset.documentLayout = layout
  restore?.()
}, { flush: 'sync' })

const resetWindowZoom = (): void => {
  clearZoomPreview()
  sliderZoom.value = 100
  editorStore.EDIT_ZOOM(1)
  showZoomFeedback()
}

const handleWindowZoom = (event: WheelEvent): void => {
  if (!(platform.value === 'darwin' ? event.metaKey : event.ctrlKey) || event.defaultPrevented || event.deltaY === 0) return
  const body = editorContainer.value?.querySelector<HTMLElement>(
    sourceCode.value && !currentFile.value?.readOnly ? '.CodeMirror-sizer' : '.mu-container'
  )
  if (!body || !(event.target instanceof Node) || !body.contains(event.target)) return

  event.preventDefault()
  const current = preview?.target ?? zoom.value
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1
  const next = Math.max(0.5, Math.min(2, current * Math.exp(-event.deltaY * unit * 0.0015)))
  if (next === current) {
    showZoomFeedback(event.deltaY < 0 ? 'in' : 'out')
    return
  }
  showZoomFeedback()
  if (!preview) {
    const point = { x: event.clientX, y: event.clientY }
    const bounds = body.getBoundingClientRect()
    preview = {
      body,
      target: zoom.value,
      origin: `${(point.x - bounds.left) / zoom.value}px ${(point.y - bounds.top) / zoom.value}px`,
      anchor: currentFile.value && !sourceCode.value ? captureReadingZoomAnchor(currentFile.value.id, point) : undefined
    }
  }
  const gesture = preview
  gesture.target = next
  if (previewFrame === undefined) {
    previewFrame = requestAnimationFrame(() => {
      previewFrame = undefined
      gesture.body.style.transformOrigin = gesture.origin
      gesture.body.style.transform = `scale(${gesture.target / zoom.value})`
      sliderZoom.value = Math.round(gesture.target * 100)
    })
  }

  clearTimeout(wheelZoomTimer)
  wheelZoomTimer = setTimeout(() => {
    if (Number(gesture.target.toFixed(3)) === zoom.value) {
      clearZoomPreview()
      sliderZoom.value = Math.round(zoom.value * 100)
    } else {
      editorStore.EDIT_ZOOM(gesture.target)
    }
  }, 180)
}

const stopWheelZoom = (): void => {
  editorContainer.value?.removeEventListener('wheel', handleWindowZoom)
}

watch(() => [currentFile.value?.id, sourceCode.value], () => {
  clearZoomPreview()
  hideZoomFeedback()
  sliderZoom.value = Math.round(zoom.value * 100)
})

const setWheelZoomForModifier = (event: KeyboardEvent): void => {
  if (platform.value === 'darwin' ? event.metaKey : event.ctrlKey) {
    const shortcut = event.type === 'keydown' && documentZoomShortcut(
      { key: event.key, code: event.code, alt: event.altKey },
      platform.value === 'darwin' ? !event.ctrlKey : !event.metaKey
    )
    if (shortcut) {
      event.preventDefault()
      if (shortcut === 'reset') resetWindowZoom()
      else stepZoom(shortcut)
    }
    // Ordinary wheel gestures must be able to scroll without waiting on the renderer.
    editorContainer.value?.addEventListener('wheel', handleWindowZoom, { passive: false })
  } else {
    stopWheelZoom()
  }
}

const isDocumentFileDrag = (transfer: DataTransfer): boolean => {
  if (!transfer.types.includes('Files')) return false
  const items = [...transfer.items].filter(item => item.kind === 'file')
  // Leave single-image drops to the editor's existing image insertion handler.
  return items.length !== 1 || !items[0]?.type.startsWith('image/')
}

const allowDocumentDrop = (event: DragEvent): void => {
  if (!event.dataTransfer || !isDocumentFileDrag(event.dataTransfer)) return
  event.preventDefault()
  event.stopPropagation()
  event.dataTransfer.dropEffect = 'copy'
}

const openDroppedDocuments = (event: DragEvent): void => {
  const transfer = event.dataTransfer
  if (!transfer || !isDocumentFileDrag(transfer)) return
  event.preventDefault()
  event.stopPropagation()
  const paths = [...transfer.files]
    .map(file => window.electron.webUtils.getPathForFile(file))
    .filter(Boolean)
  if (paths.length) window.electron.ipcRenderer.send('mt::window::drop', paths)
}

let stopSidebarContextMenu: (() => void) | undefined
let stopWindowSession: (() => void) | undefined
let stopEditListener: (() => void) | undefined
let stopWheelZoomListeners: (() => void) | undefined
onUnmounted(() => {
  stopSidebarContextMenu?.()
  stopWindowSession?.()
  stopEditListener?.()
  stopWheelZoomListeners?.()
  bus.off('document-zoom-step', onZoomStep)
  hideZoomFeedback()
  clearZoomPreview()
  window.removeEventListener('dragover', allowDocumentDrop, true)
  window.removeEventListener('drop', openDroppedDocuments, true)
})

onMounted(async () => {
  editorContainer.value?.style.setProperty('--document-zoom', String(zoom.value))
  if (editorContainer.value) editorContainer.value.dataset.documentLayout = documentLayout.value
  {
    const container = editorContainer.value
    window.addEventListener('keydown', setWheelZoomForModifier, true)
    window.addEventListener('keyup', setWheelZoomForModifier, true)
    window.addEventListener('blur', stopWheelZoom)
    stopWheelZoomListeners = () => {
      window.removeEventListener('keydown', setWheelZoomForModifier, true)
      window.removeEventListener('keyup', setWheelZoomForModifier, true)
      window.removeEventListener('blur', stopWheelZoom)
      container?.removeEventListener('wheel', handleWindowZoom)
    }
  }
  if (window.markdownLite?.initialState) {
    preferencesStore.SET_USER_PREFERENCE(window.markdownLite.initialState)
  }

  mainStore.LISTEN_WIN_STATUS()
  commandCenterStore.LISTEN_COMMAND_CENTER_BUS()
  layoutStore.LISTEN_FOR_LAYOUT()
  stopEditListener = listenForMainStore.LISTEN_FOR_EDIT()
  preferencesStore.LISTEN_FOR_VIEW()
  listenForMainStore.LISTEN_FOR_SHOW_DIALOG()
  listenForMainStore.LISTEN_FOR_PARAGRAPH_INLINE_STYLE()
  projectStore.LISTEN_FOR_UPDATE_PROJECT()
  projectStore.LISTEN_FOR_LOAD_PROJECT()
  stopSidebarContextMenu = projectStore.LISTEN_FOR_SIDEBAR_CONTEXT_MENU()
  void autoUpdateStore.init()
  preferencesStore.ASK_FOR_USER_PREFERENCE()
  preferencesStore.LISTEN_TOGGLE_VIEW()
  editorStore.LISTEN_SCREEN_SHOT()
  editorStore.LISTEN_FOR_SAVE_AS()
  editorStore.LISTEN_FOR_MOVE_TO()
  editorStore.LISTEN_FOR_SAVE()
  editorStore.REGISTER_EDITOR_COMMANDS()
  editorStore.LISTEN_FOR_RENAME()
  editorStore.LISTEN_FOR_SET_LINE_ENDING()
  editorStore.LISTEN_FOR_SET_ENCODING()
  editorStore.LISTEN_FOR_SET_FINAL_NEWLINE()
  editorStore.LISTEN_FOR_NEW_TAB()
  editorStore.LISTEN_FOR_CLOSE_TAB()
  editorStore.LISTEN_FOR_TAB_CYCLE()
  editorStore.LISTEN_FOR_SWITCH_TABS()
  editorStore.LISTEN_FOR_PRINT_SERVICE_CLEARUP()
  editorStore.LISTEN_FOR_EXPORT_SUCCESS()
  editorStore.LISTEN_FOR_FILE_CHANGE()
  bus.on('document-zoom-step', onZoomStep)
  editorStore.LISTEN_WINDOW_ZOOM()
  editorStore.LISTEN_FOR_RELOAD_IMAGES()
  editorStore.LISTEN_FOR_CONTEXT_MENU()

  notificationStore.listenForNotification()

  stopWindowSession = await startWindowSession()
  // Give the first document a paint opportunity before checking OS associations.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    void window.electron.ipcRenderer.invoke('mt::default-markdown::request', true)
  }))

  window.addEventListener('dragover', allowDocumentDrop, true)
  window.addEventListener('drop', openDroppedDocuments, true)

  nextTick(() => {
    // `initialState` from bootstrap carries nullable URL params (string|null);
    // `addStyles` requires non-null `theme` / `codeFontFamily` strings.
    // Coalesce against DEFAULT_STYLE for every nullable field.
    const init = window.markdownLite?.initialState
    const style: AddStylesOptions = {
      theme: init?.theme ?? DEFAULT_STYLE.theme,
      codeFontFamily: init?.codeFontFamily ?? DEFAULT_STYLE.codeFontFamily,
      codeFontSize: init?.codeFontSize ?? DEFAULT_STYLE.codeFontSize,
      hideScrollbar: init?.hideScrollbar ?? DEFAULT_STYLE.hideScrollbar
    }
    addStyles(style)
  })
})
</script>

<style scoped>
.editor-placeholder,
.editor-container {
  display: flex;
  flex-direction: row;
  position: absolute;
  width: 100vw;
  height: 100vh;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
}
.editor-container .hide {
  z-index: -1;
  opacity: 0;
  position: absolute;
  left: -10000px;
}
.editor-placeholder {
  background: var(--editorBgColor);
}
.editor-middle {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 100vh;
  position: relative;
  & > .editor {
    flex: 1;
  }
}
.reader-mode {
  --titleBarHeight: 42px;
}
.reader-mode :deep(.editor-component .mu-container) {
  padding-bottom: 48px;
  scrollbar-width: none;
}
.reader-mode :deep(.document-outline .outline-toggle-anchor) {
  display: none;
}
.document-controls {
  display: flex;
  flex: 0 0 38px;
  align-items: center;
  justify-content: space-between;
  padding: 0 10px;
  border-top: 1px solid color-mix(in srgb, var(--editorColor) 10%, var(--editorBgColor));
  background: var(--editorBgColor);
  color: color-mix(in srgb, var(--editorColor) 70%, var(--editorBgColor));
  font-size: 13px;
  user-select: none;
}
.document-controls button {
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  padding: 4px;
  cursor: pointer;
}
.document-controls button {
  min-width: 28px;
  border-radius: 5px;
}
.control-divider {
  width: 1px;
  height: 14px;
  margin: 0 7px;
  background: color-mix(in srgb, var(--editorColor) 14%, transparent);
}
.document-controls .mode-switch {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 7px;
  margin-right: auto;
  white-space: nowrap;
}
.outline-control {
  display: grid;
  width: 30px;
  height: 28px;
  place-items: center;
}
.document-controls button:not(:disabled, .outline-control):hover {
  background: color-mix(in srgb, var(--editorColor) 7%, var(--editorBgColor));
  color: var(--editorColor);
}
.document-controls button:disabled {
  opacity: 0.45;
  cursor: default;
}
.zoom-feedback {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 6;
  transform: translate(-50%, -50%);
  display: grid;
  gap: 3px;
  min-width: 58px;
  padding: 8px 14px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--editorColor) 88%, var(--editorBgColor));
  color: var(--editorBgColor);
  font-size: 16px;
  text-align: center;
  pointer-events: none;
  user-select: none;
}
.zoom-feedback small {
  font-size: 11px;
  opacity: 0.76;
}
.zoom-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}
.zoom-controls input {
  width: clamp(48px, 19vw, 180px);
  height: 16px;
  appearance: none;
  background: transparent;
  cursor: pointer;
}
.zoom-controls input::-webkit-slider-runnable-track {
  height: 2px;
  background: color-mix(in srgb, var(--editorColor) 25%, var(--editorBgColor));
}
.zoom-controls input::-webkit-slider-thumb {
  width: 10px;
  height: 10px;
  margin-top: -4px;
  appearance: none;
  border-radius: 50%;
  background: color-mix(in srgb, var(--editorColor) 55%, var(--editorBgColor));
}
.zoom-percentage {
  min-width: 46px;
  text-align: right;
}
.editor-container :deep(.mu-container),
.editor-container :deep(.CodeMirror-sizer) {
  zoom: var(--document-zoom, 1);
}

.editor-container[data-document-layout='comfortable'] :deep(.mu-container) {
  max-width: max(var(--editor-area-width, 800px), min(100%, calc(560px / var(--document-zoom, 1))));
}

.editor-container[data-document-layout='full'] :deep(.mu-container),
.editor-container[data-document-layout='full'] :deep(.source-code .CodeMirror) {
  max-width: none;
  margin-inline: 0;
}

.editor-container[data-document-layout='full'] :deep(.mu-container) {
  padding-inline: clamp(20px, 4vw, 56px);
}

.editor-container[data-document-layout='full'] :deep(.source-code .CodeMirror) {
  margin-inline: 20px;
}

.editor-container[data-document-layout='paper'] :deep(.editor-component),
.editor-container[data-document-layout='paper'] :deep(.source-code) {
  background: color-mix(in srgb, var(--editorBgColor) 91%, var(--editorColor));
}

.editor-container[data-document-layout='paper'] :deep(.mu-container),
.editor-container[data-document-layout='paper'] :deep(.source-code .CodeMirror) {
  width: min(max(840px, calc(620px / var(--document-zoom, 1))), calc(100% - 32px));
  max-width: none;
  margin: 20px auto;
  box-sizing: border-box;
  padding: clamp(24px, 6vw, 72px);
  background: var(--editorBgColor);
  border: 1px solid color-mix(in srgb, var(--editorColor) 16%, transparent);
}
</style>

<style>
.mu-front-button-wrapper,
.mu-format-picker-container,
.mu-table-column-tools-container,
.mu-table-drag-container {
  display: none !important;
}
</style>
