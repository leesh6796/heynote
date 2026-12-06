import { EditorSelection } from "@codemirror/state"
import { foldedRanges, unfoldEffect } from "@codemirror/language"

import { getNoteBlocksFromRangeSet } from "../block/block.js"
import { previewedBlocks, setBlockPreview, canPreviewBlock } from "./state.js"

/**
 * Toggle the preview of the block(s) under the selection.
 * If every selected (previewable) block is previewed, all of them are turned off, otherwise
 * all of them are turned on.
 */
export const toggleBlockPreview = (editor) => (view) => {
    const state = view.state
    const blocks = getNoteBlocksFromRangeSet(state, state.selection.ranges).filter(canPreviewBlock)
    if (blocks.length === 0) {
        // nothing to preview (e.g. a code block), but still consume the key
        return true
    }
    const previewed = new Set(state.field(previewedBlocks))
    const turnOn = !blocks.every(block => previewed.has(block.content.from))

    const effects = blocks.map(block => setBlockPreview.of({ pos: block.content.from, on: turnOn }))
    let selection
    if (turnOn) {
        // unfold folded ranges in the blocks (folding and previewing would conflict)
        foldedRanges(state).between(0, state.doc.length, (from, to) => {
            if (blocks.some(block => from <= block.content.to && to >= block.content.from)) {
                effects.push(unfoldEffect.of({ from, to }))
            }
        })
        // the content is replaced by a widget: move selection ends that are inside the blocks
        // to the block's start, so they don't end up hidden inside the widget
        const clamp = (pos) => {
            const block = blocks.find(b => pos > b.content.from && pos < b.content.to)
            return block ? block.content.from : pos
        }
        selection = EditorSelection.create(state.selection.ranges.map(range =>
            EditorSelection.range(clamp(range.anchor), clamp(range.head))
        ), state.selection.mainIndex)
    }
    view.dispatch({ effects, selection, scrollIntoView: true })
    return true
}
