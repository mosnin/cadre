import type { AdapterContext, EnvironmentCapabilities } from "@cadre/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import {
  EnvironmentService,
  environmentDigest,
  MemoryEnvironmentStore,
  readEnvironmentSpec,
} from "./environments.js";
import { FakeEnvironmentSandbox } from "./fake-environments.js";

const SPEC = {
  repository: { url: "https://github.com/acme/app", commit: "a".repeat(40) },
  image: { ref: "toolchain", digest: `sha256:${"b".repeat(64)}` },
  network: "egress",
};
const ADA = { spaceId: "space-a", botId: "bot-a" };
const BOB = { spaceId: "space-b", botId: "bot-b" };
const ctx = (): AdapterContext => ({
  operationId: "op",
  traceId: "trace",
  spaceId: "space",
  userId: "user",
  signal: AbortSignal.timeout(10_000),
});
const base64 = (value: string) => Buffer.from(value).toString("base64");
const text = (value: string) => Buffer.from(value, "base64").toString();

function setup(
  options: {
    capabilities?: EnvironmentCapabilities;
    maxLive?: number;
    operationDeadlineMs?: number;
    claimHeartbeatMs?: number;
  } = {},
) {
  const provider = new FakeEnvironmentSandbox(options.capabilities);
  let clock = new Date("2026-12-14T00:00:00Z");
  const store = new MemoryEnvironmentStore(() => clock);
  const service = new EnvironmentService({
    provider,
    store,
    maxLive: options.maxLive,
    now: () => clock,
    operationDeadlineMs: options.operationDeadlineMs,
    claimHeartbeatMs: options.claimHeartbeatMs,
  });
  return {
    provider,
    store,
    service,
    advance: (ms: number) => (clock = new Date(clock.getTime() + ms)),
  };
}

async function status(work: Promise<unknown>): Promise<number> {
  try {
    await work;
  } catch (error) {
    return (error as { status: number }).status;
  }
  return 200;
}

describe("the environment service", () => {
  it("answers a repeated key with the first result and makes one sandbox", async () => {
    const { provider, service } = setup();
    const [a, b] = await Promise.all([
      service.create(ADA, { spec: SPEC, idempotencyKey: "same" }, ctx()),
      service.create(ADA, { spec: SPEC, idempotencyKey: "same" }, ctx()).catch((error) => error),
    ]);
    const again = await service.create(ADA, { spec: SPEC, idempotencyKey: "same" }, ctx());
    expect(again).toEqual(a);
    // The concurrent call either waited for nothing and saw the result, or was told it is still running.
    expect(b.environment ? b : b.status).toEqual(b.environment ? a : 409);
    expect(provider.trees.size).toBe(1);
    expect(a.environment.digest).toBe(environmentDigest(readEnvironmentSpec(SPEC)));
  });

  it("frees a key whose work failed, so the same key can be tried again", async () => {
    const { provider, service } = setup();
    const create = provider.create.bind(provider);
    let failures = 1;
    provider.create = async (...args) => {
      if (failures-- > 0) throw new Error("the provider fell over");
      return create(...args);
    };
    expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx()))).toBe(503);
    const made = await service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx());
    expect(made.environment.id).toMatch(/^cenv_/);
  });

  it("snapshots, forks independent children and keeps the parent", async () => {
    const { service } = setup();
    const { environment } = await service.create(ADA, { spec: SPEC, idempotencyKey: "c" }, ctx());
    await service.writeFile(
      ADA,
      { environmentId: environment.id, path: "work.txt", contentBase64: base64("prepared") },
      ctx(),
    );
    const { snapshot } = await service.snapshot(
      ADA,
      { environmentId: environment.id, idempotencyKey: "s" },
      ctx(),
    );
    const { environments } = await service.fork(
      ADA,
      { snapshotId: snapshot.id, count: 3, idempotencyKey: "f" },
      ctx(),
    );
    expect(environments).toHaveLength(3);
    expect(
      environments.every(
        (child) => child.forkedFrom === snapshot.id && child.digest === environment.digest,
      ),
    ).toBe(true);
    for (const [i, child] of environments.entries())
      await service.writeFile(
        ADA,
        { environmentId: child.id, path: "work.txt", contentBase64: base64(`child ${i}`) },
        ctx(),
      );
    for (const [i, child] of environments.entries())
      expect(
        text(
          (await service.readFile(ADA, { environmentId: child.id, path: "work.txt" }, ctx()))
            .contentBase64,
        ),
      ).toBe(`child ${i}`);
    expect(
      text(
        (await service.readFile(ADA, { environmentId: environment.id, path: "work.txt" }, ctx()))
          .contentBase64,
      ),
    ).toBe("prepared");
    // A replayed fork answers with the same children even after the snapshot is deleted.
    await service.deleteSnapshot(ADA, { snapshotId: snapshot.id, idempotencyKey: "d" }, ctx());
    expect(
      (await service.fork(ADA, { snapshotId: snapshot.id, count: 3, idempotencyKey: "f" }, ctx()))
        .environments,
    ).toEqual(environments);
    expect(
      await status(
        service.fork(ADA, { snapshotId: snapshot.id, count: 1, idempotencyKey: "f2" }, ctx()),
      ),
    ).toBe(404);
  });

  it("runs a command with stdin and an environment, and logs only the program's name", async () => {
    const { service } = setup();
    const { environment } = await service.create(ADA, { spec: SPEC, idempotencyKey: "c" }, ctx());
    const piped = await service.exec(
      ADA,
      { environmentId: environment.id, argv: ["cat"], stdin: "from stdin", timeoutMs: 5_000 },
      ctx(),
    );
    expect(piped.events).toEqual([
      { type: "stdout", data: "from stdin" },
      expect.objectContaining({ type: "exit", code: 0, timedOut: false }),
    ]);
    const printed = await service.exec(
      ADA,
      {
        environmentId: environment.id,
        argv: ["printenv", "TOKEN"],
        env: { TOKEN: "hunter2-secret" },
        timeoutMs: 5_000,
      },
      ctx(),
    );
    expect(printed.events[0]).toEqual({ type: "stdout", data: "hunter2-secret\n" });
    const { lines } = await service.logs(ADA, { environmentId: environment.id });
    expect(lines.some((line) => line.startsWith("exec printenv exited 0"))).toBe(true);
    expect(lines.join("\n")).not.toContain("hunter2");
  });

  it("keeps one agent's environments away from every other agent", async () => {
    const { service } = setup();
    const { environment } = await service.create(ADA, { spec: SPEC, idempotencyKey: "c" }, ctx());
    // The same key in another scope is another operation.
    const theirs = await service.create(BOB, { spec: SPEC, idempotencyKey: "c" }, ctx());
    expect(theirs.environment.id).not.toBe(environment.id);
    const id = environment.id;
    for (const call of [
      service.readFile(BOB, { environmentId: id, path: "README.md" }, ctx()),
      service.files(BOB, { environmentId: id }, ctx()),
      service.exec(BOB, { environmentId: id, argv: ["true"], timeoutMs: 1_000 }, ctx()),
      service.writeFile(BOB, { environmentId: id, path: "x", contentBase64: "" }, ctx()),
      service.snapshot(BOB, { environmentId: id, idempotencyKey: "s" }, ctx()),
      service.destroy(BOB, { environmentId: id, idempotencyKey: "d" }, ctx()),
      service.logs(BOB, { environmentId: id }),
    ])
      expect(await status(call)).toBe(404);
    expect(
      await status(
        service.exec(ADA, { environmentId: id, argv: ["true"], timeoutMs: 1_000 }, ctx()),
      ),
    ).toBe(200);
  });

  it("refuses what it cannot keep: bad input, unpinned images, too many, no isolation, expired", async () => {
    const { service, advance } = setup({ maxLive: 2 });
    const create = (spec: unknown, key: string) =>
      service.create(ADA, { spec, idempotencyKey: key }, ctx());
    expect(await status(create(SPEC, ""))).toBe(400);
    expect(await status(create({ ...SPEC, image: { ref: "toolchain" } }, "unpinned"))).toBe(400);
    expect(
      await status(
        create({ ...SPEC, repository: { url: "file:///etc", commit: "a".repeat(40) } }, "file"),
      ),
    ).toBe(400);
    expect(
      await status(
        create({ ...SPEC, secrets: [{ name: "NPM_TOKEN", ref: "plain-value" }] }, "value"),
      ),
    ).toBe(400);
    expect(
      await status(
        create({ ...SPEC, fixture: { ref: "f", digest: `sha256:${"c".repeat(64)}` } }, "fixture"),
      ),
    ).toBe(501);
    const { environment } = await create(SPEC, "one");
    await create(SPEC, "two");
    expect(await status(create(SPEC, "three"))).toBe(409);
    const exec = (input: Record<string, unknown>) =>
      service.exec(
        ADA,
        { environmentId: environment.id, argv: ["true"], timeoutMs: 1_000, ...input },
        ctx(),
      );
    expect(await status(exec({ env: { LD_PRELOAD: "/x.so" } }))).toBe(400);
    expect(await status(exec({ timeoutMs: 0 }))).toBe(400);
    expect(await status(exec({ cwd: "../up" }))).toBe(400);
    expect(
      await status(
        service.readFile(ADA, { environmentId: environment.id, path: "/etc/passwd" }, ctx()),
      ),
    ).toBe(400);
    expect(
      await status(
        service.writeFile(
          ADA,
          { environmentId: environment.id, path: "a", contentBase64: "not base64!" },
          ctx(),
        ),
      ),
    ).toBe(400);
    advance(61 * 60_000);
    expect(await status(exec({}))).toBe(404);
    expect(await status(create(SPEC, "after"))).toBe(200);

    const isolated = setup({
      capabilities: {
        snapshot: "none",
        fork: { supported: false, copyOnWrite: false, maxChildren: 0 },
        networkIsolation: false,
        outboundOnly: false,
        regions: [],
      },
    });
    expect(
      await status(
        isolated.service.create(
          ADA,
          { spec: { ...SPEC, network: "none" }, idempotencyKey: "n" },
          ctx(),
        ),
      ),
    ).toBe(501);
    const made = await isolated.service.create(ADA, { spec: SPEC, idempotencyKey: "e" }, ctx());
    expect(
      await status(
        isolated.service.snapshot(
          ADA,
          { environmentId: made.environment.id, idempotencyKey: "s" },
          ctx(),
        ),
      ),
    ).toBe(501);
    expect(
      await status(
        isolated.service.fork(ADA, { snapshotId: "csnap_x", count: 1, idempotencyKey: "f" }, ctx()),
      ),
    ).toBe(501);
  });

  it("destroys once, and a repeated destroy answers the same", async () => {
    const { provider, service } = setup();
    const { environment } = await service.create(ADA, { spec: SPEC, idempotencyKey: "c" }, ctx());
    expect(
      await service.destroy(ADA, { environmentId: environment.id, idempotencyKey: "d" }, ctx()),
    ).toEqual({ ok: true });
    expect(
      await service.destroy(ADA, { environmentId: environment.id, idempotencyKey: "d" }, ctx()),
    ).toEqual({ ok: true });
    expect(provider.trees.size).toBe(0);
    expect(
      await status(
        service.destroy(ADA, { environmentId: environment.id, idempotencyKey: "d2" }, ctx()),
      ),
    ).toBe(404);
  });

  it("reports the provider's capabilities, and says secrets reach a process", () => {
    expect(setup().service.capabilities()).toMatchObject({
      secrets: true,
      fork: { supported: true },
    });
  });

  it("answers a replayed snapshot with the snapshot it took, after its source is destroyed", async () => {
    const { service } = setup();
    const { environment } = await service.create(ADA, { spec: SPEC, idempotencyKey: "c" }, ctx());
    const first = await service.snapshot(
      ADA,
      { environmentId: environment.id, idempotencyKey: "s" },
      ctx(),
    );
    await service.destroy(ADA, { environmentId: environment.id, idempotencyKey: "d" }, ctx());
    expect(
      await service.snapshot(ADA, { environmentId: environment.id, idempotencyKey: "s" }, ctx()),
    ).toEqual(first);
    // A new key still needs a live source.
    expect(
      await status(
        service.snapshot(ADA, { environmentId: environment.id, idempotencyKey: "s2" }, ctx()),
      ),
    ).toBe(404);
  });

  it("lets the owner delete an expired snapshot and destroy an expired environment at the provider", async () => {
    const { provider, service, advance } = setup();
    const { environment } = await service.create(ADA, { spec: SPEC, idempotencyKey: "c" }, ctx());
    const { snapshot } = await service.snapshot(
      ADA,
      { environmentId: environment.id, idempotencyKey: "s" },
      ctx(),
    );
    advance(61 * 60_000);
    expect(provider.snapshots.size).toBe(1);
    expect(
      await service.deleteSnapshot(ADA, { snapshotId: snapshot.id, idempotencyKey: "d" }, ctx()),
    ).toEqual({ ok: true });
    expect(provider.snapshots.size).toBe(0);
    expect(
      await service.deleteSnapshot(ADA, { snapshotId: snapshot.id, idempotencyKey: "d" }, ctx()),
    ).toEqual({ ok: true });
    expect(
      await status(
        service.deleteSnapshot(BOB, { snapshotId: snapshot.id, idempotencyKey: "d" }, ctx()),
      ),
    ).toBe(404);
    expect(
      await service.destroy(ADA, { environmentId: environment.id, idempotencyKey: "e" }, ctx()),
    ).toEqual({ ok: true });
    expect(provider.trees.size).toBe(0);
  });

  it("reaps expired environments and snapshots at the provider, a bounded number per pass", async () => {
    const { provider, service, advance } = setup();
    const { environment } = await service.create(ADA, { spec: SPEC, idempotencyKey: "c" }, ctx());
    await service.snapshot(ADA, { environmentId: environment.id, idempotencyKey: "s" }, ctx());
    await service.create(BOB, { spec: SPEC, idempotencyKey: "c" }, ctx());
    expect(await service.reap(ctx())).toEqual({ reaped: 0, failed: 0 });
    advance(61 * 60_000);
    const fresh = await service.create(ADA, { spec: SPEC, idempotencyKey: "fresh" }, ctx());
    expect(await service.reap(ctx(), 2)).toEqual({ reaped: 2, failed: 0 });
    expect(await service.reap(ctx(), 2)).toEqual({ reaped: 1, failed: 0 });
    expect(await service.reap(ctx(), 2)).toEqual({ reaped: 0, failed: 0 });
    expect([...provider.trees.keys()]).toHaveLength(1);
    expect(provider.snapshots.size).toBe(0);
    // A reaped handle is gone for use, and deleting it does not reach the provider again.
    const destroy = vi.spyOn(provider, "destroy");
    expect(
      await status(
        service.exec(
          ADA,
          { environmentId: environment.id, argv: ["true"], timeoutMs: 1_000 },
          ctx(),
        ),
      ),
    ).toBe(404);
    expect(
      await service.destroy(ADA, { environmentId: environment.id, idempotencyKey: "gone" }, ctx()),
    ).toEqual({ ok: true });
    expect(destroy).not.toHaveBeenCalled();
    expect(
      await status(
        service.exec(
          ADA,
          { environmentId: fresh.environment.id, argv: ["true"], timeoutMs: 1_000 },
          ctx(),
        ),
      ),
    ).toBe(200);
  });

  it("leaves a failed reap for a later pass", async () => {
    const { provider, service, advance } = setup();
    await service.create(ADA, { spec: SPEC, idempotencyKey: "c" }, ctx());
    advance(61 * 60_000);
    const destroy = provider.destroy.bind(provider);
    provider.destroy = async () => {
      throw new Error("the provider fell over");
    };
    expect(await service.reap(ctx())).toEqual({ reaped: 0, failed: 1 });
    provider.destroy = destroy;
    advance(11 * 60_000);
    expect(await service.reap(ctx())).toEqual({ reaped: 1, failed: 0 });
    expect(provider.trees.size).toBe(0);
  });

  it("holds an agent's limit under concurrent creates, and gives back the room of a failed one", async () => {
    const { provider, service } = setup({ maxLive: 1 });
    const results = await Promise.allSettled([
      service.create(ADA, { spec: SPEC, idempotencyKey: "a" }, ctx()),
      service.create(ADA, { spec: SPEC, idempotencyKey: "b" }, ctx()),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(refused?.reason).toMatchObject({ status: 409 });
    expect(provider.trees.size).toBe(1);
    const made = results.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<{
      environment: { id: string };
    }>;
    await service.destroy(
      ADA,
      { environmentId: made.value.environment.id, idempotencyKey: "d" },
      ctx(),
    );
    // A create whose provider call fails gives its room back.
    const create = provider.create.bind(provider);
    provider.create = async () => {
      throw new Error("the provider fell over");
    };
    expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "fails" }, ctx()))).toBe(
      503,
    );
    provider.create = create;
    expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "after" }, ctx()))).toBe(
      200,
    );
    // Forks count against the same limit.
    expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "over" }, ctx()))).toBe(
      409,
    );
  });

  describe("a call that makes something and outlives its deadline", () => {
    /** Holds the provider's create until `finish` is called, whatever the signal says, as an SDK may. */
    function slowCreates(provider: FakeEnvironmentSandbox) {
      const create = provider.create.bind(provider);
      let calls = 0;
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      // The sandbox is made at the provider even though the caller's signal fired.
      provider.create = async (request) => {
        calls++;
        await gate;
        return create(request, ctx());
      };
      return { calls: () => calls, finish: () => release() };
    }
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    it("records what the late work made, and answers a retry with it without making more", async () => {
      const { provider, service, advance } = setup({ operationDeadlineMs: 20 });
      const slow = slowCreates(provider);
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx()))).toBe(
        503,
      );
      // Still running: the retry neither waits forever nor makes another.
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx()))).toBe(
        409,
      );
      slow.finish();
      await settle();
      const { environment } = await service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx());
      expect(slow.calls()).toBe(1);
      expect(provider.trees.size).toBe(1);
      expect(
        await status(
          service.exec(
            ADA,
            { environmentId: environment.id, argv: ["true"], timeoutMs: 1_000 },
            ctx(),
          ),
        ),
      ).toBe(200);
      // Tracked, so it is released when it expires.
      advance(61 * 60_000);
      expect(await service.reap(ctx())).toEqual({ reaped: 1, failed: 0 });
      expect(provider.trees.size).toBe(0);
    });

    it("releases what a cancelled call made, and refuses its key", async () => {
      const { provider, service } = setup();
      const slow = slowCreates(provider);
      const caller = new AbortController();
      const pending = service.create(
        ADA,
        { spec: SPEC, idempotencyKey: "k" },
        { ...ctx(), signal: caller.signal },
      );
      await vi.waitFor(() => expect(slow.calls()).toBe(1));
      caller.abort();
      expect(await status(pending)).toBe(503);
      slow.finish();
      await settle();
      expect(provider.trees.size).toBe(1);
      expect(await service.reap(ctx())).toEqual({ reaped: 1, failed: 0 });
      expect(provider.trees.size).toBe(0);
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx()))).toBe(
        409,
      );
      expect(slow.calls()).toBe(1);
    });

    it("frees the key and the room when the late work fails", async () => {
      const { provider, service } = setup({ operationDeadlineMs: 20, maxLive: 1 });
      let fail: (error: Error) => void = () => {};
      provider.create = () =>
        new Promise<string>((_, reject) => {
          fail = reject;
        });
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx()))).toBe(
        503,
      );
      fail(new Error("the provider fell over"));
      await settle();
      provider.create = FakeEnvironmentSandbox.prototype.create.bind(provider);
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx()))).toBe(
        200,
      );
    });

    /** Holds the first create until `finish` or `fail`; later creates go straight through. */
    function firstCreateHeld(provider: FakeEnvironmentSandbox) {
      const create = provider.create.bind(provider);
      let calls = 0;
      let settle: (outcome: "succeed" | "fail") => void = () => {};
      const held = new Promise<"succeed" | "fail">((resolve) => {
        settle = resolve;
      });
      provider.create = async (request) => {
        calls++;
        if (calls === 1 && (await held) === "fail") throw new Error("the provider fell over");
        return create(request, ctx());
      };
      return { calls: () => calls, settle };
    }

    for (const outcome of ["succeed", "fail"] as const) {
      it(`keeps the replacement's result when a taken-over call ${outcome === "succeed" ? "succeeds" : "fails"} late`, async () => {
        const { provider, service, advance } = setup({ operationDeadlineMs: 20 });
        const first = firstCreateHeld(provider);
        expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx()))).toBe(
          503,
        );
        // The first call stalls past the stale window, so a retry takes the key over.
        advance(16 * 60_000);
        const { environment: replacement } = await service.create(
          ADA,
          { spec: SPEC, idempotencyKey: "k" },
          ctx(),
        );
        first.settle(outcome);
        await settle();
        expect(first.calls()).toBe(2);
        // The key still answers with the replacement.
        expect(
          (await service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx())).environment,
        ).toEqual(replacement);
        // What the first call made, if anything, is the reaper's; the replacement is not.
        expect(provider.trees.size).toBe(outcome === "succeed" ? 2 : 1);
        expect(await service.reap(ctx())).toEqual({
          reaped: outcome === "succeed" ? 1 : 0,
          failed: 0,
        });
        expect(provider.trees.size).toBe(1);
        expect(
          await status(
            service.exec(
              ADA,
              { environmentId: replacement.id, argv: ["true"], timeoutMs: 1_000 },
              ctx(),
            ),
          ),
        ).toBe(200);
      });
    }

    it("renews the claim of a call still running, so a retry never starts it again", async () => {
      const { provider, service, advance } = setup({
        operationDeadlineMs: 20,
        claimHeartbeatMs: 5,
      });
      const slow = slowCreates(provider);
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx()))).toBe(
        503,
      );
      advance(16 * 60_000);
      await settle();
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx()))).toBe(
        409,
      );
      expect(slow.calls()).toBe(1);
      slow.finish();
      await settle();
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx()))).toBe(
        200,
      );
      expect(slow.calls()).toBe(1);
    });

    it("releases what a call made when its caller went away while it was being saved", async () => {
      const { provider, store, service } = setup();
      const insert = store.insert.bind(store);
      let saving = false;
      let save: () => void = () => {};
      const saved = new Promise<void>((resolve) => {
        save = resolve;
      });
      store.insert = async (...args) => {
        saving = true;
        await saved;
        return insert(...args);
      };
      const caller = new AbortController();
      const pending = service.create(
        ADA,
        { spec: SPEC, idempotencyKey: "k" },
        { ...ctx(), signal: caller.signal },
      );
      await vi.waitFor(() => expect(saving).toBe(true));
      caller.abort();
      expect(await status(pending)).toBe(503);
      save();
      await settle();
      expect(provider.trees.size).toBe(1);
      expect(await service.reap(ctx())).toEqual({ reaped: 1, failed: 0 });
      expect(provider.trees.size).toBe(0);
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "k" }, ctx()))).toBe(
        409,
      );
    });

    it("keeps the room of a call still running, so another key cannot take it", async () => {
      const { provider, service, advance } = setup({
        maxLive: 1,
        operationDeadlineMs: 20,
        claimHeartbeatMs: 5,
      });
      const first = firstCreateHeld(provider);
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "a" }, ctx()))).toBe(
        503,
      );
      // Well past the hold the call started with; the heartbeat has kept it.
      advance(15 * 60_000);
      await settle();
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "b" }, ctx()))).toBe(
        409,
      );
      first.settle("succeed");
      await settle();
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "a" }, ctx()))).toBe(
        200,
      );
      expect(provider.trees.size).toBe(1);
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "c" }, ctx()))).toBe(
        409,
      );
    });

    it("releases what a late call made if saving it would pass the limit", async () => {
      const { provider, store, service, advance } = setup({
        maxLive: 1,
        operationDeadlineMs: 20,
        claimHeartbeatMs: 5,
      });
      // The hold lapses anyway, as if every renewal had failed.
      store.renewReservation = async () => false;
      const first = firstCreateHeld(provider);
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "a" }, ctx()))).toBe(
        503,
      );
      advance(15 * 60_000);
      const { environment: other } = await service.create(
        ADA,
        { spec: SPEC, idempotencyKey: "b" },
        ctx(),
      );
      first.settle("succeed");
      await settle();
      expect(provider.trees.size).toBe(2);
      expect(await status(service.create(ADA, { spec: SPEC, idempotencyKey: "a" }, ctx()))).toBe(
        409,
      );
      expect(await service.reap(ctx())).toEqual({ reaped: 1, failed: 0 });
      expect(provider.trees.size).toBe(1);
      expect(
        await status(
          service.exec(ADA, { environmentId: other.id, argv: ["true"], timeoutMs: 1_000 }, ctx()),
        ),
      ).toBe(200);
    });
  });
});
