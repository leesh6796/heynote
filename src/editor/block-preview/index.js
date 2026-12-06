/**
 * Block preview: render individual markdown/text/auto-detected blocks in place (Mod-E).
 *
 * - state.js        which blocks are previewed (in memory, follows document changes)
 * - decorations.js  replaces previewed blocks' content with rendered widgets (+ atomic ranges)
 * - widget.js       the rendered block widget (checkbox/link handling, height caching)
 * - guards.js       read-only previewed blocks, auto exit on inner selection or folding
 * - cursor.js       hides the (block-tall, blinking) caret on a previewed block, marks it instead
 * - commands.js     toggleBlockPreview command
 *
 * Rendering and its cache live in ../reading/render.js (shared with the reading view).
 */
import { previewedBlocks } from "./state.js"
import { previewDecorations } from "./decorations.js"
import { previewGuards } from "./guards.js"
import { previewCursor } from "./cursor.js"

export { toggleBlockPreview } from "./commands.js"
export { previewedBlocks, setBlockPreview, getPreviewedBlocks } from "./state.js"

export function blockPreviewExtension() {
    return [
        previewedBlocks,
        previewDecorations,
        previewGuards,
        previewCursor,
    ]
}
