import { test, expect } from "@playwright/test";
import { HeynotePage } from "./test-utils.js";
import { BLOCK_PREVIEW_ENABLED } from "@/src/common/constants.js";

// the block preview is currently disabled
test.skip(!BLOCK_PREVIEW_ENABLED, "block preview is disabled")

let heynotePage

test.beforeEach(async ({ page }) => {
    heynotePage = new HeynotePage(page)
    await heynotePage.goto()
});

const CONTENT = `
∞∞∞markdown
# Notes
Some **bold** text

- [ ] todo
- [x] done
∞∞∞python
print("code")
∞∞∞text-a
# Auto block
plain
∞∞∞text
last block`

const md = (s) => s // readability
const blockStart = (n) => {
    // content start of the n-th block in CONTENT
    let pos = -1
    for (let i = 0; i <= n; i++) {
        pos = CONTENT.indexOf("∞∞∞", pos + 1)
    }
    return CONTENT.indexOf("\n", pos) + 1
}
const preview = (page) => page.locator(".cm-editor .heynote-block-preview")
const togglePreview = (page) => page.locator("body").press(heynotePage.agnosticKey("Mod+e"))
const stats = (page) => page.evaluate(() => ({ ...window.__heynoteReadingStats }))
const previewed = (page) => page.evaluate(() => window._heynote_editor.view.state.field(window._heynote_editor.view.state.config ? undefined : undefined, false))

test("Mod+E toggles the preview of the current block only", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(0) + 3)
    await togglePreview(page)
    await expect(preview(page)).toHaveCount(1)
    await expect(preview(page).locator("h1")).toHaveText("Notes")
    await expect(preview(page).locator("strong")).toHaveText("bold")
    // the other blocks are still normal editor lines
    await expect(page.locator(".cm-line", { hasText: 'print("code")' })).toHaveCount(1)
    await expect(page.locator(".cm-line", { hasText: "# Notes" })).toHaveCount(0)

    await togglePreview(page)
    await expect(preview(page)).toHaveCount(0)
    await expect(page.locator(".cm-line", { hasText: "# Notes" })).toHaveCount(1)
    expect(await heynotePage.getContent()).toBe(CONTENT)
})

test("code blocks can't be previewed, auto detected blocks can", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(1) + 2)
    await togglePreview(page)
    await expect(preview(page)).toHaveCount(0)

    await heynotePage.setCursorPosition(blockStart(2) + 2)
    await togglePreview(page)
    await expect(preview(page)).toHaveCount(1)
    await expect(preview(page).locator("h1")).toHaveText("Auto block")
})

test("a previewed block is read-only", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(0))
    await togglePreview(page)
    await expect(preview(page)).toHaveCount(1)
    await page.keyboard.type("xyz")
    await page.keyboard.press("Backspace")
    await page.keyboard.press("Delete")
    expect(await heynotePage.getContent()).toBe(CONTENT)
    await expect(preview(page)).toHaveCount(1)
})

test("checkboxes in a previewed block can be toggled and undone", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(0))
    await togglePreview(page)
    const boxes = preview(page).locator("input.task-checkbox")
    await boxes.nth(0).click()
    await expect(boxes.nth(0)).toBeChecked()
    expect(await heynotePage.getContent()).toContain("- [x] todo")
    // still previewed
    await expect(preview(page)).toHaveCount(1)
    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect.poll(() => heynotePage.getContent()).toBe(CONTENT)
    await expect(preview(page).locator("input.task-checkbox").nth(0)).not.toBeChecked()
})

test("editing other blocks doesn't re-render the previewed block", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(0))
    await togglePreview(page)
    await expect(preview(page)).toHaveCount(1)
    const s1 = await stats(page)
    await heynotePage.setCursorPosition(CONTENT.length)
    await page.keyboard.type(" more text")
    await page.keyboard.press("Enter")
    await page.keyboard.type("new line")
    // edit a block *before* the previewed one is not possible here, so also add a block above
    expect(await heynotePage.getContent()).toBe(CONTENT + " more text\nnew line")
    const s2 = await stats(page)
    expect(s2.renders).toBe(s1.renders)
    await expect(preview(page)).toHaveCount(1)
})

test("a selection inside a previewed block (e.g. search) exits the preview", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(0))
    await togglePreview(page)
    await expect(preview(page)).toHaveCount(1)
    await heynotePage.setCursorPosition(CONTENT.indexOf("bold"))
    await expect(preview(page)).toHaveCount(0)
})

test("selecting several blocks previews all previewable ones", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await page.evaluate(() => {
        const view = window._heynote_editor.view
        view.dispatch({ selection: { anchor: 1, head: view.state.doc.length } })
    })
    await togglePreview(page)
    // markdown, text-a and text blocks (not the python block)
    await expect(preview(page)).toHaveCount(3)
    await togglePreview(page)
    await expect(preview(page)).toHaveCount(0)
})

test("folding a previewed block exits the preview", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(0))
    await togglePreview(page)
    await expect(preview(page)).toHaveCount(1)
    await heynotePage.executeCommand("foldBlock")
    await expect(preview(page)).toHaveCount(0)
})

test("a previewed block stays previewed when moved from the outline", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(2))
    await togglePreview(page)
    await expect(preview(page).locator("h1")).toHaveText("Auto block")
    const items = page.locator(".outline-panel .item")
    await expect(items).toHaveText(["Notes", "Auto block"])
    await items.nth(1).dragTo(items.nth(0), { targetPosition: { x: 10, y: 2 } })
    await expect(items).toHaveText(["Auto block", "Notes"])
    await expect(preview(page)).toHaveCount(1)
    await expect(preview(page).locator("h1")).toHaveText("Auto block")
})

test("deleting a previewed block from the outline works", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(0))
    await togglePreview(page)
    const items = page.locator(".outline-panel .item")
    await items.nth(0).click({ modifiers: [heynotePage.isMac ? "Meta" : "Control"] })
    await page.keyboard.press("Backspace")
    await expect(items).toHaveText(["Auto block"])
    await expect(preview(page)).toHaveCount(0)
})

test("arrow keys skip over a previewed block", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(2))
    await togglePreview(page)
    await expect(preview(page)).toHaveCount(1)
    // from the end of the python block, go down
    await heynotePage.setCursorPosition(blockStart(1) + 'print("code")'.length)
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("ArrowDown")
    const pos = await heynotePage.getCursorPosition()
    const from = blockStart(2), to = CONTENT.indexOf("\n∞∞∞text\n")
    expect(pos > from && pos < to, `cursor ${pos} inside previewed block ${from}-${to}`).toBe(false)
    await expect(preview(page)).toHaveCount(1)
})

test("no blinking caret on a previewed block, a static marker instead", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(0))
    await togglePreview(page)
    const editor = page.locator(".cm-editor")
    await expect(editor).toHaveClass(/heynote-cursor-on-preview/)
    await expect(page.locator(".cm-cursorLayer .cm-cursor").first()).toBeHidden()
    await expect(preview(page)).toHaveClass(/active/)

    // moving the cursor to another block shows the caret again
    await heynotePage.setCursorPosition(blockStart(1) + 2)
    await expect(editor).not.toHaveClass(/heynote-cursor-on-preview/)
    await expect(page.locator(".cm-cursorLayer .cm-cursor").first()).toBeVisible()
    await expect(preview(page)).not.toHaveClass(/active/)

    // and coming back with the arrow keys marks it again
    await page.keyboard.press("ArrowUp")
    await expect(editor).toHaveClass(/heynote-cursor-on-preview/)
    await expect(preview(page)).toHaveClass(/active/)
})

test("clicking a previewed block selects it (Mod+E then turns the preview off)", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(0))
    await togglePreview(page)
    // click somewhere else
    await page.locator(".cm-line", { hasText: 'print("code")' }).click()
    await expect(preview(page)).not.toHaveClass(/active/)
    // click the rendered block: it gets selected, but stays previewed
    await preview(page).locator("h1").click()
    await expect(preview(page)).toHaveClass(/active/)
    expect(await heynotePage.getCursorPosition()).toBe(blockStart(0))
    await togglePreview(page)
    await expect(preview(page)).toHaveCount(0)
    expect(await heynotePage.getContent()).toBe(CONTENT)
})

test("double clicking a previewed block turns the preview off", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await heynotePage.setCursorPosition(blockStart(0))
    await togglePreview(page)
    await page.locator(".cm-line", { hasText: 'print("code")' }).click()
    await preview(page).locator("strong").dblclick()
    await expect(preview(page)).toHaveCount(0)
    // and the block is editable again
    await page.keyboard.type("X")
    expect(await heynotePage.getContent()).toBe(CONTENT.replace("# Notes", "X# Notes"))
})
