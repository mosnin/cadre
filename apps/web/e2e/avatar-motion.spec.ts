import { expect, test } from "@playwright/test";

test("the agent's cell holds still when reduced motion is enabled", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/e2e/fixtures/avatar-motion.html");

  const avatar = page.locator(".cadre-bot-cell");
  await expect(avatar).toBeVisible();

  // Two things have to be true, and only the second one used to be checked.
  //
  // A live fill is a WebGL context plus a render loop running every frame.
  // Reduced motion takes neither: the canvas is not mounted at all, so the
  // cell costs nothing and moves not at all, rather than being a moving
  // thing we then try to hold still.
  await expect(avatar.locator("canvas")).toHaveCount(0);

  // And the still cell's fallback for "a run is in flight" is a breathing
  // glow, which under reduced motion becomes a fixed one.
  await expect(avatar).toHaveAttribute("data-halo", "true");
  const animationName = await avatar
    .locator(".cadre-honey")
    .evaluate((element: HTMLElement) => getComputedStyle(element).animationName);
  expect(animationName).toBe("none");
});
