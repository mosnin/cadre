import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"] as const) {
  test(`agent faces draw painted rows and at most four live faces (${theme})`, async ({
    page,
  }, testInfo) => {
    await page.goto(`/e2e/fixtures/agent-faces.html${theme === "dark" ? "#dark" : ""}`);
    const rows = page.getByRole("region", { name: "Rows" });
    await expect(rows.locator("[data-agent-face]")).toHaveCount(6);
    // Small faces never take a WebGL context.
    await expect(rows.locator("canvas")).toHaveCount(0);
    await expect(page.locator('[data-agent-face][data-state="paused"]').first()).toBeVisible();
    // Five large faces, four shader slots: the fifth stays painted.
    await expect(page.getByRole("region", { name: "Large" }).getByRole("img")).toHaveCount(5);
    await expect.poll(() => page.locator("canvas").count()).toBeLessThanOrEqual(4);
    const path = testInfo.outputPath(`agent-faces-${theme}.png`);
    await page.screenshot({ path, fullPage: true });
    await testInfo.attach(`agent-faces-${theme}`, { contentType: "image/png", path });
  });
}
