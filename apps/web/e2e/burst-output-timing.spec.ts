import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  _electron as electron,
  expect,
  type Page,
  test,
} from "@playwright/test";
import {
  openNewBot,
  openNewGroup,
  rpc,
  signup,
  useRendererRpc,
} from "./helpers";

test.use({ video: "off" });
test.setTimeout(180_000);
const live = process.env.B05_LIVE === "1";
const destination = path.resolve(process.env.B05_EVIDENCE_DIR!);
const observations = path.resolve(process.env.B05_OBSERVATIONS!);
const runner = process.env.BURST_RUNNER_URL!;
type Binding = {
  provider: string;
  id: string;
  label: string;
  evidence: string;
};
type Turn = {
  id: string;
  botId: string;
  status: string;
  modelId: string;
  modelProvider: string;
};
type Snapshot = {
  activeRuns: Turn[];
  sessionRuns: Turn[];
  messages: {
    id: string;
    runId?: string;
    role: string;
    blocks: { kind: string; text?: string }[];
  }[];
};

async function trace(id: string) {
  const res = await fetch(runner + "/v1/runs/" + id, {
    headers: { Authorization: "Bearer " + process.env.BURST_RUNNER_TOKEN },
  });
  expect(res.ok).toBe(true);
  const native = await res.json();
  const lines = async (file: string) =>
    (await readFile(path.join(observations, file), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  const samples = await lines("run-" + id + ".jsonl");
  const started = samples.find((e) => e.observation === "process_started");
  const child =
    !live && started ? await lines("child-" + started.pid + ".jsonl") : [];
  return { native, samples, child };
}

async function createAgent(page: Page, name: string, model: Binding) {
  await openNewBot(page);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Advanced settings" }).click();
  await page.getByRole("button", { name: "Text only", exact: true }).click();
  await page.getByRole("combobox", { name: "Model", exact: true }).click();
  await page.getByRole("option", { name: model.label, exact: true }).click();
  await page.getByRole("button", { name: "Create agent", exact: true }).click();
  await expect(page.getByPlaceholder("Message " + name)).toBeVisible();
}
async function createGroup(page: Page, name: string) {
  await openNewGroup(page);
  const panel = page.getByTestId("side-panel");
  await panel.locator("label:has-text('Name') input").fill(name);
  for (const who of ["Alpha", "Beta"])
    await panel.getByRole("button", { name: who, exact: true }).click();
  await panel
    .getByRole("button", { name: "Create group", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Message " + name }),
  ).toBeVisible();
  return new URL(page.url()).pathname.split("/").at(-1)!;
}

// Frame samples are scoped to one document. A reload starts another timeline.
function startSampling() {
  const win = window as typeof window & {
    b05Frames?: { origin: number; samples: unknown[] };
    b05Stop?: () => void;
  };
  win.b05Stop?.();
  const values = { origin: performance.timeOrigin, samples: [] as unknown[] };
  win.b05Frames = values;
  const previous = new Map<string, string>();
  let handle = 0;
  function sample() {
    const t = performance.now();
    const cards = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-testid^="model-session-"]',
      ),
    ];
    const active: string[] = [];
    for (const card of cards) {
      const run = card
        .querySelector('[data-testid="session-provenance"] .sr-only')
        ?.textContent?.replace(/^[ ·]+/, "");
      if (!run) continue;
      const status =
        card.firstElementChild?.lastElementChild?.textContent ?? "";
      if (card.querySelector('button[aria-label^="Stop "]')) active.push(run);
      if (previous.get("card-" + run) !== status) {
        values.samples.push({ kind: "card", run, t, status });
        previous.set("card-" + run, status);
      }
    }
    const clip = document
      .querySelector('[data-testid="transcript"]')
      ?.getBoundingClientRect();
    if (clip)
      for (const el of document.querySelectorAll<HTMLElement>(
        "[data-run-id] .rk-chat-markdown",
      )) {
        const row = el.closest<HTMLElement>("[data-run-id]")!;
        const run = row.dataset.runId!;
        const text = el.innerText.trim();
        if (!text || previous.get("text-" + run) === text) continue;
        const node = document
          .createTreeWalker(el, NodeFilter.SHOW_TEXT)
          .nextNode();
        if (!node || !node.textContent?.length) continue;
        const range = document.createRange();
        range.setStart(node, 0);
        range.setEnd(node, 1);
        const box = range.getBoundingClientRect(),
          x = box.x + box.width / 2,
          y = box.y + box.height / 2;
        if (
          !box.width ||
          x < clip.left ||
          x > clip.right ||
          y < clip.top ||
          y > clip.bottom ||
          !el.contains(document.elementFromPoint(x, y))
        )
          continue;
        previous.set("text-" + run, text);
        values.samples.push({
          kind: "visible_text",
          t,
          run,
          message: row.dataset.messageId,
          text,
          active: [...active],
        });
      }
    handle = requestAnimationFrame(sample);
  }
  sample();
  win.b05Stop = () => cancelAnimationFrame(handle);
}
async function frames(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          b05Frames: {
            origin: number;
            samples: { kind: string; run: string; text?: string; t: number }[];
          };
        }
      ).b05Frames,
  );
}

async function exercise(page: Page, client: string, build: object) {
  await mkdir(destination, { recursive: true });
  await signup(
    page,
    `b05-${client}-${Date.now()}@cadre.test`,
    "password12",
    "Research fixture",
  );
  await page.waitForURL(/\/(onboarding|app)/);
  await page.goto(new URL("/onboarding", page.url()).href);
  await page.getByRole("button", { name: "Close setup" }).click();
  await page.waitForURL(/setup-paused=1/);
  const catalog = (await rpc<{ models: Binding[] }>(page, "models/runner", {}))
    .models;
  const model = (provider: string, id: string) => {
    const m = catalog.find((m) => m.provider === provider && m.id === id);
    expect(m?.evidence).toBe(live ? "live" : "fixture");
    return m!;
  };
  const initial = live
    ? [model("codex", "gpt-5.4"), model("codex", "gpt-5.3-codex")]
    : [model("fixture", "alpha"), model("fixture", "beta")];
  const names = ["Alpha", "Beta"];
  for (const [i, name] of names.entries())
    await createAgent(page, name, initial[i]!);
  for (const phase of live
    ? ["complete", "cancel"]
    : ["incremental", "completion-only", "serial", "cancel"]) {
    const groupName = "B05 " + phase;
    const groupId = await createGroup(page, groupName);
    const bindings =
      live || phase === "incremental"
        ? initial
        : [model("cli-double", "late-alpha"), model("cli-double", "late-beta")];
    for (const [i, name] of names.entries()) {
      const selector = page.getByRole("combobox", {
        name: "Model for " + name,
      });
      if (!(await selector.innerText()).includes(bindings[i]!.label)) {
        await selector.click();
        await page
          .getByRole("option", { name: bindings[i]!.label, exact: true })
          .click();
        await expect(page.getByRole("listbox")).toBeHidden();
      }
      await expect(selector).toContainText(bindings[i]!.label);
      await expect(selector).toBeEnabled();
    }
    const snap = () => rpc<Snapshot>(page, "threads/get", { groupId });
    const send = async (name: string) => {
      const box = page.getByRole("combobox", { name: "Message " + groupName });
      await box.fill(
        "@" +
          name +
          " Describe how a clock can distinguish two observations in one short sentence.",
      );
      await box.press("Enter");
    };
    await page.evaluate(startSampling);
    const docs = [];
    await send("Alpha");
    await expect
      .poll(async () => (await snap()).activeRuns[0]?.status)
      .toBe("running");
    const a = (await snap()).activeRuns[0]!.id;
    if (phase === "serial")
      await expect
        .poll(
          async () =>
            (await snap()).sessionRuns.find((r) => r.id === a)?.status,
          { timeout: 30000 },
        )
        .toBe("completed");
    await send("Beta");
    await expect
      .poll(async () =>
        (await snap()).sessionRuns.some(
          (r) => r.id !== a && r.status === "running",
        ),
      )
      .toBe(true);
    const b = (await snap()).sessionRuns.find((r) => r.id !== a)!.id;
    if (phase === "cancel") {
      await expect(
        page.getByRole("button", { name: "Stop Alpha", exact: true }),
      ).toBeVisible();
      docs.push(await frames(page));
      await page.reload();
      await expect(
        page.getByRole("button", { name: "Stop Alpha", exact: true }),
      ).toBeVisible();
      await page.evaluate(startSampling);
      expect((await snap()).activeRuns.map((r) => r.id).sort()).toEqual(
        [a, b].sort(),
      );
      await page
        .getByRole("button", { name: "Stop Alpha", exact: true })
        .click();
    } else if (phase === "incremental" || phase === "completion-only") {
      await expect
        .poll(
          async () =>
            (await frames(page)).samples.some(
              (e) => e.run === a && e.kind === "visible_text",
            ),
          { timeout: 15000 },
        )
        .toBe(true);
      if (phase === "incremental")
        await expect
          .poll(async () =>
            (await frames(page)).samples.some(
              (e) => e.run === b && e.kind === "visible_text",
            ),
          )
          .toBe(true);
      await page.screenshot({
        path: path.join(destination, `${client}-${phase}.png`),
      });
    }
    await expect
      .poll(async () => (await snap()).activeRuns.length, { timeout: 90000 })
      .toBe(0);
    await expect
      .poll(
        async () =>
          (await frames(page)).samples.some(
            (e) => e.run === b && e.kind === "visible_text",
          ),
        { timeout: 10000 },
      )
      .toBe(true);
    const result = await snap();
    expect(result.sessionRuns.map((r) => r.id).sort()).toEqual([a, b].sort());
    const records = await Promise.all([trace(a), trace(b)]);
    for (const [i, id] of [a, b].entries()) {
      const expected =
        i === 0 && phase === "cancel" ? "cancelled" : "completed";
      const run = records[i]!.native;
      expect(run).toMatchObject({
        run_id: id,
        provider: bindings[i]!.provider,
        model: bindings[i]!.id,
        status: expected,
      });
      if (expected === "completed") {
        const durable = result.messages.find(
          (m) =>
            m.runId === id &&
            m.role === "bot" &&
            m.blocks.some((b) => b.kind === "text"),
        );
        const answer = run.events
          .filter((e: { type: string }) => e.type === "text")
          .map((e: { text: string }) => e.text)
          .join("")
          .trim();
        expect(answer).not.toBe("");
        expect(
          durable?.blocks
            .filter((b) => b.kind === "text")
            .map((b) => b.text)
            .join("")
            .trim(),
        ).toBe(answer);
        if (!live && phase !== "incremental")
          expect(answer).toBe("Completed reply from " + bindings[i]!.id + ".");
      }
    }
    docs.push(await frames(page));
    await page.reload();
    await expect(
      page.getByRole("combobox", { name: "Message " + groupName }),
    ).toBeVisible();
    const reopened = await snap();
    expect(reopened.sessionRuns.map((r) => r.id).sort()).toEqual([a, b].sort());
    expect(reopened.messages.filter((m) => m.role === "user")).toHaveLength(2);
    await writeFile(
      path.join(destination, `${client}-${phase}.json`),
      JSON.stringify(
        {
          client,
          build,
          phase,
          provenance: live
            ? "authenticated provider attempt"
            : "deterministic control",
          records,
          documents: docs,
          activeReloadIds: phase === "cancel" ? [a, b] : null,
          reopened: reopened.sessionRuns.map((r) => ({
            id: r.id,
            status: r.status,
            model: r.modelId,
            provider: r.modelProvider,
          })),
        },
        null,
        2,
      ) + "\n",
    );
  }
}

test("web output timing", async ({ page, browser }) =>
  exercise(page, "web", { chromium: browser.version() }));
test("desktop output timing", async () => {
  const app = await electron.launch({
    chromiumSandbox: true,
    cwd: path.resolve("../desktop"),
    args: [".", "--ozone-platform=headless"],
    env: {
      ...process.env,
      CADRE_WEB_URL: new URL("/sign-up", process.env.PLAYWRIGHT_BASE_URL!).href,
      CADRE_DISABLE_AUTO_UPDATE: "1",
      CADRE_PERFORMANCE_USER_DATA: path.resolve(
        "../../test-report/b05-" + Date.now(),
      ),
    },
  });
  try {
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some(
            (w) =>
              w.isVisible() &&
              w.webContents
                .getURL()
                .startsWith(process.env.PLAYWRIGHT_BASE_URL!),
          ),
        ),
      )
      .toBe(true);
    const mainId = await app.evaluate(
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().find(
          (w) =>
            w.isVisible() &&
            w.webContents.getURL().startsWith(process.env.PLAYWRIGHT_BASE_URL!),
        )!.id,
    );
    let page: Page | undefined;
    for (const candidate of app.windows()) {
      if (!candidate.url().startsWith(process.env.PLAYWRIGHT_BASE_URL!))
        continue;
      const window = await app.browserWindow(candidate);
      if ((await window.evaluate((w) => w.id)) === mainId) page = candidate;
      await window.dispose();
    }
    if (!page)
      throw new Error("Could not identify visible Electron product window");
    await expect(
      page.getByRole("heading", { name: "Create your Cadre" }),
    ).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 900 });
    useRendererRpc(page);
    await exercise(
      page,
      "desktop",
      await app.evaluate(({ app, BrowserWindow }) => ({
        electron: process.versions.electron,
        chromium: process.versions.chrome,
        platform: process.platform,
        packaged: app.isPackaged,
        sandbox:
          BrowserWindow.getAllWindows()[0]!.webContents.getLastWebPreferences()
            .sandbox,
        ozone: "headless",
      })),
    );
  } finally {
    await app.close();
  }
});
