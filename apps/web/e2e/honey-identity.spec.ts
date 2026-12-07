import { expect, test } from "@playwright/test";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  createNamedBot,
  openNavigation,
  rpc,
  signup,
} from "./helpers";

for (const width of [390, 1440] as const) {
  test(`agents, groups and workspaces are honey cells under the rail art at ${width}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    const stamp = Date.now();
    await signup(page, `honey-${width}-${stamp}@cadre.test`, "password12", "Honey Owner");
    await completeOnboarding(page);
    await page.goto("/app");
    await page.waitForURL(/\/app\/[^/]+$/);
    const chiefId = activeBotId(page);
    const researcherId = await createNamedBot(page, "Market Researcher");
    const writerId = await createNamedBot(page, "Writer");
    await rpc(page, "groups/create", { name: "Launch crew", botIds: [researcherId, writerId] });

    // A run in flight comes from the agent runtime, which this suite does not
    // drive here, so the roster reports one the way the API does.
    const markRunning = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(markRunning);
      if (!value || typeof value !== "object") return value;
      const record = Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [key, markRunning(entry)]),
      );
      return record.id === researcherId && "threadId" in record && "status" in record
        ? { ...record, status: "running" }
        : record;
    };
    for (const procedure of ["bootstrap", "spaces/list"]) {
      await page.route(`**/rpc/${procedure}`, async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: markRunning(await response.json()) });
      });
    }
    await page.goto(`/app/${chiefId}`);
    await expect(page.getByPlaceholder("Message Chief")).toBeVisible();

    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.evaluate((value) => localStorage.setItem("cadre.uiAppearance", value), theme);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      // The open conversation's header carries the agent's cell.
      const header = page.getByTestId("bot-settings-trigger");
      await expect(header.locator('.cadre-honey[data-honey-tone="honey"]')).toHaveCount(1);
      await expect(header.locator("text")).toHaveText("C");
      if (width >= 768) await captureScreenshot(page, testInfo, `honey-thread-${theme}-${width}`);

      await openNavigation(page);
      const rail = page.getByTestId("bots-sidebar");
      await expect(page.locator("[data-rail-art]").first()).toBeVisible();
      const chief = page.locator(`[data-roster-bot-id="${chiefId}"]`);
      await expect(chief.locator(".cadre-honey text")).toHaveText("C");
      const researcher = page.locator(`[data-roster-bot-id="${researcherId}"]`);
      await expect(researcher.locator(".cadre-honey text")).toHaveText("MR");
      await expect(researcher.locator('.cadre-bot-cell[data-working="true"]')).toHaveCount(1);
      const group = rail
        .getByRole("button", { name: /^Launch crew/ })
        .locator(".cadre-group-avatar");
      await expect(group.locator(".cadre-bot-cell")).toHaveCount(2);
      await captureScreenshot(page, testInfo, `honey-rail-${theme}-${width}`);

      await page.getByRole("button", { name: "Switch workspace" }).click();
      const workspaces = page.getByRole("dialog", { name: "Workspaces" });
      await expect(workspaces.locator(".cadre-honey").first()).toBeVisible();
      await captureScreenshot(page, testInfo, `honey-workspaces-${theme}-${width}`);
      await page.keyboard.press("Escape");
      if (width < 768) {
        await page.getByRole("button", { name: "Close navigation", exact: true }).click();
      }
    }
  });
}
