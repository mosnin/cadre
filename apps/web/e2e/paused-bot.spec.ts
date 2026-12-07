import { expect, test } from "@playwright/test";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  openNavigation,
  signup,
} from "./helpers";

for (const width of [390, 1440] as const) {
  test(`a paused agent reads as paused and its owner can resume it at ${width}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    const stamp = Date.now();
    await signup(page, `paused-${width}-${stamp}@cadre.test`, "password12", "Paused Owner");
    await completeOnboarding(page);
    await page.goto("/app");
    await page.waitForURL(/\/app\/[^/]+$/);
    const chiefId = activeBotId(page);

    // Pausing comes from the agent's outside authority, which this suite does
    // not run, so the roster reports the pause the way the API does.
    let paused = true;
    const markPaused = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(markPaused);
      if (!value || typeof value !== "object") return value;
      const record = Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [key, markPaused(entry)]),
      );
      return record.id === chiefId && "threadId" in record && "status" in record
        ? { ...record, status: "paused" }
        : record;
    };
    for (const procedure of ["bootstrap", "spaces/list"]) {
      await page.route(`**/rpc/${procedure}`, async (route) => {
        const response = await route.fetch();
        const body: unknown = await response.json();
        await route.fulfill({ response, json: paused ? markPaused(body) : body });
      });
    }
    await page.reload();

    const header = page.getByTestId("bot-settings-trigger");
    // A phone header has no room for the word, so it is only read out there;
    // the colourless cell and Resume show it.
    await expect(header.getByTestId("bot-paused")).toHaveText("Paused");
    await expect(header.locator('.cadre-bot-cell[data-avatar-state="muted"]')).toHaveCount(1);
    const resume = page.getByRole("button", { name: "Resume", exact: true });
    await expect(resume).toBeVisible();

    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.evaluate((value) => localStorage.setItem("cadre.uiAppearance", value), theme);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(header.locator('.cadre-bot-cell[data-avatar-state="muted"]')).toHaveCount(1);
      if (width >= 640) await expect(header.getByTestId("bot-paused")).toBeVisible();
      const row = page.locator(`[data-roster-bot-id="${chiefId}"]`);
      if (width >= 768) {
        await expect(row).toContainText("Paused");
        await expect(row.locator('.cadre-bot-cell[data-avatar-state="muted"]')).toHaveCount(1);
      }
      await captureScreenshot(page, testInfo, `paused-agent-${theme}-${width}`);
      if (width < 768) {
        await openNavigation(page);
        await expect(row).toContainText("Paused");
        await expect(row.locator('.cadre-bot-cell[data-avatar-state="muted"]')).toHaveCount(1);
        await captureScreenshot(page, testInfo, `paused-agent-rail-${theme}-${width}`);
        await page.getByRole("button", { name: "Close navigation", exact: true }).click();
      }
    }

    const resumed = page.waitForResponse(
      (response) => response.url().includes("/rpc/bots/resume") && response.ok(),
    );
    paused = false;
    await resume.click();
    await resumed;
    await expect(header.getByTestId("bot-paused")).toHaveCount(0);
    await expect(resume).toHaveCount(0);
    await expect(header.locator('.cadre-bot-cell[data-avatar-state="muted"]')).toHaveCount(0);
  });
}
