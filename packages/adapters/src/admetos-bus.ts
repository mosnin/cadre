import {
  ADMETOS_PUBLISHED_EVENTS,
  type AdmetosPublishedEvent,
  type PrismaClient,
  setAdmetosEventPublishing,
} from "@cadre/db";
import {
  generateSpanId,
  generateTraceId,
  getLogger,
  type LogBindings,
  outgoingTraceparent,
  runWithLogContext,
} from "@cadre/logging";

/**
 * Publishing Cadre's domain events to the Admetos event bus.
 *
 * Off unless ADMETOS_EVENTS_URL is set with an issuer and client credentials
 * (the same ADMETOS_ISSUER, ADMETOS_CLIENT_ID and ADMETOS_CLIENT_SECRET Sign in
 * with Admetos uses). Then the write that makes a change also writes an outbox
 * row in its transaction (@cadre/db enqueueAdmetosEvent), for organizations
 * linked to an Admetos org at sign-in only, and the worker drains the outbox in
 * the background. The user's write never waits on the bus or fails because of it.
 *
 * Each org is reached with a machine token (client credentials with `org`,
 * `resource=urn:admetos:events`, `scope=events:publish`), so on its own the bus
 * accepts only `actortype: system` with `actorid` = the app id. The Cadre person
 * or agent travels in `data.actor`.
 *
 * One exception (Admetos ADR 0019): when an Admetos agent's own call caused the
 * event and its agent token is still in hand, the API publishes that event at
 * once as the agent (`actortype: agent`, `actorid` = its Admetos agent id),
 * attaching the token unchanged in the `admetos-agent-token` header
 * (publishAdmetosEventAsAgent). The token stays in memory for that one request;
 * the outbox never holds it, so anything the worker sends later is `system`.
 */

/** Manifest id: the event namespace and the actor id. */
export const ADMETOS_APP_ID = "cadre";
/** `EVENTS_AUDIENCE` in the Admetos contracts. */
export const ADMETOS_EVENTS_AUDIENCE = "urn:admetos:events";
/** `AGENT_TOKEN_HEADER` in the Admetos contracts. */
export const ADMETOS_AGENT_TOKEN_HEADER = "admetos-agent-token";
/** Least time an agent token must have left for Cadre to attach it. */
export const ADMETOS_AGENT_PROOF_MARGIN_MS = 10_000;

export function admetosEventType(event: AdmetosPublishedEvent): string {
  return `com.admetos.${ADMETOS_APP_ID}.${event}`;
}

/** Every type Cadre publishes, for the manifest. */
export const ADMETOS_EVENT_TYPES = ADMETOS_PUBLISHED_EVENTS.map(admetosEventType);

export interface AdmetosBusConfig {
  eventsUrl: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
}

function httpsOrigin(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Null, and publishing stays off, unless every value is present and HTTPS. */
export function admetosBusConfigFromEnv(source = process.env): AdmetosBusConfig | null {
  const eventsUrl = source.ADMETOS_EVENTS_URL?.trim();
  const clientId = source.ADMETOS_CLIENT_ID?.trim();
  const clientSecret = source.ADMETOS_CLIENT_SECRET;
  if (!eventsUrl || !clientId || !clientSecret) return null;
  const events = httpsOrigin(eventsUrl);
  const issuer = httpsOrigin(source.ADMETOS_ISSUER?.trim() || "https://accounts.admetos.org");
  if (!events || !issuer) return null;
  return { eventsUrl: events, issuer, clientId, clientSecret };
}

// ── Envelope ────────────────────────────────────────────────────────────────

export interface AdmetosOutboxRow {
  id: string;
  orgId: string;
  type: string;
  subject: string;
  data: unknown;
  occurredAt: Date;
  attempts: number;
  /** The trace and span that wrote the row, if one was active (@cadre/db activeAdmetosTrace). */
  traceId?: string | null;
  spanId?: string | null;
}

/** CloudEvents 1.0 plus the Admetos extensions, field for field. */
export interface AdmetosEnvelope {
  specversion: "1.0";
  id: string;
  source: string;
  type: string;
  time: string;
  subject: string;
  datacontenttype: "application/json";
  data: Record<string, unknown>;
  orgid: string;
  actortype: "system" | "agent";
  actorid: string;
}

/**
 * `agent` names the Admetos agent whose token goes with the publish. It is
 * used only when the change's own actor (`data.actor`) is an agent.
 */
export function admetosEnvelope(
  row: AdmetosOutboxRow,
  agent?: { agentId: string },
): AdmetosEnvelope | null {
  if (!(ADMETOS_PUBLISHED_EVENTS as readonly string[]).includes(row.type)) return null;
  if (!row.data || typeof row.data !== "object" || Array.isArray(row.data)) return null;
  return {
    specversion: "1.0",
    id: row.id,
    source: `adm://${ADMETOS_APP_ID}`,
    type: admetosEventType(row.type as AdmetosPublishedEvent),
    time: row.occurredAt.toISOString(),
    subject: row.subject,
    datacontenttype: "application/json",
    data: row.data as Record<string, unknown>,
    orgid: row.orgId,
    ...(agent && (row.data as { actor?: { type?: unknown } }).actor?.type === "agent"
      ? { actortype: "agent" as const, actorid: agent.agentId }
      : { actortype: "system" as const, actorid: ADMETOS_APP_ID }),
  };
}

// ── Machine token and publish ───────────────────────────────────────────────

export type AdmetosPublishOutcome =
  | { kind: "published" }
  /** Permanent: log and stop. */
  | { kind: "dropped"; reason: string }
  /** Transient: try again later. */
  | { kind: "retry"; reason: string };

export const ADMETOS_TOKEN_REFRESH_MARGIN_MS = 30_000;
export const ADMETOS_REFUSAL_TTL_MS = 5 * 60_000;
export const ADMETOS_BUS_TIMEOUT_MS = 10_000;
/** The wait before each retry; after the last one the event is dropped. */
export const ADMETOS_RETRY_DELAYS_MS = [30_000, 2 * 60_000, 10 * 60_000] as const;
/** How long a claimed row is held before another drain may try it. */
export const ADMETOS_OUTBOX_LEASE_MS = 60_000;

/**
 * Machine tokens per org, kept until 30s before they expire, and recent
 * installation refusals, so changes in an org that has not installed Cadre
 * cost the token endpoint one request every five minutes, not one per change.
 */
export class AdmetosTokenCache {
  private readonly tokens = new Map<string, { token: string; expiresAt: number }>();
  private readonly refused = new Map<string, number>();

  get(org: string, now: number): string | null {
    const hit = this.tokens.get(org);
    if (!hit) return null;
    if (now >= hit.expiresAt - ADMETOS_TOKEN_REFRESH_MARGIN_MS) {
      this.tokens.delete(org);
      return null;
    }
    return hit.token;
  }

  set(org: string, token: string, expiresAt: number): void {
    this.tokens.set(org, { token, expiresAt });
  }

  evict(org: string): void {
    this.tokens.delete(org);
  }

  refuse(org: string, now: number): void {
    this.refused.set(org, now + ADMETOS_REFUSAL_TTL_MS);
  }

  isRefused(org: string, now: number): boolean {
    const until = this.refused.get(org);
    if (until === undefined) return false;
    if (now < until) return true;
    this.refused.delete(org);
    return false;
  }
}

export interface AdmetosBusDeps {
  fetch: typeof fetch;
  now: () => number;
  cache: AdmetosTokenCache;
}

const transient = (status: number) => status === 429 || status >= 500;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Every call to Admetos carries a W3C traceparent, so the bus and issuer can join our trace, and
 * logs one line (with the trace id the log context carries) so a failure can be found on their side.
 */
export async function admetosRequest(
  deps: AdmetosBusDeps,
  url: string,
  init: RequestInit & { method: "GET" | "POST" | "DELETE" },
) {
  const call = { "http.method": init.method, "url.path": new URL(url).pathname };
  try {
    const res = await deps.fetch(url, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        traceparent: outgoingTraceparent(),
      },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(ADMETOS_BUS_TIMEOUT_MS),
    });
    getLogger()[res.ok ? "debug" : "warn"]("admetos.request", {
      ...call,
      "http.status": res.status,
    });
    return res;
  } catch (error) {
    getLogger().warn("admetos.request.failed", { ...call, error: message(error) });
    throw error;
  }
}

function post(deps: AdmetosBusDeps, url: string, init: RequestInit) {
  return admetosRequest(deps, url, { ...init, method: "POST" });
}

/** RFC 6749 2.3.1: form-encode each part before Basic encoding. */
function basicAuth(config: AdmetosBusConfig) {
  const encode = (value: string) => encodeURIComponent(value).replace(/%20/g, "+");
  const pair = `${encode(config.clientId)}:${encode(config.clientSecret)}`;
  return `Basic ${Buffer.from(pair).toString("base64")}`;
}

/**
 * A machine token for one org's installation, cached per org and scope.
 * `events:publish` drains the outbox; `events:subscribe` manages subscriptions.
 */
export async function admetosMachineToken(
  config: AdmetosBusConfig,
  orgId: string,
  deps: AdmetosBusDeps,
  scope: "events:publish" | "events:subscribe" = "events:publish",
): Promise<{ token: string } | { outcome: AdmetosPublishOutcome }> {
  const org = scope === "events:publish" ? orgId : `${orgId} ${scope}`;
  if (deps.cache.isRefused(org, deps.now()))
    return { outcome: { kind: "dropped", reason: "installation refused (remembered)" } };
  const cached = deps.cache.get(org, deps.now());
  if (cached) return { token: cached };
  let response: Response;
  try {
    response = await post(deps, `${config.issuer}/oauth2/token`, {
      headers: {
        accept: "application/json",
        authorization: basicAuth(config),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        org: orgId,
        resource: ADMETOS_EVENTS_AUDIENCE,
        scope,
      }).toString(),
    });
  } catch (error) {
    return { outcome: { kind: "retry", reason: `token endpoint unreachable: ${message(error)}` } };
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.ok && typeof body.access_token === "string" && body.access_token) {
    const ttl =
      typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in * 1000 : 300_000;
    deps.cache.set(org, body.access_token, deps.now() + ttl);
    return { token: body.access_token };
  }
  if (transient(response.status))
    return { outcome: { kind: "retry", reason: `token endpoint HTTP ${response.status}` } };
  // invalid_grant (not installed), invalid_client, invalid_scope: an answer, not an outage.
  deps.cache.refuse(org, deps.now());
  const code = typeof body.error === "string" ? body.error : `HTTP ${response.status}`;
  return { outcome: { kind: "dropped", reason: `installation refused: ${code.slice(0, 64)}` } };
}

/**
 * One attempt. The caller schedules retries. `agentToken` goes with an
 * `actortype: agent` envelope only, on this one request.
 */
export async function publishAdmetosEvent(
  envelope: AdmetosEnvelope,
  config: AdmetosBusConfig,
  deps: AdmetosBusDeps,
  agentToken?: string,
): Promise<AdmetosPublishOutcome> {
  if ((envelope.actortype === "agent") !== Boolean(agentToken))
    return { kind: "dropped", reason: "an agent actor needs the agent's token, and only it" };
  const minted = await admetosMachineToken(config, envelope.orgid, deps);
  if ("outcome" in minted) return minted.outcome;
  let response: Response;
  try {
    response = await post(deps, `${config.eventsUrl}/v1/events`, {
      headers: {
        authorization: `Bearer ${minted.token}`,
        "content-type": "application/json",
        ...(agentToken ? { [ADMETOS_AGENT_TOKEN_HEADER]: agentToken } : {}),
      },
      body: JSON.stringify({ events: [envelope] }),
    });
  } catch (error) {
    return { kind: "retry", reason: `bus unreachable: ${message(error)}` };
  }
  await response.body?.cancel().catch(() => undefined);
  if (response.ok) return { kind: "published" };
  if (response.status === 401) {
    // Expired or revoked under us: mint a fresh token on the next attempt.
    deps.cache.evict(envelope.orgid);
    return { kind: "retry", reason: "bus HTTP 401" };
  }
  if (transient(response.status)) return { kind: "retry", reason: `bus HTTP ${response.status}` };
  return { kind: "dropped", reason: `bus HTTP ${response.status}` };
}

// ── Outbox drain ────────────────────────────────────────────────────────────

export type AdmetosSettlement =
  | { kind: "published" }
  | { kind: "retry"; attempts: number; nextAttemptAt: Date; reason: string }
  | { kind: "dropped"; attempts: number; reason: string };

export interface AdmetosOutboxStore {
  /** Lease up to `limit` due rows until `leaseUntil`. */
  claimDue(limit: number, now: Date, leaseUntil: Date): Promise<AdmetosOutboxRow[]>;
  /** Lease the one untried, due row for this change, if it is still waiting. */
  claimFresh(
    type: string,
    subject: string,
    now: Date,
    leaseUntil: Date,
  ): Promise<AdmetosOutboxRow | null>;
  /** Record an attempt on a row still holding `row.attempts`. */
  settle(row: AdmetosOutboxRow, settlement: AdmetosSettlement): Promise<void>;
}

export function prismaAdmetosOutbox(prisma: PrismaClient): AdmetosOutboxStore {
  return {
    async claimDue(limit, now, leaseUntil) {
      return prisma.$queryRaw<AdmetosOutboxRow[]>`
        UPDATE admetos_event_outbox SET "nextAttemptAt" = ${leaseUntil}
         WHERE id IN (
           SELECT id FROM admetos_event_outbox
            WHERE "nextAttemptAt" <= ${now}
            ORDER BY "nextAttemptAt"
            LIMIT ${limit}
            FOR UPDATE SKIP LOCKED)
        RETURNING id, "orgId", type, subject, data, "occurredAt", attempts, "traceId", "spanId"`;
    },
    async claimFresh(type, subject, now, leaseUntil) {
      const rows = await prisma.$queryRaw<AdmetosOutboxRow[]>`
        UPDATE admetos_event_outbox SET "nextAttemptAt" = ${leaseUntil}
         WHERE id IN (
           SELECT id FROM admetos_event_outbox
            WHERE type = ${type} AND subject = ${subject}
              AND attempts = 0 AND "nextAttemptAt" <= ${now}
            LIMIT 1
            FOR UPDATE SKIP LOCKED)
        RETURNING id, "orgId", type, subject, data, "occurredAt", attempts, "traceId", "spanId"`;
      return rows[0] ?? null;
    },
    async settle(row, settlement) {
      // The attempts fence keeps a drain whose lease lapsed from settling a row twice.
      if (settlement.kind === "retry") {
        await prisma.admetosEventOutbox.updateMany({
          where: { id: row.id, attempts: row.attempts },
          data: { attempts: settlement.attempts, nextAttemptAt: settlement.nextAttemptAt },
        });
      } else {
        await prisma.admetosEventOutbox.deleteMany({
          where: { id: row.id, attempts: row.attempts },
        });
      }
    },
  };
}

/** Make one attempt for a leased row and record what happened. */
export async function attemptAdmetosOutboxRow(
  row: AdmetosOutboxRow,
  store: AdmetosOutboxStore,
  config: AdmetosBusConfig,
  deps: AdmetosBusDeps,
): Promise<AdmetosSettlement> {
  const envelope = admetosEnvelope(row);
  const outcome: AdmetosPublishOutcome = envelope
    ? await publishAdmetosEvent(envelope, config, deps)
    : { kind: "dropped", reason: "not a published event" };
  const attempts = row.attempts + 1;
  const delay = ADMETOS_RETRY_DELAYS_MS[attempts - 1];
  const settlement: AdmetosSettlement =
    outcome.kind === "published"
      ? outcome
      : outcome.kind === "retry" && delay !== undefined
        ? {
            kind: "retry",
            attempts,
            nextAttemptAt: new Date(deps.now() + delay),
            reason: outcome.reason,
          }
        : { kind: "dropped", attempts, reason: outcome.reason };
  await store.settle(row, settlement);
  return settlement;
}

/** What proves an agent caused a change: its own Admetos agent token, as it presented it. */
export interface AdmetosAgentProof {
  agentId: string;
  orgId: string;
  token: string;
  /** When the token expires, epoch ms. */
  expiresAt: number;
}

/**
 * Publish one change an Admetos agent just caused as that agent (ADR 0019),
 * while its token is still valid: lease the change's untried outbox row,
 * send it with the token attached, and settle it. Anything short of
 * published puts the row back, due now and with its attempts untouched, so
 * the worker's drain sends it as `system`, as every other event. Nothing
 * here stores the token.
 */
export async function publishAdmetosEventAsAgent(
  store: AdmetosOutboxStore,
  config: AdmetosBusConfig,
  deps: AdmetosBusDeps,
  change: { type: string; subject: string },
  proof: AdmetosAgentProof,
): Promise<"published" | "left_for_drain" | "nothing_to_send"> {
  const now = deps.now();
  if (now >= proof.expiresAt - ADMETOS_AGENT_PROOF_MARGIN_MS) return "left_for_drain";
  const row = await store.claimFresh(
    change.type,
    change.subject,
    new Date(now),
    new Date(now + ADMETOS_OUTBOX_LEASE_MS),
  );
  if (!row) return "nothing_to_send";
  const envelope =
    row.orgId === proof.orgId ? admetosEnvelope(row, { agentId: proof.agentId }) : null;
  const outcome: AdmetosPublishOutcome =
    envelope?.actortype === "agent"
      ? await publishAdmetosEvent(envelope, config, deps, proof.token)
      : { kind: "dropped", reason: "not this agent's change" };
  if (outcome.kind === "published") {
    await store.settle(row, outcome);
    return "published";
  }
  getLogger().warn("admetos.event.agent_actor_skipped", {
    "event.type": row.type,
    reason: outcome.reason,
  });
  await store.settle(row, {
    kind: "retry",
    attempts: row.attempts,
    nextAttemptAt: new Date(deps.now()),
    reason: outcome.reason,
  });
  return "left_for_drain";
}

/**
 * The log context for one attempt at a row: the trace that wrote it (or a
 * fresh one when none was active), and a new span whose parent is the span
 * that wrote it. Every attempt at a row, retries included, is in that trace.
 */
export function admetosAttemptTrace(row: AdmetosOutboxRow): LogBindings {
  return {
    "trace.id": row.traceId ?? generateTraceId(),
    "span.id": generateSpanId(),
    ...(row.traceId && row.spanId ? { "parent.span.id": row.spanId } : {}),
  };
}

/** Attempt every due row, at most `limit` per call. */
export async function drainAdmetosOutbox(
  store: AdmetosOutboxStore,
  config: AdmetosBusConfig,
  deps: AdmetosBusDeps,
  limit = 50,
): Promise<AdmetosSettlement[]> {
  const now = deps.now();
  const rows = await store.claimDue(limit, new Date(now), new Date(now + ADMETOS_OUTBOX_LEASE_MS));
  const settled: AdmetosSettlement[] = [];
  for (const row of rows) {
    // The attempt's token mint, publish and log lines share the trace that wrote the row.
    const settlement = await runWithLogContext(admetosAttemptTrace(row), async () => {
      const result = await attemptAdmetosOutboxRow(row, store, config, deps);
      if (result.kind === "dropped")
        getLogger().warn("admetos.event.dropped", {
          "event.type": row.type,
          reason: result.reason,
        });
      return result;
    });
    settled.push(settlement);
  }
  return settled;
}

/**
 * Turn publishing on for this process from the environment, and in the worker
 * drain the outbox every few seconds. Returns null, having written and
 * scheduled nothing, while the bus is not configured.
 */
export interface AdmetosEventPublishing {
  stop(): void;
  /** publishAdmetosEventAsAgent in this process. Never throws. */
  publishAsAgent(
    change: { type: string; subject: string },
    proof: AdmetosAgentProof,
  ): Promise<"published" | "left_for_drain" | "nothing_to_send">;
}

export function startAdmetosEventPublishing(
  prisma: PrismaClient,
  options: { drain: boolean; source?: NodeJS.ProcessEnv; intervalMs?: number },
): AdmetosEventPublishing | null {
  const config = admetosBusConfigFromEnv(options.source);
  setAdmetosEventPublishing(config ? { issuer: config.issuer } : null);
  if (!config) return null;
  const store = prismaAdmetosOutbox(prisma);
  const deps: AdmetosBusDeps = { fetch, now: Date.now, cache: new AdmetosTokenCache() };
  const publishAsAgent: AdmetosEventPublishing["publishAsAgent"] = (change, proof) =>
    publishAdmetosEventAsAgent(store, config, deps, change, proof).catch((error) => {
      getLogger().warn("admetos.event.agent_publish_failed", { error: message(error) });
      return "left_for_drain" as const;
    });
  if (!options.drain) return { stop() {}, publishAsAgent };
  let draining = false;
  const timer = setInterval(() => {
    if (draining) return;
    draining = true;
    drainAdmetosOutbox(store, config, deps)
      .catch((error) => getLogger().warn("admetos.event.drain_failed", { error: message(error) }))
      .finally(() => {
        draining = false;
      });
  }, options.intervalMs ?? 5_000);
  timer.unref();
  return { stop: () => clearInterval(timer), publishAsAgent };
}
