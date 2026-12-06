import { test, expect } from "@playwright/test";
import { HeynotePage } from "./test-utils.js";
import { NoteFormat } from "@/src/common/note-format.js"

let heynotePage

const A = "\n∞∞∞markdown\n# A\na"
const B = "\n∞∞∞markdown\n# B\nb"
const C = "\n∞∞∞markdown\n# C\nc"
const CONTENT = A + B + C

async function createBuffer(page, name) {
    await page.locator('.add-tab').click()
    await page.waitForSelector('.note-selector')
    await page.locator('.note-selector .new-note').click()
    await page.waitForSelector('.new-buffer')
    await page.locator('.new-buffer input[placeholder="Name"]').fill(name)
    await page.locator('.new-buffer button[type="submit"]').click()
    await page.waitForTimeout(200)
}

// the created timestamp of an empty block gets refreshed, so it's ignored when comparing
const norm = (content) => content.replace(/;created=[^\n]*/g, "")

async function storedContent(path) {
    return norm(NoteFormat.load(await heynotePage.getStoredBuffer(path)).content)
}

async function currentContent() {
    return norm(await heynotePage.getContent())
}

function outlineItem(page, text) {
    return page.locator(".outline-panel .item", { hasText: new RegExp(`^${text}$`) })
}

function treeNote(page, name) {
    return page.locator(".buffer-tree .item.buffer", { hasText: name })
}

let otherInitial

test.beforeEach(async ({ page }) => {
    heynotePage = new HeynotePage(page)
    await heynotePage.goto()
    await heynotePage.setContent(CONTENT)
    await createBuffer(page, "Other")
    otherInitial = await heynotePage.getContent()
    // back to the scratch note
    await page.locator(".tab-item").first().click()
    await expect.poll(() => heynotePage.getContent()).toBe(CONTENT)
    await expect(page.locator(".outline-panel .item")).toHaveText(["A", "B", "C"])
})

async function dragToNote(page, itemText, noteName) {
    await outlineItem(page, itemText).dragTo(treeNote(page, noteName))
}

async function expectOther(content) {
    await expect.poll(() => storedContent("other.txt"), { timeout: 5000 }).toBe(norm(content))
}

test("drag an outline item onto a note moves the block to the end of that note", async ({ page }) => {
    await dragToNote(page, "B", "Other")
    await expect.poll(() => heynotePage.getContent()).toBe(A + C)
    await expect(page.locator(".outline-panel .item")).toHaveText(["A", "C"])
    await expectOther(otherInitial + B)
})

test("undo in the source note moves the block back (and redo moves it again)", async ({ page }) => {
    await dragToNote(page, "B", "Other")
    await expect.poll(() => heynotePage.getContent()).toBe(A + C)
    await expectOther(otherInitial + B)

    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect.poll(() => heynotePage.getContent()).toBe(CONTENT)
    await expectOther(otherInitial)
    // the cursor is on the restored block
    expect(await heynotePage.getCursorPosition()).toBe(CONTENT.indexOf("# B"))

    await page.locator("body").press(heynotePage.agnosticKey("Mod+Shift+z"))
    await expect.poll(() => heynotePage.getContent()).toBe(A + C)
    await expectOther(otherInitial + B)

    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect.poll(() => heynotePage.getContent()).toBe(CONTENT)
    await expectOther(otherInitial)
})

test("undo in the target note moves the block back to the source note", async ({ page }) => {
    await dragToNote(page, "B", "Other")
    await expect.poll(() => heynotePage.getContent()).toBe(A + C)

    await treeNote(page, "Other").click()
    await expect.poll(() => currentContent()).toBe(norm(otherInitial + B))
    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect.poll(() => currentContent()).toBe(norm(otherInitial))

    await page.locator(".tab-item").first().click()
    await expect.poll(() => heynotePage.getContent()).toBe(CONTENT)
    await expect(page.locator(".outline-panel .item")).toHaveText(["A", "B", "C"])

    // redo in the target note moves it again
    await treeNote(page, "Other").click()
    await page.locator("body").press(heynotePage.agnosticKey("Mod+Shift+z"))
    await expect.poll(() => currentContent()).toBe(norm(otherInitial + B))
    await page.locator(".tab-item").first().click()
    await expect.poll(() => heynotePage.getContent()).toBe(A + C)
})

test("undo keeps edits made in the target note and later edits in the source note", async ({ page }) => {
    await dragToNote(page, "B", "Other")
    await expect.poll(() => heynotePage.getContent()).toBe(A + C)

    // edit the moved block in the target note
    await treeNote(page, "Other").click()
    await expect.poll(() => currentContent()).toBe(norm(otherInitial + B))
    await heynotePage.setCursorPosition((await heynotePage.getContent()).length)
    await page.locator("body").pressSequentially(" edited")
    await expect.poll(() => currentContent()).toBe(norm(otherInitial + B + " edited"))

    // edit the source note after the move
    await page.locator(".tab-item").first().click()
    await expect.poll(() => heynotePage.getContent()).toBe(A + C)
    await heynotePage.setCursorPosition((A + C).length)
    await page.locator("body").pressSequentially("!")
    await expect.poll(() => heynotePage.getContent()).toBe(A + C + "!")

    // first undo: the typing, second undo: the move
    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect.poll(() => heynotePage.getContent()).toBe(A + C)
    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect.poll(() => heynotePage.getContent()).toBe(A + B + " edited" + C)
    await expectOther(otherInitial)
})

test("dragging a multi-selection moves all selected blocks, undone at once", async ({ page }) => {
    await outlineItem(page, "A").click()
    await outlineItem(page, "C").click({ modifiers: [heynotePage.isMac ? "Meta" : "Control"] })
    await expect(page.locator(".outline-panel .item.selected")).toHaveText(["A", "C"])

    await dragToNote(page, "C", "Other")
    await expect.poll(() => heynotePage.getContent()).toBe(B)
    await expectOther(otherInitial + A + C)

    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect.poll(() => heynotePage.getContent()).toBe(CONTENT)
    await expectOther(otherInitial)
})

test("moving every block leaves an empty block, removed again by undo", async ({ page }) => {
    await outlineItem(page, "A").click()
    await outlineItem(page, "C").click({ modifiers: ["Shift"] })
    await dragToNote(page, "B", "Other")
    await expectOther(otherInitial + CONTENT)
    const blocks = await heynotePage.getBlocks()
    expect(blocks.length).toBe(1)
    expect(await heynotePage.getBlockContent(0)).toBe("")

    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect.poll(() => heynotePage.getContent()).toBe(CONTENT)
    await expectOther(otherInitial)
})

test("dropping on the current note does nothing", async ({ page }) => {
    await outlineItem(page, "B").dragTo(page.locator(".buffer-tree .item.buffer.active"))
    await page.waitForTimeout(200)
    expect(await heynotePage.getContent()).toBe(CONTENT)
    await expectOther(otherInitial)
})

test("move block to another note with Mod+S is undoable from both notes", async ({ page }) => {
    await heynotePage.setCursorPosition(CONTENT.indexOf("# B") + 2)
    await page.locator("body").press(heynotePage.agnosticKey("Mod+S"))
    await page.waitForSelector(".note-selector")
    await page.waitForTimeout(50)
    // the most recent other note (Other) is the first item
    await page.locator("body").press("Enter")
    await expect.poll(() => heynotePage.getContent()).toBe(A + C)
    await expectOther(otherInitial + B)

    await page.locator("body").press(heynotePage.agnosticKey("Mod+z"))
    await expect.poll(() => heynotePage.getContent()).toBe(CONTENT)
    await expectOther(otherInitial)
})
