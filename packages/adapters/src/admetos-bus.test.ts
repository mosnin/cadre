import { generateKeyPairSync, sign as signBytes, verify as verifyBytes } from "node:crypto";
import { enqueueAdmetosEvent, setAdmetosEventPublishing } from "@cadre/db";
import {
  correlationBindings,
  createLogger,
  createTestSink,
  establishRequestCorrelation,
  getLogger,
  installLogger,
  parseTraceparent,
  runWithLogContext,
} from "@cadre/logging";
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
  publishAdmetosEventAsAgent,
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
    async claimFresh(type, subject) {
      const at = rows.findIndex((r) => r.type === type && r.subject === subject && !r.attempts);
      return at === -1 ? null : rows.splice(at, 1)[0]!;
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

  it("continues an inbound request's trace on every call, each a new span", async () => {
    const network = fakeNetwork();
    const inbound = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
    // As the API's requestLogging middleware binds it for a request that arrived with one.
    const correlation = establishRequestCorrelation({ traceparent: inbound });
    await runWithLogContext(correlationBindings(correlation), () =>
      publishAdmetosEvent(admetosEnvelope(row())!, config, deps(network)),
    );
    expect(network.calls).toHaveLength(2);
    const spans = network.calls.map((call) => {
      const sent = parseTraceparent(new Headers(call.init.headers).get("traceparent") ?? undefined);
      expect(sent?.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
      return sent?.spanId;
    });
    expect(spans).not.toContain("00f067aa0ba902b7");
    expect(new Set(spans).size).toBe(2);
  });

  it("gives an attempt at an untraced row one trace for its token mint and its publish", async () => {
    const network = fakeNetwork();
    const { store } = memoryStore([row()]);
    await drainAdmetosOutbox(store, config, deps(network));
    const sent = network.calls.map((call) =>
      parseTraceparent(new Headers(call.init.headers).get("traceparent") ?? undefined),
    );
    expect(sent).toHaveLength(2);
    expect(sent[0]?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(sent[1]?.traceId).toBe(sent[0]?.traceId);
  });

  it("continues the trace that wrote the row, as a child of its span, on every retry", async () => {
    const written = { traceId: "4bf92f3577b34da6a3ce929d0e0e4736", spanId: "00f067aa0ba902b7" };
    const sink = createTestSink();
    const previous = getLogger();
    installLogger(createLogger({ service: "test", level: "debug", sinks: [sink] }));
    try {
      const network = fakeNetwork([], [{ status: 502 }]);
      const now = { t: 1_000_000 };
      const { store, settled } = memoryStore([row(written)]);
      await drainAdmetosOutbox(store, config, deps(network, now));
      now.t += 30_000;
      await drainAdmetosOutbox(store, config, deps(network, now));
      expect(settled.map((s) => s.kind)).toEqual(["retry", "published"]);

      const sent = network.calls.map((call) =>
        parseTraceparent(new Headers(call.init.headers).get("traceparent") ?? undefined),
      );
      expect(sent).toHaveLength(4);
      for (const parent of sent) {
        expect(parent?.traceId).toBe(written.traceId);
        expect(parent?.spanId).not.toBe(written.spanId);
      }
      expect(new Set(sent.map((parent) => parent?.spanId)).size).toBe(4);

      const lines = sink.events.filter((event) => event.message === "admetos.request");
      expect(lines).toHaveLength(4);
      const attemptSpans = new Set<unknown>();
      for (const line of lines) {
        expect(line["trace.id"]).toBe(written.traceId);
        expect(line["parent.span.id"]).toBe(written.spanId);
        expect(line["span.id"]).toMatch(/^[0-9a-f]{16}$/);
        expect(line["span.id"]).not.toBe(written.spanId);
        attemptSpans.add(line["span.id"]);
      }
      // One span per attempt: its token mint and publish share it.
      expect(attemptSpans.size).toBe(2);
    } finally {
      installLogger(previous);
    }
  });

  it("carries a request's trace from the write to the publish", async () => {
    setAdmetosEventPublishing({ issuer: config.issuer });
    const rows: Record<string, unknown>[] = [];
    const tx = {
      space: {
        findUnique: vi.fn(async () => ({
          organization: { admetosIssuer: config.issuer, admetosOrgId: "org_linked01" },
        })),
      },
      admetosEventOutbox: {
        createMany: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          rows.push(data);
          return { count: 1 };
        }),
      },
    };
    const correlation = establishRequestCorrelation({
      traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    });
    await runWithLogContext(correlationBindings(correlation), () =>
      enqueueAdmetosEvent(tx as never, {
        type: "run.completed",
        sourceId: "event-1",
        occurredAt: new Date("2026-12-07T12:00:00.000Z"),
        spaceId: "space-1",
        subject: "urn:admetos:cadre:run:run-1",
        actor: { type: "agent", id: "bot-1" },
        data: { runId: "run-1" },
        object: { is: "run", title: "Run", state: "succeeded" },
      }),
    );
    expect(rows[0]).toMatchObject({ traceId: correlation.traceId, spanId: correlation.spanId });

    const network = fakeNetwork();
    const stored = rows[0] as { traceId: string; spanId: string };
    const { store } = memoryStore([row({ traceId: stored.traceId, spanId: stored.spanId })]);
    await drainAdmetosOutbox(store, config, deps(network));
    for (const call of network.calls)
      expect(
        parseTraceparent(new Headers(call.init.headers).get("traceparent") ?? undefined)?.traceId,
      ).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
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

// Admetos ADR 0019. The fixtures follow @admetos/conformance: an ES256 issuer
// key, an agent token for `urn:admetos:app:cadre` (audiences now name the app,
// Admetos b86025a), and a bus that applies its actor rule offline: verify the
// attached token, its audience is the publishing app, its org the machine
// token's, and `actorid` its agent; an agent actor without it is refused.
describe("an agent's own change, published as the agent", () => {
  const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const AGENT = "agt_scout0001";
  const ORG = "org_linked01";

  function agentToken(claims: { aud?: string; exp?: number } = {}) {
    const now = Math.floor(Date.now() / 1000);
    const head = b64({ alg: "ES256", typ: "at+jwt", kid: "k1" });
    const body = b64({
      iss: config.issuer,
      aud: claims.aud ?? "urn:admetos:app:cadre",
      sub: `agent:${AGENT}`,
      org: { id: ORG, role: "agent" },
      agent: { id: AGENT, name: "Scout" },
      iat: now,
      exp: claims.exp ?? now + 300,
      jti: "jti_fixture01",
      scope: "context:read",
    });
    const sig = signBytes("sha256", Buffer.from(`${head}.${body}`), {
      key: keys.privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    return `${head}.${body}.${sig}`;
  }

  /** The bus's rule for a machine token, offline. */
  function bus() {
    const accepted: { envelope: Record<string, unknown>; agentToken: string | null }[] = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/oauth2/token"))
        return Response.json({ access_token: "machine-token", expires_in: 300 });
      const headers = new Headers(init?.headers);
      const attached = headers.get("admetos-agent-token");
      const events = (JSON.parse(String(init?.body)) as { events: Record<string, unknown>[] })
        .events;
      let proven: string | null = null;
      if (attached) {
        const [head, body, sig] = attached.split(".");
        const claims = JSON.parse(Buffer.from(body!, "base64url").toString()) as Record<
          string,
          unknown
        >;
        const good =
          verifyBytes(
            "sha256",
            Buffer.from(`${head}.${body}`),
            { key: keys.publicKey, dsaEncoding: "ieee-p1363" },
            Buffer.from(sig!, "base64url"),
          ) &&
          claims.iss === config.issuer &&
          claims.aud === "urn:admetos:app:cadre" &&
          (claims.exp as number) * 1000 > Date.now();
        if (!good) return new Response("invalid agent token", { status: 401 });
        if ((claims.org as { id: string }).id !== ORG) return new Response("", { status: 403 });
        proven = String(claims.sub).slice("agent:".length);
      }
      for (const e of events)
        if (e.actortype === "agent" && e.actorid !== proven)
          return new Response("agent actor not proven", { status: 403 });
      for (const e of events) accepted.push({ envelope: e, agentToken: attached });
      return new Response(null, { status: 202 });
    });
    return { fetch: fetcher as unknown as typeof fetch, accepted };
  }

  const created = () =>
    row({
      type: "agent.created",
      subject: "urn:admetos:cadre:bot:bot-1",
      data: { agentId: "bot-1", actor: { type: "agent", id: "bot-1" } },
    });
  const proof = (token: string, expiresAt = Date.now() + 300_000) => ({
    agentId: AGENT,
    orgId: ORG,
    token,
    expiresAt,
  });
  const change = { type: "agent.created", subject: "urn:admetos:cadre:bot:bot-1" };
  const live = (network: { fetch: typeof fetch }): AdmetosBusDeps => ({
    fetch: network.fetch,
    now: Date.now,
    cache: new AdmetosTokenCache(),
  });

  it("names the agent and attaches its token, never in the envelope", async () => {
    const network = bus();
    const { store, settled } = memoryStore([created()]);
    const token = agentToken();
    expect(
      await publishAdmetosEventAsAgent(store, config, live(network), change, proof(token)),
    ).toBe("published");
    expect(settled).toEqual([{ kind: "published" }]);
    expect(network.accepted).toHaveLength(1);
    expect(network.accepted[0]!.agentToken).toBe(token);
    const envelope = network.accepted[0]!.envelope;
    expect(EventEnvelope.parse(envelope)).toEqual(envelope);
    expect(envelope).toMatchObject({
      type: "com.admetos.cadre.agent.created",
      actortype: "agent",
      actorid: AGENT,
      data: { actor: { type: "agent", id: "bot-1" } },
    });
    expect(JSON.stringify(envelope)).not.toContain(token);
  });

  it("leaves the change to the drain, as system, when the bus refuses the proof", async () => {
    const network = bus();
    const rows = [created()];
    const { store, settled } = memoryStore(rows);
    const foreign = agentToken({ aud: "urn:admetos:app:pipes" });
    expect(
      await publishAdmetosEventAsAgent(store, config, live(network), change, proof(foreign)),
    ).toBe("left_for_drain");
    // Back in the outbox, untried and due now.
    expect(settled).toMatchObject([{ kind: "retry", attempts: 0 }]);
    expect(network.accepted).toHaveLength(0);
    await drainAdmetosOutbox(store, config, live(network));
    expect(network.accepted).toHaveLength(1);
    expect(network.accepted[0]!.agentToken).toBeNull();
    expect(network.accepted[0]!.envelope).toMatchObject({ actortype: "system", actorid: "cadre" });
  });

  it("does not attach a token about to expire, or one from another org", async () => {
    const network = bus();
    const { store } = memoryStore([created()]);
    const token = agentToken();
    expect(
      await publishAdmetosEventAsAgent(
        store,
        config,
        live(network),
        change,
        proof(token, Date.now() + 5_000),
      ),
    ).toBe("left_for_drain");
    expect(network.fetch).not.toHaveBeenCalled();
    expect(
      await publishAdmetosEventAsAgent(store, config, live(network), change, {
        ...proof(token),
        orgId: "org_other001",
      }),
    ).toBe("left_for_drain");
    expect(network.fetch).not.toHaveBeenCalled();
  });

  it("does not claim an agent actor for a person's change", async () => {
    const network = bus();
    const { store } = memoryStore([
      { ...created(), data: { agentId: "bot-1", actor: { type: "user", id: "user-1" } } },
    ]);
    expect(
      await publishAdmetosEventAsAgent(store, config, live(network), change, proof(agentToken())),
    ).toBe("left_for_drain");
    expect(network.fetch).not.toHaveBeenCalled();
    expect(admetosEnvelope(created(), { agentId: AGENT })?.actortype).toBe("agent");
    expect(admetosEnvelope(created())?.actortype).toBe("system");
  });

  it("sends nothing it was not given a proof for, and no proof for a system actor", async () => {
    const network = bus();
    const { store } = memoryStore([]);
    expect(
      await publishAdmetosEventAsAgent(store, config, live(network), change, proof(agentToken())),
    ).toBe("nothing_to_send");
    expect(
      await publishAdmetosEvent(admetosEnvelope(created())!, config, live(network), "token"),
    ).toMatchObject({ kind: "dropped" });
    expect(network.fetch).not.toHaveBeenCalled();
  });
});
