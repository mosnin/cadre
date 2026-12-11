import { expect, test } from "@playwright/test";

test("the agent orb holds still when reduced motion is enabled", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/e2e/fixtures/avatar-motion.html");

  // A run in flight is the orb working: it keeps saying so, but nothing in
  // it moves. Every part, and the halo behind it, has no animation.
  const orb = page.locator('[data-agent-face][data-state="working"]');
  await expect(orb).toBeVisible();
  const running = await orb.evaluate((element: HTMLElement) =>
    [element, ...element.querySelectorAll("*")]
      .flatMap((node) => [
        getComputedStyle(node).animationName,
        getComputedStyle(node, "::before").animationName,
      ])
      .filter((name) => name !== "none"),
  );
  expect(running).toEqual([]);
});
