<script>
    import { nextTick } from "vue"
    import { mapState, mapStores } from "pinia"

    import { TITLE_BAR_BG_LIGHT, TITLE_BAR_BG_DARK, TITLE_BAR_BG_LIGHT_BLURRED, TITLE_BAR_BG_DARK_BLURRED } from "@/src/common/constants"
    import { useHeynoteStore } from "@/src/stores/heynote-store"
    import { useSettingsStore } from "@/src/stores/settings-store"

    import MainMenuButton from "./tabs/MainMenuButton.vue"

    export default {
        components: {
            MainMenuButton,
        },

        data() {
            return {
                isResizing: false,
                dragIndex: null,
                dropIndex: null,
                resizeStartX: 0,
                resizeStartWidth: 0,
            }
        },

        mounted() {
            this.$refs.resizer.addEventListener("mousedown", this.onResizerMouseDown)
        },

        beforeUnmount() {
            this.$refs.resizer?.removeEventListener("mousedown", this.onResizerMouseDown)
            window.removeEventListener("mousemove", this.onWindowMouseMove)
            window.removeEventListener("mouseup", this.onWindowMouseUp)
        },

        computed: {
            ...mapState(useHeynoteStore, [
                "isFocused",
                "showLeftPanel",
                "currentEditor",
                "outline",
                "outlineActiveIndex",
                "outlineSelection",
            ]),
            ...mapState(useSettingsStore, [
                "theme",
            ]),
            ...mapStores(useHeynoteStore, useSettingsStore),

            style() {
                let backgroundColor
                if (this.theme === "dark") {
                    backgroundColor = this.isFocused ? TITLE_BAR_BG_DARK : TITLE_BAR_BG_DARK_BLURRED
                } else {
                    backgroundColor = this.isFocused ? TITLE_BAR_BG_LIGHT : TITLE_BAR_BG_LIGHT_BLURRED
                }
                return { backgroundColor }
            },
        },

        watch: {
            // recompute the outline when switching buffers
            currentEditor: {
                immediate: true,
                handler() {
                    nextTick(() => this.heynoteStore.refreshOutline())
                },
            },

            outlineActiveIndex(index) {
                nextTick(() => {
                    this.$refs.items?.[index]?.scrollIntoView({ block: "nearest" })
                })
            },
        },

        methods: {
            onResizerMouseDown(event) {
                if (event.button !== 0) {
                    return
                }
                event.preventDefault()
                this.isResizing = true
                this.resizeStartX = event.clientX
                this.resizeStartWidth = this.$el.getBoundingClientRect().width
                window.addEventListener("mousemove", this.onWindowMouseMove)
                window.addEventListener("mouseup", this.onWindowMouseUp)
            },

            onWindowMouseMove(event) {
                if (!this.isResizing) {
                    return
                }
                const width = this.resizeStartWidth + (event.clientX - this.resizeStartX)
                const minWidth = 120
                // leave at least 200px for the editor
                const leftPanelWidth = this.showLeftPanel ? this.heynoteStore.leftPanelWidth : 0
                const maxWidth = Math.max(minWidth, Math.min(800, window.innerWidth - leftPanelWidth - 200))
                this.heynoteStore.outlinePanelWidth = Math.max(minWidth, Math.min(width, maxWidth))
            },

            onWindowMouseUp() {
                if (!this.isResizing) {
                    return
                }
                this.isResizing = false
                window.removeEventListener("mousemove", this.onWindowMouseMove)
                window.removeEventListener("mouseup", this.onWindowMouseUp)
                const width = Math.round(this.heynoteStore.outlinePanelWidth)
                this.heynoteStore.outlinePanelWidth = width
                if (this.settingsStore.settings.outlinePanelWidth !== width) {
                    this.settingsStore.updateSettings({
                        outlinePanelWidth: width,
                    })
                }
            },

            onItemClick(item, index, event) {
                const store = this.heynoteStore
                const isMod = window.heynote.platform.isMac ? event.metaKey : event.ctrlKey
                if (event.shiftKey) {
                    // select a continuous range from the anchor
                    const anchor = store.outlineSelectionAnchor ?? index
                    const [from, to] = anchor <= index ? [anchor, index] : [index, anchor]
                    store.outlineSelection = Array.from({length: to - from + 1}, (_, i) => from + i)
                    store.outlineSelectionAnchor = anchor
                    return
                }
                if (isMod) {
                    // toggle a single item
                    store.outlineSelection = store.outlineSelection.includes(index)
                        ? store.outlineSelection.filter(i => i !== index)
                        : [...store.outlineSelection, index]
                    store.outlineSelectionAnchor = index
                    return
                }
                store.selectOutlineItem(index)
            },

            // ---- drag & drop: reordering (moves the item's block in the note), or dropping on
            // a note in the note tree (moves the block(s) to the end of that note)
            onDragStart(index, event) {
                this.dragIndex = index
                event.dataTransfer.effectAllowed = "move"
                // required for Firefox to start the drag
                event.dataTransfer.setData("text/plain", String(index))
                // dragging a selected item drags the whole selection (to another note)
                const store = this.heynoteStore
                const indexes = store.outlineSelection.includes(index) ? store.outlineSelection : [index]
                store.draggingOutlineBlocks = indexes
                    .map(i => this.outline[i]?.pos)
                    .filter(pos => pos !== undefined)
            },

            onListDragLeave(event) {
                // hide the drop indicator when dragging out of the list (e.g. to the note tree)
                if (!event.currentTarget.contains(event.relatedTarget)) {
                    this.dropIndex = null
                }
            },

            onDragOver(index, event) {
                if (this.dragIndex === null) {
                    return
                }
                event.preventDefault()
                event.dataTransfer.dropEffect = "move"
                const rect = event.currentTarget.getBoundingClientRect()
                // drop before this item if in its upper half, otherwise after it
                this.dropIndex = event.clientY < rect.top + rect.height / 2 ? index : index + 1
            },

            onDrop(event) {
                event.preventDefault()
                const from = this.dragIndex
                const to = this.dropIndex
                this.onDragEnd()
                if (from !== null && to !== null) {
                    this.heynoteStore.moveOutlineItem(from, to)
                }
            },

            onDragEnd() {
                this.dragIndex = null
                this.dropIndex = null
                this.heynoteStore.draggingOutlineBlocks = null
            },

            onItemContextMenu(index) {
                const store = this.heynoteStore
                if (!store.outlineSelection.includes(index)) {
                    store.outlineSelection = [index]
                    store.outlineSelectionAnchor = index
                }
                window.heynote.mainProcess.invoke("showOutlineContextMenu", store.outlineSelection.length)
            },

            onKeyDown(event) {
                if (event.key === "Delete" || event.key === "Backspace") {
                    event.preventDefault()
                    this.heynoteStore.deleteOutlineSelection()
                } else if (event.key === "Escape") {
                    this.heynoteStore.clearOutlineSelection()
                    this.heynoteStore.focusEditor()
                }
            },
        },
    }
</script>

<template>
    <aside :class="{'outline-panel': true, 'with-left-panel': showLeftPanel}" :style="style">
        <div class="top-bar">
            <MainMenuButton v-if="!showLeftPanel" />
            <span class="title">Outline</span>
        </div>
        <div class="outline-content" tabindex="-1" @keydown="onKeyDown" @dragleave="onListDragLeave">
            <div
                v-for="(item, index) in outline"
                :key="item.pos + ':' + item.text"
                ref="items"
                :class="{
                    item: true,
                    active: index === outlineActiveIndex,
                    selected: outlineSelection.includes(index),
                    dragging: index === dragIndex,
                    'drop-before': dropIndex === index && dragIndex !== null,
                    'drop-after': dropIndex === index + 1 && index === outline.length - 1 && dragIndex !== null,
                }"
                :title="item.text"
                draggable="true"
                @dragstart="onDragStart(index, $event)"
                @dragover="onDragOver(index, $event)"
                @drop="onDrop"
                @dragend="onDragEnd"
                @click="onItemClick(item, index, $event)"
                @contextmenu.prevent="onItemContextMenu(index)"
            >{{ item.text }}</div>
            <div v-if="outline.length === 0" class="empty">No # headings</div>
        </div>
        <div
            :class="{resizer: true, resizing: isResizing}"
            ref="resizer"
        ></div>
    </aside>
</template>

<style scoped lang="sass">
    .outline-panel
        --resizer-color: #2482ce
        +dark-mode
            --resizer-color: #0060c7

        position: relative
        width: var(--outline-panel-width)
        flex-shrink: 0
        height: 100%
        min-height: 0
        display: flex
        flex-direction: column
        box-sizing: border-box
        &.with-left-panel
            border-left: 1px solid var(--tab-bar-border-bottom-color)

        .top-bar
            height: var(--tab-bar-height)
            flex-shrink: 0
            app-region: drag
            display: flex
            align-items: center
            .title
                padding: 0 12px
            font-size: 11px
            font-weight: 600
            text-transform: uppercase
            letter-spacing: 0.04em
            user-select: none
            color: rgba(0,0,0, 0.45)
            +dark-mode
                color: rgba(255,255,255, 0.45)

        .outline-content
            flex-grow: 1
            min-height: 0
            overflow-y: auto
            overflow-x: hidden
            padding: 4px 0
            &:focus
                outline: none

        .item
            user-select: none
            font-size: 13px
            line-height: 20px
            padding: 2px 12px
            white-space: nowrap
            overflow: hidden
            text-overflow: ellipsis
            cursor: pointer
            color: rgba(0,0,0, 0.6)
            +dark-mode
                color: rgba(255,255,255, 0.6)
            &:hover
                background-color: rgba(0,0,0, 0.06)
                +dark-mode
                    background-color: rgba(255,255,255, 0.08)
            &.active
                background-color: #d4ded9
                +dark-mode
                    background-color: #244233
            &.dragging
                opacity: 0.4
            &.drop-before
                box-shadow: inset 0 2px 0 0 #2482ce
            &.drop-after
                box-shadow: inset 0 -2px 0 0 #2482ce
            &.selected
                background-color: #c3d7ee
                color: rgba(0,0,0, 0.85)
                +dark-mode
                    background-color: #1f3f63
                    color: rgba(255,255,255, 0.9)

        .empty
            padding: 6px 12px
            font-size: 12px
            font-style: italic
            color: rgba(0,0,0, 0.35)
            +dark-mode
                color: rgba(255,255,255, 0.35)

        .resizer
            position: absolute
            top: 0
            right: 0
            bottom: 0
            width: 4px
            background-color: transparent
            transition: background-color 200ms ease
            cursor: col-resize
            &:hover
                background-color: var(--resizer-color)
                transition-delay: 300ms
            &.resizing
                background-color: var(--resizer-color)
</style>
