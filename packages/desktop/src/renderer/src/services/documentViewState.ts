import type CodeMirror from 'codemirror'
import type { Muya, TSelectionState } from '@muyajs/core'
import type { DocumentViewState, SourcePosition, IFileState } from '@shared/types/files'
import { STATE_LIMITS } from '@shared/types/applicationState'
import { getHash } from '@/util/fileSystem'
import { adjustTrailingNewlines } from '@/util/markdown'

interface SourceView {
  editor: Pick<CodeMirror.Editor, 'getValue' | 'getCursor' | 'setSelection' | 'lineCount' | 'getLine'>
  // CodeMirror renders full-height; its containing source pane owns scrolling.
  container: HTMLElement
}
interface RenderedView {
  engine: Pick<Muya, 'getMarkdown' | 'getSelectionState' | 'setSelection' | 'setCursorByOffset'>
  container: HTMLElement
  refreshToc?(): void
}
/** Only the active editor is exposed; isCurrent guards asynchronous hash completion. */
interface ViewPorts {
  source?: SourceView
  rendered?: RenderedView
  collapsedOutlineKeys?: string[]
  // Must match the policy used to normalize the tab Markdown.
  trimTrailingNewline?: number
  isCurrent?: () => boolean
  // Mode handoffs already synchronize the caret; only their stored scroll is restored.
  preserveCaret?: boolean
}
const nonnegative = (value: number): number => (Number.isFinite(value) ? Math.max(0, value) : 0)
const position = (source: SourceView['editor'], value: SourcePosition): SourcePosition => {
  const line = Math.min(Math.floor(nonnegative(value.line)), source.lineCount() - 1)
  return { line, ch: Math.min(Math.floor(nonnegative(value.ch)), source.getLine(line).length) }
}
const keys = (values: string[]): string[] =>
  [...new Set(values.filter((value) => typeof value === 'string'))].slice(
    0,
    STATE_LIMITS.collapsedOutlineKeysPerDocument
  )
/** Applies editor view state without reading or writing document files or editor contents. */
export class DocumentViewAdapter {
  constructor(
    private readonly _hash: (markdown: string) => Promise<string> =
      (markdown) => getHash(markdown, 'utf8', 'sha256')
  ) {}

  async capture(markdown: string, ports: ViewPorts): Promise<DocumentViewState> {
    const source = ports.source?.editor
    const selection = !source ? (ports.rendered?.engine.getSelectionState() ?? null) : null
    const captured = {
      sourceSelection:
        source &&
        adjustTrailingNewlines(source.getValue(), ports.trimTrailingNewline ?? 2) ===
          adjustTrailingNewlines(markdown, ports.trimTrailingNewline ?? 2)
          ? {
            anchor: position(source, source.getCursor('anchor')),
            focus: position(source, source.getCursor('head'))
          }
          : null,
      muyaSelection: selection
        ? (JSON.parse(JSON.stringify(selection)) as DocumentViewState['muyaSelection'])
        : null,
      sourceScrollTopPx: nonnegative(ports.source?.container.scrollTop ?? 0),
      renderedScrollTopPx: nonnegative(ports.rendered?.container.scrollTop ?? 0),
      collapsedOutlineKeys: keys(ports.collapsedOutlineKeys ?? [])
    }
    return { ...captured, contentSha256: await this._hash(markdown) }
  }

  async restore(
    markdown: string,
    state: DocumentViewState | null,
    ports: ViewPorts,
    enabled = true
  ): Promise<string[]> {
    const matching =
      enabled && state !== null && state.contentSha256 === (await this._hash(markdown))
    if (ports.isCurrent && !ports.isCurrent()) return []
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const source = ports.source
    if (source) {
      const selection = enabled ? state?.sourceSelection : null
      const anchor = position(source.editor, selection?.anchor ?? { line: 0, ch: 0 })
      const focus = position(source.editor, selection?.focus ?? { line: 0, ch: 0 })
      if (!ports.preserveCaret) source.editor.setSelection(anchor, focus, { scroll: false })
      source.container.scrollTop = enabled ? nonnegative(state?.sourceScrollTopPx ?? 0) : 0
    }
    if (ports.rendered) {
      const { engine, container } = ports.rendered
      let restored = false
      if (!ports.preserveCaret && matching && state?.muyaSelection) {
        try {
          const selection = JSON.parse(JSON.stringify(state.muyaSelection)) as TSelectionState
          restored = engine.setSelection(selection)
        } catch {
          restored = false
        }
      }
      if (!ports.preserveCaret && !restored)
        engine.setCursorByOffset({ anchor: { line: 0, ch: 0 }, focus: { line: 0, ch: 0 } })
      ports.rendered.refreshToc?.()
      container.scrollTop = enabled ? nonnegative(state?.renderedScrollTopPx ?? 0) : 0
    }
    if (
      focused &&
      focused !== document.body &&
      focused.isConnected &&
      !ports.rendered?.container.contains(focused)
    )
      focused.focus({ preventScroll: true })
    return matching && state ? keys(state.collapsedOutlineKeys) : []
  }
}

/** Teardown releases only its own editor binding, preserving a newer mounted view. */
interface Binding<T> {
  documentId: () => string | null
  view: T
}
let source: Binding<SourceView> | null = null
let rendered: (Binding<RenderedView> & { markdown: () => string }) | null = null
let changed: (() => void) | null = null
const adapter = new DocumentViewAdapter()

export const registerSourceViewState = (binding: Binding<SourceView>): (() => void) => {
  source = binding
  return () => {
    if (source === binding) source = null
  }
}
export const registerRenderedViewState = (
  binding: Binding<RenderedView> & { markdown: () => string }
): (() => void) => {
  rendered = binding
  return () => {
    if (rendered === binding) rendered = null
  }
}
export const onDocumentViewChange = (listener: (() => void) | null): void => {
  changed = listener
}
export const documentViewChanged = (): void => {
  changed?.()
}

export const captureReadingZoomAnchor = (
  id: string,
  pointer?: { x: number; y: number },
  preferVisibleBlock = false
): (() => (() => void) | undefined) | undefined => {
  if (rendered?.documentId() !== id) return
  const { container } = rendered.view
  const bounds = container.getBoundingClientRect()
  const x = pointer?.x ?? bounds.left + bounds.width / 2
  const y = pointer?.y ?? bounds.top + Math.min(bounds.height / 2, 100)
  let hit = document.elementFromPoint(x, y)
  if (preferVisibleBlock && (!hit || !container.contains(hit) || hit.matches('.mu-container, .mu-editor, .editor-component'))) {
    const blocks = container.querySelector('.mu-container')?.children
    if (blocks?.length) {
      // Direct document blocks are in visual order. Find the block at the reading line.
      let low = 0
      let high = blocks.length
      while (low < high) {
        const middle = Math.floor((low + high) / 2)
        if (blocks[middle].getBoundingClientRect().bottom < y) low = middle + 1
        else high = middle
      }
      hit = blocks[Math.min(low, blocks.length - 1)]
    }
  }
  if (!hit || !container.contains(hit)) return

  const caret = document.caretRangeFromPoint(x, y)
  const text = caret?.startContainer
  let measure: (() => { x: number; y: number }) | undefined
  if (caret && text instanceof Text && hit.contains(text)) {
    for (const index of [caret.startOffset, caret.startOffset - 1]) {
      if (index < 0 || index >= text.length) continue
      const start = /[\uDC00-\uDFFF]/.test(text.data[index]) ? Math.max(0, index - 1) : index
      const length = (text.data.codePointAt(start) ?? 0) > 0xffff ? 2 : 1
      const glyph = new Range()
      glyph.setStart(text, start)
      glyph.setEnd(text, start + length)
      const rect = glyph.getBoundingClientRect()
      if (!rect.width || x < rect.left - 1 || x > rect.right + 1 || y < rect.top || y > rect.bottom) continue
      measure = () => {
        const box = glyph.getBoundingClientRect()
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      }
      break
    }
  }

  const element = hit.closest('img, svg, table, pre, video, canvas') ?? hit
  const box = element.getBoundingClientRect()
  const relativeX = box.width ? (x - box.left) / box.width : 0
  const relativeY = box.height ? (y - box.top) / box.height : 0
  const locate = measure ?? (() => {
    const rect = element.getBoundingClientRect()
    return { x: rect.left + rect.width * relativeX, y: rect.top + rect.height * relativeY }
  })
  return () => {
    if (!hit.isConnected || rendered?.documentId() !== id) return
    const before = locate()
    return () => {
      const after = locate()
      container.scrollLeft += after.x - before.x
      container.scrollTop += after.y - before.y
    }
  }
}

const portsFor = (id: string): ViewPorts => ({
  source: source?.documentId() === id ? source.view : undefined,
  rendered: rendered?.documentId() === id ? rendered.view : undefined
})
export const captureDocumentView = async(
  file: Pick<IFileState, 'id' | 'markdown' | 'trimTrailingNewline' | 'tocCollapsedKeys' | 'viewState'>
): Promise<DocumentViewState> => {
  const { id, markdown, trimTrailingNewline, tocCollapsedKeys = [], viewState: previous } = file
  const ports = portsFor(id)
  const captured = await adapter.capture(markdown, {
    ...ports,
    collapsedOutlineKeys: tocCollapsedKeys,
    trimTrailingNewline
  })
  if (previous?.contentSha256 === captured.contentSha256) {
    if (!ports.source) {
      captured.sourceSelection = previous.sourceSelection
        ? JSON.parse(JSON.stringify(previous.sourceSelection))
        : null
      captured.sourceScrollTopPx = previous.sourceScrollTopPx
    } else {
      captured.muyaSelection = previous.muyaSelection
        ? JSON.parse(JSON.stringify(previous.muyaSelection))
        : null
      captured.renderedScrollTopPx = previous.renderedScrollTopPx
    }
  }
  return captured
}
export const isDocumentViewReady = (id: string, markdown: string, trimTrailingNewline = 2): boolean => {
  const ports = portsFor(id)
  const current = ports.source
    ? ports.source.editor.getValue()
    : rendered?.documentId() === id ? rendered.markdown() : null
  return current !== null &&
    adjustTrailingNewlines(current, trimTrailingNewline) === adjustTrailingNewlines(markdown, trimTrailingNewline)
}
export const restoreDocumentView = (
  id: string,
  markdown: string,
  state: DocumentViewState | null,
  isCurrent: () => boolean,
  preserveCaret = false
): Promise<string[]> => {
  const ports = portsFor(id)
  return adapter.restore(
    markdown,
    state,
    {
      ...ports,
      rendered: ports.source ? undefined : ports.rendered,
      isCurrent,
      preserveCaret
    }
  )
}
