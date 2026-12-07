import { expect, test } from "@playwright/test";
import { captureScreenshot } from "./helpers";

for (const theme of ["light", "dark"] as const) {
  for (const width of [375, 1440]) {
    test(`Admetos login ${theme} ${width}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((value) => localStorage.setItem("cadre.uiAppearance", value), theme);
      await page.route("**/api/auth/get-session**", (route) => route.fulfill({ json: null }));
      await page.route("**/api/auth/capabilities", (route) =>
        route.fulfill({
          json: {
            provider: "admetos",
            companyOsOrigin: null,
            passwordReset: false,
            resetUrl: null,
          },
        }),
      );
      await page.goto("/");
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole("heading", { name: "Sign in to Cadre" })).toBeVisible();
      const signIn = page.getByRole("button", { name: "Continue with Admetos" });
      await expect(signIn).toBeVisible();
      await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await captureScreenshot(page, testInfo, `cadre-admetos-login-${theme}-${width}`);
      await page.goto("/app/test-bot");
      await expect(page).toHaveURL(/\/login\?next=/);
      await page.route("**/api/auth/sign-in/oauth2", async (route) => {
        expect(route.request().postDataJSON()).toMatchObject({
          providerId: "admetos",
          callbackURL: new URL("/app/test-bot", page.url()).href,
        });
        await route.fulfill({
          json: { url: "https://accounts.example/oauth2/authorize", redirect: true },
        });
      });
      await page.route("https://accounts.example/**", (route) =>
        route.fulfill({ contentType: "text/html", body: "Admetos consent" }),
      );
      await page.getByRole("button", { name: "Continue with Admetos" }).click();
      await expect(page).toHaveURL("https://accounts.example/oauth2/authorize");
    });
  }
}
