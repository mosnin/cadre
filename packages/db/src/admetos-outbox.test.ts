import { runWithLogContext } from "@cadre/logging";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AdmetosOutboxEvent,
  admetosEventId,
  enqueueAdmetosEvent,
  setAdmetosEventPublishing,
} from "./admetos-outbox.js";
import type { Prisma } from "./client.js";
import { appendEventInTransaction } from "./events.js";

const issuer = "https://accounts.example.com";
const occurredAt = new Date("2026-12-07T12:00:00.000Z");

const event: AdmetosOutboxEvent = {
  type: "run.completed",
  sourceId: "event-1",
  occurredAt,
  spaceId: "space-1",
  subject: "urn:admetos:cadre:run:run-1",
  actor: { type: "agent", id: "bot-1" },
  data: { runId: "run-1", agentId: "bot-1", spaceId: "space-1" },
  object: { is: "run", title: "Run", state: "succeeded" },
  links: [{ rel: "about", urn: "urn:admetos:cadre:bot:bot-1", is: "agent" }],
};

function fakeTx(organization: { admetosIssuer: string | null; admetosOrgId: string | null }) {
  const rows: Record<string, unknown>[] = [];
  const tx = {
    space: { findUnique: vi.fn(async () => ({ organization })) },
    admetosEventOutbox: {
      createMany: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (rows.some((row) => row.id === data.id)) return { count: 0 };
        rows.push(data);
        return { count: 1 };
      }),
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, rows, mocks: tx };
}

afterEach(() => setAdmetosEventPublishing(null));

describe("Admetos event outbox", () => {
  it("writes and reads nothing while publishing is off", async () => {
    const { tx, rows, mocks } = fakeTx({ admetosIssuer: issuer, admetosOrgId: "org_linked01" });
    expect(await enqueueAdmetosEvent(tx, event)).toBe(false);
    expect(mocks.space.findUnique).not.toHaveBeenCalled();
    expect(rows).toEqual([]);
  });

  it("writes only for organizations linked to an Admetos org under the configured issuer", async () => {
    setAdmetosEventPublishing({ issuer });
    for (const organization of [
      { admetosIssuer: null, admetosOrgId: null },
      { admetosIssuer: "https://other.example.com", admetosOrgId: "org_linked01" },
    ]) {
      const { tx, rows } = fakeTx(organization);
      expect(await enqueueAdmetosEvent(tx, event)).toBe(false);
      expect(rows).toEqual([]);
    }
    const { tx, rows } = fakeTx({ admetosIssuer: issuer, admetosOrgId: "org_linked01" });
    expect(await enqueueAdmetosEvent(tx, event)).toBe(true);
    expect(rows).toEqual([
      {
        id: admetosEventId(occurredAt, "run.completed:event-1"),
        orgId: "org_linked01",
        spaceId: "space-1",
        type: "run.completed",
        subject: "urn:admetos:cadre:run:run-1",
        data: {
          runId: "run-1",
          agentId: "bot-1",
          spaceId: "space-1",
          actor: { type: "agent", id: "bot-1" },
          object: { is: "run", title: "Run", state: "succeeded" },
          links: [{ rel: "about", urn: "urn:admetos:cadre:bot:bot-1", is: "agent" }],
        },
        occurredAt,
      },
    ]);
  });

  it("stores the same change once", async () => {
    setAdmetosEventPublishing({ issuer });
    const { tx, rows } = fakeTx({ admetosIssuer: issuer, admetosOrgId: "org_linked01" });
    expect(await enqueueAdmetosEvent(tx, event)).toBe(true);
    expect(await enqueueAdmetosEvent(tx, event)).toBe(false);
    expect(rows).toHaveLength(1);
  });

  it("stores the trace and span that wrote the row, and nothing when none is active", async () => {
    setAdmetosEventPublishing({ issuer });
    const traced = fakeTx({ admetosIssuer: issuer, admetosOrgId: "org_linked01" });
    await runWithLogContext(
      { "trace.id": "4bf92f3577b34da6a3ce929d0e0e4736", "span.id": "00f067aa0ba902b7" },
      () => enqueueAdmetosEvent(traced.tx, event),
    );
    expect(traced.rows[0]).toMatchObject({
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      spanId: "00f067aa0ba902b7",
    });

    for (const bindings of [
      {},
      { "trace.id": "4bf92f3577b34da6a3ce929d0e0e4736" },
      { "trace.id": "not-a-trace", "span.id": "00f067aa0ba902b7" },
      { "trace.id": "0".repeat(32), "span.id": "00f067aa0ba902b7" },
    ]) {
      const { tx, rows } = fakeTx({ admetosIssuer: issuer, admetosOrgId: "org_linked01" });
      await runWithLogContext(bindings, () => enqueueAdmetosEvent(tx, event));
      expect(rows).toHaveLength(1);
      expect(rows[0]).not.toHaveProperty("traceId");
      expect(rows[0]).not.toHaveProperty("spanId");
    }
  });

  it("derives a deterministic ULID-layout id from the time and the source row", () => {
    const id = admetosEventId(occurredAt, "run.completed:event-1");
    expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(id).toBe(admetosEventId(new Date(occurredAt), "run.completed:event-1"));
    expect(id).not.toBe(admetosEventId(occurredAt, "run.completed:event-2"));
    expect(id.slice(0, 10)).toBe(admetosEventId(occurredAt, "other").slice(0, 10));
    expect(
      admetosEventId(new Date(occurredAt.getTime() + 1), "x") > admetosEventId(occurredAt, "x"),
    ).toBe(true);
  });

  it("records a finished run in the transaction that records it", async () => {
    setAdmetosEventPublishing({ issuer });
    const { tx, rows, mocks } = fakeTx({ admetosIssuer: issuer, admetosOrgId: "org_linked01" });
    const created = {
      id: "event-9",
      spaceId: "space-1",
      threadId: "thread-1",
      botId: "bot-1",
      seq: 4,
      type: "run.failed",
      payload: { error: "secret detail" },
      runId: "run-1",
      createdAt: occurredAt,
    };
    Object.assign(mocks, {
      thread: { update: vi.fn(async () => ({ nextEventSeq: 5 })) },
      run: {
        findUnique: vi.fn(async () => ({
          status: "running",
          startedAt: null,
          routineId: "routine-1",
        })),
      },
      event: {
        create: vi.fn(async ({ data }: { data: { type: string; runId?: string } }) => ({
          ...created,
          type: data.type,
          runId: data.runId ?? null,
        })),
      },
    });
    await appendEventInTransaction(tx, {
      spaceId: "space-1",
      threadId: "thread-1",
      botId: "bot-1",
      type: "run.failed",
      runId: "run-1",
      payload: { error: "secret detail" },
    });
    expect(rows).toEqual([
      expect.objectContaining({
        id: admetosEventId(occurredAt, "run.failed:event-9"),
        type: "run.failed",
        subject: "urn:admetos:cadre:run:run-1",
        data: {
          runId: "run-1",
          agentId: "bot-1",
          threadId: "thread-1",
          spaceId: "space-1",
          actor: { type: "agent", id: "bot-1" },
          object: { is: "run", title: "Run", state: "failed" },
          links: [
            { rel: "part_of", urn: "urn:admetos:cadre:conversation:thread-1", is: "thread" },
            { rel: "about", urn: "urn:admetos:cadre:bot:bot-1", is: "agent" },
            { rel: "from", urn: "urn:admetos:cadre:routine:routine-1", is: "work" },
          ],
        },
      }),
    ]);
    expect(JSON.stringify(rows)).not.toContain("secret detail");

    await appendEventInTransaction(tx, {
      spaceId: "space-1",
      threadId: "thread-1",
      botId: "bot-1",
      type: "thread.message.created",
      payload: {},
    });
    expect(rows).toHaveLength(1);
  });
});
