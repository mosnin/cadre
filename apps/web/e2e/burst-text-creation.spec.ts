import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron as electron, expect, type Page, test } from "@playwright/test";
import { createDb } from "../../../packages/db/src/client";
import {
  createNamedBot,
  useRendererRpc as enableRendererRpc,
  openNewBot,
  openNewGroup,
  rpc,
  signup,
} from "./helpers";

test.use({ video: "off" });
test.setTimeout(180000);
const live = process.env.B04_LIVE === "1";
const evidence = path.resolve(`../../research/b04/evidence/${live ? "live" : "fixture"}`);
const binding = live
  ? { provider: "codex", alpha: "gpt-5.4", beta: "gpt-5.3-codex" }
  : { provider: "fixture", alpha: "alpha", beta: "beta" };
const runner = process.env.BURST_RUNNER_URL ?? "http://127.0.0.1:7321";
async function native(runId: string) {
  const response = await fetch(`${runner}/v1/runs/${runId}`, {
    headers: { Authorization: `Bearer ${process.env.BURST_RUNNER_TOKEN}` },
  });
  expect(response.ok).toBeTruthy();
  return response.json();
}
async function createTextAgent(page: Page, name: string, modelId: string, client: string) {
  await openNewBot(page);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Advanced settings" }).click();
  await page.getByRole("button", { name: "Text only", exact: true }).click();
  const selector = page.getByRole("combobox", { name: "Model", exact: true });
  await selector.click();
  const host = await rpc<{
    models: { provider: string; id: string; label: string }[];
  }>(page, "models/runner", {});
  const label = host.models.find((m) => m.provider === binding.provider && m.id === modelId)?.label;
  expect(label).toBeTruthy();
  await page.getByRole("option", { name: label!, exact: true }).click();
  await expect(page.getByRole("listbox")).toBeHidden();
  await expect(selector).toContainText(label!);
  if (name === "Alpha")
    await page.screenshot({
      animations: "disabled",
      path: path.join(evidence, `${client}-creation.png`),
    });
  await page.getByRole("button", { name: "Create agent", exact: true }).click();
  await expect(page.getByPlaceholder(`Message ${name}`)).toBeVisible();
  await expect(page.getByTitle("Agent computer")).toHaveCount(0);
  return new URL(page.url()).pathname.split("/").at(-1)!;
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
  await signup(page, `b04-${client}-${Date.now()}@cadre.test`, "password12", "Research fixture");
  await page.waitForURL(/\/(onboarding|app)/);
  await page.goto(new URL("/onboarding", page.url()).href);
  await page.getByRole("button", { name: "Close setup" }).click();
  await page.waitForURL(/setup-paused=1/);
  const { spaceId } = await rpc<{ spaceId: string }>(page, "me", {});
  const db = createDb(process.env.DATABASE_URL!);
  try {
    const computers = () => db.prisma.computer.count({ where: { spaceId } });
    const before = await computers();
    expect(before).toBe(0);
    const alpha = await createTextAgent(page, "Alpha", binding.alpha, client);
    const beta = await createTextAgent(page, "Beta", binding.beta, client);
    expect(alpha).not.toBe(beta);
    await expect(rpc(page, "computer/boot", { botId: alpha })).rejects.toThrow("computer/boot 404");
    const assignment = await db.prisma.bot.findMany({
      where: { id: { in: [alpha, beta] } },
      select: {
        id: true,
        computerId: true,
        modelId: true,
        modelProvider: true,
      },
    });
    expect(assignment).toHaveLength(2);
    expect(assignment.every((b) => b.computerId === null)).toBe(true);
    expect(await computers()).toEqual(before);
    const createBindings = assignment.map(({ id, modelId, modelProvider }) => [
      id,
      modelId,
      modelProvider,
    ]);
    expect(createBindings).toEqual(
      expect.arrayContaining([
        [alpha, binding.alpha, binding.provider],
        [beta, binding.beta, binding.provider],
      ]),
    );
    const individual = page.getByRole("combobox", { name: "Message Beta", exact: true });
    await individual.fill("Reply briefly to confirm that this text-only session works.");
    await individual.press("Enter");
    const directRun = () =>
      db.prisma.run.findFirst({
        where: { botId: beta },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true },
      });
    await expect
      .poll(async () => (await directRun())?.status, { timeout: 60000 })
      .toBe("completed");
    const individualTrace = await native((await directRun())!.id);
    expect(individualTrace).toMatchObject({
      provider: binding.provider,
      model: binding.beta,
      status: "completed",
    });
    expect(individualTrace.events.some((event: any) => event.type === "text" && event.text)).toBe(
      true,
    );
    const groupId = await group(page, "B04 project");
    const snap = () => rpc<any>(page, "threads/get", { groupId });
    const composer = () => page.getByRole("combobox", { name: "Message B04 project" });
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
      await expect(page.getByRole("button", { name: "Stop Alpha", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Stop Beta", exact: true })).toBeVisible();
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
          (m: any) =>
            m.runId === b.id && m.modelProvider === binding.provider && m.modelId === binding.beta,
        ),
      ).toBe(true);
      expect(traces.map((r) => [r.provider, r.model])).toEqual([
        [binding.provider, binding.alpha],
        [binding.provider, binding.beta],
      ]);
      if (!cancel)
        expect(
          reopened.messages.some(
            (m: any) =>
              m.runId === a.id &&
              m.modelProvider === binding.provider &&
              m.modelId === binding.alpha,
          ),
        ).toBe(true);
      expect(await db.prisma.run.count({ where: { threadId: reopened.threadId } })).toBe(
        cancel ? 4 : 2,
      );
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
    const stored = await db.prisma.bot.findMany({
      where: { id: { in: [alpha, beta] } },
      select: {
        id: true,
        computerId: true,
        modelProvider: true,
        modelId: true,
      },
    });
    expect(stored.every((b) => b.computerId === null)).toBe(true);
    expect(
      await db.prisma.computerExecutionLease.count({
        where: { botId: { in: [alpha, beta] } },
      }),
    ).toBe(0);
    const after = await computers();
    expect(after).toBe(0);
    const control = await createNamedBot(page, "Computer control");
    const assigned = await db.prisma.bot.findUniqueOrThrow({
      where: { id: control },
      select: { spaceId: true, computerId: true },
    });
    expect(assigned.spaceId).toBe(spaceId);
    expect(assigned.computerId).toBeTruthy();
    const boot = await rpc<{ state: string }>(page, "computer/boot", { botId: control });
    expect(boot.state).toBe("running");
    expect(await computers()).toBe(1);
    await writeFile(
      path.join(evidence, `${client}-trace.json`),
      JSON.stringify(
        {
          client,
          evidence: live ? "live provider attempt" : "deterministic fixture",
          assignment,
          after: stored,
          creation: "New agent form; read-only database observations",
          runner: runner.startsWith("http://127.0.0.1:") ? "loopback Burst" : "configured",
          computerControl: {
            authorizedBoot: boot.state,
            unassignedBootHttp: 404,
            computerRecordsBefore: before,
            computerRecordsAfterTextTurns: after,
            computerRecordsAfterAssignedControl: await computers(),
            textAgentLeaseCount: 0,
          },
          individualTrace,
          pairs,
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
test("web B04 text session protocol", async ({ page }) => {
  await exercise(page, "web");
});
test("desktop B04 text session protocol", async () => {
  test.skip(
    process.env.B04_DESKTOP !== "1",
    "Enable when the Electron runtime and display are available",
  );
  const app = await electron.launch({
    chromiumSandbox: true,
    args: [
      ".",
      ...(process.env.B04_HEADLESS_ELECTRON === "1" ? ["--ozone-platform=headless"] : []),
    ],
    cwd: path.resolve("../desktop"),
    env: {
      ...process.env,
      CADRE_WEB_URL: process.env.PLAYWRIGHT_BASE_URL!,
      CADRE_PERFORMANCE_USER_DATA: path.resolve(
        `../../test-report/b04-desktop-profile-${Date.now()}`,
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
    expect(security).toEqual({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    });
    enableRendererRpc(page);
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
          headlessOzone: process.env.B04_HEADLESS_ELECTRON === "1",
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

// Intervene only in this regression check. The client evidence above uses normal requests.
test("creation keeps its conversation when an earlier workspace list arrives late", async ({
  page,
}) => {
  await signup(page, `b04-list-${Date.now()}@cadre.test`, "password12", "Research fixture");
  await page.waitForURL(/\/(onboarding|app)/);
  await createNamedBot(page, "Existing");
  await openNewBot(page);
  await page.getByLabel("Name", { exact: true }).fill("New conversation");
  let notifyHeld!: () => void;
  const held = new Promise<void>((resolve) => {
    notifyHeld = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/rpc/spaces/list",
    async (route) => {
      const response = await route.fetch();
      notifyHeld();
      await gate;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  try {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await held;
    await page.getByRole("button", { name: "Create agent", exact: true }).click();
    await expect(page.getByPlaceholder("Message New conversation")).toBeVisible();
    const arrived = page.waitForResponse((res) => res.url().endsWith("/rpc/spaces/list"));
    release();
    await arrived;
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(page.getByPlaceholder("Message New conversation")).toBeVisible();
  } finally {
    release();
  }
});
