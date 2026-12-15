import { createDb, type PrismaClient } from "@cadre/db";
import { afterAll, describe, expect, it } from "vitest";
import { prismaAdmetosOutbox } from "./admetos-bus.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

describePostgres("Admetos outbox store (PostgreSQL)", () => {
  const id = `outbox-store-${process.pid}-${Date.now()}`;
  const fresh = `${id}-fresh`;
  let prisma: PrismaClient;
  let close: () => Promise<void>;

  afterAll(async () => {
    if (!prisma) return;
    await prisma.admetosEventOutbox.deleteMany({ where: { id: { in: [id, fresh] } } });
    await close();
  });

  it("leases due rows, fences settlement on attempts, and deletes settled rows", async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    const occurredAt = new Date("2026-12-07T12:00:00.000Z");
    await prisma.admetosEventOutbox.create({
      data: {
        id,
        orgId: "org_storetest01",
        spaceId: "space",
        type: "run.completed",
        subject: "run",
        data: { runId: "run" },
        occurredAt,
        nextAttemptAt: new Date(Date.now() - 1000),
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
        spanId: "00f067aa0ba902b7",
      },
    });
    const store = prismaAdmetosOutbox(prisma);
    const now = new Date();
    const claimed = (await store.claimDue(500, now, new Date(now.getTime() + 60_000))).filter(
      (row) => row.id === id,
    );
    expect(claimed).toEqual([
      {
        id,
        orgId: "org_storetest01",
        type: "run.completed",
        subject: "run",
        data: { runId: "run" },
        occurredAt,
        attempts: 0,
        // The drain publishes in the trace that wrote the row.
        traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
        spanId: "00f067aa0ba902b7",
      },
    ]);
    // Leased: a second drain does not see it.
    expect((await store.claimDue(500, now, now)).some((row) => row.id === id)).toBe(false);

    const row = claimed[0]!;
    const retryAt = new Date(now.getTime() + 30_000);
    await store.settle(row, { kind: "retry", attempts: 1, nextAttemptAt: retryAt, reason: "x" });
    // A stale holder of the same row cannot settle it again.
    await store.settle(row, { kind: "published" });
    expect(await prisma.admetosEventOutbox.findUnique({ where: { id } })).toMatchObject({
      attempts: 1,
      nextAttemptAt: retryAt,
    });
    await store.settle({ ...row, attempts: 1 }, { kind: "published" });
    expect(await prisma.admetosEventOutbox.findUnique({ where: { id } })).toBeNull();
  });

  it("leases one change's untried row for an agent's own publish, once", async () => {
    const subject = `urn:admetos:cadre:bot:${fresh}`;
    await prisma.admetosEventOutbox.create({
      data: {
        id: fresh,
        orgId: "org_storetest01",
        spaceId: "space",
        type: "agent.created",
        subject,
        data: { agentId: "bot" },
        occurredAt: new Date(),
        nextAttemptAt: new Date(Date.now() - 1000),
      },
    });
    const store = prismaAdmetosOutbox(prisma);
    const now = new Date();
    const lease = new Date(now.getTime() + 60_000);
    expect(await store.claimFresh("run.completed", subject, now, lease)).toBeNull();
    expect(await store.claimFresh("agent.created", subject, now, lease)).toMatchObject({
      id: fresh,
      attempts: 0,
    });
    // Leased: neither another agent publish nor the drain sees it.
    expect(await store.claimFresh("agent.created", subject, now, lease)).toBeNull();
    expect((await store.claimDue(500, now, now)).some((r) => r.id === fresh)).toBe(false);
  });
});
