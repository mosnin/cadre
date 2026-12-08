import { expect, test } from "@playwright/test";

test("the Thinking slider lands on a named stop from the keyboard", async ({ page }) => {
  await page.goto("/e2e/fixtures/motion-transitions.html");
  const slider = page.getByRole("slider", { name: "Thinking" });
  await expect(slider).toHaveAttribute("aria-valuetext", "medium");
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "high");
  await expect(page.getByTestId("level")).toHaveText("high");
  await page.keyboard.press("Home");
  await expect(page.getByTestId("level")).toHaveText("minimal");
});

test("a person's words arrive word by word, and at once under reduced motion", async ({ page }) => {
  await page.goto("/e2e/fixtures/motion-transitions.html");
  await page.getByTestId("hear").click();
  await page.getByTestId("hear").click();
  await expect(page.getByTestId("heard")).toHaveText("Book the venue for Thursday and");
  await expect(page.getByTestId("heard").locator(".t-stream-w.is-in")).toHaveCount(6);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await page.getByTestId("hear").click();
  const words = page.getByTestId("heard").locator(".t-stream-w");
  await expect(words).toHaveCount(3);
  const moving = await words.evaluateAll(
    (nodes) => nodes.filter((node) => getComputedStyle(node).transitionDuration !== "0s").length,
  );
  expect(moving).toBe(0);
});

test("the copy icon swaps state, and cuts at once under reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/e2e/fixtures/motion-transitions.html");
  await page.getByTestId("copy").click();
  const swap = page.getByTestId("copy").locator(".t-icon-swap");
  await expect(swap).toHaveAttribute("data-state", "b");
  const durations = await swap
    .locator(".t-icon")
    .evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).transitionDuration));
  expect(durations.every((value) => value.split(",").every((part) => part.trim() === "0s"))).toBe(
    true,
  );
});
