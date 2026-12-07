import type { Muya } from '../../../muya';
import type { IDiagramState, TState } from '../../../state/types';
import type { IPreviewDiagramPayload } from '../../../ui/previewToolBar';
import { fromEvent } from 'rxjs';
import { CLASS_NAMES, PREVIEW_DOMPURIFY_CONFIG } from '../../../config';
import { sanitize } from '../../../utils';
import { finalizeRenderedDiagram, renderDiagram } from '../../../utils/diagram/render';
import logger from '../../../utils/logger';
import Parent from '../../base/parent';

const debug = logger('diagramPreview:');

class DiagramPreview extends Parent {
    private _code: string;
    private _type: string;
    private _rendered = false;
    private _cancelFinalize: (() => void) | null = null;
    private _visibilityObserver: IntersectionObserver | null = null;
    private _renderRevision = 0;
    static override blockName = 'diagram-preview';

    static create(muya: Muya, state: IDiagramState) {
        const diagramPreview = new DiagramPreview(muya, state);

        return diagramPreview;
    }

    override get path() {
        debug.warn('You can never call `get path` in diagramPreview');
        return [];
    }

    constructor(muya: Muya, { text, meta }: IDiagramState) {
        super(muya);
        this.tagName = 'div';
        this._code = text;
        this._type = meta.type;
        this.classList = ['mu-diagram-preview'];
        this.attributes = {
            spellcheck: 'false',
            contenteditable: 'false',
        };
        this.createDomNode();
        this._attachDOMEvents();
        this.update();
    }

    override getState(): TState {
        debug.warn('You can never call `getState` in diagramPreview');
        return {} as TState;
    }

    private _attachDOMEvents() {
        const clickObservable = fromEvent(this.domNode!, 'click');
        clickObservable.subscribe(this.clickHandler.bind(this));
    }

    clickHandler(event: Event) {
        event.preventDefault();
        event.stopPropagation();

        if (this.muya.isReadOnly) {
            if (this._rendered) {
                this.muya.eventCenter.emit('preview-diagram', {
                    type: this._type,
                    code: this._code,
                    preview: this.domNode!,
                    label: this.domNode!.getAttribute('aria-label'),
                } satisfies IPreviewDiagramPayload);
            }
            return;
        }

        if (this.parent == null)
            return;

        const cursorBlock = this.parent.firstContentInDescendant();
        cursorBlock?.setCursor(0, 0);
    }

    async update(code = this._code) {
        const { i18n } = this.muya;
        const revision = ++this._renderRevision;
        this._rendered = false;
        if (this._code !== code)
            this._code = code;

        // A previous render may still be waiting for its `<svg>`; it must not
        // describe whatever this one puts in its place.
        this._cancelFinalize?.();
        this._cancelFinalize = null;
        this._visibilityObserver?.disconnect();
        this._visibilityObserver = null;
        this.domNode!.removeAttribute('role');
        this.domNode!.removeAttribute('aria-label');

        if (code) {
            this.domNode!.innerHTML = i18n.t('Loading...');
            if (this.muya.options.lazyDiagramPreviews && typeof IntersectionObserver !== 'undefined') {
                const target = this.domNode!;
                const observer = new IntersectionObserver(([entry]) => {
                    if (target.isConnected && !entry?.isIntersecting)
                        return;
                    observer.disconnect();
                    if (this._visibilityObserver === observer)
                        this._visibilityObserver = null;
                    if (target.isConnected && revision === this._renderRevision)
                        void this._render(code, revision);
                }, { rootMargin: '600px 0px' });
                this._visibilityObserver = observer;
                observer.observe(target);
                return;
            }
            await this._render(code, revision);
        }
        else {
            this.domNode!.innerHTML = `<div class="${CLASS_NAMES.MU_EMPTY}">&lt; ${i18n.t(
                'Empty Diagram',
            )} &gt;</div>`;
        }
    }

    private async _render(code: string, revision: number) {
        const { i18n } = this.muya;
        const { mermaidTheme, vegaTheme, plantumlServer, sequenceTheme } = this.muya.options;
        const { _type: type } = this;

        try {
            await renderDiagram({
                target: this.domNode!,
                code,
                type,
                mermaidTheme,
                vegaTheme,
                plantumlServer,
                sequenceTheme,
            });
            if (revision !== this._renderRevision)
                return;
            this._rendered = true;
            this._cancelFinalize = finalizeRenderedDiagram(this.domNode!, i18n.t('Diagram'));
            if (this.muya.options.lazyDiagramPreviews && type === 'plantuml') {
                this.domNode!.querySelector('img')?.addEventListener('error', () => {
                    if (revision !== this._renderRevision)
                        return;
                    this._rendered = false;
                    this._cancelFinalize?.();
                    this.domNode!.textContent = '';
                    const fallback = document.createElement('pre');
                    fallback.textContent = code;
                    this.domNode!.append(fallback);
                }, { once: true });
            }
        }
        catch (error) {
            if (revision !== this._renderRevision)
                return;
            const detail
                = error instanceof Error ? error.message : String(error);
            debug.error(`render ${type} diagram failed: ${detail}`);
            this.domNode!.innerHTML = `<div class="mu-diagram-error">&lt; ${i18n.t(
                'Invalid Diagram Code',
            )} &gt;<div class="mu-diagram-error-detail">${sanitize(
                detail,
                PREVIEW_DOMPURIFY_CONFIG,
                true,
            )}</div></div>`;
            if (this.muya.options.lazyDiagramPreviews) {
                const fallback = document.createElement('pre');
                fallback.textContent = code;
                this.domNode!.append(fallback);
            }
        }
    }
}

export default DiagramPreview;
