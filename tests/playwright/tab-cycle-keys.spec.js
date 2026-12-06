import { test, expect } from "@playwright/test";
import { HeynotePage } from "./test-utils.js";

let heynotePage

async function createBuffer(page, name) {
    await page.locator('.add-tab').click()
    await page.waitForSelector('.note-selector')
    await page.locator('.note-selector .new-note').click()
    await page.waitForSelector('.new-buffer')
    await page.locator('.new-buffer input[placeholder="Name"]').fill(name)
    await page.locator('.new-buffer button[type="submit"]').click()
    await page.waitForTimeout(200)
}

test.beforeEach(async ({ page }) => {
    heynotePage = new HeynotePage(page)
    await heynotePage.goto()
    await createBuffer(page, 'Buffer 1')
    await createBuffer(page, 'Buffer 2')
    expect(await page.locator('.tab-item').count()).toBe(3)
})

const activeTab = (page) => page.locator('.tab-item.active')

test("Mod+Shift+] and Mod+Shift+[ cycle through open tabs (wrapping)", async ({ page }) => {
    // Buffer 2 (last tab) is active
    await expect(activeTab(page)).toContainText("Buffer 2")

    await page.locator("body").press(heynotePage.agnosticKey("Mod+Shift+BracketRight"))
    await expect(activeTab(page)).toContainText("Scratch")

    await page.locator("body").press(heynotePage.agnosticKey("Mod+Shift+BracketRight"))
    await expect(activeTab(page)).toContainText("Buffer 1")

    await page.locator("body").press(heynotePage.agnosticKey("Mod+Shift+BracketLeft"))
    await expect(activeTab(page)).toContainText("Scratch")

    await page.locator("body").press(heynotePage.agnosticKey("Mod+Shift+BracketLeft"))
    await expect(activeTab(page)).toContainText("Buffer 2")
})

test("Mod+1/2/3 switch to tab by position", async ({ page }) => {
    await page.locator("body").press(heynotePage.agnosticKey("Mod+1"))
    await expect(activeTab(page)).toContainText("Scratch")
    await page.locator("body").press(heynotePage.agnosticKey("Mod+2"))
    await expect(activeTab(page)).toContainText("Buffer 1")
    await page.locator("body").press(heynotePage.agnosticKey("Mod+3"))
    await expect(activeTab(page)).toContainText("Buffer 2")
})
