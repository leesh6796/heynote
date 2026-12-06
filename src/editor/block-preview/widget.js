import { WidgetType } from "@codemirror/view"
import { EditorSelection } from "@codemirror/state"

import { handleRenderedClick } from "../reading/render.js"
import { setBlockPreview } from "./state.js"

// Measured heights of rendered blocks, keyed by their HTML. Used as the widget's estimated
// height so that CodeMirror's height map (scrolling in long notes) stays accurate.
const HEIGHT_CACHE_MAX_ENTRIES = 500
const heightCache = new Map()

function rememberHeight(html, height) {
    if (!height) {
        return
    }
    heightCache.delete(html)
    heightCache.set(html, height)
    if (heightCache.size > HEIGHT_CACHE_MAX_ENTRIES) {
        heightCache.delete(heightCache.keys().next().value)
    }
}

/**
 * Block widget that replaces a block's content with its rendered HTML
 */
export class BlockPreviewWidget extends WidgetType {
    constructor(html) {
        super()
        this.html = html
    }

    eq(other) {
        return other.html === this.html
    }

    get estimatedHeight() {
        return heightCache.get(this.html) ?? -1
    }

    toDOM(view) {
        const dom = document.createElement("div")
        dom.className = "heynote-block-preview rendered-markdown"
        dom.innerHTML = this.html
        dom.addEventListener("mousedown", (event) => {
            // keep focus and selection in the editor (clicks on checkboxes/links still fire)
            event.preventDefault()
        })
        dom.addEventListener("click", (event) => {
            // the widget sits at the start of the block's content
            const pos = view.posAtDOM(dom)
            if (!handleRenderedClick(event, view, pos)) {
                // clicking the rendered block puts the cursor on it (so Mod-E can turn the
                // preview off), but keeps it previewed
                view.dispatch({ selection: EditorSelection.cursor(pos) })
            }
            view.focus()
        })
        dom.addEventListener("dblclick", (event) => {
            if (event.target.closest?.("input, a")) {
                return
            }
            // double click: back to editing this block
            const pos = view.posAtDOM(dom)
            view.dispatch({
                effects: setBlockPreview.of({ pos, on: false }),
                selection: EditorSelection.cursor(pos),
            })
            view.focus()
        })
        this.measure(view, dom)
        return dom
    }

    updateDOM(dom, view) {
        // reuse the existing element (and its event listeners) for new content
        dom.innerHTML = this.html
        this.measure(view, dom)
        return true
    }

    measure(view, dom) {
        const html = this.html
        view.requestMeasure({
            read: () => dom.isConnected ? dom.getBoundingClientRect().height : 0,
            write: (height) => rememberHeight(html, height),
        })
    }

    ignoreEvent() {
        // all events inside the rendered block are handled by the widget itself
        return true
    }
}
