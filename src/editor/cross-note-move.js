import { StateField, StateEffect, EditorSelection, Transaction } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { undo, redo, isolateHistory, invertedEffects } from "@codemirror/commands"

import { blockState } from "./block/block.js"
import { getBlockDelimiter } from "./block/block-parsing.js"
import { heynoteEvent, DELETE_BLOCK, APPEND_BLOCK } from "./annotation.js"

/**
 * Moving blocks from one note to another, undoable from either note.
 *
 * Every editor has its own undo history, so the document changes of a move are *not* added
 * to the histories. Instead each of the two editors gets a "marker" history event (an effect
 * without changes). When undo/redo reaches a marker, the move is undone/redone in both notes
 * at once. The positions needed for that are tracked in the `moveAnchors` state field:
 *   `${id}:t`   the moved blocks at the end of the target note
 *   `${id}:s${i}` where the i:th moved block was (a point), or is again after an undo (a range)
 *   `${id}:ph`  the empty block inserted when every block of the source note was moved
 *
 * A move can only be undone while both editors are alive (see dropMovesForEditor).
 */

const BLOCK_START = "\n∞∞∞"

// marker in the undo history. applied=true: the move is in effect
const moveMarker = StateEffect.define()

// {set: {key: {from, to}}, removePrefix: string}
const setAnchors = StateEffect.define()

function mapRange(range, changes) {
    if (range.from === range.to) {
        const pos = changes.mapPos(range.from, 1)
        return { from: pos, to: pos }
    }
    const from = changes.mapPos(range.from, 1)
    let to = changes.mapPos(range.to, -1)
    if (changes.mapPos(range.to, 1) !== to) {
        // text inserted right at the end of the range belongs to it (e.g. typing at the end of
        // the block's content), unless it's a new block
        let inserted = ""
        changes.iterChanges((fromA, toA, fromB, toB, text) => {
            if (fromA <= range.to && toA >= range.to) {
                inserted = text.sliceString(0, BLOCK_START.length)
            }
        })
        if (!inserted.startsWith(BLOCK_START)) {
            to = changes.mapPos(range.to, 1)
        }
    }
    return { from, to: Math.max(from, to) }
}

const moveAnchors = StateField.define({
    create() {
        return new Map()
    },
    update(anchors, tr) {
        let next = anchors
        if (tr.docChanged && anchors.size > 0) {
            next = new Map()
            for (const [key, range] of anchors) {
                next.set(key, mapRange(range, tr.changes))
            }
        }
        for (const effect of tr.effects) {
            if (!effect.is(setAnchors)) {
                continue
            }
            if (next === anchors) {
                next = new Map(anchors)
            }
            const { set, removePrefix } = effect.value
            if (removePrefix) {
                for (const key of [...next.keys()]) {
                    if (key.startsWith(removePrefix)) {
                        next.delete(key)
                    }
                }
            }
            for (const [key, range] of Object.entries(set || {})) {
                next.set(key, range)
            }
        }
        return next
    },
})

function getAnchor(editor, key) {
    return editor.view.state.field(moveAnchors, false)?.get(key) || null
}

// ---- registry of moves (in memory)

let nextMoveId = 1
const moves = new Map()

// markers reached by undo/redo, waiting to be handled
let pendingMarkers = []

/**
 * Forget the moves involving an editor (called when the editor is destroyed)
 */
export function dropMovesForEditor(editor) {
    for (const [id, move] of moves) {
        if (move.source === editor || move.target === editor) {
            moves.delete(id)
        }
    }
}

function dispatchWithoutHistory(editor, spec, event) {
    editor.view.dispatch({
        ...spec,
        annotations: [heynoteEvent.of(event), Transaction.addToHistory.of(false)],
    })
}

function addMarker(editor, id) {
    editor.view.dispatch({
        effects: moveMarker.of({ id, applied: true }),
        annotations: [isolateHistory.of("full")],
    })
}

/**
 * Move the text of `ranges` (whole blocks of the source note) to the end of the target note
 */
function applyMove(move, ranges) {
    const { source, target, id } = move
    const state = source.view.state
    ranges = [...ranges].sort((a, b) => a.from - b.from)
    const texts = ranges.map(r => state.doc.sliceString(r.from, r.to))
    const removed = texts.reduce((sum, text) => sum + text.length, 0)

    // a note always needs at least one block
    const placeholder = removed >= state.doc.length
        ? getBlockDelimiter(source.defaultBlockToken, source.defaultBlockAutoDetect)
        : null
    const changes = state.changes([
        ...ranges.map(r => ({ from: r.from, to: r.to })),
        ...(placeholder ? [{ from: 0, insert: placeholder }] : []),
    ])

    const set = {}
    ranges.forEach((r, i) => {
        const pos = changes.mapPos(r.from, -1)
        set[`${id}:s${i}`] = { from: pos, to: pos }
    })
    if (placeholder) {
        set[`${id}:ph`] = { from: 0, to: placeholder.length }
    }

    // cursor: start of the first block after the moved ones, or the end of the one before
    let cursor
    if (placeholder) {
        cursor = placeholder.length
    } else {
        const blocks = state.field(blockState)
        const isMoved = (b) => ranges.some(r => b.range.from >= r.from && b.range.to <= r.to)
        const firstMoved = blocks.findIndex(isMoved)
        const next = blocks.find((b, i) => i > firstMoved && !isMoved(b))
        const prev = blocks.slice(0, Math.max(firstMoved, 0)).reverse().find(b => !isMoved(b))
        cursor = next ? changes.mapPos(next.content.from) : changes.mapPos(prev ? prev.content.to : 0)
    }

    dispatchWithoutHistory(source, {
        changes,
        selection: EditorSelection.cursor(cursor),
        effects: setAnchors.of({ set, removePrefix: `${id}:` }),
        scrollIntoView: true,
    }, DELETE_BLOCK)

    const targetLength = target.view.state.doc.length
    const text = texts.join("")
    dispatchWithoutHistory(target, {
        changes: { from: targetLength, insert: text },
        effects: setAnchors.of({ set: { [`${id}:t`]: { from: targetLength, to: targetLength + text.length } } }),
    }, APPEND_BLOCK)

    move.texts = texts
    move.placeholder = placeholder
    move.applied = true
}

/**
 * Move the blocks back from the target note to where they were in the source note
 */
function revertMove(move) {
    const { source, target, id } = move

    // take the (possibly edited) blocks out of the target note
    const t = getAnchor(target, `${id}:t`)
    let current = null
    if (t && t.to > t.from) {
        const tState = target.view.state
        current = tState.doc.sliceString(t.from, t.to)
        const everything = t.from === 0 && t.to === tState.doc.length
        dispatchWithoutHistory(target, {
            changes: {
                from: t.from,
                to: t.to,
                insert: everything ? getBlockDelimiter(target.defaultBlockToken, target.defaultBlockAutoDetect) : "",
            },
            effects: setAnchors.of({ removePrefix: `${id}:t` }),
        }, DELETE_BLOCK)
    }

    // put them back: each one where it was, or all together if they were edited in the target
    // note (or if the user deleted them there: then the original blocks are restored)
    const texts = current === null || current === move.texts.join("") ? move.texts : [current]
    const state = source.view.state
    const inserts = texts.map((text, i) => {
        const anchor = getAnchor(source, `${id}:s${i}`) || getAnchor(source, `${id}:s0`)
        return { pos: anchor ? anchor.from : state.doc.length, text, i }
    }).sort((a, b) => a.pos - b.pos || a.i - b.i)

    // remove the empty block that was added when all blocks were moved, if it's still empty
    const ph = getAnchor(source, `${id}:ph`)
    const removePlaceholder = !!(move.placeholder && ph && ph.to > ph.from &&
        state.doc.sliceString(ph.from, ph.to) === move.placeholder)

    const set = {}
    let offset = 0
    for (const insert of inserts) {
        const shift = removePlaceholder && insert.pos >= ph.to ? ph.to - ph.from : 0
        const from = insert.pos + offset - shift
        set[`${id}:s${insert.i}`] = { from, to: from + insert.text.length }
        offset += insert.text.length
    }
    const changes = state.changes([
        ...inserts.map(insert => ({ from: insert.pos, insert: insert.text })),
        ...(removePlaceholder ? [{ from: ph.from, to: ph.to }] : []),
    ])
    const first = set[`${id}:s${inserts[0].i}`]
    const firstText = inserts[0].text
    const cursor = first.from + firstText.indexOf("\n", 1) + 1

    dispatchWithoutHistory(source, {
        changes,
        selection: EditorSelection.cursor(Math.min(cursor, changes.newLength)),
        effects: [
            setAnchors.of({ removePrefix: `${id}:ph` }),
            setAnchors.of({ set, removePrefix: `${id}:s` }),
        ],
        scrollIntoView: true,
    }, DELETE_BLOCK)

    move.restoredCount = texts.length
    move.applied = false
}

/**
 * Move the given blocks of `source` to the end of `target`, as one undoable action (in
 * both notes). `positions` are positions inside the blocks to move.
 */
export async function moveBlocksToEditor(source, positions, target) {
    if (!source || !target || source === target) {
        return false
    }
    await Promise.all([source.contentLoadedPromise, target.contentLoadedPromise])
    const blocks = source.view.state.field(blockState)
    const picked = new Set()
    for (const pos of positions) {
        const block = blocks.find(b => b.content.from <= pos && pos <= b.content.to)
        if (block) {
            picked.add(block)
        }
    }
    if (picked.size === 0) {
        return false
    }
    const move = { id: nextMoveId++, source, target, applied: false }
    moves.set(move.id, move)
    applyMove(move, [...picked].map(b => b.range))
    addMarker(source, move.id)
    addMarker(target, move.id)
    return true
}

function handleMarker({ id, applied }) {
    const move = moves.get(id)
    if (!move || move.applied === applied) {
        // already in that state (undone/redone from the other note), or forgotten
        return false
    }
    if (applied) {
        const ranges = []
        for (let i = 0; i < (move.restoredCount || 0); i++) {
            const range = getAnchor(move.source, `${id}:s${i}`)
            if (range && range.to > range.from) {
                ranges.push(range)
            }
        }
        if (ranges.length === 0) {
            return false
        }
        applyMove(move, ranges)
    } else {
        revertMove(move)
    }
    return true
}

function flushPendingMarkers() {
    const markers = pendingMarkers
    pendingMarkers = []
    return markers.map(handleMarker)
}

function historyStep(view, command) {
    let ran = false
    // markers of moves that were already undone/redone from the other note are skipped
    for (let i = 0; i < 100; i++) {
        if (!command(view)) {
            break
        }
        ran = true
        const results = flushPendingMarkers()
        if (results.length === 0 || results.some(r => r)) {
            break
        }
    }
    return ran
}

export function undoWithMoves(view) {
    return historyStep(view, undo)
}

export function redoWithMoves(view) {
    return historyStep(view, redo)
}

export function crossNoteMoveExtension() {
    return [
        moveAnchors,
        invertedEffects.of(tr => tr.effects
            .filter(e => e.is(moveMarker))
            .map(e => moveMarker.of({ id: e.value.id, applied: !e.value.applied }))
        ),
        EditorView.updateListener.of((update) => {
            for (const tr of update.transactions) {
                if (!tr.isUserEvent("undo") && !tr.isUserEvent("redo")) {
                    continue
                }
                for (const effect of tr.effects) {
                    if (effect.is(moveMarker)) {
                        pendingMarkers.push(effect.value)
                        // undo/redo that didn't go through undoWithMoves/redoWithMoves
                        queueMicrotask(flushPendingMarkers)
                    }
                }
            }
        }),
    ]
}
