/**
 * Rendering of note blocks for the reading mode.
 *
 * Rendered HTML is cached per block (keyed on theme + block kind + language + content),
 * so when a note changes only the blocks whose content actually changed are re-rendered.
 */
import MarkdownIt from "markdown-it"
import DOMPurify from "dompurify"
import { highlightCode } from "@lezer/highlight"
import { isolateHistory } from "@codemirror/commands"

import { getLanguage } from "../languages.js"
import { lightHighlightStyle } from "../theme/light.js"
import { darkHighlightStyle } from "../theme/dark.js"
import { parseImagesFromString } from "../image/image-parsing.js"
import { IMAGE_REGEX } from "@/src/common/constants.js"
import { heynoteEvent, CHECKBOX_TOGGLE } from "../annotation.js"

// Blocks explicitly set to one of these languages (or any auto-detected block) are
// rendered as markdown. Every other explicitly chosen language is shown as code.
const MARKDOWN_LANGUAGES = new Set(["markdown", "text"])

// Aliases for fenced code blocks inside markdown (```js etc.)
const FENCE_ALIASES = {
    js: "javascript", ts: "typescript", py: "python", sh: "shell", bash: "shell", zsh: "shell",
    yml: "yaml", go: "golang", rs: "rust", rb: "ruby", "c++": "cpp", c: "cpp", h: "cpp",
    cs: "csharp", kt: "kotlin", md: "markdown", ps1: "powershell", htm: "html", clj: "clojure",
}

const CACHE_MAX_ENTRIES = 1000
const cache = new Map()

// exposed for tests / debugging
export const renderStats = { renders: 0, cacheHits: 0 }
if (typeof window !== "undefined") {
    window.__heynoteReadingStats = renderStats
}

let currentTheme = "light"

export function isMarkdownBlock(block) {
    return block.language.auto || MARKDOWN_LANGUAGES.has(block.language.name)
}

function escapeHtml(str) {
    return str
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
}

function getHighlighter() {
    return currentTheme === "dark" ? darkHighlightStyle : lightHighlightStyle
}

function resolveLanguage(name) {
    if (!name) {
        return null
    }
    const token = name.toLowerCase()
    return getLanguage(token) || getLanguage(FENCE_ALIASES[token]) || null
}

/**
 * Syntax highlight code using the same Lezer parsers and highlight styles as the editor.
 * Returns an HTML string (without the surrounding <pre>).
 */
export function highlightToHtml(code, language) {
    const parser = language?.parser
    if (!parser) {
        return escapeHtml(code)
    }
    let html = ""
    try {
        const tree = parser.parse(code)
        highlightCode(
            code,
            tree,
            getHighlighter(),
            (text, classes) => {
                const escaped = escapeHtml(text)
                html += classes ? `<span class="${classes}">${escaped}</span>` : escaped
            },
            () => {
                html += "\n"
            },
        )
    } catch (err) {
        console.error("Failed to highlight code", err)
        return escapeHtml(code)
    }
    return html
}

/**
 * markdown-it plugin: turn "- [ ] task" / "- [x] task" list items into checkboxes.
 * Each checkbox gets a data-line attribute with the (0-based) line number within the block,
 * so that clicking it can toggle the right line in the document.
 */
function taskListPlugin(md) {
    md.core.ruler.after("inline", "heynote_task_lists", (state) => {
        const tokens = state.tokens
        for (let i = 2; i < tokens.length; i++) {
            const token = tokens[i]
            if (token.type !== "inline" || tokens[i - 1].type !== "paragraph_open" || tokens[i - 2].type !== "list_item_open") {
                continue
            }
            const match = /^\[([ xX])\](?:[ \t]+|$)/.exec(token.content)
            const first = token.children[0]
            if (!match || !first || first.type !== "text" || !first.content.startsWith(match[0].trimEnd())) {
                continue
            }
            first.content = first.content.slice(match[0].length).replace(/^[ \t]+/, "")
            const checked = match[1] !== " "
            const line = tokens[i - 2].map ? tokens[i - 2].map[0] : -1
            const checkbox = new state.Token("html_inline", "", 0)
            checkbox.content = `<input type="checkbox" class="task-checkbox" data-line="${line}"${checked ? " checked" : ""}>`
            token.children.unshift(checkbox)
            tokens[i - 2].attrJoin("class", "task-list-item")
        }
    })
}

const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: true,
    highlight(code, lang) {
        const language = resolveLanguage(lang)
        const label = lang ? `<span class="code-lang">${escapeHtml(lang)}</span>` : ""
        return `<pre class="code-block">${label}<code>${highlightToHtml(code, language)}</code></pre>`
    },
}).use(taskListPlugin)

const IMAGE_PLACEHOLDER = "HEYNOTEIMGPLACEHOLDER"

function imageHtml(image) {
    const src = String(image.file || "")
    if (/^\s*(javascript|vbscript):/i.test(src)) {
        return ""
    }
    const width = image.displayWidth || image.width
    const height = image.displayHeight || image.height
    const size = width && height ? ` width="${Number(width)}" height="${Number(height)}"` : ""
    return `<img class="note-image" src="${escapeHtml(src)}"${size} alt="">`
}

function renderMarkdown(content) {
    // Heynote images (<∞img;...∞>) are swapped for placeholders before rendering and
    // put back after sanitizing (their heynote-file:// URLs would otherwise be stripped)
    const images = parseImagesFromString(content)
    let i = 0
    const withPlaceholders = content.replace(IMAGE_REGEX, () => `${IMAGE_PLACEHOLDER}${i++}X`)

    const rendered = md.render(withPlaceholders)
    let html = DOMPurify.sanitize(rendered, {
        ADD_ATTR: ["target"],
    })
    html = html.replace(new RegExp(`${IMAGE_PLACEHOLDER}(\\d+)X`, "g"), (_, idx) => {
        const image = images[Number(idx)]
        return image ? imageHtml(image) : ""
    })
    return html
}

function renderCode(content, languageName) {
    const language = getLanguage(languageName)
    const label = `<span class="code-lang">${escapeHtml(language?.name || languageName)}</span>`
    return `<pre class="code-block">${label}<code>${highlightToHtml(content.replace(/\n$/, ""), language)}</code></pre>`
}

/**
 * Render a block's content to HTML (cached).
 * @param block a block from blockState
 * @param content the block's content string
 * @param theme "light" | "dark"
 * @returns {kind: "markdown"|"code", html: string}
 */
export function renderBlock(block, content, theme) {
    const kind = isMarkdownBlock(block) ? "markdown" : "code"
    // Markdown blocks may contain fenced code, so the theme is part of the key for both kinds
    const key = `${theme}\u0000${kind}\u0000${kind === "code" ? block.language.name : ""}\u0000${content}`
    const cached = cache.get(key)
    if (cached !== undefined) {
        // refresh LRU position
        cache.delete(key)
        cache.set(key, cached)
        renderStats.cacheHits++
        return { kind, html: cached }
    }

    currentTheme = theme
    const html = kind === "markdown" ? renderMarkdown(content) : renderCode(content, block.language.name)
    renderStats.renders++

    cache.set(key, html)
    if (cache.size > CACHE_MAX_ENTRIES) {
        cache.delete(cache.keys().next().value)
    }
    return { kind, html }
}

const CHECKBOX_LINE_REGEX = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/

/**
 * Returns the change needed to toggle the checkbox on the given document line, or null
 */
export function getToggleCheckboxChange(line) {
    const match = CHECKBOX_LINE_REGEX.exec(line.text)
    if (!match) {
        return null
    }
    const pos = line.from + match[1].length + 1
    return { from: pos, to: pos + 1, insert: match[2] === " " ? "x" : " " }
}

/**
 * Handle a click inside rendered block HTML (checkboxes and links).
 * @param view the EditorView of the note
 * @param contentFrom document position where the rendered block's content starts
 * @returns true if the click was handled
 */
export function handleRenderedClick(event, view, contentFrom) {
    const checkbox = event.target.closest?.("input.task-checkbox")
    if (checkbox) {
        event.preventDefault()
        toggleRenderedCheckbox(view, contentFrom, Number(checkbox.dataset.line))
        return true
    }
    const link = event.target.closest?.("a[href]")
    if (link) {
        event.preventDefault()
        const href = link.getAttribute("href")
        if (/^(https?:|mailto:)/i.test(href)) {
            window.open(href, "_blank")
        }
        return true
    }
    return false
}

function toggleRenderedCheckbox(view, contentFrom, lineOffset) {
    if (!view || !(lineOffset >= 0)) {
        return
    }
    const state = view.state
    const lineNumber = state.doc.lineAt(contentFrom).number + lineOffset
    if (lineNumber > state.doc.lines) {
        return
    }
    const change = getToggleCheckboxChange(state.doc.line(lineNumber))
    if (change) {
        view.dispatch({
            changes: change,
            userEvent: "input",
            // each checkbox toggle is its own undo step
            annotations: [heynoteEvent.of(CHECKBOX_TOGGLE), isolateHistory.of("full")],
        })
    }
}
