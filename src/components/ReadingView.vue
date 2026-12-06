<script>
    import { toRaw, nextTick } from "vue"
    import { mapState, mapStores } from "pinia"

    import { useHeynoteStore } from "@/src/stores/heynote-store"
    import { useSettingsStore } from "@/src/stores/settings-store"
    import { blockState } from "@/src/editor/block/block.js"
    import { renderBlock, handleRenderedClick } from "@/src/editor/reading/render.js"

    /**
     * Read-only rendered view of the current note (toggled with Mod-E).
     *
     * Performance notes:
     * - This component only exists while reading mode is on, so it adds no overhead in edit mode.
     * - Rendering is recomputed only when the document changes (readingDocVersion), the note
     *   changes, or the theme changes; cursor/selection changes never trigger anything.
     * - Each block's HTML comes from a content-keyed cache, so only changed blocks are rendered.
     * - v-for keys are stable per rendered content, so unchanged blocks keep their DOM nodes.
     */
    export default {
        computed: {
            ...mapState(useHeynoteStore, [
                "currentEditor",
                "readingDocVersion",
                "readingScrollRequest",
            ]),
            ...mapState(useSettingsStore, [
                "theme",
            ]),
            ...mapStores(useHeynoteStore),

            renderedBlocks() {
                // reactive dependencies: readingDocVersion, currentEditor, theme
                this.readingDocVersion
                const editor = toRaw(this.currentEditor)
                if (!editor?.view) {
                    return []
                }
                const state = editor.view.state
                const theme = this.theme
                const seen = new Map()
                const result = []
                state.field(blockState).forEach((block, index) => {
                    const content = state.doc.sliceString(block.content.from, block.content.to)
                    // empty blocks are kept (like in the editor) so block boundaries are preserved
                    const { kind, html } = content.trim()
                        ? renderBlock(block, content, theme)
                        : { kind: "empty", html: "" }
                    // stable key derived from the rendered output (+ occurrence count for duplicates)
                    const baseKey = `${kind}:${html.length}:${html.slice(0, 64)}`
                    const n = seen.get(baseKey) || 0
                    seen.set(baseKey, n + 1)
                    result.push({ index, kind, html, key: `${baseKey}#${n}` })
                })
                return result
            },
        },

        watch: {
            currentEditor() {
                nextTick(() => {
                    if (this.$refs.root) {
                        this.$refs.root.scrollTop = 0
                        this.$refs.root.focus({ preventScroll: true })
                    }
                })
            },

            readingScrollRequest(request) {
                if (request) {
                    this.scrollToPos(request.pos)
                }
            },
        },

        mounted() {
            this.$refs.root.focus({ preventScroll: true })
            // keep the block (and the position within it) that was at the top of the editor
            const anchor = this.getEditorScrollAnchor()
            if (anchor) {
                nextTick(() => this.applyReadingScrollAnchor(anchor))
            }
        },

        beforeUnmount() {
            // going back to edit mode: keep the block (and position within it) at the top of the reading view
            const anchor = this.getReadingScrollAnchor()
            if (anchor) {
                this.applyEditorScrollAnchor(anchor)
            }
        },

        methods: {
            // ---- scroll position syncing between editor and reading view.
            // An anchor is {index, fraction}: the block at the top of the viewport and how far
            // (0..1) into that block the top of the viewport is.

            getEditorBlockExtent(view, block) {
                const top = view.lineBlockAt(block.content.from).top
                const bottom = view.lineBlockAt(block.content.to).bottom
                return { top, height: Math.max(1, bottom - top) }
            },

            // offset of the editor's document top within its scroll container
            getEditorDocumentOffset(view) {
                return view.documentTop - view.scrollDOM.getBoundingClientRect().top + view.scrollDOM.scrollTop
            },

            getEditorScrollAnchor() {
                const view = toRaw(this.currentEditor)?.view
                if (!view) {
                    return null
                }
                const y = Math.max(0, view.scrollDOM.scrollTop - this.getEditorDocumentOffset(view))
                const pos = view.lineBlockAtHeight(y).from
                const blocks = view.state.field(blockState)
                const index = blocks.findIndex(b => b.range.from <= pos && pos <= b.range.to)
                if (index === -1) {
                    return null
                }
                const { top, height } = this.getEditorBlockExtent(view, blocks[index])
                return { index, fraction: Math.min(1, Math.max(0, (y - top) / height)) }
            },

            applyEditorScrollAnchor(anchor) {
                const view = toRaw(this.currentEditor)?.view
                if (!view) {
                    return
                }
                const apply = () => {
                    const block = view.state.field(blockState)[anchor.index]
                    if (!block) {
                        return
                    }
                    const { top, height } = this.getEditorBlockExtent(view, block)
                    view.scrollDOM.scrollTop = this.getEditorDocumentOffset(view) + top + anchor.fraction * height
                }
                apply()
                // line heights far from the previous viewport are estimates until CodeMirror has
                // measured them, so correct the position once more after the next layout
                requestAnimationFrame(() => requestAnimationFrame(apply))
            },

            getReadingScrollAnchor() {
                const root = this.$refs.root
                if (!root) {
                    return null
                }
                const scrollTop = root.scrollTop
                const els = root.querySelectorAll("[data-block]")
                for (const el of els) {
                    if (el.offsetTop + el.offsetHeight > scrollTop) {
                        const fraction = Math.min(1, Math.max(0, (scrollTop - el.offsetTop) / Math.max(1, el.offsetHeight)))
                        return { index: Number(el.dataset.block), fraction }
                    }
                }
                // scrolled into the space below the last block
                const last = els[els.length - 1]
                return last ? { index: Number(last.dataset.block), fraction: 1 } : null
            },

            applyReadingScrollAnchor(anchor) {
                const root = this.$refs.root
                const el = root?.querySelector(`[data-block="${anchor.index}"]`)
                if (el) {
                    root.scrollTop = el.offsetTop + anchor.fraction * el.offsetHeight
                }
            },

            getBlockIndexForPos(pos) {
                const view = toRaw(this.currentEditor)?.view
                if (!view) {
                    return -1
                }
                return view.state.field(blockState).findIndex(b => b.range.from <= pos && pos <= b.range.to)
            },

            scrollToPos(pos, behavior = "smooth") {
                const index = this.getBlockIndexForPos(pos)
                if (index === -1 || !this.$refs.root) {
                    return
                }
                // the block itself may be empty (not rendered): use the next rendered one
                const target = this.renderedBlocks.find(b => b.index >= index)
                if (!target) {
                    return
                }
                const el = this.$refs.root.querySelector(`[data-block="${target.index}"]`)
                el?.scrollIntoView({ block: "start", behavior })
            },

            onClick(event) {
                const view = toRaw(this.currentEditor)?.view
                const blockEl = event.target.closest?.("[data-block]")
                const block = blockEl && view?.state.field(blockState)[Number(blockEl.dataset.block)]
                if (block) {
                    handleRenderedClick(event, view, block.content.from)
                } else if (event.target.closest?.("a[href]")) {
                    event.preventDefault()
                }
            },
        },
    }
</script>

<template>
    <div class="reading-view" tabindex="-1" ref="root" @click="onClick">
        <article class="reading-content">
            <section
                v-for="block in renderedBlocks"
                :key="block.key"
                :class="['reading-block', 'rendered-markdown', block.kind, block.index % 2 === 0 ? 'block-even' : 'block-odd']"
                :data-block="block.index"
                v-html="block.html"
            ></section>
            <div v-if="renderedBlocks.length === 0" class="no-blocks">This note is empty</div>
            <!-- room to scroll the last block up (same background as the last block) -->
            <div
                v-else
                :class="['bottom-space', renderedBlocks[renderedBlocks.length - 1].index % 2 === 0 ? 'block-even' : 'block-odd']"
            ></div>
        </article>
    </div>
</template>

<style scoped lang="sass">
    .reading-view
        --reading-bg: #ffffff
        --reading-fg: #24292f
        --reading-muted: #6a737d
        --reading-border: #e3e3e3
        --reading-code-bg: rgba(0, 0, 0, 0.045)
        --reading-link: #1f7ad1
        // same block colors as the editor
        --block-even-bg: #ffffff
        --block-odd-bg: #f4f8f4
        --block-border: #dfdfdf
        +dark-mode
            --reading-bg: #252B37
            --reading-fg: #d8dee9
            --reading-muted: #8b949e
            --reading-border: #3a4252
            --reading-code-bg: rgba(0, 0, 0, 0.22)
            --reading-link: #6cb6ff
            --block-even-bg: #252B37
            --block-odd-bg: #213644
            --block-border: #1e222a

        height: 100%
        overflow-y: auto
        overflow-x: hidden
        background: var(--reading-bg)
        color: var(--reading-fg)
        box-sizing: border-box
        &:focus
            outline: none

    .reading-content
        font-family: var(--system-font)
        font-size: 15px
        line-height: 1.65
        word-wrap: break-word

    // each note block is its own box, like in the editor
    .reading-block
        padding: 10px 18px
        border-top: 1px solid var(--block-border)
        &:first-child
            border-top: none
        &.block-even
            background: var(--block-even-bg)
        &.block-odd
            background: var(--block-odd-bg)
        &.empty
            min-height: 1.65em

    .bottom-space
        height: max(80px, 40vh)
        &.block-even
            background: var(--block-even-bg)
        &.block-odd
            background: var(--block-odd-bg)

    .no-blocks
        color: var(--reading-muted)
        font-style: italic
        padding: 20px 18px

    // a code block (explicit language) is shown directly on the block background, like in the editor
    .reading-block.code
        :deep(pre.code-block)
            background: none
            border: none
            border-radius: 0
            padding: 0
            margin: 0
</style>
