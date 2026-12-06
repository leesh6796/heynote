import { StateField, RangeSet } from "@codemirror/state"
import { EditorView, Decoration } from "@codemirror/view"

import { renderBlock } from "../reading/render.js"
import { previewedBlocks, getPreviewedBlocks } from "./state.js"
import { BlockPreviewWidget } from "./widget.js"

function getTheme(state) {
    return state.facet(EditorView.darkTheme) ? "dark" : "light"
}

function buildDecorations(state) {
    const blocks = getPreviewedBlocks(state)
    if (blocks.length === 0) {
        return Decoration.none
    }
    const theme = getTheme(state)
    const ranges = blocks.map(block => {
        const content = state.doc.sliceString(block.content.from, block.content.to)
        const { html } = renderBlock(block, content, theme)
        return Decoration.replace({
            widget: new BlockPreviewWidget(html),
            block: true,
        }).range(block.content.from, block.content.to)
    })
    return RangeSet.of(ranges)
}

/**
 * Decorations replacing the content of previewed blocks with rendered widgets.
 * (Block replacing decorations have to come from a state field, not a view plugin.)
 */
export const previewDecorations = StateField.define({
    create(state) {
        return buildDecorations(state)
    },

    update(decorations, tr) {
        const positions = tr.state.field(previewedBlocks)
        const positionsChanged = positions !== tr.startState.field(previewedBlocks)
        const themeChanged = getTheme(tr.state) !== getTheme(tr.startState)

        if (positions.length === 0) {
            return positionsChanged ? Decoration.none : decorations
        }
        if (positionsChanged || themeChanged) {
            return buildDecorations(tr.state)
        }
        if (!tr.docChanged) {
            return decorations
        }
        // only rebuild if the change touches a previewed block, otherwise just map the
        // existing decorations (no re-rendering, no widget re-creation)
        const touched = getPreviewedBlocks(tr.startState).some(
            block => tr.changes.touchesRange(block.range.from, block.range.to)
        )
        if (touched) {
            return buildDecorations(tr.state)
        }
        return decorations.map(tr.changes)
    },

    provide(field) {
        return [
            EditorView.decorations.from(field),
            // the cursor skips over previewed blocks
            EditorView.atomicRanges.of(view => view.state.field(field)),
        ]
    },
})
