import { randomUUID } from "node:crypto";
import type { AdapterContext } from "@cadre/adapter-kit";
import { createDb } from "@cadre/db";
import { describe, expect, it } from "vitest";
import { EnvironmentService } from "./environments.js";
import { FakeEnvironmentSandbox } from "./fake-environments.js";
import { PrismaEnvironmentStore } from "./prisma-environment-store.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

const SPEC = {
  repository: { url: "https://github.com/acme/app", commit: "a".repeat(40) },
  image: { ref: "toolchain", digest: `sha256:${"b".repeat(64)}` },
  network: "egress",
};
const ctx = (): AdapterContext => ({
  operationId: "op",
  traceId: "trace",
  spaceId: "space",
  userId: "user",
  signal: AbortSignal.timeout(30_000),
});
const status = (pending: Promise<unknown>) =>
  pending.then(
    () => 200,
    (error: { status?: number }) => error.status ?? 500,
  );
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

/** Holds the first create until `settle`; later creates go straight through. */
function firstCreateHeld(provider: FakeEnvironmentSandbox) {
  const create = provider.create.bind(provider);
  let calls = 0;
  let release: (outcome: "succeed" | "fail") => void = () => {};
  const held = new Promise<"succeed" | "fail">((resolve) => {
    release = resolve;
  });
  provider.create = async (request) => {
    calls++;
    if (calls === 1 && (await held) === "fail") throw new Error("the provider fell over");
    return create(request, ctx());
  };
  return { calls: () => calls, settle: (outcome: "succeed" | "fail") => release(outcome) };
}

async function withBot(
  run: (input: {
    prisma: ReturnType<typeof createDb>["prisma"];
    scope: { spaceId: string; botId: string };
  }) => Promise<void>,
) {
  const { prisma, pool } = createDb(databaseUrl!);
  const id = randomUUID();
  try {
    await prisma.user.create({ data: { id, name: "Claim test", email: `${id}@example.test` } });
    await prisma.organization.create({
      data: { id, name: "Claim test", slug: id, createdAt: new Date() },
    });
    await prisma.space.create({
      data: { id, organizationId: id, name: "Test", createdByUserId: id },
    });
    await prisma.bot.create({ data: { id, spaceId: id, userId: id, name: "Test", color: "#000" } });
    await run({ prisma, scope: { spaceId: id, botId: id } });
  } finally {
    await prisma.sandboxEnvironmentOperation.deleteMany({ where: { spaceId: id } });
    await prisma.sandboxEnvironment.deleteMany({ where: { spaceId: id } });
    await prisma.bot.deleteMany({ where: { id } });
    await prisma.space.deleteMany({ where: { id } });
    await prisma.organization.deleteMany({ where: { id } });
    await prisma.user.deleteMany({ where: { id } });
    await prisma.$disconnect();
    await pool.end();
  }
}

function service(
  prisma: ReturnType<typeof createDb>["prisma"],
  options: { claimHeartbeatMs?: number; maxLive?: number } = {},
) {
  let clock = new Date();
  const now = () => clock;
  const provider = new FakeEnvironmentSandbox();
  const store = new PrismaEnvironmentStore(prisma, now);
  const environments = new EnvironmentService({
    provider,
    store,
    maxLive: options.maxLive,
    now,
    operationDeadlineMs: 200,
    claimHeartbeatMs: options.claimHeartbeatMs,
  });
  return {
    provider,
    store,
    environments,
    advance: (ms: number) => {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describePostgres("environment operation claims (PostgreSQL)", () => {
  for (const outcome of ["succeed", "fail"] as const) {
    it(`keeps the replacement's result when a taken-over call ${outcome === "succeed" ? "succeeds" : "fails"} late`, async () => {
      await withBot(async ({ prisma, scope }) => {
        const { provider, environments, advance } = service(prisma);
        const first = firstCreateHeld(provider);
        expect(
          await status(environments.create(scope, { spec: SPEC, idempotencyKey: "k" }, ctx())),
        ).toBe(503);
        advance(16 * 60_000);
        const { environment: replacement } = await environments.create(
          scope,
          { spec: SPEC, idempotencyKey: "k" },
          ctx(),
        );
        first.settle(outcome);
        await settle();
        expect(first.calls()).toBe(2);
        expect(
          (await environments.create(scope, { spec: SPEC, idempotencyKey: "k" }, ctx()))
            .environment,
        ).toEqual(replacement);
        expect(provider.trees.size).toBe(outcome === "succeed" ? 2 : 1);
        await environments.reap(ctx());
        expect(provider.trees.size).toBe(1);
        const live = await prisma.sandboxEnvironment.findMany({
          where: { spaceId: scope.spaceId, reapedAt: null },
        });
        expect(live.map((row) => row.id)).toEqual([replacement.id]);
      });
    });
  }

  it("renews the claim of a call still running, so a retry never starts it again", async () => {
    await withBot(async ({ prisma, scope }) => {
      const { provider, environments, advance } = service(prisma, { claimHeartbeatMs: 5 });
      const first = firstCreateHeld(provider);
      expect(
        await status(environments.create(scope, { spec: SPEC, idempotencyKey: "k" }, ctx())),
      ).toBe(503);
      advance(16 * 60_000);
      await settle();
      expect(
        await status(environments.create(scope, { spec: SPEC, idempotencyKey: "k" }, ctx())),
      ).toBe(409);
      expect(first.calls()).toBe(1);
      first.settle("succeed");
      await settle();
      expect(
        await status(environments.create(scope, { spec: SPEC, idempotencyKey: "k" }, ctx())),
      ).toBe(200);
      expect(first.calls()).toBe(1);
    });
  });

  it("keeps the room of a call still running, so another key cannot take it", async () => {
    await withBot(async ({ prisma, scope }) => {
      const { provider, environments, advance } = service(prisma, {
        maxLive: 1,
        claimHeartbeatMs: 5,
      });
      const first = firstCreateHeld(provider);
      expect(
        await status(environments.create(scope, { spec: SPEC, idempotencyKey: "a" }, ctx())),
      ).toBe(503);
      advance(15 * 60_000);
      await settle();
      expect(
        await status(environments.create(scope, { spec: SPEC, idempotencyKey: "b" }, ctx())),
      ).toBe(409);
      first.settle("succeed");
      await settle();
      expect(
        await status(environments.create(scope, { spec: SPEC, idempotencyKey: "a" }, ctx())),
      ).toBe(200);
      expect(provider.trees.size).toBe(1);
    });
  });

  it("releases what a late call made if saving it would pass the limit", async () => {
    await withBot(async ({ prisma, scope }) => {
      const { provider, store, environments, advance } = service(prisma, {
        maxLive: 1,
        claimHeartbeatMs: 5,
      });
      store.renewReservation = async () => false;
      const first = firstCreateHeld(provider);
      expect(
        await status(environments.create(scope, { spec: SPEC, idempotencyKey: "a" }, ctx())),
      ).toBe(503);
      advance(15 * 60_000);
      const { environment: other } = await environments.create(
        scope,
        { spec: SPEC, idempotencyKey: "b" },
        ctx(),
      );
      first.settle("succeed");
      await settle();
      expect(provider.trees.size).toBe(2);
      expect(
        await status(environments.create(scope, { spec: SPEC, idempotencyKey: "a" }, ctx())),
      ).toBe(409);
      await environments.reap(ctx());
      expect(provider.trees.size).toBe(1);
      const live = await prisma.sandboxEnvironment.findMany({
        where: { spaceId: scope.spaceId, reapedAt: null },
      });
      expect(live.map((row) => row.id)).toEqual([other.id]);
    });
  });
});
