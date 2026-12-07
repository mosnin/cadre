import { enqueueAdmetosEvent, setAdmetosEventPublishing } from "@cadre/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  ADMETOS_EVENT_TYPES,
  type AdmetosBusConfig,
  type AdmetosBusDeps,
  type AdmetosOutboxRow,
  type AdmetosOutboxStore,
  type AdmetosSettlement,
  AdmetosTokenCache,
  admetosBusConfigFromEnv,
  admetosEnvelope,
  drainAdmetosOutbox,
  publishAdmetosEvent,
  startAdmetosEventPublishing,
} from "./admetos-bus.js";

const config: AdmetosBusConfig = {
  eventsUrl: "https://events.example.com",
  issuer: "https://accounts.example.com",
  clientId: "cadre-client",
  clientSecret: "client-secret",
};

function row(overrides: Partial<AdmetosOutboxRow> = {}): AdmetosOutboxRow {
  return {
    id: "01KC0000000000000000000000",
    orgId: "org_linked01",
    type: "run.completed",
    subject: "run-1",
    data: { runId: "run-1", agentId: "bot-1", actor: { type: "agent", id: "bot-1" } },
    occurredAt: new Date("2026-12-07T12:00:00.000Z"),
    attempts: 0,
    ...overrides,
  };
}

type Reply = { status: number; body?: unknown } | Error;

/** A fake issuer and bus: answers token and publish requests from queues, records every call. */
function fakeNetwork(token: Reply[] = [], bus: Reply[] = []) {
  const calls: { url: string; init: RequestInit }[] = [];
  const answer = (reply: Reply | undefined) => {
    const next = reply ?? { status: 200, body: {} };
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body ?? {}), { status: next.status });
  };
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    if (String(url).endsWith("/oauth2/token"))
      return answer(
        token.shift() ?? { status: 200, body: { access_token: "machine-token", expires_in: 300 } },
      );
    return answer(bus.shift());
  });
  return { fetch: fetcher as unknown as typeof fetch, calls };
}

function deps(network: { fetch: typeof fetch }, now = { t: 1_000_000 }): AdmetosBusDeps {
  return { fetch: network.fetch, now: () => now.t, cache: new AdmetosTokenCache() };
}

function memoryStore(rows: AdmetosOutboxRow[]) {
  const settled: AdmetosSettlement[] = [];
  const store: AdmetosOutboxStore = {
    async claimDue() {
      return rows.splice(0);
    },
    async settle(claimed, settlement) {
      settled.push(settlement);
      if (settlement.kind === "retry") rows.push({ ...claimed, attempts: settlement.attempts });
    },
  };
  return { store, settled };
}

afterEach(() => setAdmetosEventPublishing(null));

describe("Admetos event bus configuration", () => {
  it("stays off unless the events URL and client credentials are all set", () => {
    const full = {
      ADMETOS_EVENTS_URL: "https://events.example.com/",
      ADMETOS_CLIENT_ID: "cadre-client",
      ADMETOS_CLIENT_SECRET: "client-secret",
    };
    expect(admetosBusConfigFromEnv({})).toBeNull();
    expect(admetosBusConfigFromEnv({ ...full, ADMETOS_EVENTS_URL: undefined })).toBeNull();
    expect(admetosBusConfigFromEnv({ ...full, ADMETOS_CLIENT_SECRET: undefined })).toBeNull();
    expect(
      admetosBusConfigFromEnv({ ...full, ADMETOS_EVENTS_URL: "http://events.example.com" }),
    ).toBeNull();
    expect(
      admetosBusConfigFromEnv({ ...full, ADMETOS_ISSUER: "http://accounts.example.com" }),
    ).toBeNull();
    // The issuer falls back to the one Sign in with Admetos uses.
    expect(admetosBusConfigFromEnv(full)).toEqual({
      eventsUrl: "https://events.example.com",
      issuer: "https://accounts.admetos.org",
      clientId: "cadre-client",
      clientSecret: "client-secret",
    });
  });

  it("writes and schedules nothing when off", async () => {
    const setInterval = vi.spyOn(globalThis, "setInterval");
    setAdmetosEventPublishing({ issuer: config.issuer });
    expect(startAdmetosEventPublishing({} as never, { drain: true, source: {} })).toBeNull();
    expect(setInterval).not.toHaveBeenCalled();
    setInterval.mockRestore();
    const tx = { space: { findUnique: vi.fn() }, admetosEventOutbox: { createMany: vi.fn() } };
    const written = await enqueueAdmetosEvent(tx as never, {
      type: "agent.created",
      sourceId: "bot-1",
      occurredAt: new Date(),
      spaceId: "space-1",
      subject: "bot-1",
      actor: { type: "user", id: "user-1" },
      data: { agentId: "bot-1" },
      object: { is: "agent", title: "Agent", status: "active" },
    });
    expect(written).toBe(false);
    expect(tx.space.findUnique).not.toHaveBeenCalled();
    expect(tx.admetosEventOutbox.createMany).not.toHaveBeenCalled();
  });

  it("declares exactly the types it can publish", () => {
    expect(ADMETOS_EVENT_TYPES).toEqual([
      "com.admetos.cadre.run.completed",
      "com.admetos.cadre.run.failed",
      "com.admetos.cadre.agent.created",
    ]);
  });
});

describe("Admetos event envelope", () => {
  it("matches the Admetos EventEnvelope contract as a system event from Cadre", () => {
    const envelope = admetosEnvelope(row());
    expect(EventEnvelope.parse(envelope)).toEqual(envelope);
    expect(envelope).toEqual({
      specversion: "1.0",
      id: "01KC0000000000000000000000",
      source: "adm://cadre",
      type: "com.admetos.cadre.run.completed",
      time: "2026-12-07T12:00:00.000Z",
      subject: "run-1",
      datacontenttype: "application/json",
      data: { runId: "run-1", agentId: "bot-1", actor: { type: "agent", id: "bot-1" } },
      orgid: "org_linked01",
      actortype: "system",
      actorid: "cadre",
    });
  });

  it("refuses a type Cadre does not publish", () => {
    expect(admetosEnvelope(row({ type: "thread.message.created" }))).toBeNull();
  });
});

describe("publishing to the Admetos event bus", () => {
  it("asks for a machine token for the event's org and posts the envelope with it", async () => {
    const network = fakeNetwork();
    const envelope = admetosEnvelope(row())!;
    expect(await publishAdmetosEvent(envelope, config, deps(network))).toEqual({
      kind: "published",
    });
    const [token, publish] = network.calls;
    expect(token?.url).toBe("https://accounts.example.com/oauth2/token");
    expect(Object.fromEntries(new URLSearchParams(String(token?.init.body)))).toEqual({
      grant_type: "client_credentials",
      org: "org_linked01",
      resource: "urn:admetos:events",
      scope: "events:publish",
    });
    expect(new Headers(token?.init.headers).get("authorization")).toBe(
      `Basic ${Buffer.from("cadre-client:client-secret").toString("base64")}`,
    );
    expect(publish?.url).toBe("https://events.example.com/v1/events");
    expect(new Headers(publish?.init.headers).get("authorization")).toBe("Bearer machine-token");
    expect(JSON.parse(String(publish?.init.body))).toEqual({ events: [envelope] });
    for (const call of network.calls) expect(call.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("caches the token per org and refreshes it 30 seconds before it expires", async () => {
    const network = fakeNetwork();
    const now = { t: 1_000_000 };
    const d = deps(network, now);
    const tokenCalls = () => network.calls.filter((c) => c.url.endsWith("/oauth2/token")).length;
    await publishAdmetosEvent(admetosEnvelope(row())!, config, d);
    await publishAdmetosEvent(admetosEnvelope(row())!, config, d);
    expect(tokenCalls()).toBe(1);
    await publishAdmetosEvent(admetosEnvelope(row({ orgId: "org_another01" }))!, config, d);
    expect(tokenCalls()).toBe(2);
    now.t += 300_000 - 30_001;
    await publishAdmetosEvent(admetosEnvelope(row())!, config, d);
    expect(tokenCalls()).toBe(2);
    now.t += 1;
    await publishAdmetosEvent(admetosEnvelope(row())!, config, d);
    expect(tokenCalls()).toBe(3);
  });

  it("drops on an installation refusal and does not ask again for five minutes", async () => {
    const network = fakeNetwork([{ status: 400, body: { error: "invalid_grant" } }]);
    const now = { t: 1_000_000 };
    const d = deps(network, now);
    expect(await publishAdmetosEvent(admetosEnvelope(row())!, config, d)).toEqual({
      kind: "dropped",
      reason: "installation refused: invalid_grant",
    });
    now.t += 5 * 60_000 - 1;
    expect(await publishAdmetosEvent(admetosEnvelope(row())!, config, d)).toMatchObject({
      kind: "dropped",
    });
    expect(network.calls).toHaveLength(1);
    now.t += 1;
    expect(await publishAdmetosEvent(admetosEnvelope(row())!, config, d)).toEqual({
      kind: "published",
    });
    expect(network.calls).toHaveLength(3);
  });

  it("retries outages and a revoked token, and drops what the bus refuses", async () => {
    const envelope = admetosEnvelope(row())!;
    expect(
      await publishAdmetosEvent(envelope, config, deps(fakeNetwork([{ status: 503 }]))),
    ).toMatchObject({ kind: "retry" });
    expect(
      await publishAdmetosEvent(envelope, config, deps(fakeNetwork([new Error("timed out")]))),
    ).toMatchObject({ kind: "retry" });
    expect(
      await publishAdmetosEvent(envelope, config, deps(fakeNetwork([], [{ status: 500 }]))),
    ).toMatchObject({ kind: "retry" });
    expect(
      await publishAdmetosEvent(envelope, config, deps(fakeNetwork([], [{ status: 403 }]))),
    ).toEqual({ kind: "dropped", reason: "bus HTTP 403" });

    const network = fakeNetwork([], [{ status: 401 }]);
    const d = deps(network);
    expect(await publishAdmetosEvent(envelope, config, d)).toMatchObject({ kind: "retry" });
    await publishAdmetosEvent(envelope, config, d);
    expect(network.calls.filter((c) => c.url.endsWith("/oauth2/token"))).toHaveLength(2);
  });
});

describe("draining the Admetos outbox", () => {
  it("retries after 30 seconds, 2 minutes and 10 minutes, then gives up", async () => {
    const now = { t: 1_000_000 };
    const network = fakeNetwork([], Array(4).fill({ status: 502 }));
    const d = deps(network, now);
    const { store, settled } = memoryStore([row()]);
    for (let i = 0; i < 4; i++) await drainAdmetosOutbox(store, config, d);
    expect(settled.map((s) => s.kind)).toEqual(["retry", "retry", "retry", "dropped"]);
    expect(
      settled.flatMap((s) => (s.kind === "retry" ? [s.nextAttemptAt.getTime() - now.t] : [])),
    ).toEqual([30_000, 120_000, 600_000]);
    expect(await drainAdmetosOutbox(store, config, d)).toEqual([]);
  });

  it("removes a published row on the first attempt", async () => {
    const { store, settled } = memoryStore([row()]);
    await drainAdmetosOutbox(store, config, deps(fakeNetwork()));
    expect(settled).toEqual([{ kind: "published" }]);
  });
});

/*
 * A copy of `EventEnvelope` from the Admetos contracts package
 * (platform/packages/contracts/src/events.ts, ids.ts). That package is not
 * published and this suite stays offline, so the schema is vendored here.
 */
const EventEnvelope = z
  .object({
    specversion: z.literal("1.0"),
    id: z.string().min(8).max(128),
    source: z.string().regex(/^adm:\/\/[a-z][a-z0-9-]*(\/[A-Za-z0-9._~-]{1,128})?$/),
    type: z
      .string()
      .regex(/^com\.admetos\.[a-z][a-z0-9-]*\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/)
      .max(200),
    time: z.string().datetime({ offset: true }),
    subject: z.string().max(256).optional(),
    datacontenttype: z.literal("application/json").default("application/json"),
    dataschema: z.string().url().optional(),
    data: z.record(z.string(), z.unknown()).optional(),
    dataref: z.string().url().optional(),
    orgid: z.string().min(1).max(128),
    actortype: z.enum(["user", "agent", "system"]),
    actorid: z.string().min(1).max(128),
    traceparent: z
      .string()
      .regex(/^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/)
      .optional(),
    consentid: z.string().max(128).optional(),
    causationid: z.string().max(128).optional(),
  })
  .strict()
  .refine((e) => !(e.data && e.dataref), "data and dataref are exclusive");
