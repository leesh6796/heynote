import { test, expect } from "@playwright/test";
import { HeynotePage } from "./test-utils.js";
import { READING_MODE_ENABLED } from "@/src/common/constants.js";

// the whole-note reading mode is currently disabled (Mod-E toggles the block preview instead)
test.skip(!READING_MODE_ENABLED, "reading mode is disabled")

let heynotePage

test.beforeEach(async ({ page }) => {
    heynotePage = new HeynotePage(page)
    await heynotePage.goto()
});

const CONTENT = `
∞∞∞markdown
# Title
Some **bold** text and a [link](https://example.com)

- [ ] todo item
- [x] done item

\`\`\`python
def f(): return 1
\`\`\`
∞∞∞python
def hello():
    return "world"
∞∞∞text
plain *text* block
∞∞∞python-a
# Auto detected heading
∞∞∞text
<∞img;id=abc;file=https://example.com/image.png;w=40;h=20∞>
`

const toggle = (page) => page.locator("body").press(heynotePage.agnosticKey("Mod+e"))
const stats = (page) => page.evaluate(() => ({ ...window.__heynoteReadingStats }))

test("Mod+E toggles reading mode and renders blocks", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    const view = page.locator(".reading-view")
    await expect(view).toHaveCount(0)

    await toggle(page)
    await expect(view).toBeVisible()

    const blocks = view.locator(".reading-block")
    await expect(blocks).toHaveCount(5)
    // markdown block
    await expect(blocks.nth(0).locator("h1")).toHaveText("Title")
    await expect(blocks.nth(0).locator("strong")).toHaveText("bold")
    await expect(blocks.nth(0).locator("input.task-checkbox")).toHaveCount(2)
    await expect(blocks.nth(0).locator("pre.code-block span").first()).toBeVisible()
    // explicitly chosen language -> code
    await expect(blocks.nth(1)).toHaveClass(/code/)
    await expect(blocks.nth(1).locator("pre.code-block")).toContainText('return "world"')
    expect(await blocks.nth(1).locator("pre.code-block code span").count()).toBeGreaterThan(0)
    // text block -> markdown
    await expect(blocks.nth(2).locator("em")).toHaveText("text")
    // auto detected block -> markdown
    await expect(blocks.nth(3)).toHaveClass(/markdown/)
    await expect(blocks.nth(3).locator("h1")).toHaveText("Auto detected heading")
    // image
    await expect(blocks.nth(4).locator("img")).toHaveAttribute("src", "https://example.com/image.png")

    await toggle(page)
    await expect(view).toHaveCount(0)
})

test("clicking a checkbox toggles it in the note (and can be undone)", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await toggle(page)
    const boxes = page.locator(".reading-view input.task-checkbox")
    await expect(boxes.nth(0)).not.toBeChecked()
    await boxes.nth(0).click()
    await expect(boxes.nth(0)).toBeChecked()
    expect(await heynotePage.getContent()).toContain("- [x] todo item")

    await boxes.nth(1).click()
    await expect(boxes.nth(1)).not.toBeChecked()
    expect(await heynotePage.getContent()).toContain("- [ ] done item")

    await toggle(page)
    await expect(page.locator(".cm-editor.cm-focused")).toHaveCount(1)
    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect.poll(() => heynotePage.getContent()).toContain("- [x] done item")
    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect.poll(() => heynotePage.getContent()).toBe(CONTENT)
})

test("only changed blocks are re-rendered", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await toggle(page)
    await expect(page.locator(".reading-view .reading-block")).toHaveCount(5)
    const s1 = await stats(page)

    // toggling a checkbox changes only the first block
    await page.locator(".reading-view input.task-checkbox").nth(0).click()
    await expect(page.locator(".reading-view input.task-checkbox").nth(0)).toBeChecked()
    const s2 = await stats(page)
    expect(s2.renders - s1.renders).toBe(1)

    // leaving and re-entering reading mode renders nothing new
    await toggle(page)
    await toggle(page)
    await expect(page.locator(".reading-view .reading-block")).toHaveCount(5)
    const s3 = await stats(page)
    expect(s3.renders).toBe(s2.renders)
})

test("no rendering work happens in edit mode", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await toggle(page)
    await toggle(page)
    const s1 = await stats(page)
    await heynotePage.setCursorPosition((await heynotePage.getContent()).length)
    await page.locator("body").pressSequentially("typing in edit mode")
    await page.locator("body").press(heynotePage.agnosticKey("Mod+Enter"))
    await page.locator("body").pressSequentially("# more")
    const s2 = await stats(page)
    expect(s2).toEqual(s1)
})

test("reading mode stays on and follows the note when switching tabs", async ({ page }) => {
    await heynotePage.setContent("\n∞∞∞markdown\n# Scratch\n")
    await page.locator('.add-tab').click()
    await page.locator('.note-selector .new-note').click()
    await page.locator('.new-buffer input[placeholder="Name"]').fill("Other")
    await page.locator('.new-buffer button[type="submit"]').click()
    await page.waitForTimeout(200)
    await page.evaluate(() => window._heynote_editor.setContent("\n∞∞∞markdown\n# Other note\n"))

    await toggle(page)
    await expect(page.locator(".reading-view h1")).toHaveText("Other note")
    await page.locator(".tab-item").first().click()
    await expect(page.locator(".reading-view h1")).toHaveText("Scratch")
    await page.locator(".tab-item").nth(1).click()
    await expect(page.locator(".reading-view h1")).toHaveText("Other note")
})

test("the note can't be edited in reading mode", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await toggle(page)
    await page.locator(".reading-view").click()
    await page.keyboard.type("xyz")
    expect(await heynotePage.getContent()).toBe(CONTENT)
})

const LONG = Array.from({ length: 12 }, (_, i) =>
    `\n∞∞∞markdown\n# Block ${i}\n` + Array.from({ length: 30 }, (_, j) => `line ${j} of block ${i}`).join("\n")
).join("")

// block index + fraction (0..1) of the block at the top of the reading view
const readingAnchor = (page) => page.evaluate(() => {
    const root = document.querySelector(".reading-view")
    for (const el of root.querySelectorAll("[data-block]")) {
        if (el.offsetTop + el.offsetHeight > root.scrollTop) {
            return { index: Number(el.dataset.block), fraction: (root.scrollTop - el.offsetTop) / el.offsetHeight }
        }
    }
})

// text of the first line visible at the top of the editor
const editorTopLine = (page) => page.evaluate(() => {
    const view = window._heynote_editor.view
    const docOffset = view.documentTop - view.scrollDOM.getBoundingClientRect().top + view.scrollDOM.scrollTop
    const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop - docOffset + 1)
    return view.state.doc.lineAt(block.from).text
})

test("Mod+E keeps the scroll position (block + position within it) in both directions", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 600 })
    await heynotePage.setContent(LONG)

    // scroll the editor so that the middle of block 6 is at the top (re-applied until it sticks,
    // since setContent's own scroll-to-cursor may land after it)
    const scrollEditor = () => page.evaluate(() => {
        const view = window._heynote_editor.view
        const pos = view.state.doc.toString().indexOf("line 15 of block 6")
        const docOffset = view.documentTop - view.scrollDOM.getBoundingClientRect().top + view.scrollDOM.scrollTop
        view.scrollDOM.scrollTop = docOffset + view.lineBlockAt(pos).top
    })
    await expect.poll(async () => {
        await scrollEditor()
        await page.waitForTimeout(100)
        return editorTopLine(page)
    }).toMatch(/^line 1[3-7] of block 6$/)

    await page.locator("body").press(heynotePage.agnosticKey("Mod+e"))
    await expect(page.locator(".reading-view")).toBeVisible()
    const anchor = await readingAnchor(page)
    expect(anchor.index).toBe(6)
    expect(anchor.fraction).toBeGreaterThan(0.35)
    expect(anchor.fraction).toBeLessThan(0.65)

    // scroll the reading view to ~30% into block 9, then go back to the editor
    await page.evaluate(() => {
        const root = document.querySelector(".reading-view")
        const el = root.querySelector('[data-block="9"]')
        root.scrollTop = el.offsetTop + 0.3 * el.offsetHeight
    })
    await page.locator("body").press(heynotePage.agnosticKey("Mod+e"))
    await expect(page.locator(".reading-view")).toHaveCount(0)
    await page.waitForTimeout(100)
    const top = await editorTopLine(page)
    const m = /^line (\d+) of block (\d+)$/.exec(top)
    expect(m, `top line was "${top}"`).not.toBeNull()
    expect(Number(m[2])).toBe(9)
    expect(Number(m[1])).toBeGreaterThanOrEqual(5)
    expect(Number(m[1])).toBeLessThanOrEqual(13)
})

test("the last block can be scrolled up in reading mode", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 600 })
    await heynotePage.setContent(LONG)
    await page.locator("body").press(heynotePage.agnosticKey("Mod+e"))
    const room = await page.evaluate(() => {
        const root = document.querySelector(".reading-view")
        root.scrollTop = root.scrollHeight
        const blocks = root.querySelectorAll("[data-block]")
        const last = blocks[blocks.length - 1]
        // distance between the bottom of the last block and the bottom of the viewport
        return root.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom
    })
    expect(room).toBeGreaterThan(150)
})
