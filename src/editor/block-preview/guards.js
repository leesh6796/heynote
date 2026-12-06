import { EditorState, Prec } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { foldEffect } from "@codemirror/language"

import { previewedBlocks, getPreviewedBlocks, setBlockPreview } from "./state.js"

// user edits that are not allowed inside a previewed block (it's read-only)
const BLOCKED_USER_EVENTS = ["input.type", "input.paste", "input.drop", "input.complete", "delete"]

/**
 * Whether the selection is on a previewed block. The cursor can sit on a previewed block's
 * edge, where the browser can't actually put the caret (the content is a widget), so typed
 * text would otherwise land in the neighbouring block.
 */
function selectionOnPreview(state) {
    const blocks = getPreviewedBlocks(state)
    if (blocks.length === 0) {
        return false
    }
    return state.selection.ranges.some(range => blocks.some(block =>
        range.head >= block.content.from && range.head <= block.content.to
    ))
}

/**
 * Previewed blocks are read-only: typing/pasting/deleting into them (e.g. with the cursor
 * on the block's edge) is ignored. Programmatic changes (checkbox toggles from the widget,
 * block delete/move, search & replace, undo/redo, ...) are allowed.
 */
const preventEditingPreviewedBlocks = EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.startState.field(previewedBlocks).length === 0) {
        return tr
    }
    if (!BLOCKED_USER_EVENTS.some(event => tr.isUserEvent(event))) {
        return tr
    }
    const touchesPreview = getPreviewedBlocks(tr.startState).some(
        block => tr.changes.touchesRange(block.content.from, block.content.to)
    )
    return touchesPreview || selectionOnPreview(tr.startState) ? {} : tr
})

/**
 * Swallow plain typing keys while the cursor is on a previewed block, so the browser doesn't
 * insert the text into the DOM next to the widget (the transaction filter above would reject
 * it anyway, this just avoids the DOM round trip). IME composition is handled by the filter.
 */
const swallowKeysOnPreview = Prec.highest(EditorView.domEventHandlers({
    keydown(event, view) {
        if (event.metaKey || event.ctrlKey || event.altKey || !selectionOnPreview(view.state)) {
            return false
        }
        if (event.key.length === 1 || event.key === "Enter" || event.key === "Backspace" || event.key === "Delete" || event.key === "Tab") {
            event.preventDefault()
            return true
        }
        return false
    },
    paste(event, view) {
        if (selectionOnPreview(view.state)) {
            event.preventDefault()
            return true
        }
        return false
    },
}))

/**
 * Turn off the preview of a block when:
 * - a selection ends up strictly inside it (e.g. a search match), so that it can be seen
 * - the block gets folded (folding and previewing the same block would conflict)
 */
const autoExitPreview = EditorState.transactionExtender.of((tr) => {
    const blocks = getPreviewedBlocks(tr.state)
    if (blocks.length === 0) {
        return null
    }
    // blocks explicitly turned on in this transaction are left alone
    const turnedOn = new Set(
        tr.effects.filter(e => e.is(setBlockPreview) && e.value.on).map(e => e.value.pos)
    )
    const folds = tr.effects.filter(e => e.is(foldEffect)).map(e => e.value)
    const effects = []
    for (const block of blocks) {
        if (turnedOn.has(block.content.from)) {
            continue
        }
        const { from, to } = block.content
        const selectionInside = tr.selection && tr.selection.ranges.some(range =>
            (range.head > from && range.head < to) || (range.anchor > from && range.anchor < to)
        )
        const folded = folds.some(fold => fold.from <= to && fold.to >= from)
        if (selectionInside || folded) {
            effects.push(setBlockPreview.of({ pos: from, on: false }))
        }
    }
    return effects.length > 0 ? { effects } : null
})

export const previewGuards = [preventEditingPreviewedBlocks, swallowKeysOnPreview, autoExitPreview]
