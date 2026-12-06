import { EditorView, ViewPlugin } from "@codemirror/view"

import { previewedBlocks, getPreviewedBlocks } from "./state.js"

/**
 * When the cursor is on a previewed block, CodeMirror would draw a blinking caret as tall as
 * the whole rendered block. Instead we hide the caret and mark the block with a static
 * indicator (the "active" class on its widget).
 */

function getActivePreviewedBlock(state) {
    const blocks = getPreviewedBlocks(state)
    if (blocks.length === 0) {
        return null
    }
    const head = state.selection.main.head
    return blocks.find(block => head >= block.content.from && head <= block.content.to) || null
}

// class on the editor that hides the caret (see rendered-markdown.sass)
const hideCaretAttribute = EditorView.editorAttributes.compute(["selection", previewedBlocks], (state) => {
    return getActivePreviewedBlock(state) ? { class: "heynote-cursor-on-preview" } : {}
})

// toggles the "active" class on the widget of the block the cursor is on
const activeWidgetMarker = ViewPlugin.fromClass(class {
    constructor(view) {
        this.activeFrom = null
        this.sync(view)
    }

    update(update) {
        if (update.selectionSet || update.docChanged || update.viewportChanged ||
            update.startState.field(previewedBlocks) !== update.state.field(previewedBlocks)) {
            this.sync(update.view)
        }
    }

    sync(view) {
        const active = getActivePreviewedBlock(view.state)
        const activeFrom = active ? active.content.from : null
        // widgets may be (re)created during this update, so mark them after the DOM is updated
        view.requestMeasure({
            read: () => null,
            write: () => {
                for (const el of view.contentDOM.querySelectorAll(".heynote-block-preview")) {
                    el.classList.toggle("active", activeFrom !== null && view.posAtDOM(el) === activeFrom)
                }
            },
        })
        this.activeFrom = activeFrom
    }
})

export const previewCursor = [hideCaretAttribute, activeWidgetMarker]
