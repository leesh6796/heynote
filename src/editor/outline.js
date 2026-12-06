import { ViewPlugin } from "@codemirror/view"
import { toRaw } from "vue"

import { useHeynoteStore } from "../stores/heynote-store.js"
import { blockState } from "./block/block.js"

// Level-1 heading ("# Title"), optionally with closing hashes ("# Title #")
const HEADING_REGEX = /^ {0,3}#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/

/**
 * Build the outline from the blocks in the document. A block shows up in the outline
 * if its first line is a level-1 heading ("# Title"), regardless of the block's language.
 * Returns [{text, pos}] where pos is the document position of the heading line.
 */
export function getOutline(state) {
    const outline = []
    for (const block of state.field(blockState)) {
        const line = state.doc.lineAt(block.content.from)
        const match = HEADING_REGEX.exec(line.text)
        if (match) {
            outline.push({ text: match[1], pos: line.from })
        }
    }
    return outline
}

/**
 * Index of the heading the cursor is currently "under" (last heading before the cursor), or -1
 */
export function getActiveOutlineIndex(outline, pos) {
    let index = -1
    for (let i = 0; i < outline.length; i++) {
        if (outline[i].pos <= pos) {
            index = i
        } else {
            break
        }
    }
    return index
}

/**
 * Keeps the outline in the store up to date for the editor that is currently shown
 */
export const outlineExtension = (editor) => {
    const heynoteStore = useHeynoteStore()
    const isCurrent = () => toRaw(heynoteStore.currentEditor) === editor

    return ViewPlugin.fromClass(class {
        update(update) {
            if (!isCurrent()) {
                return
            }
            const blocksChanged = update.startState.field(blockState) !== update.state.field(blockState)
            if (update.docChanged || blocksChanged) {
                heynoteStore.refreshOutline()
                if (heynoteStore.readingMode) {
                    heynoteStore.readingDocVersion++
                }
            } else if (update.selectionSet) {
                heynoteStore.outlineActiveIndex = getActiveOutlineIndex(
                    heynoteStore.outline,
                    update.state.selection.main.head,
                )
            }
        }
    })
}
