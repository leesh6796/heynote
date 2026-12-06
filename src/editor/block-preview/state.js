import { StateField, StateEffect } from "@codemirror/state"

import { blockState } from "../block/block.js"
import { isMarkdownBlock } from "../reading/render.js"

/**
 * Turn the preview of a block on or off.
 * `pos` is the block's content start (block.content.from) in the document *after* the
 * transaction's changes.
 */
export const setBlockPreview = StateEffect.define({
    map: (value, mapping) => ({ ...value, pos: mapping.mapPos(value.pos, -1) }),
})

/**
 * Whether a block can be previewed: markdown, text and auto detected blocks with content
 */
export function canPreviewBlock(block) {
    return isMarkdownBlock(block) && block.content.to > block.content.from
}

/**
 * The previewed blocks of a note, as a sorted array of block content start positions.
 * Kept in memory only (resets when the note is reopened / the app restarts).
 */
export const previewedBlocks = StateField.define({
    create() {
        return []
    },

    update(positions, tr) {
        const effects = tr.effects.filter(e => e.is(setBlockPreview))
        if (positions.length === 0 && effects.length === 0) {
            return positions
        }

        // fast path: edits that don't touch any previewed block only shift the positions
        if (effects.length === 0 && tr.docChanged) {
            const startBlocks = new Map(tr.startState.field(blockState).map(b => [b.content.from, b]))
            const touched = positions.some(pos => {
                const block = startBlocks.get(pos)
                return !block || tr.changes.touchesRange(block.range.from, block.range.to)
            })
            if (!touched) {
                const mapped = positions.map(pos => tr.changes.mapPos(pos, -1))
                return mapped.every((pos, i) => pos === positions[i]) ? positions : mapped
            }
        }

        let next = positions
        if (tr.docChanged && next.length > 0) {
            // assoc -1: text inserted at the very start of a block's content stays in that block
            next = next.map(pos => tr.changes.mapPos(pos, -1))
        }
        if (effects.length > 0) {
            const set = new Set(next)
            for (const effect of effects) {
                if (effect.value.on) {
                    set.add(effect.value.pos)
                } else {
                    set.delete(effect.value.pos)
                }
            }
            next = [...set]
        }
        if (next === positions) {
            return positions
        }

        // drop positions that no longer are the start of a previewable block
        // (block deleted, merged, language changed to code, emptied, ...)
        const blocksByStart = new Map(tr.state.field(blockState).map(b => [b.content.from, b]))
        next = [...new Set(next)]
            .filter(pos => {
                const block = blocksByStart.get(pos)
                return block && canPreviewBlock(block)
            })
            .sort((a, b) => a - b)

        // keep the previous array (identity) if nothing changed, so dependents can skip work
        if (next.length === positions.length && next.every((pos, i) => pos === positions[i])) {
            return positions
        }
        return next
    },
})

/**
 * Returns the previewed blocks (block objects) for a state
 */
export function getPreviewedBlocks(state) {
    const positions = state.field(previewedBlocks, false)
    if (!positions || positions.length === 0) {
        return []
    }
    const set = new Set(positions)
    return state.field(blockState).filter(b => set.has(b.content.from))
}
