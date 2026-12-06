import { test, expect } from "@playwright/test";
import { HeynotePage } from "./test-utils.js";
import { READING_MODE_ENABLED } from "@/src/common/constants.js";

let heynotePage

test.beforeEach(async ({ page }) => {
    heynotePage = new HeynotePage(page)
    await heynotePage.goto()
});

const CONTENT = `
∞∞∞markdown
# First heading
some text
# Not first line (not shown)
∞∞∞python-a
# Second heading
print(1)
∞∞∞json
## Level two (not shown)
∞∞∞text
#not a heading
∞∞∞text
# Third heading #
`

test("outline shows blocks whose first line is a # heading", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    const items = page.locator(".outline-panel .item")
    await expect(items).toHaveText(["First heading", "Second heading", "Third heading"])
})

test("outline updates when typing", async ({ page }) => {
    await heynotePage.setContent("\n∞∞∞text\n# First heading\n")
    await expect(page.locator(".outline-panel .item")).toHaveText(["First heading"])
    await heynotePage.setCursorPosition((await heynotePage.getContent()).length)
    // a heading that isn't on the first line of a block is ignored
    await page.locator("body").pressSequentially("# Ignored")
    await expect(page.locator(".outline-panel .item")).toHaveText(["First heading"])
    // new block with a heading on its first line
    await page.locator("body").press(heynotePage.agnosticKey("Mod+Enter"))
    await page.locator("body").pressSequentially("# Typed heading")
    await expect(page.locator(".outline-panel .item")).toHaveText(["First heading", "Typed heading"])
})

test("clicking an outline item moves the cursor", async ({ page }) => {
    await heynotePage.setContent(CONTENT)
    await page.locator(".outline-panel .item", { hasText: "Second heading" }).click()
    const content = await heynotePage.getContent()
    expect(await heynotePage.getCursorPosition()).toBe(content.indexOf("# Second heading"))
    await expect(page.locator(".outline-panel .item.active")).toHaveText("Second heading")
})

async function createBuffer(page, name) {
    await page.locator('.add-tab').click()
    await page.waitForSelector('.note-selector')
    await page.locator('.note-selector .new-note').click()
    await page.waitForSelector('.new-buffer')
    await page.locator('.new-buffer input[placeholder="Name"]').fill(name)
    await page.locator('.new-buffer button[type="submit"]').click()
    await page.waitForTimeout(200)
}

test("outline follows the active note when switching notes", async ({ page }) => {
    await heynotePage.setContent("\n∞∞∞markdown\n# Scratch heading\n")
    await expect(page.locator(".outline-panel .item")).toHaveText(["Scratch heading"])

    await createBuffer(page, "Other")
    await expect(page.locator(".outline-panel .item")).toHaveCount(0)
    await page.evaluate(() => window._heynote_editor.setContent("\n∞∞∞markdown\n# Other heading\n"))
    await expect(page.locator(".outline-panel .item")).toHaveText(["Other heading"])

    // switch back to scratch, then edit there
    await page.locator(".tab-item").first().click()
    await expect(page.locator(".outline-panel .item")).toHaveText(["Scratch heading"])
    await heynotePage.setCursorPosition((await heynotePage.getContent()).length)
    await page.locator("body").press(heynotePage.agnosticKey("Mod+Enter"))
    await page.locator("body").pressSequentially("# Live")
    await expect(page.locator(".outline-panel .item")).toHaveText(["Scratch heading", "Live"])

    // and back to the other note
    await page.locator(".tab-item").nth(1).click()
    await expect(page.locator(".outline-panel .item")).toHaveText(["Other heading"])
})

test("outline panel and note list can be toggled independently", async ({ page }) => {
    const outline = page.locator(".outline-panel")
    const leftPanel = page.locator(".left-panel")
    await expect(outline).toBeVisible()
    await expect(leftPanel).toBeVisible()

    await page.locator("body").press(heynotePage.agnosticKey("Mod+Shift+o"))
    await expect(outline).toHaveCount(0)
    await expect(leftPanel).toBeVisible()
    expect((await heynotePage.getStoredSettings()).showOutlinePanel).toBe(false)

    await page.locator("body").press(heynotePage.agnosticKey("Mod+Shift+s"))
    await expect(leftPanel).toHaveCount(0)
    await expect(outline).toHaveCount(0)

    await page.locator("body").press(heynotePage.agnosticKey("Mod+Shift+o"))
    await expect(outline).toBeVisible()
    await expect(leftPanel).toHaveCount(0)
    expect((await heynotePage.getStoredSettings()).showOutlinePanel).toBe(true)
})

test("status bar button toggles the outline panel", async ({ page }) => {
    const outline = page.locator(".outline-panel")
    await expect(outline).toBeVisible()
    await page.locator(".status .outline-toggle").click()
    await expect(outline).toHaveCount(0)
    await expect(page.locator(".left-panel")).toBeVisible()
    await page.locator(".status .outline-toggle").click()
    await expect(outline).toBeVisible()
})

test("outline panel can be resized by dragging and the width is saved", async ({ page }) => {
    const panel = page.locator(".outline-panel")
    const before = (await panel.boundingBox()).width
    const handle = (await page.locator(".outline-panel .resizer").boundingBox())
    const x = handle.x + handle.width / 2
    const y = handle.y + handle.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 80, y, { steps: 5 })
    await page.mouse.up()
    const after = (await panel.boundingBox()).width
    expect(Math.round(after - before)).toBe(80)
    expect((await heynotePage.getStoredSettings()).outlinePanelWidth).toBe(Math.round(after))
})

const DELETE_CONTENT = `
∞∞∞text
# A
a
∞∞∞text
# B
b
∞∞∞text
# C
c
∞∞∞text
# D
d
`

const modClick = (heynotePage) => ({ modifiers: [heynotePage.isMac ? "Meta" : "Control"] })

test("delete a single block from the outline, then undo", async ({ page }) => {
    await heynotePage.setContent(DELETE_CONTENT)
    const items = page.locator(".outline-panel .item")
    await expect(items).toHaveText(["A", "B", "C", "D"])

    await items.nth(1).click(modClick(heynotePage))
    await expect(page.locator(".outline-panel .item.selected")).toHaveText(["B"])
    await page.keyboard.press("Backspace")
    await expect(items).toHaveText(["A", "C", "D"])
    expect(await heynotePage.getContent()).toBe(DELETE_CONTENT.replace("\n∞∞∞text\n# B\nb", ""))

    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect(items).toHaveText(["A", "B", "C", "D"])
    expect(await heynotePage.getContent()).toBe(DELETE_CONTENT)
})

test("Mod+click selects non-contiguous blocks, one undo restores all", async ({ page }) => {
    await heynotePage.setContent(DELETE_CONTENT)
    const items = page.locator(".outline-panel .item")
    await items.nth(0).click(modClick(heynotePage))
    await items.nth(2).click(modClick(heynotePage))
    await expect(page.locator(".outline-panel .item.selected")).toHaveText(["A", "C"])
    // Mod+click again deselects
    await items.nth(3).click(modClick(heynotePage))
    await items.nth(3).click(modClick(heynotePage))
    await expect(page.locator(".outline-panel .item.selected")).toHaveText(["A", "C"])

    await page.keyboard.press("Delete")
    await expect(items).toHaveText(["B", "D"])
    expect(await heynotePage.getContent()).toBe("\n∞∞∞text\n# B\nb\n∞∞∞text\n# D\nd\n")

    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    expect(await heynotePage.getContent()).toBe(DELETE_CONTENT)
})

test("Shift+click selects a range of blocks", async ({ page }) => {
    await heynotePage.setContent(DELETE_CONTENT)
    const items = page.locator(".outline-panel .item")
    await items.nth(1).click(modClick(heynotePage))
    await items.nth(3).click({ modifiers: ["Shift"] })
    await expect(page.locator(".outline-panel .item.selected")).toHaveText(["B", "C", "D"])
    await page.keyboard.press("Backspace")
    await expect(items).toHaveText(["A"])
    expect(await heynotePage.getContent()).toBe("\n∞∞∞text\n# A\na")
    // cursor ends up at the end of the remaining block
    expect(await heynotePage.getCursorPosition()).toBe("\n∞∞∞text\n# A\na".length)
})

test("deleting every block leaves one empty block", async ({ page }) => {
    await heynotePage.setContent(DELETE_CONTENT)
    const items = page.locator(".outline-panel .item")
    await items.nth(0).click(modClick(heynotePage))
    await items.nth(3).click({ modifiers: ["Shift"] })
    await page.keyboard.press("Backspace")
    await expect(items).toHaveCount(0)
    expect((await heynotePage.getBlocks()).length).toBe(1)
    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    expect(await heynotePage.getContent()).toBe(DELETE_CONTENT)
})

test("right-click selects the item (if not already selected)", async ({ page }) => {
    await heynotePage.setContent(DELETE_CONTENT)
    const items = page.locator(".outline-panel .item")
    await items.nth(0).click(modClick(heynotePage))
    await items.nth(1).click(modClick(heynotePage))
    // right-clicking a selected item keeps the selection
    await items.nth(1).click({ button: "right" })
    await expect(page.locator(".outline-panel .item.selected")).toHaveText(["A", "B"])
    // right-clicking an unselected item selects only that one
    await items.nth(3).click({ button: "right" })
    await expect(page.locator(".outline-panel .item.selected")).toHaveText(["D"])
})

test("Mod+1..9 / Mod+0 jump to outline items", async ({ page }) => {
    await heynotePage.setContent(DELETE_CONTENT)
    const content = await heynotePage.getContent()
    await page.locator("body").press(heynotePage.agnosticKey("Mod+3"))
    await expect(page.locator(".outline-panel .item.selected")).toHaveText(["C"])
    expect(await heynotePage.getCursorPosition()).toBe(content.indexOf("# C"))
    await page.locator("body").press(heynotePage.agnosticKey("Mod+1"))
    expect(await heynotePage.getCursorPosition()).toBe(content.indexOf("# A"))
    await page.locator("body").press(heynotePage.agnosticKey("Mod+0"))
    expect(await heynotePage.getCursorPosition()).toBe(content.indexOf("# D"))
    // out of range: nothing happens
    await page.locator("body").press(heynotePage.agnosticKey("Mod+9"))
    expect(await heynotePage.getCursorPosition()).toBe(content.indexOf("# D"))
})

test("Mod+number works in reading mode too", async ({ page }) => {
    test.skip(!READING_MODE_ENABLED, "reading mode is disabled")
    await heynotePage.setContent(DELETE_CONTENT)
    await page.locator("body").press(heynotePage.agnosticKey("Mod+e"))
    await expect(page.locator(".reading-view")).toBeVisible()
    await page.locator("body").press(heynotePage.agnosticKey("Mod+2"))
    await expect(page.locator(".outline-panel .item.selected")).toHaveText(["B"])
    // reading mode stays on and the note is unchanged
    await expect(page.locator(".reading-view")).toBeVisible()
    expect(await heynotePage.getContent()).toBe(DELETE_CONTENT)
})

test("drag an outline item to reorder blocks (undoable)", async ({ page }) => {
    await heynotePage.setContent(DELETE_CONTENT)
    const items = page.locator(".outline-panel .item")
    // drag D onto the upper half of A -> D moves to the top
    const a = await items.nth(0).boundingBox()
    await items.nth(3).dragTo(items.nth(0), { targetPosition: { x: 10, y: 2 } })
    await expect(items).toHaveText(["D", "A", "B", "C"])
    expect(await heynotePage.getContent()).toBe("\n∞∞∞text\n# D\nd\n\n∞∞∞text\n# A\na\n∞∞∞text\n# B\nb\n∞∞∞text\n# C\nc")

    // drag A onto the lower half of C (last) -> A moves to the end
    const c = await items.nth(3).boundingBox()
    await items.nth(1).dragTo(items.nth(3), { targetPosition: { x: 10, y: c.height - 2 } })
    await expect(items).toHaveText(["D", "B", "C", "A"])

    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect(items).toHaveText(["D", "A", "B", "C"])
    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect(items).toHaveText(["A", "B", "C", "D"])
    expect(await heynotePage.getContent()).toBe(DELETE_CONTENT)
})

test("dropping an item next to itself does nothing", async ({ page }) => {
    await heynotePage.setContent(DELETE_CONTENT)
    const items = page.locator(".outline-panel .item")
    const b = await items.nth(1).boundingBox()
    await items.nth(1).dragTo(items.nth(1), { targetPosition: { x: 10, y: 2 } })
    await items.nth(1).dragTo(items.nth(2), { targetPosition: { x: 10, y: 2 } })
    await expect(items).toHaveText(["A", "B", "C", "D"])
    expect(await heynotePage.getContent()).toBe(DELETE_CONTENT)
})

test("reordering in reading mode re-uses cached renders", async ({ page }) => {
    test.skip(!READING_MODE_ENABLED, "reading mode is disabled")
    await heynotePage.setContent(DELETE_CONTENT)
    await page.locator("body").press(heynotePage.agnosticKey("Mod+e"))
    const blocks = page.locator(".reading-view .reading-block")
    await expect(blocks).toHaveCount(4)
    const before = await page.evaluate(() => window.__heynoteReadingStats.renders)
    const items = page.locator(".outline-panel .item")
    await items.nth(3).dragTo(items.nth(0), { targetPosition: { x: 10, y: 2 } })
    await expect(blocks.locator("h1")).toHaveText(["D", "A", "B", "C"])
    expect(await page.evaluate(() => window.__heynoteReadingStats.renders)).toBe(before)
})
