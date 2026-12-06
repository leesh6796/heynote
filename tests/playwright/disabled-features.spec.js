import { test, expect } from "@playwright/test";
import { HeynotePage } from "./test-utils.js";
import { BLOCK_PREVIEW_ENABLED, READING_MODE_ENABLED } from "@/src/common/constants.js";

let heynotePage

test.beforeEach(async ({ page }) => {
    heynotePage = new HeynotePage(page)
    await heynotePage.goto()
});

test("Mod+E does nothing while block preview and reading mode are disabled", async ({ page }) => {
    test.skip(BLOCK_PREVIEW_ENABLED || READING_MODE_ENABLED, "a Mod+E feature is enabled")
    const content = "\n∞∞∞markdown\n# Title\ntext\n"
    await heynotePage.setContent(content)
    await heynotePage.setCursorPosition(content.indexOf("# Title"))
    await page.locator("body").press(heynotePage.agnosticKey("Mod+e"))
    await page.waitForTimeout(100)
    await expect(page.locator(".heynote-block-preview")).toHaveCount(0)
    await expect(page.locator(".reading-view")).toHaveCount(0)
    expect(await heynotePage.getContent()).toBe(content)
    // the editor is still editable as usual
    await page.keyboard.type("X")
    expect(await heynotePage.getContent()).toBe(content.replace("# Title", "X# Title"))
})
