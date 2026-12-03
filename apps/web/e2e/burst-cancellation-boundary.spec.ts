import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron, expect, type Page, test } from "@playwright/test";
import {
  openNewBot,
  openNewGroup,
  rpc,
  signup,
  useRendererRpc,
} from "./helpers";

test.setTimeout(150_000);
test.use({ video: "off" });

const root = process.env.B06_STATE_DIR!;
const destination = process.env.B06_EVIDENCE_DIR!;
const endpoint = process.env.BURST_RUNNER_URL!;
const headers = { Authorization: "Bearer " + process.env.BURST_RUNNER_TOKEN };
const file = (name: string) => path.join(root, "controls", name);
const release = (name: string) => writeFile(file(name), "");
const answer = (who: string) => "B06 answer from " + who.toLowerCase() + ".";
const names = ["Alpha", "Beta"];
type Run = { id: string; modelId: string; status: string };
type Message = {
  role: string;
  runId?: string;
  blocks: { kind: string; text?: string }[];
};
type Thread = { sessionRuns: Run[]; activeRuns: Run[]; messages: Message[] };
type Sample = {
  observation: string;
  mono_ns: number;
  pid?: number;
  returncode?: number;
  kind?: string;
  status?: string;
  item_type?: string;
};

async function recorded(id: string): Promise<Sample[]> {
  const s = await readFile(file(id + ".jsonl"), "utf8");
  return s
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}
async function native(id: string) {
  const resp = await fetch(endpoint + "/v1/runs/" + id, { headers });
  expect(resp.ok).toBe(true);
  return resp.json();
}
async function finish(id: string) {
  const child = (await recorded(id)).find(
    (e) => e.observation === "process_started",
  );
  expect(child?.pid).toBeTruthy();
  await release("child-" + child!.pid + ".finish");
}
async function createAgent(page: Page, who: string) {
  await openNewBot(page);
  await page.getByLabel("Name", { exact: true }).fill(who);
  await page.getByRole("button", { name: "Advanced settings" }).click();
  await page.getByRole("button", { name: "Text only", exact: true }).click();
  await page.getByRole("combobox", { name: "Model", exact: true }).click();
  await page
    .getByRole("option", {
      name: "B06 fixture · " + who.toLowerCase(),
      exact: true,
    })
    .click();
  await page.getByRole("button", { name: "Create agent", exact: true }).click();
  await expect(page.getByPlaceholder("Message " + who)).toBeVisible();
}
async function createGroup(page: Page, title: string) {
  await openNewGroup(page);
  const panel = page.getByTestId("side-panel");
  await panel.locator("label:has-text('Name') input").fill(title);
  for (const who of names)
    await panel.getByRole("button", { name: who, exact: true }).click();
  await panel
    .getByRole("button", { name: "Create group", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Message " + title }),
  ).toBeVisible();
  return new URL(page.url()).pathname.split("/").at(-1)!;
}
async function visible(page: Page, id: string, expected: string) {
  return page.locator(`[data-run-id="${id}"] .rk-chat-markdown`).evaluateAll(
    (els, text) =>
      els.some((el) => {
        if ((el as HTMLElement).innerText.trim() !== text) return false;
        const leaf = document
          .createTreeWalker(el, NodeFilter.SHOW_TEXT)
          .nextNode();
        if (!leaf?.textContent) return false;
        const range = document.createRange();
        range.setStart(leaf, 0);
        range.setEnd(leaf, 1);
        const r = range.getBoundingClientRect();
        return (
          r.width > 0 &&
          el.contains(
            document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
          )
        );
      }),
    expected,
  );
}
async function exercise(page: Page, client: string, build: object) {
  await mkdir(destination, { recursive: true });
  const catalog = await fetch(endpoint + "/v1/hello", { headers }).then((r) =>
    r.json(),
  );
  expect(catalog.models.map((m: { evidence: string }) => m.evidence)).toEqual([
    "fixture",
    "fixture",
  ]);
  await signup(
    page,
    `b06-${client}-${Date.now()}@cadre.test`,
    "password12",
    "Research fixture",
  );
  await page.waitForURL(/\/(onboarding|app)/);
  await page.goto(new URL("/onboarding", page.url()).href);
  await page.getByRole("button", { name: "Close setup" }).click();
  await page.waitForURL(/setup-paused=1/);
  for (const who of names) await createAgent(page, who);
  for (const phase of ["before-commit", "after-visible", "complete"]) {
    const title = "B06 " + phase;
    const groupId = await createGroup(page, title);
    const snap = () => rpc<Thread>(page, "threads/get", { groupId });
    const box = page.getByRole("combobox", { name: "Message " + title });
    const ids: string[] = [];
    for (const who of names) {
      await box.fill("@" + who + " Return the fixture answer.");
      await box.press("Enter");
      const current = async () =>
        (await snap()).sessionRuns.find((r) => r.modelId === who.toLowerCase());
      await expect.poll(async () => (await current())?.status).toBe("running");
      const id = (await current())!.id;
      await expect
        .poll(() =>
          access(file(id + ".received")).then(
            () => true,
            () => false,
          ),
        )
        .toBe(true);
      ids.push(id);
    }
    const [a, b] = ids as [string, string];
    await page.reload();
    await expect(box).toBeVisible();
    expect((await snap()).activeRuns.map((r) => r.id).sort()).toEqual(
      [...ids].sort(),
    );
    const initial = await native(a);
    expect(
      initial.events.filter((e: { type: string }) => e.type === "text"),
    ).toHaveLength(0);
    if (phase !== "before-commit") {
      await release(a + ".release");
      await expect
        .poll(() => visible(page, a, answer("Alpha")), { timeout: 10000 })
        .toBe(true);
    }
    const alphaVisibleBefore = await visible(page, a, answer("Alpha"));
    expect(alphaVisibleBefore).toBe(phase !== "before-commit");
    await expect(
      page.getByRole("button", { name: "Stop Alpha", exact: true }),
    ).toBeVisible();
    if (phase === "after-visible")
      await page.screenshot({
        path: path.join(destination, client + "-visible-before-stop.png"),
      });
    if (phase === "complete") {
      await finish(a);
    } else {
      await page
        .getByRole("button", { name: "Stop Alpha", exact: true })
        .click();
      await expect.poll(async () => (await native(a)).status).toBe("cancelled");
      if (phase === "before-commit") await release(a + ".release");
    }
    await expect
      .poll(async () =>
        (await recorded(a)).some(
          (e) => e.observation === "process_exit_observed",
        ),
      )
      .toBe(true);
    expect((await native(b)).status).toBe("running");
    await release(b + ".release");
    await finish(b);
    await expect.poll(async () => (await snap()).activeRuns.length).toBe(0);
    await expect.poll(() => visible(page, b, answer("Beta"))).toBe(true);
    const alphaVisibleAfter = await visible(page, a, answer("Alpha"));
    await page.reload();
    await expect(box).toBeVisible();
    await expect.poll(() => visible(page, b, answer("Beta"))).toBe(true);
    const reopened = await snap();
    expect(reopened.sessionRuns.map((r) => r.id).sort()).toEqual(
      [...ids].sort(),
    );
    expect(reopened.messages.filter((m) => m.role === "user")).toHaveLength(2);
    const alphaVisibleReopened = await visible(page, a, answer("Alpha"));
    const runs = [];
    for (const [i, id] of ids.entries()) {
      const journal = await native(id);
      const observed = await recorded(id);
      const expected =
        i === 0 && phase !== "complete" ? "cancelled" : "completed";
      expect(journal.status).toBe(expected);
      expect(reopened.sessionRuns.find((r) => r.id === id)?.status).toBe(
        expected,
      );
      expect(observed.some((e) => e.observation === "gate_timeout")).toBe(
        false,
      );
      const when = (e: Sample) => e.mono_ns;
      const moment = (filter: (s: Sample) => boolean) =>
        when(observed.find(filter)!);
      const receipt = moment((e) => e.item_type === "agent_message");
      const gate = moment((e) => e.observation === "receipt_gate_released");
      const terminal = moment((e) => e.status === expected);
      expect(receipt).toBeLessThan(gate);
      const text = journal.events
        .filter((e: { type: string }) => e.type === "text")
        .map((e: { text: string }) => e.text);
      if (i === 0 && phase === "before-commit") {
        expect(text).toEqual([]);
        expect(receipt).toBeLessThan(terminal);
        expect(terminal).toBeLessThan(gate);
      } else {
        expect(text).toEqual([answer(names[i]!)]);
        const commit = moment(
          (e) => e.kind === "text" && e.observation === "journal_committed",
        );
        expect(gate).toBeLessThan(commit);
        expect(commit).toBeLessThan(terminal);
      }
      expect(
        observed.find((e) => e.observation === "process_exit_observed")
          ?.returncode,
      ).toBe(expected === "cancelled" ? -15 : 0);
      runs.push({ journal, observed });
    }
    const durable = reopened.messages
      .filter((m) => m.runId && ids.includes(m.runId))
      .map((m) => ({
        run: m.runId,
        role: m.role,
        blocks: m.blocks.map(({ kind, text }) => ({ kind, text })),
      }));
    await writeFile(
      path.join(destination, `${client}-${phase}.json`),
      JSON.stringify(
        {
          provenance: "local deterministic CLI doubles",
          client,
          build,
          phase,
          ids,
          runs,
          activeReloadIds: ids,
          reopened: reopened.sessionRuns.map(({ id, status, modelId }) => ({
            id,
            status,
            modelId,
          })),
          alphaVisibleBefore,
          alphaVisibleAfter,
          alphaVisibleReopened,
          durable,
        },
        null,
        2,
      ) + "\n",
    );
  }
}
test("web cancellation boundary", async ({ page, browser }) =>
  exercise(page, "web", { chromium: browser.version() }));
test("desktop cancellation boundary", async () => {
  const app = await _electron.launch({
    chromiumSandbox: true,
    cwd: path.resolve("../desktop"),
    args: [".", "--ozone-platform=headless"],
    env: {
      ...process.env,
      CADRE_WEB_URL: new URL("/sign-up", process.env.PLAYWRIGHT_BASE_URL!).href,
      CADRE_DISABLE_AUTO_UPDATE: "1",
      CADRE_PERFORMANCE_USER_DATA: path.resolve(
        "../../test-report/b06-" + Date.now(),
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
