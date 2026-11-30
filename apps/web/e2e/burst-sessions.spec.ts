import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron, expect, type Page, test } from "@playwright/test";
import { createNamedBot, openNewGroup, rpc, signup, useRendererRpc } from "./helpers";

test.use({ video: "off" });

const evidence = path.resolve("../../research/b02/evidence");
const runner = process.env.BURST_RUNNER_URL ?? "http://127.0.0.1:7319";
async function native(runId: string) {
  const response = await fetch(`${runner}/v1/runs/${runId}`, {
    headers: { Authorization: `Bearer ${process.env.BURST_RUNNER_TOKEN}` },
  });
  expect(response.ok).toBeTruthy();
  return response.json();
}
async function selectModel(page: Page, member: string, label: string) {
  const selector = page.getByRole("combobox", { name: `Model for ${member}` });
  await selector.click();
  await page.getByRole("option", { name: label, exact: true }).click();
  await expect(selector).toBeEnabled();
  await expect(selector).toContainText(label);
}
async function exercise(page: Page, client: string) {
  await mkdir(evidence, { recursive: true });
  const rendererErrors: string[] = [];
  page.on("pageerror", (error) => rendererErrors.push(error.message));
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) console.log(client, "route:", frame.url());
  });
  await signup(page, `b02-${client}-${Date.now()}@cadre.test`, "password12", "Research fixture");
  await page.waitForURL(/\/(onboarding|app)/);
  const alpha = await createNamedBot(page, "Alpha", { computerMode: "team" });
  const beta = await createNamedBot(page, "Beta", { computerMode: "team" });
  await openNewGroup(page);
  const panel = page.getByTestId("side-panel");
  await panel.locator("label:has-text('Name') input").fill("B02 project");
  await panel.getByRole("button", { name: "Alpha", exact: true }).click();
  await panel.getByRole("button", { name: "Beta", exact: true }).click();
  await panel.getByRole("button", { name: "Create group", exact: true }).click();
  await page.waitForURL(/\/app\/g\//);
  const groupId = new URL(page.url()).pathname.split("/").at(-1)!;
  console.log(client, "group opened", page.url());
  await page.screenshot({ path: path.join(evidence, `${client}-group-entry.png`) });
  await selectModel(page, "Alpha", "Fixture · alpha");
  await selectModel(page, "Beta", "Fixture · beta");
  const composer = page.getByRole("combobox", { name: "Message B02 project" });
  const snapshot = () => rpc<any>(page, "threads/get", { groupId });
  await composer.fill(
    "@Alpha Explain the difference between a session and a run in one short paragraph for this project.",
  );
  await composer.press("Enter");
  await expect
    .poll(async () =>
      (await snapshot()).activeRuns?.some((r: any) => r.botId === alpha && r.status === "running"),
    )
    .toBe(true);
  await composer.fill(
    "@Beta Give a different explanation of independent cancellation and recovery for the same project in one short paragraph.",
  );
  await composer.press("Enter");
  await expect
    .poll(
      async () => (await snapshot()).activeRuns?.filter((r: any) => r.status === "running").length,
    )
    .toBe(2);
  const active = (await snapshot()).activeRuns;
  const a = active.find((r: any) => r.botId === alpha);
  const b = active.find((r: any) => r.botId === beta);
  await expect
    .poll(async () => {
      try {
        return (
          (await native(a.id)).events.some((e: any) => e.type === "text") &&
          (await native(b.id)).events.some((e: any) => e.type === "text")
        );
      } catch {
        return false;
      }
    })
    .toBe(true);
  await page.screenshot({ path: path.join(evidence, `${client}-overlap.png`), fullPage: true });
  await page.reload();
  await expect(page.getByRole("button", { name: "Stop Alpha", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop Beta", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Stop Alpha", exact: true }).click();
  await expect.poll(async () => (await native(a.id)).status).toBe("cancelled");
  await expect.poll(async () => (await native(b.id)).status, { timeout: 60000 }).toBe("completed");
  await expect(page.getByTestId(`model-session-${beta}`)).toContainText("completed");
  const traces = [await native(a.id), await native(b.id)];
  const start = (r: any) => r.events.find((e: any) => e.status === "running").timestamp;
  const end = (r: any) =>
    r.events.find((e: any) => ["completed", "cancelled", "failed"].includes(e.status)).timestamp;
  expect(start(traces[1]) < end(traces[0])).toBe(true);
  expect(start(traces[0]) < end(traces[1])).toBe(true);
  for (const r of traces)
    expect(r.events.filter((e: any) => e.status === "running")).toHaveLength(1);
  expect(
    traces[1].events
      .filter((e: any) => e.type === "text")
      .map((e: any) => e.text)
      .join(""),
  ).toContain("Fixture beta");
  await page.reload();
  await expect(page.getByTestId(`model-session-${alpha}`)).toContainText("cancelled");
  await expect(page.getByTestId(`model-session-${beta}`)).toContainText("completed");
  const reopened = await snapshot();
  expect(reopened.activeRuns).toHaveLength(0);
  expect(reopened.sessionRuns.map((r: any) => r.id).sort()).toEqual([a.id, b.id].sort());
  expect(
    reopened.messages.some(
      (m: any) => m.runId === b.id && m.modelProvider === "fixture" && m.modelId === "beta",
    ),
  ).toBe(true);
  await page.screenshot({ path: path.join(evidence, `${client}-reopened.png`), fullPage: true });
  // Failure remains on Alpha while Beta can receive a separate targeted prompt.
  await selectModel(page, "Alpha", "Fixture · unavailable");
  await composer.fill("@everyone Still working independently after one provider fails");
  await composer.press("Enter");
  await expect(page.getByTestId(`model-session-${alpha}`).getByRole("alert")).toContainText(
    "Fixture provider unavailable",
  );
  await expect
    .poll(
      async () => {
        const latest = (await snapshot()).sessionRuns?.find((r: any) => r.botId === beta);
        return latest?.id !== b.id && latest?.status === "completed";
      },
      {
        timeout: 60000,
      },
    )
    .toBe(true);
  await expect(page.getByTestId(`model-session-${alpha}`).getByRole("alert")).toContainText(
    "Fixture provider unavailable",
  );
  await page.screenshot({
    path: path.join(evidence, `${client}-isolated-failure.png`),
    fullPage: true,
  });
  expect(rendererErrors).toEqual([]);
  const final = await snapshot();
  const later = await Promise.all(final.sessionRuns.map((r: any) => native(r.id)));
  await writeFile(
    path.join(evidence, `${client}-trace.json`),
    JSON.stringify(
      {
        evidence: "deterministic fixture; zero live model turns",
        client,
        protocol: "burst.runtime/0.2",
        initial: traces,
        later,
      },
      null,
      2,
    ),
  );
}

test("web concurrent Burst sessions through normal group entry", async ({ page }) => {
  await exercise(page, "web");
});
test("desktop concurrent Burst sessions through normal Electron renderer", async () => {
  test.skip(
    process.env.B02_DESKTOP !== "1",
    "Enable when the Electron runtime and display are available",
  );
  const app = await electron.launch({
    chromiumSandbox: true,
    args: [
      ".",
      ...(process.env.B02_HEADLESS_ELECTRON === "1" ? ["--ozone-platform=headless"] : []),
    ],
    cwd: path.resolve("../desktop"),
    env: {
      ...process.env,
      CADRE_WEB_URL: process.env.PLAYWRIGHT_BASE_URL!,
      CADRE_PERFORMANCE_USER_DATA: path.resolve(
        `../../test-report/b02-desktop-profile-${Date.now()}`,
      ),
      CADRE_DISABLE_AUTO_UPDATE: "1",
    },
    timeout: 30000,
  });
  try {
    // The real app briefly creates a hidden origin probe before its main window.
    await expect
      .poll(async () =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some(
            (w) =>
              w.isVisible() && w.webContents.getURL().startsWith(process.env.PLAYWRIGHT_BASE_URL!),
          ),
        ),
      )
      .toBe(true);
    const page = app
      .windows()
      .filter((w) => w.url().startsWith(process.env.PLAYWRIGHT_BASE_URL!))
      .at(-1)!;
    await page.waitForLoadState("domcontentloaded");
    await page.setViewportSize({ width: 1280, height: 900 });
    const security = await app.evaluate(({ BrowserWindow }) => {
      const p = BrowserWindow.getAllWindows()[0]!.webContents.getLastWebPreferences();
      return {
        sandbox: p.sandbox,
        contextIsolation: p.contextIsolation,
        nodeIntegration: p.nodeIntegration,
      };
    });
    expect(security).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false });
    useRendererRpc(page);
    await writeFile(
      path.join(evidence, "desktop-runtime.json"),
      JSON.stringify(
        {
          runtime: await app.evaluate(() => ({
            electron: process.versions.electron,
            chrome: process.versions.chrome,
            platform: process.platform,
          })),
          renderer: security,
          headlessOzone: process.env.B02_HEADLESS_ELECTRON === "1",
        },
        null,
        2,
      ),
    );
    await exercise(page, "desktop");
  } finally {
    await app.close();
  }
});
