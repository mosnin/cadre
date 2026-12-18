import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import {
  type ExternalMembershipChange,
  type ExternalOrgRole,
  readMembershipVersion,
} from "@cadre/adapter-kit";
import {
  type AppliedAgentEvent,
  type AppliedLifecycleEvent,
  type AppliedMemberEvent,
  applyExternalAgentEvent,
  applyExternalMembershipEvent,
  applyExternalOrgEnd,
  applyExternalPersonErasure,
  applySigningKeyRetired,
  type ExternalAgentChange,
  type ExternalOrgEnd,
  type PrismaClient,
  pruneAdmetosInboundEvents,
} from "@cadre/db";
import { getLogger } from "@cadre/logging";
import {
  ADMETOS_APP_ID,
  type AdmetosBusConfig,
  type AdmetosBusDeps,
  AdmetosTokenCache,
  admetosBusConfigFromEnv,
  admetosMachineToken,
  admetosRequest,
} from "./admetos-bus.js";

/**
 * Consuming Admetos events from the event bus, so Cadre acts at once rather
 * than when a five-minute token expires: Govern's agent lifecycle (an agent
 * Govern stops or deletes is paused), Accounts' membership changes (a person
 * removed from an org loses access to the organizations linked to it; a role
 * change updates the mirrored role) and Accounts' lifecycle (a workspace
 * deleted or Cadre removed from it ends its access, an agent Accounts revokes
 * is paused, a person who deleted their account is erased, and a signing key
 * retired because it may be stolen is refused from then on).
 *
 * The bus delivers only to subscriptions created through its API
 * (`POST /v1/subscriptions`, scope `events:subscribe`) per org, and returns
 * each signing secret once. Cadre creates one subscription per consumed type
 * for every linked org, seals the secret with ADMETOS_WEBHOOK_SECRET_KEY
 * (32 bytes, base64; AES-256-GCM, additional data `<org>/<subscription>`), and
 * verifies each delivery's `admetos-signature` (HMAC-SHA256 over `t.body`,
 * five-minute window) against that org's secrets. Deliveries are deduped on
 * (org, event id) in the transaction that applies them.
 *
 * Off unless the event bus is configured and the sealing key is set: then the
 * route answers 404 and nothing subscribes.
 */

export const GOVERN_AGENT_STATUS_CHANGED = "com.admetos.govern.agent.status_changed";
export const GOVERN_AGENT_DELETED = "com.admetos.govern.agent.deleted";
export const ACCOUNTS_MEMBER_REMOVED = "com.admetos.accounts.member.removed";
export const ACCOUNTS_MEMBER_ROLE_CHANGED = "com.admetos.accounts.member.role_changed";
export const ACCOUNTS_ORGANIZATION_DELETED = "com.admetos.accounts.organization.deleted";
export const ACCOUNTS_INSTALLATION_REMOVED = "com.admetos.accounts.installation.removed";
export const ACCOUNTS_AGENT_REVOKED = "com.admetos.accounts.agent.revoked";
export const ACCOUNTS_PERSON_ERASED = "com.admetos.accounts.person.erased";
export const ACCOUNTS_SIGNING_KEY_RETIRED = "com.admetos.accounts.signing_key.retired";
export const ADMETOS_CONSUMED_EVENTS = [
  GOVERN_AGENT_STATUS_CHANGED,
  GOVERN_AGENT_DELETED,
  ACCOUNTS_MEMBER_REMOVED,
  ACCOUNTS_MEMBER_ROLE_CHANGED,
  ACCOUNTS_ORGANIZATION_DELETED,
  ACCOUNTS_INSTALLATION_REMOVED,
  ACCOUNTS_AGENT_REVOKED,
  ACCOUNTS_PERSON_ERASED,
  ACCOUNTS_SIGNING_KEY_RETIRED,
] as const;

export const ADMETOS_EVENTS_WEBHOOK_PATH = "/api/admetos/events";
export const ADMETOS_SIGNATURE_HEADER = "admetos-signature";
export const ADMETOS_SIGNATURE_TOLERANCE_SECONDS = 300;
/** Envelope data is at most 64 KiB on the bus; leave room for the attributes. */
export const ADMETOS_MAX_DELIVERY_BYTES = 128 * 1024;

const GOVERN_AGENT_ID = /^agt_[A-Za-z0-9_]{8,64}$/;

export interface AdmetosConsumerConfig extends AdmetosBusConfig {
  secretKey: Buffer;
  endpoint: string;
}

/** Null (inert) unless the bus is configured, the key is 32 bytes and the endpoint is HTTPS. */
export function admetosConsumerConfigFromEnv(
  apiUrl: string,
  source = process.env,
): AdmetosConsumerConfig | null {
  const bus = admetosBusConfigFromEnv(source);
  const raw = source.ADMETOS_WEBHOOK_SECRET_KEY?.trim();
  if (!bus || !raw) return null;
  const secretKey = Buffer.from(raw, "base64");
  if (secretKey.length !== 32) return null;
  const endpoint = admetosWebhookEndpoint(apiUrl, source);
  return endpoint ? { ...bus, secretKey, endpoint } : null;
}

/** ADMETOS_EVENTS_WEBHOOK_URL, else this API's route. HTTPS only. */
export function admetosWebhookEndpoint(apiUrl: string, source = process.env): string | null {
  const raw =
    source.ADMETOS_EVENTS_WEBHOOK_URL?.trim() ||
    `${apiUrl.replace(/\/+$/, "")}${ADMETOS_EVENTS_WEBHOOK_PATH}`;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

// ── Secrets at rest ─────────────────────────────────────────────────────────

const SEALED_PREFIX = "v1:";

export function admetosSecretAad(orgId: string, subscriptionId: string) {
  return `${orgId}/${subscriptionId}`;
}

/** `v1:` + base64(12-byte IV, ciphertext, 16-byte tag). */
export function sealAdmetosSecret(key: Buffer, plaintext: string, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return SEALED_PREFIX + Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64");
}

/** Null when the value is not ours: wrong key, moved to another row, or tampered. */
export function openAdmetosSecret(key: Buffer, sealed: string, aad: string): string | null {
  if (!sealed.startsWith(SEALED_PREFIX)) return null;
  const raw = Buffer.from(sealed.slice(SEALED_PREFIX.length), "base64");
  if (raw.length < 12 + 16 + 1) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([
      decipher.update(raw.subarray(12, raw.length - 16)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

// ── Signatures ──────────────────────────────────────────────────────────────

const hmacHex = (secret: string, message: string) =>
  createHmac("sha256", secret).update(message).digest("hex");

/** `t=<unix>,v1=<hex HMAC-SHA256(secret, t + "." + body)>`, as the bus signs. */
export function signAdmetosDelivery(secret: string, body: string, nowSeconds: number): string {
  return `t=${nowSeconds},v1=${hmacHex(secret, `${nowSeconds}.${body}`)}`;
}

export type AdmetosSignatureCheck = "ok" | "missing" | "malformed" | "stale" | "bad";

/** The SDK's verifyWebhook against each secret the org holds. Freshness is checked first. */
export function checkAdmetosSignature(
  secrets: readonly string[],
  body: string,
  header: string | null | undefined,
  nowSeconds: number,
): AdmetosSignatureCheck {
  if (!header) return "missing";
  const parts = new Map<string, string>();
  for (const pair of header.split(",")) {
    const i = pair.indexOf("=");
    if (i > 0) parts.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
  const t = Number(parts.get("t"));
  const v1 = parts.get("v1");
  if (!Number.isInteger(t) || !v1 || !/^[0-9a-f]{64}$/.test(v1)) return "malformed";
  if (Math.abs(nowSeconds - t) > ADMETOS_SIGNATURE_TOLERANCE_SECONDS) return "stale";
  const given = Buffer.from(v1, "hex");
  for (const secret of secrets) {
    if (timingSafeEqual(Buffer.from(hmacHex(secret, `${t}.${body}`), "hex"), given)) return "ok";
  }
  return "bad";
}

// ── Envelope ────────────────────────────────────────────────────────────────

export interface AdmetosInboundEnvelope {
  id: string;
  type: string;
  orgid: string;
  subject?: string;
  data: Record<string, unknown>;
}

/** The attributes Cadre reads. Unsigned input until the signature checks. */
export function parseAdmetosEnvelope(body: string): AdmetosInboundEnvelope | null {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const e = json as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v && v.length <= 256 ? v : null);
  const id = str(e.id);
  const type = str(e.type);
  const orgid = str(e.orgid);
  if (e.specversion !== "1.0" || !id || !type || !orgid) return null;
  const data =
    e.data && typeof e.data === "object" && !Array.isArray(e.data)
      ? (e.data as Record<string, unknown>)
      : {};
  return { id, type, orgid, ...(str(e.subject) ? { subject: str(e.subject)! } : {}), data };
}

/**
 * What a Govern event asks of Cadre. Govern names the agent by its `agt_` id
 * in `data.agentId` (or `subject`). Changes named by DID, and a status of
 * `active`, ask nothing: reactivation never resumes a bot by itself.
 */
export function governAgentChange(
  e: AdmetosInboundEnvelope,
): { agentId: string; kind: ExternalAgentChange } | null {
  if (e.type !== GOVERN_AGENT_STATUS_CHANGED && e.type !== GOVERN_AGENT_DELETED) return null;
  const id = typeof e.data.agentId === "string" ? e.data.agentId : (e.subject ?? "");
  if (!GOVERN_AGENT_ID.test(id)) return null;
  if (e.type === GOVERN_AGENT_DELETED) return { agentId: id, kind: "deleted" };
  const status = typeof e.data.status === "string" ? e.data.status : null;
  // Govern vouches only for active agents; anything else stops them.
  return status && status !== "active" ? { agentId: id, kind: "stopped" } : null;
}

const ORG_ROLES: readonly string[] = ["owner", "admin", "member"];
const ACCOUNTS_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** A JWS `kid`: any visible ASCII, as the contracts bound it. */
const KEY_ID = /^[\x21-\x7e]{1,128}$/;

/**
 * What an Accounts membership event asks of Cadre, as the shared contract
 * names it. The payload must name the envelope's own org and a person whose
 * URN is the subject; anything else asks nothing. `personAccount` maps the
 * Admetos user id (the `sub` of their tokens) to the account Cadre linked at
 * sign-in.
 */
export function accountsMemberChange(
  e: AdmetosInboundEnvelope,
  issuer: string,
  personAccount: (subject: string) => { providerId: string; accountId: string },
): ExternalMembershipChange | null {
  if (e.type !== ACCOUNTS_MEMBER_REMOVED && e.type !== ACCOUNTS_MEMBER_ROLE_CHANGED) return null;
  const { org, userId, role } = e.data;
  if (org !== e.orgid || typeof userId !== "string" || !ACCOUNTS_ID.test(userId)) return null;
  if (e.subject && e.subject !== `urn:admetos:accounts:person:${userId}`) return null;
  const membershipVersion = readMembershipVersion(e.data.membershipVersion);
  const person = {
    issuer,
    orgId: e.orgid,
    ...personAccount(userId),
    ...(membershipVersion === undefined ? {} : { membershipVersion }),
  };
  if (e.type === ACCOUNTS_MEMBER_REMOVED) return { ...person, kind: "removed" };
  if (typeof role !== "string" || !ORG_ROLES.includes(role)) return null;
  return { ...person, kind: "role_changed", role: role as ExternalOrgRole };
}

/** Which workspace ending an Accounts event asks of Cadre: its org deleted, or Cadre's own installation removed. */
export function accountsOrgEnd(e: AdmetosInboundEnvelope): ExternalOrgEnd | null {
  if (e.data.org !== e.orgid) return null;
  if (e.type === ACCOUNTS_ORGANIZATION_DELETED) return "organization_deleted";
  // Another app's removal is about that app, an id that merely starts with Cadre's included.
  if (e.type === ACCOUNTS_INSTALLATION_REMOVED && e.data.appId === ADMETOS_APP_ID)
    return "installation_removed";
  return null;
}

/** The agent Accounts revoked, by its `agt_` id, in the envelope's own org. */
export function accountsAgentRevoked(e: AdmetosInboundEnvelope): string | null {
  if (e.type !== ACCOUNTS_AGENT_REVOKED || e.data.org !== e.orgid) return null;
  const id = e.data.agentId;
  if (typeof id !== "string" || !GOVERN_AGENT_ID.test(id)) return null;
  if (e.subject && e.subject !== `urn:admetos:accounts:agent:${id}`) return null;
  return id;
}

/** The person Accounts erased, as the account Cadre linked at sign-in, in the envelope's own org. */
export function accountsPersonErased(
  e: AdmetosInboundEnvelope,
  issuer: string,
  personAccount: (subject: string) => { providerId: string; accountId: string },
): { issuer: string; orgId: string; providerId: string; accountId: string } | null {
  if (e.type !== ACCOUNTS_PERSON_ERASED || e.data.org !== e.orgid) return null;
  const { userId } = e.data;
  if (typeof userId !== "string" || !ACCOUNTS_ID.test(userId)) return null;
  if (e.subject && e.subject !== `urn:admetos:accounts:person:${userId}`) return null;
  return { issuer, orgId: e.orgid, ...personAccount(userId) };
}

/** The signing key Accounts retired. The key is the issuer's, so it names no org. */
export function accountsSigningKeyRetired(e: AdmetosInboundEnvelope): string | null {
  if (e.type !== ACCOUNTS_SIGNING_KEY_RETIRED) return null;
  const { kid } = e.data;
  if (typeof kid !== "string" || !KEY_ID.test(kid)) return null;
  if (e.subject && e.subject !== `urn:admetos:accounts:signing_key:${kid}`) return null;
  return kid;
}

// ── Delivery ────────────────────────────────────────────────────────────────

export interface AdmetosSubscriptionStore {
  secretsFor(orgId: string): Promise<{ id: string; sealedSecret: string }[]>;
  held(orgId: string): Promise<{ id: string; filter: string; endpoint: string }[]>;
  store(row: {
    id: string;
    orgId: string;
    filter: string;
    endpoint: string;
    sealedSecret: string;
  }): Promise<void>;
  forget(orgId: string, id: string): Promise<void>;
  linkedOrgs(issuer: string): Promise<string[]>;
}

export function prismaAdmetosSubscriptions(prisma: PrismaClient): AdmetosSubscriptionStore {
  return {
    secretsFor: (orgId) =>
      prisma.admetosSubscription.findMany({
        where: { orgId },
        select: { id: true, sealedSecret: true },
      }),
    held: (orgId) =>
      prisma.admetosSubscription.findMany({
        where: { orgId },
        select: { id: true, filter: true, endpoint: true },
      }),
    async store(row) {
      await prisma.admetosSubscription.create({ data: row });
    },
    async forget(orgId, id) {
      await prisma.admetosSubscription.deleteMany({ where: { orgId, id } });
    },
    async linkedOrgs(issuer) {
      const rows = await prisma.organization.findMany({
        where: { admetosIssuer: issuer, admetosOrgId: { not: null } },
        select: { admetosOrgId: true },
        distinct: ["admetosOrgId"],
      });
      return rows.flatMap((row) => (row.admetosOrgId ? [row.admetosOrgId] : []));
    },
  };
}

export interface AdmetosDeliveryDeps {
  config: AdmetosConsumerConfig;
  store: AdmetosSubscriptionStore;
  applyAgent: (
    event: { issuer: string; orgId: string; eventId: string; type: string },
    change: { agentId: string; kind: ExternalAgentChange } | null,
  ) => Promise<AppliedAgentEvent>;
  applyMember: (
    event: { eventId: string; type: string },
    change: ExternalMembershipChange,
  ) => Promise<AppliedMemberEvent>;
  applyOrgEnd: (
    event: { eventId: string; type: string },
    change: { issuer: string; orgId: string; kind: ExternalOrgEnd },
  ) => Promise<AppliedLifecycleEvent>;
  applyErasure: (
    event: { eventId: string; type: string },
    person: { issuer: string; orgId: string; providerId: string; accountId: string },
  ) => Promise<AppliedLifecycleEvent>;
  applyKeyRetired: (
    event: { orgId: string; eventId: string; type: string },
    key: { issuer: string; kid: string },
  ) => Promise<"applied" | "duplicate">;
  personAccount: (subject: string) => { providerId: string; accountId: string };
  nowSeconds: () => number;
}

/**
 * One delivery: verify, dedupe, apply. Every refusal is 401 and says nothing
 * about which check failed. Anything verified is acknowledged with 200, even
 * an event Cadre ignores, so the bus does not retry it.
 */
export async function handleAdmetosDelivery(
  body: string,
  signature: string | null | undefined,
  deps: AdmetosDeliveryDeps,
): Promise<{
  status: 200 | 401;
  result?: AppliedAgentEvent | AppliedMemberEvent | AppliedLifecycleEvent | "ignored";
}> {
  const envelope = parseAdmetosEnvelope(body);
  if (!envelope) return { status: 401 };
  const rows = await deps.store.secretsFor(envelope.orgid);
  const secrets = rows.flatMap((row) => {
    const secret = openAdmetosSecret(
      deps.config.secretKey,
      row.sealedSecret,
      admetosSecretAad(envelope.orgid, row.id),
    );
    return secret ? [secret] : [];
  });
  if (checkAdmetosSignature(secrets, body, signature, deps.nowSeconds()) !== "ok")
    return { status: 401 };
  if (!(ADMETOS_CONSUMED_EVENTS as readonly string[]).includes(envelope.type))
    return { status: 200, result: "ignored" };
  if (envelope.type === ACCOUNTS_MEMBER_REMOVED || envelope.type === ACCOUNTS_MEMBER_ROLE_CHANGED) {
    const change = accountsMemberChange(envelope, deps.config.issuer, deps.personAccount);
    // A malformed change is acknowledged: a retry would not make it well formed.
    if (!change) return { status: 200, result: "ignored" };
    return {
      status: 200,
      result: await deps.applyMember({ eventId: envelope.id, type: envelope.type }, change),
    };
  }
  const event = { eventId: envelope.id, type: envelope.type };
  const { issuer } = deps.config;
  // Malformed or about someone else (another org, another app): acknowledged, never applied.
  if (
    envelope.type === ACCOUNTS_ORGANIZATION_DELETED ||
    envelope.type === ACCOUNTS_INSTALLATION_REMOVED
  ) {
    const kind = accountsOrgEnd(envelope);
    if (!kind) return { status: 200, result: "ignored" };
    return {
      status: 200,
      result: await deps.applyOrgEnd(event, { issuer, orgId: envelope.orgid, kind }),
    };
  }
  if (envelope.type === ACCOUNTS_PERSON_ERASED) {
    const person = accountsPersonErased(envelope, issuer, deps.personAccount);
    if (!person) return { status: 200, result: "ignored" };
    return { status: 200, result: await deps.applyErasure(event, person) };
  }
  if (envelope.type === ACCOUNTS_SIGNING_KEY_RETIRED) {
    const kid = accountsSigningKeyRetired(envelope);
    if (!kid) return { status: 200, result: "ignored" };
    return {
      status: 200,
      result: await deps.applyKeyRetired({ ...event, orgId: envelope.orgid }, { issuer, kid }),
    };
  }
  const agentEvent = { issuer, orgId: envelope.orgid, ...event };
  if (envelope.type === ACCOUNTS_AGENT_REVOKED) {
    const agentId = accountsAgentRevoked(envelope);
    if (!agentId) return { status: 200, result: "ignored" };
    return { status: 200, result: await deps.applyAgent(agentEvent, { agentId, kind: "revoked" }) };
  }
  const result = await deps.applyAgent(agentEvent, governAgentChange(envelope));
  return { status: 200, result };
}

// ── Subscriptions ───────────────────────────────────────────────────────────

export type AdmetosEnsureResult =
  | { ok: false; reason: string }
  | { ok: true; kept: string[]; created: string[]; removed: string[] };

/**
 * Make the org's subscriptions match: one per consumed type, at this
 * endpoint, whose secret Cadre holds. Idempotent. A subscription whose secret
 * is lost is deleted, since it would deliver events Cadre can only refuse.
 */
export async function ensureAdmetosSubscriptions(
  orgId: string,
  config: AdmetosConsumerConfig,
  store: AdmetosSubscriptionStore,
  deps: AdmetosBusDeps,
): Promise<AdmetosEnsureResult> {
  const minted = await admetosMachineToken(config, orgId, deps, "events:subscribe");
  if ("outcome" in minted)
    return {
      ok: false,
      reason: minted.outcome.kind === "published" ? "no token" : minted.outcome.reason,
    };
  const call = (method: "GET" | "POST" | "DELETE", path: string, body?: unknown) =>
    admetosRequest(deps, `${config.eventsUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${minted.token}`,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  let listed: Response;
  try {
    listed = await call("GET", "/v1/subscriptions");
  } catch (error) {
    return { ok: false, reason: `list: ${error instanceof Error ? error.message : "failed"}` };
  }
  if (!listed.ok) return { ok: false, reason: `list: HTTP ${listed.status}` };
  type Remote = { id: string; filter: string; endpoint: string; disabledAt?: unknown };
  const remote = (
    ((await listed.json().catch(() => ({}))) as { subscriptions?: Remote[] }).subscriptions ?? []
  ).filter((s) => (ADMETOS_CONSUMED_EVENTS as readonly string[]).includes(s.filter));
  const held = await store.held(orgId);
  const kept: string[] = [];
  const created: string[] = [];
  const removed: string[] = [];
  for (const filter of ADMETOS_CONSUMED_EVENTS) {
    let have = false;
    for (const sub of remote.filter((s) => s.filter === filter)) {
      const mine = held.some((h) => h.id === sub.id);
      if (!have && mine && sub.endpoint === config.endpoint && !sub.disabledAt) {
        have = true;
        kept.push(sub.id);
        continue;
      }
      const deleted = await call("DELETE", `/v1/subscriptions/${encodeURIComponent(sub.id)}`);
      await deleted.body?.cancel().catch(() => undefined);
      if (deleted.ok || deleted.status === 404) {
        removed.push(sub.id);
        await store.forget(orgId, sub.id);
      }
    }
    if (have) continue;
    const response = await call("POST", "/v1/subscriptions", {
      filter,
      endpoint: config.endpoint,
    });
    if (!response.ok) return { ok: false, reason: `create ${filter}: HTTP ${response.status}` };
    const made = (await response.json().catch(() => ({}))) as { id?: unknown; secret?: unknown };
    if (typeof made.id !== "string" || typeof made.secret !== "string")
      return { ok: false, reason: `create ${filter}: no id or secret` };
    await store.store({
      id: made.id,
      orgId,
      filter,
      endpoint: config.endpoint,
      sealedSecret: sealAdmetosSecret(
        config.secretKey,
        made.secret,
        admetosSecretAad(orgId, made.id),
      ),
    });
    created.push(made.id);
  }
  const live = new Set([...kept, ...created]);
  for (const row of held) {
    if (!live.has(row.id) && !removed.includes(row.id)) {
      await store.forget(orgId, row.id);
      removed.push(row.id);
    }
  }
  return { ok: true, kept, created, removed };
}

/**
 * Turn the consumer on for this process: reconcile subscriptions for every
 * linked org now and every `intervalMs`, and prune old delivery records.
 * Returns null, doing nothing, while it is not configured.
 */
export function startAdmetosEventConsumer(
  prisma: PrismaClient,
  options: {
    apiUrl: string;
    reconcile: boolean;
    /** The account a person's Admetos user id was linked to at sign-in. */
    personAccount: (subject: string) => { providerId: string; accountId: string };
    source?: NodeJS.ProcessEnv;
    intervalMs?: number;
  },
): { config: AdmetosConsumerConfig; deliveryDeps: AdmetosDeliveryDeps; stop(): void } | null {
  const config = admetosConsumerConfigFromEnv(options.apiUrl, options.source);
  if (!config) return null;
  const store = prismaAdmetosSubscriptions(prisma);
  const deliveryDeps: AdmetosDeliveryDeps = {
    config,
    store,
    applyAgent: (event, change) => applyExternalAgentEvent(prisma, event, change),
    applyMember: (event, change) => applyExternalMembershipEvent(prisma, event, change),
    applyOrgEnd: (event, change) => applyExternalOrgEnd(prisma, event, change),
    applyErasure: (event, person) => applyExternalPersonErasure(prisma, event, person),
    applyKeyRetired: (event, key) => applySigningKeyRetired(prisma, event, key),
    personAccount: options.personAccount,
    nowSeconds: () => Math.floor(Date.now() / 1000),
  };
  if (!options.reconcile) return { config, deliveryDeps, stop() {} };
  const deps: AdmetosBusDeps = { fetch, now: Date.now, cache: new AdmetosTokenCache() };
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    (async () => {
      for (const orgId of await store.linkedOrgs(config.issuer)) {
        const result = await ensureAdmetosSubscriptions(orgId, config, store, deps);
        if (!result.ok)
          getLogger().warn("admetos.subscriptions.unreconciled", { reason: result.reason });
      }
      await pruneAdmetosInboundEvents(prisma);
    })()
      .catch((error) =>
        getLogger().warn("admetos.subscriptions.failed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      )
      .finally(() => {
        running = false;
      });
  };
  tick();
  const timer = setInterval(tick, options.intervalMs ?? 10 * 60_000);
  timer.unref();
  return { config, deliveryDeps, stop: () => clearInterval(timer) };
}
