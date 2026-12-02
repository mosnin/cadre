import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createDb } from "../../../packages/db/src/client";
import { _electron as electron, expect, type Page, test } from "@playwright/test";
import { createNamedBot, openNewBot, openNewGroup, rpc, signup, useRendererRpc } from "./helpers";

test.use({ video: "off" });
test.setTimeout(120000);
const baseline = process.env.B03_BASELINE === "1";
const evidence = path.resolve(`../../research/b03/evidence/${baseline ? "baseline" : "fixture"}`);
const runner = process.env.BURST_RUNNER_URL ?? "http://127.0.0.1:7320";
async function native(runId: string, required = true) {
  const response = await fetch(`${runner}/v1/runs/${runId}`, {
    headers: { Authorization: `Bearer ${process.env.BURST_RUNNER_TOKEN}` },
  });
  if (!required && response.status === 404) return { status: "not_submitted" };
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
async function group(page: Page, name: string) {
  await openNewGroup(page);
  const panel = page.getByTestId("side-panel");
  await panel.locator("label:has-text('Name') input").fill(name);
  await panel.getByRole("button", { name: "Alpha", exact: true }).click();
  await panel.getByRole("button", { name: "Beta", exact: true }).click();
  await panel.getByRole("button", { name: "Create group", exact: true }).click();
  await page.waitForURL(/\/app\/g\//);
  await expect(page.getByRole("combobox", { name: `Message ${name}` })).toBeVisible();
  return new URL(page.url()).pathname.split("/").at(-1)!;
}
async function exercise(page: Page, client: string) {
  await mkdir(evidence, { recursive: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signup(page, `b03-${client}-${Date.now()}@cadre.test`, "password12", "Research fixture");
  await page.waitForURL(/\/(onboarding|app)/);
  const alpha = await createNamedBot(page, "Alpha");
  await openNewBot(page);
  await page.getByLabel("Name", { exact: true }).fill("Beta");
  await page.getByRole("button", { name: "Create agent", exact: true }).click();
  await page.waitForURL(/\/app\/[^/]+$/);
  await expect(page.getByPlaceholder("Message Beta")).toBeVisible();
  const beta = new URL(page.url()).pathname.split("/").at(-1)!;
  expect(beta).not.toBe(alpha);
  const db = createDb(process.env.DATABASE_URL!);
  try {
    const assignment = await db.prisma.bot.findMany({
      where: { id: { in: [alpha, beta] } },
      select: { id: true, computerId: true },
    });
    expect(assignment).toHaveLength(2);
    const groupId = await group(page, "B03 project");
    await selectModel(page, "Alpha", "Fixture · alpha");
    await selectModel(page, "Beta", "Fixture · beta");
    const snap = () => rpc<any>(page, "threads/get", { groupId });
    const composer = () => page.getByRole("combobox", { name: "Message B03 project" });
    if (baseline) {
      expect(assignment.every((b) => b.computerId !== null)).toBe(true);
      // Controlled nullable-schema intervention; there is no product detach control.
      await db.prisma.bot.update({ where: { id: alpha }, data: { computerId: null } });
      await composer().fill("@Alpha Reply to this text without a computer");
      await composer().press("Enter");
      await expect.poll(async () => (await snap()).sessionRuns?.length ?? 0).toBeGreaterThan(0);
      await page.waitForTimeout(2500);
      const snapshot = await snap();
      const run = snapshot.sessionRuns.find((r: any) => r.botId === alpha);
      const trace = await native(run.id, false);
      expect(trace.status).toBe("not_submitted");
      await page.screenshot({
        path: path.join(evidence, `${client}-no-computer.png`),
        fullPage: true,
      });
      await writeFile(
        path.join(evidence, `${client}-dependency.json`),
        JSON.stringify(
          {
            stage: "B02 implementation baseline",
            assignment,
            intervention:
              "Only synthetic Alpha computerId cleared via database; no product detach exists",
            run,
            burst: trace,
            errors,
          },
          null,
          2,
        ),
      );
      return;
    }
    // The existing creation UI still assigns a record. Exercise the supported
    // nullable database state, then use only ordinary product controls to run.
    expect(assignment.every((b) => b.computerId !== null)).toBe(true);
    await db.prisma.bot.updateMany({
      where: { id: { in: [alpha, beta] } },
      data: { computerId: null },
    });
    const pairs: any[] = [];
    for (const cancel of [false, true]) {
      await composer().fill(
        "@Alpha Explain session identity and independent cancellation in this project with enough detail to observe overlapping output from two sessions.",
      );
      await composer().press("Enter");
      await expect
        .poll(async () =>
          (await snap()).activeRuns?.some((r: any) => r.botId === alpha && r.status === "running"),
        )
        .toBe(true);
      await composer().fill(
        "@Beta Explain separately why one session may continue while another stops and why reopening the workspace must preserve the original run identity.",
      );
      await composer().press("Enter");
      await expect
        .poll(
          async () => (await snap()).activeRuns?.filter((r: any) => r.status === "running").length,
        )
        .toBe(2);
      const active = (await snap()).activeRuns;
      const a = active.find((r: any) => r.botId === alpha),
        b = active.find((r: any) => r.botId === beta);
      await expect
        .poll(async () =>
          (await Promise.all([native(a.id), native(b.id)])).every((r) =>
            r.events.some((e: any) => e.type === "text"),
          ),
        )
        .toBe(true);
      const phase = cancel ? "cancel" : "complete";
      await page.screenshot({
        path: path.join(evidence, `${client}-${phase}-overlap.png`),
        fullPage: true,
      });
      await page.reload();
      await expect(page.getByRole("button", { name: "Stop Alpha", exact: true })).toBeVisible();
      const reattached = (await snap()).activeRuns.map((r: any) => r.id).sort();
      expect(reattached).toEqual([a.id, b.id].sort());
      if (cancel) await page.getByRole("button", { name: "Stop Alpha", exact: true }).click();
      await expect
        .poll(async () => (await native(a.id)).status, { timeout: 60000 })
        .toBe(cancel ? "cancelled" : "completed");
      await expect
        .poll(async () => (await native(b.id)).status, { timeout: 60000 })
        .toBe("completed");
      await expect.poll(async () => (await snap()).activeRuns.length).toBe(0);
      await page.reload();
      await expect(page.getByTestId(`model-session-${beta}`)).toContainText("completed");
      const reopened = await snap();
      expect(reopened.sessionRuns.map((r: any) => r.id).sort()).toEqual([a.id, b.id].sort());
      const traces = await Promise.all([native(a.id), native(b.id)]);
      const end = (r: any) =>
        r.events.find((e: any) => ["completed", "failed", "cancelled"].includes(e.status))
          .timestamp;
      for (const r of traces) {
        expect(r.events.filter((e: any) => e.status === "running")).toHaveLength(1);
        expect(
          r.events.find((e: any) => e.type === "text").timestamp <
            end(traces.find((t) => t.run_id !== r.run_id)),
        ).toBe(true);
      }
      expect(
        reopened.messages.some(
          (m: any) => m.runId === b.id && m.modelProvider === "fixture" && m.modelId === "beta",
        ),
      ).toBe(true);
      pairs.push({
        phase,
        reattached,
        reopenedRunIds: reopened.sessionRuns.map((r: any) => r.id),
        traces,
      });
      await page.screenshot({
        path: path.join(evidence, `${client}-${phase}-reopened.png`),
        fullPage: true,
      });
    }
    const secondGroupId = await group(page, "B03 second group");
    expect(secondGroupId).not.toBe(groupId);
    await expect(page.getByRole("combobox", { name: "Model for Alpha" })).toContainText(
      "Fixture · alpha",
    );
    await selectModel(page, "Alpha", "Fixture · beta");
    await page.goto(new URL(`/app/g/${groupId}`, page.url()).href);
    await expect(page.getByRole("combobox", { name: "Model for Alpha" })).toContainText(
      "Fixture · beta",
    );
    const oldRuns = (await snap()).sessionRuns;
    expect(oldRuns.find((r: any) => r.botId === alpha).modelId).toBe("alpha");
    await composer().fill("@Alpha Confirm the selected model in this group");
    await composer().press("Enter");
    await expect
      .poll(
        async () => {
          const r = (await snap()).sessionRuns.find((r: any) => r.botId === alpha);
          return (
            r?.id !== oldRuns.find((r: any) => r.botId === alpha).id && r?.status === "completed"
          );
        },
        { timeout: 60000 },
      )
      .toBe(true);
    const latest = await snap();
    const selectedRun = latest.sessionRuns.find((r: any) => r.botId === alpha);
    expect(
      latest.messages.some(
        (m: any) =>
          m.runId === pairs[0].traces[0].run_id &&
          m.modelProvider === "fixture" &&
          m.modelId === "alpha",
      ),
    ).toBe(true);
    expect(selectedRun.modelId).toBe("beta");
    const stored = await db.prisma.bot.findMany({
      where: { id: { in: [alpha, beta] } },
      select: { id: true, computerId: true, modelProvider: true, modelId: true },
    });
    expect(stored.every((b) => b.computerId === null)).toBe(true);
    expect(
      await db.prisma.computerExecutionLease.count({ where: { botId: { in: [alpha, beta] } } }),
    ).toBe(0);
    await page.screenshot({
      path: path.join(evidence, `${client}-shared-selection.png`),
      fullPage: true,
    });
    await writeFile(
      path.join(evidence, `${client}-trace.json`),
      JSON.stringify(
        {
          evidence: "deterministic fixtures; not live models",
          client,
          assignment,
          intervention:
            "Synthetic bot computerId cleared through database before normal composer execution; product creation still assigns computers",
          after: stored,
          pairs,
          sharedSelection: {
            groupId,
            secondGroupId,
            botId: alpha,
            scope: "Bot.modelProvider/modelId",
            previousRuns: oldRuns,
            subsequent: await native(selectedRun.id),
          },
          errors,
        },
        null,
        2,
      ),
    );
    expect(errors).toEqual([]);
  } finally {
    await db.prisma.$disconnect();
    await db.pool.end();
  }
}
test("web B03 text session protocol", async ({ page }) => {
  await exercise(page, "web");
});
test("desktop B03 text session protocol", async () => {
  test.skip(
    process.env.B03_DESKTOP !== "1" || process.env.B03_BASELINE === "1",
    "Enable when the Electron runtime and display are available",
  );
  const app = await electron.launch({
    chromiumSandbox: true,
    args: [
      ".",
      ...(process.env.B03_HEADLESS_ELECTRON === "1" ? ["--ozone-platform=headless"] : []),
    ],
    cwd: path.resolve("../desktop"),
    env: {
      ...process.env,
      CADRE_WEB_URL: process.env.PLAYWRIGHT_BASE_URL!,
      CADRE_PERFORMANCE_USER_DATA: path.resolve(
        `../../test-report/b03-desktop-profile-${Date.now()}`,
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
          headlessOzone: process.env.B03_HEADLESS_ELECTRON === "1",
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
