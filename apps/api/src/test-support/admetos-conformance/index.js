// Vendored from the Admetos repository (https://github.com/mosnin/Admetos), Apache-2.0:
// platform/packages/conformance/src, with the parts of platform/packages/contracts/src and
// platform/packages/sdk/src it uses, and jose 6.3.0 (MIT), bundled in.
// commit: 0c3622cb5f4ee8023c48e7fdc4dd0addb59b158f
// built with esbuild 0.28.2 by scripts/vendor-admetos-conformance.mjs. Do not edit by hand.
// content-sha256: e29bba068bcc9cdf586a12454a2c85df84dee6ec95f606a3c3fe67f0483b4e1e
// platform/packages/contracts/src/ids.ts
import { z } from "zod";
var Slug = z.string().min(2).max(40).regex(/^[a-z][a-z0-9-]*[a-z0-9]$/, "lowercase letters, digits and hyphens");
var UserId = z.string().regex(/^usr_[A-Za-z0-9]{8,64}$/);
var OrgId = z.string().regex(/^org_[A-Za-z0-9]{8,64}$/);
var AgentId = z.string().regex(/^agt_[A-Za-z0-9_]{8,64}$/);
var ActorType = z.enum(["user", "agent", "system"]);
var Actor = z.object({
  type: ActorType,
  id: z.string().min(1).max(128),
  name: z.string().max(200).optional()
});

// platform/packages/contracts/src/scopes.ts
import { z as z2 } from "zod";
var SCOPES = {
  openid: "Sign in",
  profile: "Name and avatar",
  email: "Email address",
  offline_access: "Stay signed in",
  "org:read": "Read the workspace's name, members and installed apps",
  "org:admin": "Manage members, apps and billing",
  "events:publish": "Publish events for this app",
  "events:subscribe": "Receive events other apps publish",
  "events:read": "See the workspace's activity",
  "context:read": "Read company context (Company OS, Stored)",
  "context:write": "Write company context",
  "agents:read": "See the workspace's verified agents",
  "agents:act": "Act as an agent the workspace verified",
  "wallet:read": "Read the workspace wallet balance",
  "wallet:charge": "Charge the workspace wallet within its limits",
  "wallet:govern": "Set the workspace wallet's budgets and caps",
  "cards:pay": "Pay with cards people granted to agents, within the limits they set",
  "drive:read": "Read the files you can see in Drive",
  "drive:write": "Add, change, move, trash and share files in Drive",
  "drive:app": "Keep this app's attachments in the workspace's Drive",
  "realtime:subscribe": "Receive live updates",
  "connections:read": "See which connected apps the workspace can use",
  "connections:use": "Use the workspace's connected apps, as far as each connection's grants allow",
  "research:read": "Search and read the web with citations, paid from the wallet",
  "research:run": "Start deep research tasks, paid from the wallet",
  "catalog:call": "Call read-only tools from the tool catalog, paid from the wallet",
  "messaging:read": "Read messages people send to it",
  "messaging:send": "Text people who chose it"
};
var Scope = z2.enum(Object.keys(SCOPES));
var PERSON_SCOPES = ["openid", "profile", "email", "offline_access", "org:admin"];

// platform/packages/contracts/src/tokens.ts
import { z as z4 } from "zod";

// platform/packages/contracts/src/teams.ts
import { z as z3 } from "zod";
var TeamId = z3.string().regex(/^tem_[0-9a-z]{26}$/);
var MAX_TEAMS_PER_MEMBER = 32;
var TeamName = z3.string().trim().min(1).max(80).refine((s) => !/[\u0000-\u001f\u007f<>]/.test(s), "no control characters or angle brackets").refine((s) => !/@/.test(s), "a team's name is not an address");
var TeamIds = z3.array(TeamId).max(MAX_TEAMS_PER_MEMBER).refine((ids) => ids.every((id, i) => i === 0 || ids[i - 1] < id), "distinct and sorted");

// platform/packages/contracts/src/tokens.ts
var ADMETOS_ISSUER = "https://accounts.admetos.org";
var MemberRole = z4.enum(["owner", "admin", "member"]);
var APP_ROLE = "app";
var AGENT_ROLE = "agent";
var MembershipVersion = z4.number().int().min(1);
var OrgClaim = z4.object({
  id: z4.string().min(1),
  slug: Slug,
  name: z4.string().min(1).max(200),
  role: z4.enum([...MemberRole.options, APP_ROLE, AGENT_ROLE]),
  /** A person's token: the version of their membership when it was minted (`MembershipVersion`). */
  membershipVersion: MembershipVersion.optional(),
  /**
   * A person's token: the teams they are in, in this workspace, when it was
   * minted (ADR 0042). Part of the footing `membershipVersion` versions: a
   * product applies it only when `membershipChangeApplies` lets it. Absent
   * when they are in none, and on agent and machine tokens.
   */
  teams: TeamIds.optional()
});
var ActClaim = z4.lazy(
  () => z4.object({ sub: z4.string().min(1), act: ActClaim.optional() })
);
var AccessTokenClaims = z4.object({
  iss: z4.string().url(),
  sub: z4.string().min(1),
  aud: z4.union([z4.string(), z4.array(z4.string()).min(1)]),
  exp: z4.number().int(),
  iat: z4.number().int(),
  jti: z4.string().min(8),
  client_id: z4.string().min(1),
  /** The app the client belongs to, by manifest id. A web and a native client of one app share it; the event bus knows apps by it. */
  app: z4.string().min(1).optional(),
  scope: z4.string(),
  org: OrgClaim,
  act: ActClaim.optional(),
  /** Session id; back-channel logout revokes by it. */
  sid: z4.string().optional()
});
var IdTokenClaims = z4.object({
  iss: z4.string().url(),
  sub: z4.string().min(1),
  aud: z4.union([z4.string(), z4.array(z4.string())]),
  exp: z4.number().int(),
  iat: z4.number().int(),
  nonce: z4.string().optional(),
  sid: z4.string().optional(),
  email: z4.string().email().optional(),
  email_verified: z4.boolean().optional(),
  name: z4.string().optional(),
  picture: z4.string().url().optional(),
  org: OrgClaim.optional()
});
var LogoutTokenClaims = z4.object({
  iss: z4.string().url(),
  aud: z4.union([z4.string(), z4.array(z4.string())]),
  iat: z4.number().int(),
  jti: z4.string(),
  sid: z4.string().optional(),
  sub: z4.string().optional(),
  events: z4.object({ "http://schemas.openid.net/event/backchannel-logout": z4.object({}) })
}).refine((v) => v.sid || v.sub, "logout token needs sid or sub");
var AGENT_SUBJECT_PREFIX = "agent:";
function agentSubject(agentId) {
  return `${AGENT_SUBJECT_PREFIX}${agentId}`;
}
function agentIdFromSubject(sub) {
  if (!sub.startsWith(AGENT_SUBJECT_PREFIX)) return null;
  const id = sub.slice(AGENT_SUBJECT_PREFIX.length);
  return AgentId.safeParse(id).success ? id : null;
}
var AgentClaim = z4.object({ id: AgentId, name: z4.string().min(1).max(200) });
var AgentTokenClaims = z4.object({
  iss: z4.string().url(),
  sub: z4.string().startsWith(AGENT_SUBJECT_PREFIX),
  /** Exactly one app: one token per audience. */
  aud: z4.union([z4.string().min(1), z4.array(z4.string().min(1)).length(1)]),
  exp: z4.number().int(),
  iat: z4.number().int(),
  jti: z4.string().min(8),
  /** The client that asked: Govern's. */
  client_id: z4.string().min(1),
  /** The app that asked, by manifest id: `AGENT_AUTHORITY_APP`. */
  app: z4.string().min(1),
  scope: z4.string(),
  org: OrgClaim.extend({ role: z4.literal(AGENT_ROLE) }),
  agent: AgentClaim,
  /** An agent token is not delegated and belongs to no browser session. */
  act: z4.undefined().optional(),
  sid: z4.undefined().optional()
}).refine((c) => agentIdFromSubject(c.sub) === c.agent.id, "sub must be agent:<agent.id>");

// platform/packages/contracts/src/events.ts
import { z as z5 } from "zod";
var EVENT_TYPE_PATTERN = /^com\.admetos\.[a-z][a-z0-9-]*\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
var EVENT_SOURCE_PATTERN = /^adm:\/\/[a-z][a-z0-9-]*(\/[A-Za-z0-9._~-]{1,128})?$/;
var MAX_INLINE_DATA_BYTES = 64 * 1024;
var MAX_HOP_LIMIT = 16;
var MAX_ORIGIN_CHAIN_ENTRIES = MAX_HOP_LIMIT;
var MAX_ORIGIN_CHAIN_CHARS = 8192;
function stableHash(text) {
  let h1 = 2166136261;
  let h2 = 16777619;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 1540483477) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}
var CHAIN_ENTRY = /^(user|agent|system):([^\s#]{1,400})#([0-9a-f]{16})$/;
function parseOriginChain(value) {
  if (value === void 0 || value === "") return [];
  const parts = value.split(" ");
  if (parts.length > MAX_ORIGIN_CHAIN_ENTRIES) return null;
  const out = [];
  for (const p of parts) {
    const m = CHAIN_ENTRY.exec(p);
    if (!m) return null;
    let actorid;
    try {
      actorid = decodeURIComponent(m[2]);
    } catch {
      return null;
    }
    out.push({ actortype: m[1], actorid, fingerprint: m[3] });
  }
  return out;
}
function formatOriginChain(entries) {
  const kept = entries.slice(-MAX_ORIGIN_CHAIN_ENTRIES);
  if (!kept.length) return void 0;
  return kept.map((e) => `${e.actortype}:${encodeURIComponent(e.actorid)}#${e.fingerprint}`).join(" ");
}
var EventEnvelope = z5.object({
  specversion: z5.literal("1.0"),
  id: z5.string().min(8).max(128),
  source: z5.string().regex(EVENT_SOURCE_PATTERN),
  type: z5.string().regex(EVENT_TYPE_PATTERN).max(200),
  time: z5.string().datetime({ offset: true }),
  subject: z5.string().max(256).optional(),
  datacontenttype: z5.literal("application/json").default("application/json"),
  dataschema: z5.string().url().optional(),
  data: z5.record(z5.string(), z5.unknown()).optional(),
  /** CloudEvents dataref extension: where an externalized payload lives. */
  dataref: z5.string().url().optional(),
  // Admetos extensions (CloudEvents requires lowercase alphanumeric names).
  orgid: z5.string().min(1).max(128),
  actortype: ActorType,
  actorid: z5.string().min(1).max(128),
  /** W3C trace context, so a chain of events across products is one trace. */
  traceparent: z5.string().regex(/^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/).optional(),
  /** Id of the consent grant that lets this event cross into another org. */
  consentid: z5.string().max(128).optional(),
  /** Id of the event that caused this one. */
  causationid: z5.string().max(128).optional(),
  // Event safety (ADR 0024). All optional: an envelope without them is an
  // origin event, exactly as before. `deriveEvent` in `@admetos/sdk/safety`
  // stamps them from the triggering event; the bus recomputes them from the
  // cause it holds, so a publisher cannot lower them.
  /** Derived hops since the origin event (0 or absent at the origin). The bus refuses one over the org's hop limit. */
  hopcount: z5.number().int().min(0).max(1e3).optional(),
  /** Id of the origin event of this causal chain: every event a trigger leads to shares it. */
  correlationid: z5.string().min(1).max(128).optional(),
  /** The chain's ancestors, oldest first: `<actortype>:<actorid>#<fingerprint>` per hop, space separated (see `OriginChain`). */
  originchain: z5.string().max(MAX_ORIGIN_CHAIN_CHARS).refine((s) => parseOriginChain(s) !== null, "malformed originchain").optional(),
  /** The publisher's idempotency key. The bus stores one event per (org, publishing app, key) and answers a repeat with the first id. */
  idempotencykey: z5.string().regex(/^[\x21-\x7e]{1,200}$/).optional(),
  /** Set by the bus: this event's position among its subject's events in the org, from 1. A publisher's value is replaced. */
  subjectseq: z5.number().int().min(1).optional()
}).refine((e) => !(e.data && e.dataref), "data and dataref are exclusive");
function appFromSource(source) {
  const m = /^adm:\/\/([a-z][a-z0-9-]*)/.exec(source);
  if (!m?.[1]) throw new Error(`invalid event source: ${source}`);
  return m[1];
}
function appFromType(type) {
  const part = type.split(".")[2];
  if (!part) throw new Error(`invalid event type: ${type}`);
  return part;
}
var ActivityItem = z5.object({
  id: z5.string().min(8).max(128),
  type: z5.string().regex(EVENT_TYPE_PATTERN).max(200),
  subject: z5.string().max(256).nullish(),
  source: z5.string().regex(EVENT_SOURCE_PATTERN),
  time: z5.string().datetime({ offset: true }),
  actortype: ActorType,
  /** The trace the event was published in (its `traceparent`'s trace id); its webhook deliveries continue it. */
  traceId: z5.string().regex(/^[0-9a-f]{32}$/).nullish()
});
var TypeFilter = z5.string().regex(/^com\.admetos\.(([a-z0-9_.-]+|\*)(\.\*)?|\*\.[a-z][a-z0-9_]*\.([a-z][a-z0-9_]*|\*))$/);
var APP_WILDCARD = /^com\.admetos\.\*\.([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*|\*)$/;
var TYPE_PARTS = /^com\.admetos\.([a-z][a-z0-9-]*)\.([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)$/;
function parseAppWildcard(filter) {
  const m = APP_WILDCARD.exec(filter);
  return m ? { entity: m[1], verb: m[2] } : null;
}
function matchesFilter(filter, type) {
  if (filter === "com.admetos.*") return true;
  const wild = parseAppWildcard(filter);
  if (wild) {
    const t = TYPE_PARTS.exec(type);
    return !!t && t[2] === wild.entity && (wild.verb === "*" || t[3] === wild.verb);
  }
  if (filter.endsWith(".*")) return type.startsWith(filter.slice(0, -1));
  return filter === type;
}
function dataBytes(data) {
  return new TextEncoder().encode(JSON.stringify(data ?? null)).length;
}
var ACCOUNTS_APP = "accounts";
var ACCOUNTS_EVENT_TYPES = {
  memberRemoved: "com.admetos.accounts.member.removed",
  memberRoleChanged: "com.admetos.accounts.member.role_changed",
  organizationDeleted: "com.admetos.accounts.organization.deleted",
  installationRemoved: "com.admetos.accounts.installation.removed",
  agentRevoked: "com.admetos.accounts.agent.revoked",
  /** An owner or admin changed how an agent is shown: its colour. Ids and a palette name only. */
  agentUpdated: "com.admetos.accounts.agent.updated",
  personErased: "com.admetos.accounts.person.erased",
  signingKeyRetired: "com.admetos.accounts.signing_key.retired",
  /** ADR 0042: the teams a person is in changed. Carries their whole footing (role and teams). */
  memberTeamsChanged: "com.admetos.accounts.member.teams_changed",
  /** ADR 0042: a team was made or renamed. The one Accounts payload that carries a name: the team's, never a person's. */
  teamUpdated: "com.admetos.accounts.team.updated",
  /** ADR 0042: a team was deleted. Its members' `member.teams_changed` come first. */
  teamDeleted: "com.admetos.accounts.team.deleted"
};
function accountsUrn(kind, id) {
  return `urn:admetos:${ACCOUNTS_APP}:${kind}:${id}`;
}
var Id = z5.string().min(1).max(128);
var Role = z5.enum(["owner", "admin", "member"]);
var MemberRemovedData = z5.object({ org: Id, memberId: Id, userId: Id, role: Role, reason: z5.enum(["removed", "left"]), by: Id, membershipVersion: MembershipVersion.optional() });
var MemberRoleChangedData = z5.object({
  org: Id,
  memberId: Id,
  userId: Id,
  role: Role,
  previousRole: Role,
  by: Id,
  membershipVersion: MembershipVersion.optional(),
  /** ADR 0042: the teams they are in at this version, so the event is their whole footing. Absent from Accounts before teams. */
  teams: TeamIds.optional()
});
var OrganizationDeletedData = z5.object({ org: Id, by: Id });
var InstallationRemovedData = z5.object({ org: Id, appId: Id, installationId: Id, by: Id });
var AgentRevokedData = z5.object({ org: Id, agentId: Id, by: Id });
var AgentUpdatedData = z5.object({
  org: Id,
  agentId: Id,
  color: z5.string().max(20).nullable(),
  version: z5.number().int().min(1),
  by: Id
});
var PersonErasedData = z5.object({ org: Id, userId: Id, by: Id, membershipVersion: MembershipVersion.optional() });
var SigningKeyRetiredData = z5.object({ kid: Id });
var MemberTeamsChangedData = z5.object({ org: Id, userId: Id, role: Role, teams: TeamIds, by: Id, membershipVersion: MembershipVersion });
var TeamUpdatedData = z5.object({ org: Id, teamId: TeamId, name: TeamName, by: Id });
var TeamDeletedData = z5.object({ org: Id, teamId: TeamId, by: Id });
var ACCOUNTS_EVENT_DATA = {
  [ACCOUNTS_EVENT_TYPES.memberRemoved]: MemberRemovedData,
  [ACCOUNTS_EVENT_TYPES.memberRoleChanged]: MemberRoleChangedData,
  [ACCOUNTS_EVENT_TYPES.organizationDeleted]: OrganizationDeletedData,
  [ACCOUNTS_EVENT_TYPES.installationRemoved]: InstallationRemovedData,
  [ACCOUNTS_EVENT_TYPES.agentRevoked]: AgentRevokedData,
  [ACCOUNTS_EVENT_TYPES.agentUpdated]: AgentUpdatedData,
  [ACCOUNTS_EVENT_TYPES.personErased]: PersonErasedData,
  [ACCOUNTS_EVENT_TYPES.signingKeyRetired]: SigningKeyRetiredData,
  [ACCOUNTS_EVENT_TYPES.memberTeamsChanged]: MemberTeamsChangedData,
  [ACCOUNTS_EVENT_TYPES.teamUpdated]: TeamUpdatedData,
  [ACCOUNTS_EVENT_TYPES.teamDeleted]: TeamDeletedData
};

// platform/packages/contracts/src/realtime.ts
import { z as z6 } from "zod";
var CHANNEL_PATTERN = /^org:[A-Za-z0-9_-]{1,128}:[a-z0-9:_-]{1,200}$/;
var Channel = z6.string().regex(CHANNEL_PATTERN);
var SubscribeGrant = z6.object({
  orgId: z6.string().min(1),
  clientId: z6.string().min(1).max(128),
  channels: z6.array(Channel).min(1).max(20),
  ttlSeconds: z6.number().int().min(60).max(3600)
});

// platform/packages/contracts/src/manifest.ts
import { z as z17 } from "zod";

// platform/packages/contracts/src/quiet.ts
import { z as z7 } from "zod";
var QUIET_TYPE = "com.admetos.events.subscription.quiet";
var MIN_QUIET_SECONDS = 60;
var MAX_QUIET_SECONDS = 30 * 24 * 60 * 60;
var QuietMatch = z7.object({
  subject: z7.string().min(1).max(256).optional(),
  correlationid: z7.string().min(1).max(128).optional()
}).strict();
var QuietWatch = z7.object({
  after_seconds: z7.number().int().min(MIN_QUIET_SECONDS).max(MAX_QUIET_SECONDS),
  match: QuietMatch.default({})
}).strict();
var QuietNotice = z7.object({
  subscriptionId: z7.string().min(1).max(128),
  app: z7.string().min(1).max(128),
  /** The window that passed with nothing matching: `from` is the last match (or the subscription's creation), `to` is `from` plus `afterSeconds`. */
  window: z7.object({
    from: z7.string().datetime({ offset: true }),
    to: z7.string().datetime({ offset: true }),
    afterSeconds: z7.number().int().min(MIN_QUIET_SECONDS).max(MAX_QUIET_SECONDS)
  }),
  match: QuietMatch
}).strict();
function quietNoticeId(subscriptionId, fromMs) {
  return `quiet_${subscriptionId}_${Math.trunc(fromMs).toString(36)}`;
}

// platform/packages/contracts/src/mcp.ts
import { z as z8 } from "zod";
var MCP_AUDIENCE = "urn:admetos:mcp";
var MCP_GATEWAY_APP = "mcp";
var MCP_SCOPES = Object.keys(SCOPES).filter((s) => !PERSON_SCOPES.includes(s));
var MCP_CLIENT_SCOPES = ["openid", "offline_access", ...MCP_SCOPES];
var MCP_ACCESS_KEY_SCOPES = [...MCP_SCOPES];
var CLIENT_TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;
var MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
var JOURNAL_ID_PATTERN = /^jrn_[0-9a-z]{26}$/;
var JournalId = z8.string().regex(JOURNAL_ID_PATTERN);
var Principal = z8.object({ kind: z8.enum(["person", "agent"]), id: z8.string().min(1).max(200) }).strict();
var ToolId = z8.string().regex(/^[A-Za-z0-9_.-]{1,128}$/);
var CallCompensatedData = z8.object({
  org: z8.string().min(1).max(200),
  call: JournalId,
  app: z8.string().regex(/^[a-z][a-z0-9-]{0,62}$/),
  tool: ToolId,
  inverse: ToolId,
  outcome: z8.enum(["compensated", "failed"]),
  reason: z8.string().regex(/^[a-z_:0-9-]{1,64}$/).optional(),
  of: Principal,
  by: Principal,
  receipt: z8.string().regex(/^[A-Za-z0-9._~:-]{1,100}$/).optional()
}).strict();

// platform/packages/contracts/src/billing.ts
import { z as z9 } from "zod";
var BILLING_CURRENCY = "USD";
var CREDIT_MICROS = 1e3;
var BILLING_APP = "billing";
var MAX_MICROS = 1e15;
var Micros = z9.number().int().nonnegative().max(MAX_MICROS);
var PositiveMicros = z9.number().int().positive().max(MAX_MICROS);
var PositiveCredits = z9.number().int().positive().max(MAX_MICROS / CREDIT_MICROS);
var Amount = z9.object({ credits: PositiveCredits.optional(), micros: PositiveMicros.optional() }).refine((a) => a.credits === void 0 !== (a.micros === void 0), "give exactly one of credits or micros");
var IdempotencyKey = z9.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
var MeterKey = z9.string().min(1).max(64).regex(/^[a-z][a-z0-9_.-]*$/);
var MeterQuantity = z9.string().max(40).regex(/^(0|[1-9][0-9]{0,19})(\.[0-9]{1,6})?$/);
var Description = z9.string().max(200);
var UsageRequest = z9.object({
  idempotencyKey: IdempotencyKey,
  /** The agent that spent, by its Govern id. The product attests it from the agent token it verified. */
  agentId: AgentId.optional(),
  meter: MeterKey,
  quantity: MeterQuantity.optional(),
  description: Description.optional()
}).and(Amount);
var HOLD_MIN_TTL_SECONDS = 30;
var HOLD_MAX_TTL_SECONDS = 7 * 24 * 3600;
var HOLD_DEFAULT_TTL_SECONDS = 15 * 60;
var HoldRequest = z9.object({
  idempotencyKey: IdempotencyKey,
  agentId: AgentId.optional(),
  meter: MeterKey.optional(),
  description: Description.optional(),
  ttlSeconds: z9.number().int().min(HOLD_MIN_TTL_SECONDS).max(HOLD_MAX_TTL_SECONDS).default(HOLD_DEFAULT_TTL_SECONDS)
}).and(Amount);
var CaptureRequest = z9.object({
  idempotencyKey: IdempotencyKey,
  meter: MeterKey.optional(),
  quantity: MeterQuantity.optional(),
  description: Description.optional(),
  final: z9.boolean().default(false)
}).and(Amount);
var BudgetWindow = z9.enum(["day", "month", "total"]);
var BudgetSubject = z9.discriminatedUnion("kind", [
  z9.object({ kind: z9.literal("org") }),
  z9.object({ kind: z9.literal("app"), app: Slug }),
  z9.object({ kind: z9.literal("agent"), agentId: AgentId })
]);
var BudgetRequest = z9.object({
  subject: BudgetSubject,
  window: BudgetWindow,
  limitCredits: PositiveCredits.nullable(),
  perActionCredits: PositiveCredits.nullable().default(null)
}).refine((b) => b.limitCredits !== null || b.perActionCredits !== null, "a budget needs a limit or a per-action cap");
var ChallengeRequest = z9.object({ credits: PositiveCredits });
var CardTopupRequest = z9.object({
  credits: PositiveCredits.refine((c) => c % 10 === 0, "card top-ups are whole cents: a multiple of 10 credits"),
  successUrl: z9.string().url().max(2048).startsWith("https://"),
  cancelUrl: z9.string().url().max(2048).startsWith("https://")
});
var ImportRequest = z9.object({
  idempotencyKey: IdempotencyKey,
  /** The product's own id for the wallet it is retiring. A legacy wallet imports at most once. */
  legacyWalletId: z9.string().min(1).max(200),
  /** The balance moved, converted exactly (`usdDecimalToMicros`, `centsToMicros`, `creditsToMicros`). A zero balance needs no import. */
  micros: PositiveMicros,
  description: Description.optional()
});
var ReversalRequest = z9.object({
  idempotencyKey: IdempotencyKey,
  /** Why, in the operator's words. Shown on the ledger line to the workspace. */
  reason: z9.string().min(1).max(200)
}).and(Amount);
var TxReference = z9.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9:._-]*$/);
var SettlementResolution = z9.discriminatedUnion("outcome", [
  z9.object({
    outcome: z9.literal("settled"),
    idempotencyKey: IdempotencyKey,
    txReference: TxReference,
    /** Why, in the operator's words: what was checked. Recorded in the audit log. */
    reason: z9.string().min(1).max(200)
  }),
  z9.object({
    outcome: z9.literal("failed"),
    idempotencyKey: IdempotencyKey,
    reason: z9.string().min(1).max(200)
  })
]);
var LEDGER_KINDS = ["topup", "import", "usage", "hold", "capture", "release", "reversal"];
var LedgerKind = z9.enum(LEDGER_KINDS);
var LedgerEntry = z9.object({
  id: z9.string(),
  kind: LedgerKind,
  amountMicros: z9.number().int(),
  heldMicros: z9.number().int(),
  balanceAfterMicros: z9.number().int(),
  heldAfterMicros: z9.number().int(),
  app: z9.string().nullable(),
  agentId: z9.string().nullable(),
  holdId: z9.string().nullable(),
  meter: z9.string().nullable(),
  quantity: z9.string().nullable(),
  description: z9.string().nullable(),
  ref: z9.string().nullable(),
  at: z9.string().datetime({ offset: true })
});
var Wallet = z9.object({
  orgId: z9.string(),
  currency: z9.literal(BILLING_CURRENCY),
  balanceMicros: z9.number().int(),
  heldMicros: z9.number().int(),
  availableMicros: z9.number().int(),
  /** Whole credits that can be spent or held now. */
  availableCredits: z9.number().int()
});
var HOLD_STATES = ["open", "captured", "released", "expired"];
var Hold = z9.object({
  id: z9.string(),
  state: z9.enum(HOLD_STATES),
  amountMicros: z9.number().int(),
  capturedMicros: z9.number().int(),
  remainingMicros: z9.number().int(),
  agentId: z9.string().nullable(),
  meter: z9.string().nullable(),
  expiresAt: z9.string().datetime({ offset: true })
});
var Budget = z9.object({
  id: z9.string(),
  subject: BudgetSubject,
  window: BudgetWindow,
  limitCredits: z9.number().int().nullable(),
  perActionCredits: z9.number().int().nullable(),
  /** Spent and held in the current window. */
  usedMicros: z9.number().int(),
  heldMicros: z9.number().int()
});
var SETTLEMENT_STATES = ["pending", "settled", "failed", "needs_operator"];
var SettlementState = z9.enum(SETTLEMENT_STATES);
var OperatorSettlement = z9.object({
  nonce: z9.string(),
  intentId: z9.string(),
  orgId: z9.string(),
  state: SettlementState,
  micros: z9.number().int(),
  facilitator: z9.string(),
  /** The transaction the facilitator reported, when it reported one. */
  facilitatorTx: z9.string().nullable(),
  payer: z9.string().nullable(),
  reason: z9.string().nullable(),
  reconcileAttempts: z9.number().int(),
  createdAt: z9.string().datetime({ offset: true }),
  updatedAt: z9.string().datetime({ offset: true })
});
var X402_VERSION = 1;
var PaymentRequirements = z9.object({
  scheme: z9.literal("exact"),
  network: z9.string(),
  /** Atomic units of `asset`, as a decimal string. */
  maxAmountRequired: z9.string().regex(/^[1-9][0-9]*$/),
  /** Where to send the signed `X-PAYMENT`: a top-up intent of exactly one workspace's wallet. */
  resource: z9.string().url(),
  description: z9.string(),
  mimeType: z9.literal("application/json"),
  payTo: z9.string(),
  maxTimeoutSeconds: z9.number().int().positive(),
  asset: z9.string(),
  extra: z9.object({
    name: z9.string(),
    version: z9.string(),
    decimals: z9.number().int(),
    credits: z9.number().int(),
    orgId: z9.string(),
    intentId: z9.string(),
    displayAmount: z9.string()
  })
});
var PaymentRequired = z9.object({
  x402Version: z9.literal(X402_VERSION),
  accepts: z9.array(PaymentRequirements).min(1),
  error: z9.string().optional()
});
var PaymentPayload = z9.object({
  x402Version: z9.number().int(),
  scheme: z9.string(),
  network: z9.string(),
  payload: z9.object({
    signature: z9.string().max(1024).optional(),
    authorization: z9.object({
      from: z9.string().max(128).optional(),
      to: z9.string().max(128).optional(),
      value: z9.string().max(80).optional(),
      validAfter: z9.string().max(40).optional(),
      validBefore: z9.string().max(40).optional(),
      nonce: z9.string().max(200).optional()
    }).optional()
  }).passthrough()
});
var BillingEventData = z9.object({
  kind: LedgerKind,
  app: z9.string().nullable(),
  agentId: z9.string().nullable(),
  holdId: z9.string().nullable(),
  meter: z9.string().nullable(),
  amountMicros: z9.number().int(),
  heldMicros: z9.number().int(),
  balanceAfterMicros: z9.number().int(),
  heldAfterMicros: z9.number().int()
});

// platform/packages/contracts/src/cards.ts
import { z as z10 } from "zod";
var CARDS_APP = "cards";
var CARDS_AUDIENCE = `urn:admetos:app:${CARDS_APP}`;
var CardId = z10.string().regex(/^crd_[A-Za-z0-9]{16,40}$/);
var GrantId = z10.string().regex(/^cgr_[A-Za-z0-9]{16,40}$/);
var PaymentId = z10.string().regex(/^cpy_[A-Za-z0-9]{16,40}$/);
var PrincipalId = z10.string().min(1).max(200);
var CurrencyCode = z10.string().regex(/^[A-Z]{3}$/, "an ISO 4217 code such as USD");
var MAX_MINOR_UNITS = 1e10;
var MinorUnits = z10.number().int().positive().max(MAX_MINOR_UNITS);
var CardOwner = z10.discriminatedUnion("kind", [
  z10.object({ kind: z10.literal("person"), userId: PrincipalId }),
  z10.object({ kind: z10.literal("org"), orgId: PrincipalId })
]);
var CardRef = z10.object({
  id: CardId,
  owner: CardOwner,
  brand: z10.string().min(1).max(40),
  last4: z10.string().regex(/^[0-9]{4}$/),
  expMonth: z10.number().int().min(1).max(12).nullable(),
  expYear: z10.number().int().min(2e3).max(2200).nullable(),
  nickname: z10.string().max(60).nullable(),
  status: z10.enum(["active", "removed"]),
  addedAt: z10.string().datetime()
}).strict();
var GRANT_PERIODS = ["day", "week", "month"];
var GrantPeriod = z10.enum(GRANT_PERIODS);
var MERCHANT_CATEGORIES = ["meals", "groceries", "travel", "software", "ai", "wellness", "retail"];
var MerchantCategory = z10.enum(MERCHANT_CATEGORIES);
var MerchantDomain = z10.string().max(253).regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, "a host name such as shop.example.com");
var GrantLimits = z10.object({
  currency: CurrencyCode,
  /** Most one payment may be. */
  perPayment: MinorUnits,
  /** Most all payments together may be in one period: the last 24 hours, 7 days or 30 days, rolling. */
  periodLimit: MinorUnits,
  period: GrantPeriod,
  /** Only these merchants. Empty: any merchant. */
  merchants: z10.array(MerchantDomain).max(20).default([]),
  /** Only merchants in these categories, judged by the provider. Empty: any category. */
  categories: z10.array(MerchantCategory).max(MERCHANT_CATEGORIES.length).default([]),
  expiresAt: z10.string().datetime()
}).refine((l) => l.perPayment <= l.periodLimit, "a payment cannot be more than the period allows");
var GRANT_STATUSES = ["active", "revoked", "expired"];
var GRANT_END_REASONS = ["revoked", "card_removed", "member_removed", "agent_revoked", "installation_removed", "organization_deleted", "person_erased", "expired"];
var GrantEndReason = z10.enum(GRANT_END_REASONS);
var CardGrant = z10.object({
  id: GrantId,
  cardId: CardId,
  orgId: PrincipalId,
  agentId: AgentId,
  limits: GrantLimits,
  status: z10.enum(GRANT_STATUSES),
  endedReason: GrantEndReason.nullable(),
  /** Spent against the current period so far, payments still in flight included. */
  periodUsed: z10.number().int().nonnegative(),
  createdBy: PrincipalId,
  createdAt: z10.string().datetime()
});
var PAYMENT_STATUSES = ["authorized", "awaiting_approval", "approved", "settled", "declined", "expired", "canceled", "unconfirmed"];
var PaymentStatus = z10.enum(PAYMENT_STATUSES);
var DECLINE_REASONS = ["card_holder_declined", "provider_refused", "processor_declined", "amount_mismatch", "expired", "canceled", "grant_ended"];
var DeclineReason = z10.enum(DECLINE_REASONS);
var PaymentView = z10.object({
  paymentId: PaymentId,
  grantId: GrantId,
  status: PaymentStatus,
  amount: MinorUnits,
  currency: CurrencyCode,
  merchant: MerchantDomain,
  declineReason: DeclineReason.nullable(),
  /** Where the card holder approves, while the provider waits for them. */
  approvalUrl: z10.string().url().nullable(),
  /** Until when the checkout may be sent (`authorized` only). */
  checkoutBy: z10.string().datetime().nullable(),
  createdAt: z10.string().datetime()
});
var PayArguments = z10.object({
  grantId: GrantId,
  merchantDomain: MerchantDomain,
  amount: MinorUnits,
  currency: CurrencyCode,
  /** One line shown to the card holder on the approval page. */
  description: z10.string().min(1).max(120),
  /** The caller's key for this payment: the same key and arguments answer the first result, never a second charge. */
  idempotencyKey: z10.string().regex(/^[A-Za-z0-9._:-]{8,128}$/)
}).strict();
var CARDS_EVENT_TYPES = {
  cardAdded: "com.admetos.cards.card.added",
  cardRemoved: "com.admetos.cards.card.removed",
  grantChanged: "com.admetos.cards.grant.changed",
  spendRequested: "com.admetos.cards.spend.requested",
  spendSettled: "com.admetos.cards.spend.settled",
  spendDeclined: "com.admetos.cards.spend.declined"
};
var By = z10.string().min(1).max(200);
var CARD_REMOVED_REASONS = ["removed", "member_removed", "person_erased", "organization_deleted"];
var CARDS_EVENT_DATA = {
  [CARDS_EVENT_TYPES.cardAdded]: z10.object({ org: PrincipalId, cardId: CardId, owner: z10.enum(["person", "org"]), by: By }).strict(),
  [CARDS_EVENT_TYPES.cardRemoved]: z10.object({ org: PrincipalId, cardId: CardId, owner: z10.enum(["person", "org"]), reason: z10.enum(CARD_REMOVED_REASONS), by: By }).strict(),
  [CARDS_EVENT_TYPES.grantChanged]: z10.object({
    org: PrincipalId,
    grantId: GrantId,
    cardId: CardId,
    agentId: AgentId,
    status: z10.enum(GRANT_STATUSES),
    reason: GrantEndReason.nullable(),
    currency: CurrencyCode,
    perPayment: MinorUnits,
    periodLimit: MinorUnits,
    period: GrantPeriod,
    expiresAt: z10.string().datetime(),
    by: By
  }).strict(),
  [CARDS_EVENT_TYPES.spendRequested]: z10.object({ org: PrincipalId, paymentId: PaymentId, grantId: GrantId, cardId: CardId, agentId: AgentId, amount: MinorUnits, currency: CurrencyCode }).strict(),
  [CARDS_EVENT_TYPES.spendSettled]: z10.object({ org: PrincipalId, paymentId: PaymentId, grantId: GrantId, agentId: AgentId, amount: MinorUnits, currency: CurrencyCode }).strict(),
  [CARDS_EVENT_TYPES.spendDeclined]: z10.object({ org: PrincipalId, paymentId: PaymentId, grantId: GrantId, agentId: AgentId, amount: MinorUnits, currency: CurrencyCode, reason: DeclineReason }).strict()
};
var PaymentRow = z10.object({
  paymentId: PaymentId,
  grantId: GrantId,
  cardId: CardId,
  orgId: PrincipalId,
  agentId: AgentId,
  merchant: MerchantDomain,
  amount: MinorUnits,
  currency: CurrencyCode,
  status: PaymentStatus,
  declineReason: DeclineReason.nullable(),
  createdAt: z10.string().datetime()
});

// platform/packages/contracts/src/agents.ts
var AGENT_LAYER_APP = "agents";

// platform/packages/contracts/src/connections.ts
import { z as z12 } from "zod";

// platform/packages/contracts/src/devplatforms.ts
import { z as z11 } from "zod";
var str = (description, extra = {}) => ({ type: "string", description, ...extra });
var int = (description) => ({ type: "integer", minimum: 1, description });
var obj = (properties, required) => ({ type: "object", properties, required, additionalProperties: false });
var GH_OWNER = "^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$";
var GH_REPO = "^[A-Za-z0-9._-]{1,100}$";
var GH_BRANCH = "^(?!/)(?!.*\\.\\.)(?!.*//)[A-Za-z0-9._/-]{1,200}(?<!/)$";
var SHA = "^[0-9a-f]{40}$";
var owner = str("The account that owns the repository.", { pattern: GH_OWNER });
var repo = str("The repository's name.", { pattern: GH_REPO });
var branch = (d) => str(d, { pattern: GH_BRANCH });
var ENV_ARGUMENT = str("Where it lands: production, staging, or development (a preview).", { enum: ["production", "staging", "development"] });
var VERCEL_ID = (prefix, d) => str(d, { pattern: `^${prefix}_[A-Za-z0-9]{1,64}$` });
var VERCEL_PROJECT = str("The project's id or name.", { pattern: "^[A-Za-z0-9._-]{1,100}$" });
var CF_ID = (d) => str(d, { pattern: "^[0-9a-f]{32}$" });
var read = (name2, description, inputSchema) => ({ name: name2, description, effect: "read", output: "untrusted", inputSchema });
var write = (name2, description, inputSchema, compensation = "manual", facts = {}) => ({
  name: name2,
  description,
  effect: "write",
  output: "untrusted",
  compensation,
  inputSchema,
  ...facts
});
var destructive = (name2, description, inputSchema, facts = {}) => ({ name: name2, description, effect: "destructive", output: "untrusted", compensation: "none", inputSchema, ...facts });
var github = {
  slug: "github",
  name: "GitHub",
  kind: "connect",
  via: "direct",
  tools: [
    read("github_get_repository", "Read a repository.", obj({ owner, repo }, ["owner", "repo"])),
    read("github_list_repository_issues", "List a repository's issues.", obj({ owner, repo, state: str("open, closed or all.", { enum: ["open", "closed", "all"] }) }, ["owner", "repo"])),
    write("github_create_an_issue", "Open an issue.", obj({ owner, repo, title: str("The title.", { maxLength: 256 }), body: str("The body, in Markdown.", { maxLength: 65536 }) }, ["owner", "repo", "title"])),
    write("github_create_an_issue_comment", "Comment on an issue or pull request.", obj({ owner, repo, issue_number: int("The issue or pull request number."), body: str("The comment.", { maxLength: 65536 }) }, ["owner", "repo", "issue_number", "body"])),
    read("github_list_pull_requests", "List a repository's pull requests.", obj({ owner, repo, state: str("open, closed or all.", { enum: ["open", "closed", "all"] }) }, ["owner", "repo"])),
    {
      ...write(
        "github_create_branch",
        "Create a branch at a commit.",
        obj({ owner, repo, branch: branch("The new branch's name."), sha: str("The commit it starts at.", { pattern: SHA }) }, ["owner", "repo", "branch", "sha"]),
        { tool: "github_delete_branch", arguments: { owner: "/arguments/owner", repo: "/arguments/repo", branch: "/arguments/branch" } }
      ),
      // A branch someone has pushed to since is not deleted on an undo (ADR 0032 decision 5).
      observe: { tool: "github_get_branch", arguments: { owner: "/arguments/owner", repo: "/arguments/repo", branch: "/arguments/branch" }, fields: { "/result/data/commit/sha": "/arguments/sha" } }
    },
    read("github_get_branch", "Read a branch and the commit it points at.", obj({ owner, repo, branch: branch("The branch.") }, ["owner", "repo", "branch"])),
    destructive("github_delete_branch", "Delete a branch.", obj({ owner, repo, branch: branch("The branch to delete.") }, ["owner", "repo", "branch"])),
    {
      ...write(
        "github_create_pull_request",
        "Open a pull request.",
        obj(
          { owner, repo, title: str("The title.", { maxLength: 256 }), head: branch("The branch with the changes."), base: branch("The branch to merge into."), body: str("The description.", { maxLength: 65536 }), draft: { type: "boolean" } },
          ["owner", "repo", "title", "head", "base"]
        ),
        // The number exists only in GitHub's answer; the gateway reads it from the result (ADR 0032).
        { tool: "github_close_pull_request", arguments: { owner: "/arguments/owner", repo: "/arguments/repo", pull_number: "/result/data/number" } }
      ),
      // Read back before it is closed (ADR 0032 decision 5), compared in the fields the call wrote, where GitHub shows them.
      observe: {
        tool: "github_get_pull_request",
        arguments: { owner: "/arguments/owner", repo: "/arguments/repo", pull_number: "/result/data/number" },
        fields: {
          "/result/data/title": "/arguments/title",
          "/result/data/body": "/arguments/body",
          "/result/data/head/ref": "/arguments/head",
          "/result/data/base/ref": "/arguments/base",
          "/result/data/state": "/result/data/state"
        }
      }
    },
    read("github_get_pull_request", "Read a pull request.", obj({ owner, repo, pull_number: int("The pull request number.") }, ["owner", "repo", "pull_number"])),
    write("github_close_pull_request", "Close a pull request without merging it.", obj({ owner, repo, pull_number: int("The pull request number.") }, ["owner", "repo", "pull_number"])),
    destructive(
      "github_merge_pull_request",
      "Merge a pull request.",
      obj({ owner, repo, pull_number: int("The pull request number."), sha: str("Merge only if the head is still this commit.", { pattern: SHA }), merge_method: str("merge, squash or rebase.", { enum: ["merge", "squash", "rebase"] }) }, [
        "owner",
        "repo",
        "pull_number"
      ])
    ),
    destructive("github_force_update_branch", "Move a branch to any commit, discarding commits that are no longer on it.", obj({ owner, repo, branch: branch("The branch to move."), sha: str("The commit to move it to.", { pattern: SHA }) }, ["owner", "repo", "branch", "sha"])),
    read("github_get_file", "Read a file.", obj({ owner, repo, path: str("The file's path.", { maxLength: 1024 }), ref: branch("A branch, tag or commit.") }, ["owner", "repo", "path"])),
    read("github_list_workflow_runs", "List a repository's workflow runs.", obj({ owner, repo, branch: branch("Only runs on this branch.") }, ["owner", "repo"]))
  ]
};
var vercel = {
  slug: "vercel",
  name: "Vercel",
  kind: "connect",
  via: "direct",
  tools: [
    read("vercel_list_projects", "List projects.", obj({ search: str("Only projects whose name contains this.", { maxLength: 100 }) }, [])),
    read("vercel_list_deployments", "List deployments.", obj({ project_id: VERCEL_ID("prj", "Only this project's deployments."), environment: str("Only deployments to production or preview.", { enum: ["production", "preview"] }) }, [])),
    destructive(
      "vercel_create_deployment",
      "Redeploy an existing deployment to an environment.",
      obj({ project: VERCEL_PROJECT, deployment_id: VERCEL_ID("dpl", "The deployment whose source to build again."), environment: ENV_ARGUMENT }, ["project", "deployment_id", "environment"]),
      { environment: { argument: "environment" } }
    ),
    destructive("vercel_promote_deployment", "Point production traffic at a deployment.", obj({ project_id: VERCEL_ID("prj", "The project."), deployment_id: VERCEL_ID("dpl", "The deployment to promote.") }, ["project_id", "deployment_id"]), {
      environment: "production"
    }),
    destructive("vercel_rollback_deployment", "Point production traffic back at an earlier production deployment.", obj({ project_id: VERCEL_ID("prj", "The project."), deployment_id: VERCEL_ID("dpl", "The deployment to roll back to.") }, ["project_id", "deployment_id"]), {
      environment: "production"
    }),
    destructive("vercel_delete_project", "Delete a project and its deployments.", obj({ project: VERCEL_PROJECT }, ["project"]), { environment: "production" }),
    write(
      "vercel_create_env_var",
      "Add an encrypted environment variable to a project.",
      obj({ project: VERCEL_PROJECT, key: str("The variable's name.", { pattern: "^[A-Za-z_][A-Za-z0-9_]{0,255}$" }), value: str("The value. Never logged or kept by Admetos.", { maxLength: 65536 }), environment: ENV_ARGUMENT }, ["project", "key", "value", "environment"]),
      "manual",
      { environment: { argument: "environment" }, areas: ["secrets"] }
    )
  ]
};
var cloudflare = {
  slug: "cloudflare",
  name: "Cloudflare",
  kind: "connect",
  via: "direct",
  tools: [
    read("cloudflare_list_accounts", "List the accounts the connection reaches.", obj({}, [])),
    read("cloudflare_list_zones", "List zones.", obj({ account_id: CF_ID("Only this account's zones.") }, [])),
    read("cloudflare_list_dns_records", "List a zone's DNS records.", obj({ zone_id: CF_ID("The zone.") }, ["zone_id"])),
    read("cloudflare_get_dns_record", "Read one DNS record.", obj({ zone_id: CF_ID("The zone."), record_id: CF_ID("The record.") }, ["zone_id", "record_id"])),
    {
      ...write(
        "cloudflare_create_dns_record",
        "Create a DNS record.",
        obj(
          {
            zone_id: CF_ID("The zone."),
            type: str("The record type.", { enum: ["A", "AAAA", "CNAME", "TXT", "MX", "CAA", "SRV", "NS"] }),
            name: str("The record's name.", { maxLength: 255 }),
            content: str("The record's value.", { maxLength: 4096 }),
            ttl: { type: "integer", minimum: 1, maximum: 86400 },
            proxied: { type: "boolean" }
          },
          ["zone_id", "type", "name", "content"]
        ),
        { tool: "cloudflare_delete_dns_record", arguments: { zone_id: "/arguments/zone_id", record_id: "/result/data/id" } },
        { environment: "production" }
      ),
      // Deleting the record undoes it only while it still says what the call made it say (ADR 0032 decision 5).
      observe: {
        tool: "cloudflare_get_dns_record",
        arguments: { zone_id: "/arguments/zone_id", record_id: "/result/data/id" },
        fields: {
          "/result/data/type": "/arguments/type",
          "/result/data/name": "/result/data/name",
          "/result/data/content": "/result/data/content",
          "/result/data/ttl": "/result/data/ttl",
          "/result/data/proxied": "/result/data/proxied"
        }
      }
    },
    destructive("cloudflare_delete_dns_record", "Delete a DNS record.", obj({ zone_id: CF_ID("The zone."), record_id: CF_ID("The record.") }, ["zone_id", "record_id"]), { environment: "production" }),
    destructive("cloudflare_purge_cache", "Purge a zone's cache, all of it or the listed URLs.", obj({ zone_id: CF_ID("The zone."), files: { type: "array", items: str("A URL.", { maxLength: 2048 }), maxItems: 30 }, purge_everything: { type: "boolean" } }, ["zone_id"]), {
      environment: "production"
    }),
    read("cloudflare_list_workers", "List an account's Workers.", obj({ account_id: CF_ID("The account.") }, ["account_id"]))
  ]
};
var DEVELOPER_TOOLKITS = [github, vercel, cloudflare];
var DEVELOPER_EVENT_TYPES = {
  githubPush: "com.admetos.connections.github.push",
  githubPullRequest: "com.admetos.connections.github_pull_request.changed",
  githubWorkflowRun: "com.admetos.connections.github_workflow_run.completed",
  vercelDeploymentCreated: "com.admetos.connections.vercel_deployment.created",
  vercelDeploymentReady: "com.admetos.connections.vercel_deployment.ready",
  vercelDeploymentError: "com.admetos.connections.vercel_deployment.error",
  vercelDeploymentCanceled: "com.admetos.connections.vercel_deployment.canceled",
  vercelDeploymentPromoted: "com.admetos.connections.vercel_deployment.promoted",
  cloudflareAlertFired: "com.admetos.connections.cloudflare_alert.fired",
  cloudflareAlertResolved: "com.admetos.connections.cloudflare_alert.resolved"
};
var ConnectionUrn = z11.string().regex(/^urn:admetos:connections:connection:con_[0-9a-z]{26}$/);
var Repository = z11.object({ id: z11.string().regex(/^[0-9]{1,20}$/), fullName: z11.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/) }).strict();
var GitRef = z11.string().regex(/^[A-Za-z0-9._/-]{1,250}$/);
var Sha = z11.string().regex(/^[0-9a-f]{40}$/);
var Host = z11.string().regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
var VercelTarget = z11.enum(["production", "staging", "preview"]);
var VercelDeployment = z11.object({
  connection: ConnectionUrn,
  deploymentId: z11.string().regex(/^dpl_[A-Za-z0-9]{1,64}$/),
  projectId: z11.string().regex(/^prj_[A-Za-z0-9]{1,64}$/),
  target: VercelTarget,
  host: Host.optional(),
  /** The provider's event id, for a consumer's own dedupe. */
  deliveryId: z11.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
}).strict();
var CloudflareAlert = z11.object({
  connection: ConnectionUrn,
  accountId: z11.string().regex(/^[0-9a-f]{32}$/),
  alertType: z11.string().regex(/^[a-z][a-z0-9_]{0,99}$/),
  policyId: z11.string().regex(/^[A-Za-z0-9-]{1,64}$/).optional(),
  correlationId: z11.string().regex(/^[A-Za-z0-9-]{1,64}$/).optional(),
  deliveryId: z11.string().regex(/^sha256:[0-9a-f]{64}$/)
}).strict();
var DEVELOPER_EVENT_DATA = {
  [DEVELOPER_EVENT_TYPES.githubPush]: z11.object({ connection: ConnectionUrn, repository: Repository, ref: GitRef, before: Sha, after: Sha, forced: z11.boolean(), deleted: z11.boolean(), deliveryId: z11.string().regex(/^[0-9a-f-]{1,64}$/) }).strict(),
  [DEVELOPER_EVENT_TYPES.githubPullRequest]: z11.object({
    connection: ConnectionUrn,
    repository: Repository,
    number: z11.number().int().positive(),
    action: z11.enum(["opened", "reopened", "synchronize", "closed", "merged", "ready_for_review"]),
    head: Sha,
    base: GitRef,
    deliveryId: z11.string().regex(/^[0-9a-f-]{1,64}$/)
  }).strict(),
  [DEVELOPER_EVENT_TYPES.githubWorkflowRun]: z11.object({
    connection: ConnectionUrn,
    repository: Repository,
    runId: z11.string().regex(/^[0-9]{1,20}$/),
    headSha: Sha,
    conclusion: z11.enum(["success", "failure", "cancelled", "timed_out", "skipped", "neutral", "action_required", "stale"]),
    deliveryId: z11.string().regex(/^[0-9a-f-]{1,64}$/)
  }).strict(),
  [DEVELOPER_EVENT_TYPES.vercelDeploymentCreated]: VercelDeployment,
  [DEVELOPER_EVENT_TYPES.vercelDeploymentReady]: VercelDeployment,
  [DEVELOPER_EVENT_TYPES.vercelDeploymentError]: VercelDeployment,
  [DEVELOPER_EVENT_TYPES.vercelDeploymentCanceled]: VercelDeployment,
  [DEVELOPER_EVENT_TYPES.vercelDeploymentPromoted]: VercelDeployment,
  [DEVELOPER_EVENT_TYPES.cloudflareAlertFired]: CloudflareAlert,
  [DEVELOPER_EVENT_TYPES.cloudflareAlertResolved]: CloudflareAlert
};
function developerEventData(type, data) {
  const schema = DEVELOPER_EVENT_DATA[type];
  if (!schema) return void 0;
  const parsed = schema.safeParse(data);
  return parsed.success ? parsed.data : void 0;
}

// platform/packages/contracts/src/connections.ts
var CONNECTIONS_APP = "connections";
var ConnectionId = z12.string().regex(/^con_[0-9a-z]{26}$/);
var CONNECTION_STATUSES = ["pending", "active", "failed", "revoked"];
var ConnectionStatus = z12.enum(CONNECTION_STATUSES);
var ConnectionOwner = z12.discriminatedUnion("kind", [z12.object({ kind: z12.literal("person"), id: UserId }), z12.object({ kind: z12.literal("org") })]);
var Grantee = z12.discriminatedUnion("kind", [
  z12.object({ kind: z12.literal("members") }),
  z12.object({ kind: z12.literal("person"), id: UserId }),
  z12.object({ kind: z12.literal("agent"), id: AgentId }),
  z12.object({ kind: z12.literal("app"), id: Slug })
]);
var ConnectionActor = z12.discriminatedUnion("kind", [z12.object({ kind: z12.literal("person"), id: UserId }), z12.object({ kind: z12.literal("agent"), id: AgentId })]);
var read2 = (name2, description, output = "untrusted") => ({ name: name2, description, effect: "read", output });
var write2 = (name2, description, compensation = "manual") => ({ name: name2, description, effect: "write", output: "untrusted", compensation });
var external = (name2, description) => ({ name: name2, description, effect: "external", output: "untrusted", compensation: "none" });
var destructive2 = (name2, description) => ({ name: name2, description, effect: "destructive", output: "untrusted", compensation: "none" });
var paid = (name2, description, maxCredits) => ({ name: name2, description, effect: "read", output: "untrusted", maxCredits });
var GMAIL_LABELS_LEFT = {
  tool: "gmail_fetch_message_by_message_id",
  arguments: { message_id: "/arguments/message_id" },
  fields: { "/result/data/labelIds": "/result/data/labelIds" }
};
var CONNECTIONS_CATALOG = [
  {
    slug: "gmail",
    name: "Gmail",
    kind: "connect",
    tools: [
      read2("gmail_fetch_emails", "List and read messages in the mailbox."),
      read2("gmail_list_threads", "List threads in the mailbox."),
      read2("gmail_fetch_message_by_message_id", "Read one message by its id."),
      write2("gmail_create_email_draft", "Create a draft without sending it."),
      external("gmail_send_email", "Send an email."),
      external("gmail_reply_to_thread", "Reply to a thread."),
      {
        ...write2("gmail_move_to_trash", "Move a message to the trash."),
        compensation: { tool: "gmail_untrash_message", arguments: { message_id: "/arguments/message_id" } },
        observe: GMAIL_LABELS_LEFT
      },
      {
        ...write2("gmail_untrash_message", "Take a message out of the trash."),
        compensation: { tool: "gmail_move_to_trash", arguments: { message_id: "/arguments/message_id" } },
        observe: GMAIL_LABELS_LEFT
      }
    ]
  },
  {
    slug: "googlecalendar",
    name: "Google Calendar",
    kind: "connect",
    tools: [
      read2("googlecalendar_events_list", "List events on a calendar."),
      read2("googlecalendar_find_free_slots", "Find free time across calendars.", "trusted"),
      external("googlecalendar_create_event", "Create an event and invite its attendees."),
      destructive2("googlecalendar_delete_event", "Delete an event.")
    ]
  },
  {
    slug: "googledrive",
    name: "Google Drive",
    kind: "connect",
    tools: [read2("googledrive_find_file", "Find files by name or query."), write2("googledrive_create_folder", "Create a folder.")]
  },
  {
    slug: "googledocs",
    name: "Google Docs",
    kind: "connect",
    tools: [read2("googledocs_get_document_by_id", "Read a document."), write2("googledocs_create_document", "Create a document.")]
  },
  {
    slug: "googlesheets",
    name: "Google Sheets",
    kind: "connect",
    tools: [read2("googlesheets_batch_get", "Read ranges of a spreadsheet."), write2("googlesheets_batch_update", "Write values into a spreadsheet.")]
  },
  {
    slug: "notion",
    name: "Notion",
    kind: "connect",
    tools: [read2("notion_search_notion_page", "Search pages."), write2("notion_create_notion_page", "Create a page.")]
  },
  {
    slug: "linear",
    name: "Linear",
    kind: "connect",
    tools: [read2("linear_list_linear_issues", "List issues."), write2("linear_create_linear_issue", "Create an issue.")]
  },
  {
    slug: "jira",
    name: "Jira",
    kind: "connect",
    tools: [read2("jira_search_for_issues_using_jql_get", "Search issues with JQL."), write2("jira_create_issue", "Create an issue.")]
  },
  {
    slug: "slack",
    name: "Slack",
    kind: "connect",
    tools: [read2("slack_fetch_conversation_history", "Read a channel's messages."), external("slack_send_message", "Post a message to a channel or person.")]
  },
  {
    slug: "hubspot",
    name: "HubSpot",
    kind: "connect",
    tools: [read2("hubspot_list_contacts", "List contacts."), write2("hubspot_create_contact", "Create a contact.")]
  },
  {
    slug: "salesforce",
    name: "Salesforce",
    kind: "connect",
    tools: [read2("salesforce_run_soql_query", "Run a SOQL query."), write2("salesforce_create_lead", "Create a lead.")]
  },
  // Ad accounts: products drive these through the product API under their own approvals; the gateway exposes reads only.
  { slug: "googleads", name: "Google Ads", kind: "connect", tools: [read2("googleads_get_campaign_by_name", "Read a campaign.", "trusted")] },
  { slug: "metaads", name: "Meta Ads", kind: "connect", tools: [read2("metaads_get_insights", "Read ad insights.", "trusted")] },
  // Developer platforms, connected directly (ADR 0045).
  ...DEVELOPER_TOOLKITS,
  // Instant: run on the provider's account, paid from the workspace wallet, public data only.
  { slug: "exa", name: "Exa", kind: "instant", tools: [paid("exa_search", "Search the web.", 50)] },
  { slug: "firecrawl", name: "Firecrawl", kind: "instant", tools: [paid("firecrawl_scrape", "Fetch a web page as text.", 50), paid("firecrawl_search", "Search the web and fetch results.", 100)] },
  { slug: "tavily", name: "Tavily", kind: "instant", tools: [paid("tavily_search", "Search the web.", 50)] }
];
function toolkitOf(tool) {
  const lower = tool.toLowerCase();
  let best;
  for (const t of CONNECTIONS_CATALOG) {
    if (lower.startsWith(`${t.slug}_`) && (!best || t.slug.length > best.slug.length)) best = t;
  }
  return best;
}
function providerToolSlug(name2) {
  return name2.toUpperCase();
}
var ToolSlug = z12.string().regex(/^[A-Za-z][A-Za-z0-9_]{1,127}$/);
var ExecuteRequest = z12.object({
  tool: ToolSlug,
  arguments: z12.record(z12.string(), z12.unknown()).default({}),
  /** Who the product acts for. Required to use a person's own connection; recorded on the receipt either way. */
  actor: ConnectionActor.optional(),
  /** A specific connection; otherwise the service picks one the caller may use. */
  connection: ConnectionId.optional()
});
var CONNECTIONS_LIFECYCLE_TYPES = [
  ACCOUNTS_EVENT_TYPES.memberRemoved,
  ACCOUNTS_EVENT_TYPES.personErased,
  ACCOUNTS_EVENT_TYPES.organizationDeleted,
  ACCOUNTS_EVENT_TYPES.installationRemoved,
  ACCOUNTS_EVENT_TYPES.agentRevoked
];
var LifecycleDelivery = z12.object({
  events: z12.array(z12.object({ id: z12.string().min(8).max(128), type: z12.string().max(200), orgid: z12.string().min(1).max(128), data: z12.record(z12.string(), z12.unknown()).optional() })).min(1).max(100)
});

// platform/packages/contracts/src/messaging.ts
import { z as z13 } from "zod";
var MESSAGING_APP = "messaging";
var base32 = (prefix) => z13.string().regex(new RegExp(`^${prefix}_[0-9a-z]{26}$`));
var HandleId = base32("hdl");
var MessageId = base32("msg");
var CHANNELS = ["imessage", "whatsapp", "telegram", "sms", "email", "slack"];
var MessagingChannel = z13.enum(CHANNELS);
var HANDLE_STATUSES = ["pending", "verified"];
var HandleView = z13.object({
  id: HandleId,
  channel: MessagingChannel,
  address: z13.string(),
  status: z13.enum(HANDLE_STATUSES),
  primary: z13.boolean(),
  /** The person sent STOP from it: nothing is sent to it until they send START. */
  stopped: z13.boolean(),
  /** Whether approval prompts may go to it. */
  approvals: z13.boolean(),
  verifiedAt: z13.number().optional(),
  /** Pending only: what the person sends from the handle, and where to. */
  verify: z13.object({ code: z13.string(), to: z13.string(), expiresAt: z13.number() }).optional()
});
var VERIFY_CODE_TTL_SECONDS = 10 * 60;
var APPROVAL_NONCE_TTL_SECONDS = 30 * 60;
var CallApprovalRequested = z13.object({
  object: z13.object({ title: z13.string().min(1).max(300), due: z13.string().datetime().optional() }).passthrough(),
  approvalsRequired: z13.number().int().min(1).max(10).optional(),
  requester: z13.object({ kind: z13.enum(["person", "agent"]).optional(), id: z13.string().min(1).max(200) }).passthrough().optional(),
  sensitive: z13.boolean().optional()
});
var Destination = z13.discriminatedUnion("kind", [z13.object({ kind: z13.literal("agent"), id: AgentId }), z13.object({ kind: z13.literal("app"), id: Slug })]);
var QuietHours = z13.object({
  start: z13.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  end: z13.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  timeZone: z13.string().min(1).max(64)
});
var CONVERSATION_WINDOW_MS = 10 * 60 * 1e3;
var MAX_TEXT_LENGTH = 1600;
var SendRequest = z13.object({
  person: UserId,
  text: z13.string().trim().min(1).max(MAX_TEXT_LENGTH),
  /** One logical message across retries; the same key answers the same result. */
  idempotencyKey: z13.string().regex(/^[\x21-\x7e]{8,128}$/),
  /** The message this answers, when it answers one the person sent. */
  replyTo: MessageId.optional()
});
var SEND_STATUSES = ["sent", "deferred", "refused", "failed"];
var SEND_REFUSALS = ["not_permitted", "no_handle", "opted_out", "rate_limited", "provider_unavailable"];
var SendResult = z13.object({
  id: MessageId,
  status: z13.enum(SEND_STATUSES),
  reason: z13.enum(SEND_REFUSALS).optional(),
  /** Deferred: when it goes. */
  sendAfter: z13.number().optional()
});
var InboxMessage = z13.object({
  id: MessageId,
  person: z13.string(),
  channel: MessagingChannel,
  /**
   * Who vouched for the sender (`CHANNEL_SENDER_PROOF`). A message is what
   * the person said, never their authority: an agent acts on it under its
   * own grants and Govern's policy, and treats `carrier` as possibly forged.
   */
  senderProof: z13.enum(["platform", "carrier"]),
  text: z13.string(),
  receivedAt: z13.number()
});
var MESSAGE_RETENTION_MS = 7 * 24 * 3600 * 1e3;
var MESSAGING_LIFECYCLE_TYPES = [
  ACCOUNTS_EVENT_TYPES.memberRemoved,
  ACCOUNTS_EVENT_TYPES.personErased,
  ACCOUNTS_EVENT_TYPES.organizationDeleted,
  ACCOUNTS_EVENT_TYPES.installationRemoved,
  ACCOUNTS_EVENT_TYPES.agentRevoked,
  ACCOUNTS_EVENT_TYPES.agentUpdated
];
var MessagingLifecycleDelivery = z13.object({
  events: z13.array(z13.object({ id: z13.string().min(8).max(128), type: z13.string().max(200), orgid: z13.string().min(1).max(128), data: z13.record(z13.string(), z13.unknown()).optional() })).min(1).max(100)
});

// platform/packages/contracts/src/research.ts
import { z as z14 } from "zod";
var RESEARCH_APP = "research";
var ResearchUrl = z14.string().url().max(2048);
var Citation = z14.object({
  url: ResearchUrl,
  title: z14.string().max(500).optional(),
  excerpts: z14.array(z14.string().max(4e3)).max(10).default([])
});
var SearchHit = z14.object({
  url: ResearchUrl,
  title: z14.string().max(500).optional(),
  publishedAt: z14.string().max(40).optional(),
  excerpts: z14.array(z14.string().max(4e3)).max(20)
});
var ExtractedPage = z14.object({
  url: ResearchUrl,
  title: z14.string().max(500).optional(),
  publishedAt: z14.string().max(40).optional(),
  excerpts: z14.array(z14.string().max(8e3)).max(20),
  content: z14.string().max(2e5).optional()
});
var FoundEntity = z14.object({
  name: z14.string().max(300),
  url: ResearchUrl.optional(),
  description: z14.string().max(2e3).optional()
});
var Confidence = z14.enum(["high", "medium", "low"]);
var Basis = z14.object({
  field: z14.string().max(200),
  citations: z14.array(Citation).max(20),
  reasoning: z14.string().max(4e3).optional(),
  confidence: Confidence.optional()
});
var RECEIPT_KINDS = ["search", "extract", "entities", "task", "catalog.call"];
var ResearchReceipt = z14.object({
  id: z14.string().regex(/^rsr_[a-z0-9]{16,32}$/),
  at: z14.string(),
  kind: z14.enum(RECEIPT_KINDS),
  provider: z14.string().max(40),
  providerRef: z14.string().max(200).nullable(),
  costMicros: z14.number().int().nonnegative(),
  resultHash: z14.string().regex(/^sha256:[0-9a-f]{64}$/),
  traceId: z14.string().nullable()
});
var AgentRef = AgentId;
var MaxCost = z14.number().int().positive().max(1e8);
var SEARCH_MODES = ["fast", "advanced"];
var SearchRequest = z14.object({
  objective: z14.string().min(1).max(5e3),
  queries: z14.array(z14.string().min(1).max(200)).min(1).max(5),
  mode: z14.enum(SEARCH_MODES).default("advanced"),
  maxResults: z14.number().int().min(1).max(20).default(10),
  agentId: AgentRef.optional(),
  maxCostMicros: MaxCost.optional()
});
var ExtractRequest = z14.object({
  urls: z14.array(ResearchUrl).min(1).max(10),
  objective: z14.string().max(5e3).optional(),
  fullContent: z14.boolean().default(false),
  agentId: AgentRef.optional(),
  maxCostMicros: MaxCost.optional()
});
var EntitiesRequest = z14.object({
  entityType: z14.enum(["companies", "people"]),
  objective: z14.string().min(1).max(5e3),
  limit: z14.number().int().min(5).max(100).default(10),
  agentId: AgentRef.optional(),
  maxCostMicros: MaxCost.optional()
});
var PROCESSORS = ["lite", "base", "core", "core2x", "pro", "ultra", "ultra2x", "ultra4x", "ultra8x"];
var OutputSchema = z14.object({ type: z14.literal("object"), properties: z14.record(z14.string(), z14.unknown()) }).passthrough().refine((s) => Object.keys(s.properties).length <= 30, "at most 30 output properties").refine((s) => JSON.stringify(s).length <= 1e4, "output schema over 10 KB");
var TaskRequest = z14.object({
  input: z14.union([z14.string().min(1).max(15e3), z14.record(z14.string(), z14.unknown())]),
  processor: z14.enum(PROCESSORS).default("base"),
  outputSchema: OutputSchema.optional(),
  agentId: AgentRef.optional(),
  maxCostMicros: MaxCost.optional()
});
var TASK_STATES = ["running", "completed", "failed"];
var ResearchTask = z14.object({
  id: z14.string().regex(/^rtk_[a-z0-9]{16,32}$/),
  state: z14.enum(TASK_STATES),
  processor: z14.enum(PROCESSORS),
  createdAt: z14.string(),
  finishedAt: z14.string().nullable(),
  output: z14.unknown().optional(),
  basis: z14.array(Basis).optional(),
  error: z14.string().max(500).optional(),
  receipt: ResearchReceipt
});
var CatalogToolId = z14.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}(\.[a-z0-9][a-z0-9_-]{0,63}){0,7}$/);
var CATALOG_KINDS = ["routed", "data", "utility", "account", "action"];
var CatalogEntry = z14.object({
  id: CatalogToolId,
  title: z14.string().max(300),
  description: z14.string().max(4e3).optional(),
  provider: z14.string().max(100).optional(),
  kind: z14.enum(CATALOG_KINDS),
  ownAccount: z14.boolean(),
  method: z14.string().max(10),
  costMicros: z14.number().int().nonnegative().nullable(),
  async: z14.boolean(),
  inputSchema: z14.record(z14.string(), z14.unknown()).optional()
});
var CatalogSearchRequest = z14.object({
  query: z14.string().min(1).max(200),
  limit: z14.number().int().min(1).max(25).default(10)
});
var CatalogCallRequest = z14.object({
  tool: CatalogToolId,
  arguments: z14.record(z14.string(), z14.unknown()).default({}),
  agentId: AgentRef.optional(),
  maxCostMicros: MaxCost.optional()
});
var ResearchTaskEventData = z14.object({
  taskId: z14.string(),
  app: z14.string(),
  agentId: AgentRef.nullable(),
  processor: z14.enum(PROCESSORS),
  state: z14.enum(["completed", "failed"]),
  receiptId: z14.string(),
  costMicros: z14.number().int().nonnegative()
});

// platform/packages/contracts/src/objects.ts
import { z as z15 } from "zod";
var UNIVERSAL_KINDS = [
  "person",
  // someone you work with: a contact, a member, a lead
  "organization",
  // a company, a customer account, a group outside the workspace
  "agent",
  // an AI worker with an identity
  "work",
  // something to get done: a task, issue, ticket, action item
  "document",
  // something written: a page, note, spec, post, memory
  "thread",
  // a conversation: a channel, DM, email thread, form session
  "message",
  // one thing said in a thread
  "meeting",
  // a time people and agents meet: a call, a calendar event
  "run",
  // one execution: an agent run, a pipeline, a deploy, a campaign send
  "file",
  // bytes with a name: a recording, an upload, an export
  "claim"
  // what an agent said its work would do, checked later by someone else (ADR 0030)
];
var UniversalKind = z15.enum(UNIVERSAL_KINDS);
var ObjectKind = z15.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "lowercase letters, digits and underscores");
var ObjectLocalId = z15.string().regex(/^[A-Za-z0-9._~-]{1,128}$/);
var OBJECT_URN_PATTERN = /^urn:admetos:([a-z][a-z0-9-]*[a-z0-9]):([a-z][a-z0-9_]{0,39}):([A-Za-z0-9._~-]{1,128})$/;
var ObjectUrn = z15.string().max(256).regex(OBJECT_URN_PATTERN, "urn:admetos:<app>:<kind>:<id>");
function parseUrn(urn) {
  const m = OBJECT_URN_PATTERN.exec(urn);
  if (!m || !Slug.safeParse(m[1]).success) return null;
  return { app: m[1], kind: m[2], id: m[3] };
}
var LINK_RELATIONS = [
  "from",
  // this was made from that (an action item from a call, a task from a form answer)
  "about",
  // this concerns that (a note about a person, a deal about a company)
  "part_of",
  // this belongs inside that (a message in a thread, a run of a task)
  "blocks",
  // that cannot finish until this does
  "mentions",
  // this names that in passing
  "result_of",
  // this is what that produced (a document a run wrote)
  "same_as"
  // the same thing recorded in two apps
];
var LinkRelation = z15.enum(LINK_RELATIONS);
var Ref = z15.object({
  urn: ObjectUrn,
  is: UniversalKind.optional(),
  title: z15.string().max(200).optional()
});
var Link = Ref.extend({ rel: LinkRelation });
var MAX_LINKS = 20;
var isoTime = z15.string().datetime({ offset: true });
var VERDICT_OUTCOMES = ["met", "missed", "refuted", "unevaluable"];
var VerdictOutcome = z15.enum(VERDICT_OUTCOMES);
var ObjectCard = z15.discriminatedUnion("is", [
  z15.object({
    is: z15.literal("person"),
    title: z15.string().max(200),
    email: z15.string().email().max(254).optional(),
    org: z15.string().max(200).optional(),
    organization: Ref.optional()
  }),
  z15.object({ is: z15.literal("organization"), title: z15.string().max(200), domain: z15.string().max(253).optional() }),
  /**
   * An agent. Past `status`, every field is ADR 0055 (agent federation) and
   * optional: `health` is the source's own judgement, `lastActiveAt` when it
   * last did anything, `platform` where it runs (`AGENT_PLATFORMS`),
   * `owner` the person, team or org it answers to, and `spend` what the
   * source itself metered for it this month. A source reports only the spend
   * it incurred, never a figure it mirrored from elsewhere, so the registry
   * can add records up without counting anything twice.
   */
  z15.object({
    is: z15.literal("agent"),
    title: z15.string().max(200),
    status: z15.enum(["active", "paused", "stopped"]).optional(),
    health: z15.enum(["ok", "degraded", "failing", "unknown"]).optional(),
    lastActiveAt: isoTime.optional(),
    platform: z15.string().regex(/^[a-z][a-z0-9-]{0,31}$/).optional(),
    owner: Ref.optional(),
    spend: z15.object({
      /** The calendar month in UTC the figure covers: `2026-12`. */
      period: z15.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      /** Integer millionths of `currency`. Never a float near money. */
      micros: z15.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      /** `credits` for Admetos credits, otherwise an ISO 4217 code. */
      currency: z15.string().regex(/^(credits|[A-Z]{3})$/)
    }).optional()
  }),
  z15.object({
    is: z15.literal("work"),
    title: z15.string().max(200),
    state: z15.enum(["open", "active", "done", "canceled"]),
    due: isoTime.optional(),
    assignee: Ref.optional()
  }),
  z15.object({ is: z15.literal("document"), title: z15.string().max(200), excerpt: z15.string().max(500).optional() }),
  z15.object({ is: z15.literal("thread"), title: z15.string().max(200) }),
  z15.object({ is: z15.literal("message"), title: z15.string().max(200), author: Ref.optional(), at: isoTime.optional() }),
  z15.object({ is: z15.literal("meeting"), title: z15.string().max(200), starts: isoTime.optional(), ends: isoTime.optional() }),
  z15.object({ is: z15.literal("run"), title: z15.string().max(200), state: z15.enum(["queued", "running", "succeeded", "failed", "canceled"]) }),
  z15.object({ is: z15.literal("file"), title: z15.string().max(200), mediaType: z15.string().max(100).optional(), bytes: z15.number().int().nonnegative().optional() }),
  /** The claim's statement as its title; `outcome` once graded. */
  z15.object({ is: z15.literal("claim"), title: z15.string().max(200), state: z15.enum(["open", "graded"]), due: isoTime.optional(), outcome: VerdictOutcome.optional() }).refine((c) => c.state === "graded" === (c.outcome !== void 0), "an outcome comes with state graded, and only with it")
]);
var ObjectDeclaration = z15.object({
  kind: ObjectKind,
  is: UniversalKind,
  url: z15.string().url().max(300).refine((u) => u.startsWith("https://") && u.split("{id}").length === 2, "https template with exactly one {id}"),
  description: z15.string().max(200).optional()
});
var EventObjectData = z15.object({
  object: ObjectCard.optional(),
  links: z15.array(Link).max(MAX_LINKS).optional()
});
function objectUrl(urn, objects) {
  const p = parseUrn(urn);
  if (!p) return null;
  const decl = objects.find((o) => o.kind === p.kind);
  return decl ? decl.url.replace("{id}", encodeURIComponent(p.id)) : null;
}

// platform/packages/contracts/src/policy.ts
import { z as z16 } from "zod";
var POLICY_VERSION = 1;
var POLICY_EFFECTS = ["read", "write", "destructive", "external"];
var PolicyEffect = z16.enum(POLICY_EFFECTS);
var POLICY_ENVIRONMENTS = ["production", "staging", "development"];
var PolicyEnvironment = z16.enum(POLICY_ENVIRONMENTS);
var SENSITIVE_AREAS = ["auth", "billing", "secrets"];
var SensitiveArea = z16.enum(SENSITIVE_AREAS);
var POLICY_DECISIONS = ["allow", "deny", "require_approval"];
var PolicyDecisionKind = z16.enum(POLICY_DECISIONS);
var FLOOR_RULES = {
  /** Agents never write to production. */
  agentProductionWrite: "floor.agent_production_write",
  /** An irreversible action an agent asks for needs two other principals' sign-off. */
  irreversibleTwoAgents: "floor.irreversible_two_agents",
  /** A change to auth, billing or secrets needs a person's approval. */
  sensitiveHumanApproval: "floor.sensitive_human_approval",
  /**
   * After an agent read untrusted output, an external, destructive, auth or
   * secrets call needs a person's approval unless a mandate covers it (ADR 0040).
   */
  untrustedInput: "taint.untrusted_input",
  /**
   * Taking back a call someone else made (ADR 0032, amended 2026-12-08): only
   * a person who is an org owner or admin, or who owns the agent, and only an
   * agent's call. Anyone else is refused.
   */
  undoForAnother: "floor.undo_for_another"
};
var POLICY_REASON_CODES = [
  FLOOR_RULES.agentProductionWrite,
  FLOOR_RULES.irreversibleTwoAgents,
  FLOOR_RULES.sensitiveHumanApproval,
  FLOOR_RULES.untrustedInput,
  FLOOR_RULES.undoForAnother,
  /** A mandate covered the call and its budget was used (ADR 0040); the message names the mandate. */
  "mandate.applied",
  /** The request named a mandate that does not cover this call; the message names the limit that failed (ADR 0031 decision 7). */
  "mandate.unusable",
  /** The agent is paused, revoked or retired at the decision point (the kill switch, checked first). */
  "principal.inactive",
  /** The decision point does not know this agent in this org. */
  "principal.unknown",
  /** An org policy denied it. */
  "policy.denied",
  /** An org policy asks for approval. */
  "policy.requires_approval",
  /** Nothing restricts it. */
  "policy.allowed",
  /** The gateway could not get an answer in time, or got one it cannot read. Never sent by the decision point. */
  "policy.unavailable"
];
var PolicyReasonCode = z16.enum(POLICY_REASON_CODES);
var Sha256Ref = z16.string().regex(/^sha256:[0-9a-f]{64}$/);
var TraceId = z16.string().regex(/^(?!0{32})[0-9a-f]{32}$/);
var DelegationHop = z16.object({
  kind: z16.enum(["person", "agent", "client"]),
  id: z16.string().min(1).max(200)
});
var PolicyPrincipal = z16.object({
  kind: z16.enum(["person", "agent"]),
  /** The person's user id, or the agent's `agt_…` id. */
  id: z16.string().min(1).max(200),
  org: z16.object({ id: z16.string().min(1).max(200), slug: Slug }),
  /** The token's org role: owner, admin or member for a person, `agent` for an agent. */
  role: z16.enum([...MemberRole.options, AGENT_ROLE]),
  scopes: z16.array(z16.string().min(1).max(100)).max(100),
  /** The chain the token records: for a person through an MCP client, the client; for a delegated token, each `act` hop. */
  delegation: z16.array(DelegationHop).max(10),
  /** A person's teams in the org, from their token's `org.teams` (ADR 0042). Absent: none, or an agent. A policy reads `principal in Team::"<id>"` from it. */
  teams: TeamIds.optional()
});
var MAX_TOOL_FACTS = 8;
var MAX_DECLARED_CARDINALITY = 1e5;
var FactName = z16.string().regex(/^[a-z][A-Za-z0-9]{0,39}$/);
var FactCount = z16.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
var FACT_ID_PATTERN = /^[A-Za-z0-9._~:-]{1,128}$/;
var FACT_DOMAIN_PATTERN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
var FACT_ENUM_PATTERN = /^[A-Za-z0-9._~-]{1,64}$/;
var CallFact = z16.discriminatedUnion("type", [
  z16.object({ name: FactName, type: z16.literal("urn"), value: ObjectUrn }),
  z16.object({ name: FactName, type: z16.literal("id"), value: z16.string().regex(FACT_ID_PATTERN) }),
  z16.object({ name: FactName, type: z16.literal("domain"), value: z16.string().regex(FACT_DOMAIN_PATTERN) }),
  z16.object({ name: FactName, type: z16.literal("count"), value: FactCount }),
  z16.object({ name: FactName, type: z16.literal("amount"), value: FactCount }),
  z16.object({ name: FactName, type: z16.literal("enum"), value: z16.string().regex(FACT_ENUM_PATTERN) })
]);
var CallFacts = z16.array(CallFact).max(MAX_TOOL_FACTS).refine((fs) => new Set(fs.map((f) => f.name)).size === fs.length, "each fact once");
var CallCardinality = z16.object({
  records: z16.number().int().min(0).max(MAX_DECLARED_CARDINALITY).optional(),
  recipients: z16.number().int().min(0).max(MAX_DECLARED_CARDINALITY).optional()
});
var PolicyAction = z16.object({
  /** The app's manifest id. */
  app: Slug,
  /** The tool's name inside the app (not the federated `<app>_<tool>`). */
  tool: z16.string().regex(/^[A-Za-z0-9_.-]{1,128}$/),
  /** The record the call acts on, when the manifest names the argument that holds it. */
  target: ObjectUrn.optional(),
  effect: PolicyEffect,
  /** True for destructive and external effects, and for any tool the manifest marks irreversible. */
  irreversible: z16.boolean(),
  areas: z16.array(SensitiveArea).max(SENSITIVE_AREAS.length),
  environment: PolicyEnvironment.optional(),
  /** False when the manifest says nothing about the tool, so the gateway assumed the worst (see `UNDECLARED_TOOL`). */
  declared: z16.boolean(),
  /** SHA-256 of the canonical JSON of the arguments: what an approval is bound to. */
  argumentsHash: Sha256Ref,
  /**
   * The tool's declared facts, read from this call's arguments (ADR 0031
   * decision 2). For the decision point and the org's own receipts and audit
   * only: never onto an event, never to another app. Absent or partial when
   * the tool declares none or an argument does not hold one; a policy that
   * needs a missing fact fails closed.
   */
  facts: CallFacts.optional(),
  /** How many records and recipients this call touches, from the tool's declared cardinality. Never on a read. */
  cardinality: CallCardinality.optional()
});
var MandateId = z16.string().regex(/^mnd_[0-9a-z]{26}$/);
var TaintLabel = z16.object({
  since: z16.string().datetime(),
  app: Slug,
  tool: z16.string().regex(/^[A-Za-z0-9_.-]{1,128}$/)
});
var PolicyContext = z16.object({
  traceId: TraceId,
  /** When the gateway asked, ISO 8601. */
  at: z16.string().datetime(),
  /**
   * The held call this request re-checks before it runs (ADR 0026), so the
   * decision point's receipt names the approval. It changes nothing about the
   * decision: an approved call runs only if the fresh decision allows it, or
   * asks for approvals the recorded votes already satisfy.
   */
  approval: z16.string().regex(/^apr_[0-9a-z]{26}$/).optional(),
  /**
   * The mandate the agent named for this call (ADR 0031 decision 5, ADR 0040).
   * Only a claim: the decision point checks the grantee, scope, expiry and
   * budget, and a mandate that does not cover the call changes nothing.
   */
  mandate: MandateId.optional(),
  /** The principal chain's taint label, when it has one (ADR 0040). */
  taint: TaintLabel.optional(),
  /**
   * This call takes back a journaled call (ADR 0032): the journal entry and
   * the principal that made it. Set by the gateway on every inverse
   * `admetos_undo` runs. When that principal is not this request's, the
   * floor's `undoForAnother` decides who may.
   */
  compensates: z16.object({
    call: z16.string().regex(/^jrn_[0-9a-z]{26}$/),
    principal: z16.object({ kind: z16.enum(["person", "agent"]), id: z16.string().min(1).max(200) })
  }).optional()
});
var PolicyRequest = z16.object({
  version: z16.literal(POLICY_VERSION),
  principal: PolicyPrincipal,
  action: PolicyAction,
  context: PolicyContext
});
var PolicyReason = z16.object({
  code: PolicyReasonCode,
  /** The org policy that decided it, when one did. */
  policy: z16.string().max(200).optional(),
  message: z16.string().max(500).optional()
});
var ApprovalObligation = z16.object({
  type: z16.literal("approval"),
  /** The rule that asked for it. */
  reason: PolicyReasonCode,
  /** How many distinct principals must approve. */
  count: z16.number().int().min(1).max(5),
  /** Who may approve. A person may always stand in for an agent; an agent never for a person. */
  approvers: z16.array(z16.enum(["person", "agent"])).min(1),
  /** A person approver must hold this role (owner counts as admin). */
  role: z16.literal("admin").optional(),
  /** Agent approvers must hold different roles from each other. */
  distinctRoles: z16.boolean(),
  /**
   * Only people in this team may approve (ADR 0044): `count` distinct members
   * of it, the requester and its chain excluded. An agent never counts toward
   * a team's approval. Absent: anyone `approvers` and `role` allow.
   */
  team: TeamId.optional(),
  excludeRequester: z16.literal(true),
  argumentsHash: Sha256Ref
});
var PolicyObligation = z16.discriminatedUnion("type", [ApprovalObligation]);
var PolicyDecision = z16.object({
  version: z16.literal(POLICY_VERSION),
  decision: PolicyDecisionKind,
  reasons: z16.array(PolicyReason).min(1).max(20),
  obligations: z16.array(PolicyObligation).max(10),
  /** The decision's audit record at the decision point. */
  receipt: z16.object({ id: z16.string().min(1).max(100), at: z16.string().datetime() }),
  traceId: TraceId,
  /** How long the gateway may reuse this answer for the identical request. Clamped by `POLICY_CACHE_CEILING_SECONDS`. */
  maxAgeSeconds: z16.number().int().min(0).max(60)
}).refine((d) => d.decision === "require_approval" === d.obligations.length > 0, "obligations come with require_approval, and only with it");
function isIrreversibleEffect(effect) {
  return effect === "destructive" || effect === "external";
}
function canonicalJson(value) {
  if (value === null || typeof value !== "object") {
    const s = JSON.stringify(value);
    return s === void 0 ? "null" : s;
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value).filter(([, v]) => v !== void 0 && typeof v !== "function" && typeof v !== "symbol").sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}
var ToolName = z16.string().regex(/^[A-Za-z0-9_.-]{1,128}$/);
var ToolArgument = z16.string().min(1).max(64);
var FACT_TYPES = ["urn", "id", "domain", "count", "amount", "enum"];
var FactType = z16.enum(FACT_TYPES);
var ToolFact = z16.object({
  name: FactName,
  argument: ToolArgument,
  type: FactType,
  /** The values an `enum` fact may take; only with `enum`. */
  values: z16.array(z16.string().regex(/^[A-Za-z0-9._~-]{1,64}$/)).min(1).max(50).optional()
}).refine((f) => f.type === "enum" === (f.values !== void 0), "values come with type enum, and only with it");
var CardinalitySource = z16.union([
  z16.number().int().min(1).max(MAX_DECLARED_CARDINALITY),
  z16.object({ argument: ToolArgument, max: z16.number().int().min(1).max(MAX_DECLARED_CARDINALITY).optional() })
]);
var ToolCardinality = z16.object({ records: CardinalitySource.optional(), recipients: CardinalitySource.optional() }).refine((c) => c.records !== void 0 || c.recipients !== void 0, "name records, recipients or both");
var CallPointer = z16.string().max(200).regex(/^\/(arguments|result)(\/([^~/]|~[01])*)*$/, "a JSON pointer under /arguments or /result");
var ToolCallTemplate = z16.object({
  tool: ToolName,
  arguments: z16.record(ToolArgument, CallPointer).refine((a) => Object.keys(a).length <= 20, "at most 20 arguments")
});
var ObservedPointer = z16.string().max(512).regex(/^\/result(\/([^~/]|~[01])*)*$/, "a JSON pointer under /result");
var ToolObserve = ToolCallTemplate.extend({
  fields: z16.record(ObservedPointer, CallPointer).refine((f) => Object.keys(f).length >= 1 && Object.keys(f).length <= 20, "1 to 20 fields").optional(),
  /**
   * `etag`: the app answers the observing read with the record's version tag
   * (`ETAG_META` on its result) and honours it on the inverse
   * (`IF_MATCH_META` on the call): when the record has moved since the read,
   * it runs nothing and answers `precondition_failed`. That closes the gap
   * between the check and the inverse. Declare it only for an app that
   * really does both: one that ignores the tag leaves the gap as it was.
   */
  precondition: z16.literal("etag").optional()
});
function writtenFields(observe, call) {
  if (observe.fields) {
    const out = [];
    for (const [at, from] of Object.entries(observe.fields)) {
      const value = readCallPointer(from, call);
      if (value !== void 0) out.push({ at, value, required: true });
    }
    return out;
  }
  return Object.entries(call.arguments).filter(([, v]) => v !== void 0).map(([k, value]) => ({ at: `/result/${k.replace(/~/g, "~0").replace(/\//g, "~1")}`, value, required: false }));
}
function observedValue(at, observed) {
  return readCallPointer(at, { arguments: {}, result: observed });
}
function changedFields(written, observed, same) {
  const changed = [];
  for (const f of written) {
    const now2 = observedValue(f.at, observed);
    if (now2 === void 0) {
      if (f.required) changed.push(f.at);
      continue;
    }
    if (!same(f, now2)) changed.push(f.at);
  }
  return changed;
}
var ToolCompensation = z16.union([z16.enum(["none", "manual"]), ToolCallTemplate]);
function readCallPointer(pointer, call) {
  if (!CallPointer.safeParse(pointer).success) return void 0;
  const [, root, ...rest] = pointer.split("/");
  let at = root === "arguments" ? call.arguments : call.result;
  for (const raw of rest) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(at)) {
      if (!/^(0|[1-9][0-9]*)$/.test(key)) return void 0;
      at = at[Number(key)];
    } else if (at !== null && typeof at === "object" && Object.prototype.hasOwnProperty.call(at, key)) {
      at = at[key];
    } else {
      return void 0;
    }
  }
  return at;
}
function buildCompensatingCall(template, call) {
  const args = {};
  for (const [name2, pointer] of Object.entries(template.arguments)) {
    const v = readCallPointer(pointer, call);
    if (v === void 0 || v === null) return { ok: false, unresolved: pointer };
    args[name2] = v;
  }
  return { ok: true, call: { tool: template.tool, arguments: args } };
}
var ReceiptId = z16.string().regex(/^[A-Za-z0-9._~:-]{1,100}$/);
var TOOL_OUTPUTS = ["trusted", "untrusted"];
var ToolOutput = z16.enum(TOOL_OUTPUTS);
var ToolPolicyDeclaration = z16.object({
  name: ToolName,
  effect: PolicyEffect,
  /** Mark a write that cannot be taken back (a merge to a protected branch, say). Destructive and external are always irreversible. */
  irreversible: z16.boolean().optional(),
  areas: z16.array(SensitiveArea).max(SENSITIVE_AREAS.length).optional(),
  /**
   * The environment the tool acts on: fixed, or read from one of its
   * arguments. An argument that is missing or holds another value counts as
   * production.
   */
  environment: z16.union([PolicyEnvironment, z16.object({ argument: z16.string().min(1).max(64) })]).optional(),
  /** The argument holding the URN of the record the tool acts on. */
  target: z16.object({ argument: ToolArgument }).optional(),
  /** How many records and recipients a call touches. Only on a tool that changes something. */
  cardinality: ToolCardinality.optional(),
  /** Argument values the policy point may read, each named and typed. */
  facts: z16.array(ToolFact).max(MAX_TOOL_FACTS).optional(),
  /** How a call is taken back. Only on a tool that changes something. */
  compensation: ToolCompensation.optional(),
  /** A `read` tool of the same app that shows the record's current state, called with arguments from the call, and the fields the call wrote. */
  observe: ToolObserve.optional(),
  output: ToolOutput.optional()
});
function declaredArguments(d) {
  const out = [];
  if (d.environment && typeof d.environment === "object") out.push({ field: "environment", argument: d.environment.argument });
  if (d.target) out.push({ field: "target", argument: d.target.argument });
  for (const k of ["records", "recipients"]) {
    const c = d.cardinality?.[k];
    if (c !== void 0 && typeof c === "object") out.push({ field: `cardinality.${k}`, argument: c.argument });
  }
  for (const f of d.facts ?? []) out.push({ field: `facts.${f.name}`, argument: f.argument });
  for (const [field2, t] of [["compensation", d.compensation], ["observe", d.observe]]) {
    if (!t || typeof t !== "object") continue;
    for (const [param, pointer] of Object.entries(t.arguments)) {
      const m = /^\/arguments\/([^/]+)/.exec(pointer);
      if (m) out.push({ field: `${field2}.arguments.${param}`, argument: m[1].replace(/~1/g, "/").replace(/~0/g, "~") });
    }
  }
  for (const [at, pointer] of Object.entries(d.observe?.fields ?? {})) {
    const m = /^\/arguments\/([^/]+)/.exec(pointer);
    if (m) out.push({ field: `observe.fields.${at}`, argument: m[1].replace(/~1/g, "/").replace(/~0/g, "~") });
  }
  return out;
}
function toolDeclarationProblems(tools) {
  const problems = [];
  const byName = new Map(tools.map((t) => [t.name, t]));
  for (const d of tools) {
    const at = `mcp.tools.${d.name}`;
    const names = (d.facts ?? []).map((f) => f.name);
    if (new Set(names).size !== names.length) problems.push(`${at}.facts: each name once`);
    if (d.effect === "read") {
      for (const field2 of ["cardinality", "compensation"]) if (d[field2] !== void 0) problems.push(`${at}.${field2}: a read changes nothing`);
    }
    if (d.cardinality?.recipients !== void 0 && d.effect !== "external") problems.push(`${at}.cardinality.recipients: only a tool whose effect is external reaches recipients`);
    for (const k of ["records", "recipients"]) {
      const c = d.cardinality?.[k];
      if (c !== void 0 && typeof c === "object" && c.argument === d.target?.argument) problems.push(`${at}.cardinality.${k}: reads the target argument, which holds one record`);
    }
    if (d.compensation && typeof d.compensation === "object") {
      const inverse = byName.get(d.compensation.tool);
      if (!inverse) problems.push(`${at}.compensation: ${d.compensation.tool} is not in mcp.tools`);
      else if (inverse.effect === "read") problems.push(`${at}.compensation: ${d.compensation.tool} is a read and changes nothing back`);
      else if (inverse.effect === "external") problems.push(`${at}.compensation: ${d.compensation.tool} is external; taking a call back must stay inside the app`);
    }
    if (d.observe) {
      const reader = byName.get(d.observe.tool);
      if (!reader) problems.push(`${at}.observe: ${d.observe.tool} is not in mcp.tools`);
      else if (reader.effect !== "read") problems.push(`${at}.observe: ${d.observe.tool} is ${reader.effect}, not read`);
    }
  }
  return problems;
}
var PendingApproval = z16.object({
  status: z16.literal("pending_approval"),
  tool: z16.string(),
  reasons: z16.array(PolicyReason).min(1),
  obligations: z16.array(PolicyObligation).min(1),
  argumentsHash: Sha256Ref,
  receipt: z16.object({ id: z16.string(), at: z16.string() }),
  traceId: TraceId,
  /**
   * The held call (ADR 0026): its handle, where to follow it, and when it
   * lapses. Absent when the call could not be held (its arguments are over
   * `MAX_HELD_ARGUMENTS_BYTES`); then nothing waits and the caller asks again
   * some other way.
   */
  approval: z16.object({ id: z16.string(), url: z16.string().url(), expiresAt: z16.string().datetime() }).optional()
});

// platform/packages/contracts/src/manifest.ts
var HttpsUrl = z17.string().url().refine((u) => new URL(u).protocol === "https:", "must be https");
var LoopbackRedirectUri = z17.string().url().refine((u) => {
  const url = new URL(u);
  return url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "[::1]") && !url.port && !url.hash && !url.username;
}, "must be http://127.0.0.1/<path> or http://[::1]/<path>, without a port");
var AppManifest = z17.object({
  $schema: z17.string().optional(),
  manifestVersion: z17.literal(1),
  id: Slug,
  name: z17.string().min(1).max(60),
  description: z17.string().min(1).max(280),
  homepage: HttpsUrl,
  publisher: z17.object({
    name: z17.string().min(1).max(100),
    url: HttpsUrl,
    /** first-party apps are published by Admetos itself */
    firstParty: z17.boolean().default(false)
  }),
  auth: z17.object({
    redirectUris: z17.array(HttpsUrl).min(1).max(10),
    postLogoutRedirectUris: z17.array(HttpsUrl).max(10).default([]),
    backchannelLogoutUri: HttpsUrl.optional(),
    scopes: z17.array(Scope).min(1).refine((s) => s.includes("openid"), "openid is required"),
    /**
     * A public client for the app's CLI, desktop app or agents: PKCE with
     * loopback redirects, and the device authorization grant (RFC 8628) for
     * anything that cannot receive a redirect. Same scopes and audience.
     */
    native: z17.object({ redirectUris: z17.array(LoopbackRedirectUri).min(1).max(10) }).optional(),
    /**
     * Agent tokens this app accepts (ADR 0011): the scopes an agent Govern
     * verified may hold here, from `scopes` and never a person's. Absent: the
     * app accepts no agent tokens, and Accounts mints none for it.
     */
    agents: z17.object({ scopes: z17.array(Scope).min(1) }).optional()
  }),
  events: z17.object({
    publishes: z17.array(z17.object({ type: z17.string().regex(EVENT_TYPE_PATTERN), description: z17.string().max(200).optional(), schema: HttpsUrl.optional() })).max(200).default([]),
    /** `quiet` (ADR 0039): the bus publishes `com.admetos.events.subscription.quiet` when nothing this subscription receives arrives for `after_seconds`. */
    subscribes: z17.array(z17.object({ filter: TypeFilter, endpoint: HttpsUrl, quiet: QuietWatch.optional() })).max(50).default([])
  }).default({ publishes: [], subscribes: [] }),
  /**
   * The app's Streamable HTTP MCP endpoint. The org's gateway (ADR 0012)
   * federates its tools under `<id>_<tool>`, calling it with an Admetos access
   * token for this app's audience: a person's, or an agent's when the app
   * declares `auth.agents`.
   */
  mcp: z17.object({
    url: HttpsUrl,
    /**
     * What each tool does, for the policy plane (ADR 0025): its effect, the
     * areas it touches, the environment and record it acts on. The gateway
     * trusts this and never the caller. A tool left out is treated as
     * destructive and irreversible, so an agent cannot call it without sign-off.
     */
    tools: z17.array(ToolPolicyDeclaration).max(500).default([])
  }).optional(),
  /**
   * The app's nouns in the shared model (objects.ts): each kind it owns, the
   * universal kind it is, and where a person opens one. Declaring a kind is
   * what lets every other app link to, show and open this app's records.
   */
  objects: z17.array(ObjectDeclaration).max(50).default([]).refine((o) => new Set(o.map((d) => d.kind)).size === o.length, "each kind once"),
  /** Universal links: URLs this app can open in place, ecosystem-wide. */
  links: z17.array(z17.object({ pattern: z17.string().max(200), description: z17.string().max(200).optional() })).max(50).default([]),
  onboarding: z17.object({ intentUrl: HttpsUrl }).optional(),
  categories: z17.array(z17.string().max(40)).max(5).default([])
});
var RESERVED_APP_IDS = ["accounts", "admetos", "agents", "billing", "console", "edge", "events", "mcp", "research", "connections", "cards", "messaging"];
var WEB_APP = "admetos";
var FIRST_PARTY_SERVICE_IDS = [MCP_GATEWAY_APP, BILLING_APP, AGENT_LAYER_APP, RESEARCH_APP, CONNECTIONS_APP, CARDS_APP, MESSAGING_APP, WEB_APP];
function isReservedAppId(id, firstParty) {
  if (firstParty && FIRST_PARTY_SERVICE_IDS.includes(id)) return false;
  return RESERVED_APP_IDS.includes(id);
}
function manifestProblems(m) {
  const problems = [];
  if (isReservedAppId(m.id, m.publisher.firstParty)) problems.push(`id: ${m.id} is reserved for the platform`);
  for (const p of m.events.publishes) {
    if (!p.type.startsWith(`com.admetos.${m.id}.`)) problems.push(`publishes ${p.type} outside com.admetos.${m.id}.*`);
  }
  if (m.events.publishes.length && !m.auth.scopes.includes("events:publish")) problems.push("publishes events without events:publish scope");
  if (m.events.subscribes.length && !m.auth.scopes.includes("events:subscribe")) problems.push("subscribes to events without events:subscribe scope");
  if (m.events.subscribes.some((s) => s.quiet) && !m.events.subscribes.some((s) => matchesFilter(s.filter, QUIET_TYPE))) {
    problems.push(`events.subscribes: a quiet watch needs a subscription that receives ${QUIET_TYPE}`);
  }
  for (const s of m.auth.agents?.scopes ?? []) {
    if (PERSON_SCOPES.includes(s)) problems.push(`agents.scopes: ${s} belongs to a person`);
    else if (!m.auth.scopes.includes(s)) problems.push(`agents.scopes: ${s} is not in auth.scopes`);
  }
  if (m.mcp && !m.auth.scopes.some((s) => !PERSON_SCOPES.includes(s))) {
    problems.push("mcp needs a scope an installation can grant; the gateway's token would carry none");
  }
  const toolNames = (m.mcp?.tools ?? []).map((t) => t.name);
  if (new Set(toolNames).size !== toolNames.length) problems.push("mcp.tools: each tool once");
  problems.push(...toolDeclarationProblems(m.mcp?.tools ?? []));
  for (const o of m.objects) {
    if (o.is === "claim" !== (o.kind === "claim")) problems.push(`objects.${o.kind}: the noun claim is a claim, and only it`);
  }
  const claims = m.events.publishes.filter((p) => /\.claim\.(made|graded)$/.test(p.type));
  if (claims.length && !m.objects.some((o) => o.kind === "claim")) problems.push(`publishes ${claims.map((p) => p.type).join(", ")} without declaring the object kind claim`);
  const hosts = new Set([m.homepage, ...m.auth.redirectUris].map((u) => new URL(u).host));
  for (const o of m.objects) {
    if (!hosts.has(new URL(o.url.replace("{id}", "x")).host)) problems.push(`objects.${o.kind}: url host is not the homepage or a redirect host`);
  }
  if (m.auth.backchannelLogoutUri) {
    const host = new URL(m.auth.backchannelLogoutUri).host;
    if (!m.auth.redirectUris.some((u) => new URL(u).host === host)) problems.push("backchannelLogoutUri host matches no redirect URI host");
  }
  return problems;
}

// platform/packages/contracts/src/approvals.ts
import { z as z18 } from "zod";
var HELD_CALL_TTL_SECONDS = 24 * 60 * 60;
var MAX_HELD_ARGUMENTS_BYTES = 64 * 1024;
var MAX_HELD_RESULT_BYTES = 256 * 1024;
var ApprovalHandle = z18.string().regex(/^apr_[0-9a-z]{26}$/);
var ApprovalVote = z18.object({
  principal: z18.object({
    kind: z18.enum(["person", "agent"]),
    id: z18.string().min(1).max(200),
    /** A person's org role (owner, admin, member); an agent's role at Govern. */
    role: z18.string().min(1).max(64),
    /** A person's teams when they voted, from their token (ADR 0042). Needed only where an obligation names a team. */
    teams: TeamIds.optional()
  }),
  decision: z18.enum(["approve", "deny"]),
  at: z18.string().datetime()
});
var APPROVAL_STATUSES = ["pending", "approved", "denied", "expired", "executed", "failed", "refused"];
var ApprovalStatus = z18.enum(APPROVAL_STATUSES);
var ApprovalOpen = z18.object({
  handle: ApprovalHandle,
  request: PolicyRequest,
  obligations: z18.array(ApprovalObligation).min(1).max(10),
  receipt: z18.object({ id: z18.string().min(1).max(100), at: z18.string().datetime() }),
  expiresAt: z18.string().datetime()
});
var ApprovalState = z18.object({
  handle: ApprovalHandle,
  orgId: z18.string().min(1).max(200),
  status: ApprovalStatus,
  obligations: z18.array(ApprovalObligation).min(1).max(10),
  argumentsHash: Sha256Ref,
  votes: z18.array(ApprovalVote).max(50),
  expiresAt: z18.string().datetime(),
  decidedAt: z18.string().datetime().optional()
});
var ApprovalOutcome = z18.object({
  outcome: z18.enum(["executed", "failed", "refused"]),
  /** For `refused`: why the re-check would not run it. For `failed`: `interrupted` when the call left and no usable answer came, so it may have run (ADR 0038). */
  reason: z18.string().max(64).optional(),
  resultHash: Sha256Ref.optional(),
  /** The decision point's receipt for the re-check at run time. */
  receipt: z18.object({ id: z18.string().min(1).max(100), at: z18.string().datetime() }).optional(),
  traceId: TraceId
});

// platform/packages/contracts/src/claims.ts
import { z as z19 } from "zod";
var CLAIM_VERSION = 1;
var CLAIM_NOUN = "claim";
var CLAIM_MAX_HORIZON_DAYS = 365;
var ClaimUrn = ObjectUrn.refine((u) => parseUrn(u)?.kind === CLAIM_NOUN, "a claim's URN is urn:admetos:<app>:claim:<id>");
var AppIdentifier = z19.string().regex(/^[A-Za-z0-9._~-]{1,128}$/);
var isoTime2 = z19.string().datetime({ offset: true });
var MEASURE_DIRECTIONS = ["down", "up", "at_most", "at_least", "unchanged"];
var MeasureDirection = z19.enum(MEASURE_DIRECTIONS);
var ClaimCheck = z19.discriminatedUnion("kind", [
  z19.object({ kind: z19.literal("measure"), query: AppIdentifier, direction: MeasureDirection, threshold: z19.number().finite().optional(), baseline: z19.number().finite() }).refine((c) => (c.direction === "at_most" || c.direction === "at_least") === (c.threshold !== void 0), "threshold comes with at_most and at_least, and only with them"),
  z19.object({ kind: z19.literal("probe"), probe: AppIdentifier, version: AppIdentifier }),
  z19.object({
    kind: z19.literal("attest"),
    attester: z19.object({ kind: z19.enum(["person", "agent", "counterparty"]), id: z19.string().min(1).max(200).optional(), role: z19.string().min(1).max(64).optional() })
  }).refine((c) => c.attester.id !== void 0 || c.attester.role !== void 0, "name the attester or its role")
]);
var AgentType = z19.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
var Claimant = z19.object({ kind: z19.literal("agent"), id: AgentId, version: AppIdentifier.optional(), agentType: AgentType.optional() });
var ClaimCapability = z19.object({ app: Slug, tool: ToolName });
var Claim = z19.object({
  version: z19.literal(CLAIM_VERSION),
  id: ClaimUrn,
  /** The record the claim is about: a task, a deploy, a contact, a send. */
  subject: ObjectUrn,
  claimant: Claimant,
  /** Who the agent acted for, outermost first, as the call's policy request recorded it. */
  delegation: z19.array(DelegationHop).max(10).default([]),
  /** One line a person can read. */
  statement: z19.string().min(1).max(200),
  check: ClaimCheck,
  madeAt: isoTime2,
  dueAt: isoTime2,
  evidence: z19.array(Ref).max(MAX_LINKS).optional(),
  /** The call that did the work, when there was one: its trace and its policy receipt (ADR 0025). */
  traceId: TraceId.optional(),
  receiptId: z19.string().min(1).max(100).optional(),
  /** The tool the work went through, always one of the claiming app's own. */
  capability: ClaimCapability.optional()
}).refine((c) => c.subject !== c.id, { message: "a claim is about another record", path: ["subject"] }).refine((c) => c.capability === void 0 || parseUrn(c.id)?.app === c.capability.app, { message: "a claim's capability is a tool of the app that owns the claim", path: ["capability"] }).refine(
  (c) => {
    const horizon = Date.parse(c.dueAt) - Date.parse(c.madeAt);
    return horizon > 0 && horizon <= CLAIM_MAX_HORIZON_DAYS * 864e5;
  },
  { message: `dueAt is after madeAt, and at most ${CLAIM_MAX_HORIZON_DAYS} days after it`, path: ["dueAt"] }
);
var GRADER_KINDS = ["person", "agent", "probe", "counterparty"];
var Grader = z19.object({ kind: z19.enum(GRADER_KINDS), id: z19.string().min(1).max(200), version: AppIdentifier.optional(), agentType: AgentType.optional() }).refine((g) => g.agentType === void 0 || g.kind === "agent", { message: "only an agent grader has an agent type", path: ["agentType"] });
function inAnotherRole(claimant, grader) {
  if (grader.id === claimant.id) return false;
  if (!claimant.agentType || !grader.agentType) return null;
  return claimant.agentType !== grader.agentType;
}
var Verdict = z19.object({
  version: z19.literal(CLAIM_VERSION),
  claim: ClaimUrn,
  outcome: VerdictOutcome,
  grader: Grader,
  /** What the check read: the measured value or the probe's pass. Never payload content. */
  observed: z19.union([z19.number().finite(), z19.boolean()]).optional(),
  /** What the grader looked at, in any app. */
  evidence: z19.array(Ref).max(MAX_LINKS).default([]),
  at: isoTime2
}).refine((v) => v.outcome === "unevaluable" || v.observed !== void 0 || v.evidence.length > 0, {
  message: "a verdict that settles a claim shows what it saw: observed, or evidence",
  path: ["evidence"]
});
function verdictProblems(claim, verdict) {
  const problems = [];
  const g = verdict.grader;
  if (verdict.claim !== claim.id) problems.push(`verdict is for ${verdict.claim}, not ${claim.id}`);
  if (g.kind === "agent" && g.id === claim.claimant.id) problems.push("the claimant grades its own claim");
  else if (g.kind === "agent" && inAnotherRole(claim.claimant, g) === false) problems.push(`the grader is an agent in the claimant's own role (${g.agentType})`);
  if (claim.delegation.some((h) => h.id === g.id && h.kind !== "client")) problems.push("the grader is in the chain the claimant acted for");
  if (Date.parse(verdict.at) < Date.parse(claim.madeAt)) problems.push("verdict is older than the claim");
  const check = claim.check;
  if (check.kind === "probe" && (g.kind !== "probe" || g.id !== check.probe)) problems.push(`a probe claim is graded by its probe ${check.probe}`);
  if (check.kind === "measure" && g.kind !== "probe" && g.kind !== "person") problems.push("a measure claim is graded by the owning app's measurement or a person");
  if (check.kind === "attest") {
    const a = check.attester;
    if (g.kind !== a.kind && !(g.kind === "person" && a.kind === "agent")) problems.push(`an attest claim is graded by a ${a.kind}`);
    else if (a.id !== void 0 && g.id !== a.id) problems.push(`an attest claim is graded by ${a.id}`);
  }
  return problems;
}
function parseClaimEventType(type) {
  const m = /^com\.admetos\.([a-z][a-z0-9-]*)\.claim\.(made|graded)$/.exec(type);
  return m ? { app: m[1], verb: m[2] } : null;
}
var MEMBER_NOUN = "member";
function personGraderProblems(app, id) {
  if (UserId.safeParse(id).success) return [];
  const u = parseUrn(id);
  if (u?.kind === MEMBER_NOUN && u.app === app) return [];
  return [`the person grader ${id} is neither an Admetos subject (usr_...) nor ${app}'s own member URN (urn:admetos:${app}:${MEMBER_NOUN}:<id>)`];
}
function personGradersInClaimEvent(raw) {
  const e = raw;
  const kind = typeof e?.type === "string" ? parseClaimEventType(e.type) : null;
  if (kind?.verb !== "graded") return [];
  const data = ClaimGradedData.safeParse(e.data);
  if (!data.success || data.data.verdict.grader.kind !== "person") return [];
  return personGraderProblems(kind.app, data.data.verdict.grader.id);
}
var ClaimMadeData = EventObjectData.extend({ claim: Claim });
var ClaimGradedData = EventObjectData.extend({ claim: Claim, verdict: Verdict });
function claimEventProblems(raw) {
  const env = EventEnvelope.safeParse(raw);
  if (!env.success) return ["not a valid event envelope"];
  const e = env.data;
  const kind = parseClaimEventType(e.type);
  if (!kind) return [`${e.type} is not a claim event`];
  const data = (kind.verb === "made" ? ClaimMadeData : ClaimGradedData).safeParse(e.data);
  if (!data.success) return [`data is not a claim.${kind.verb} payload: ${data.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`];
  const problems = [];
  const { claim } = data.data;
  if (e.subject !== claim.id) problems.push(`subject is ${e.subject ?? "missing"}, not the claim's URN ${claim.id}`);
  if (parseUrn(claim.id)?.app !== kind.app) problems.push(`the claim ${claim.id} is not ${kind.app}'s`);
  const card = data.data.object;
  if (card && card.is !== "claim") problems.push(`data.object is a ${card.is} card, not a claim`);
  if (kind.verb === "graded") {
    const { verdict } = data.data;
    problems.push(...verdictProblems(claim, verdict));
    if (card?.is === "claim" && card.outcome !== verdict.outcome) problems.push("the card's outcome is not the verdict's");
  }
  return problems;
}

// platform/packages/contracts/src/outcomes.ts
import { z as z20 } from "zod";
var IndeterminateCall = z20.object({
  status: z20.literal("indeterminate"),
  /** The federated tool name, `<app>_<tool>`. */
  tool: z20.string(),
  /** The effect the installed declaration gives the tool; never `read`. */
  effect: PolicyEffect.exclude(["read"]),
  /** The same hash a policy request carries, so the call can be matched to its decision and receipt. */
  argumentsHash: Sha256Ref,
  traceId: TraceId
});

// platform/packages/contracts/src/mandates.ts
import { z as z21 } from "zod";
var MANDATE_VERSION = 1;
var MANDATE_MAX_SECONDS = 30 * 86400;
var MANDATE_MAX_TOOLS = 20;
var MANDATE_MAX_CONSTRAINT_BYTES = 4e3;
var BudgetCount = z21.number().int().min(1).max(1e6);
var MandateBudget = z21.object({ calls: BudgetCount.optional(), records: BudgetCount.optional(), recipients: BudgetCount.optional(), credits: BudgetCount.optional() }).refine((b) => b.calls !== void 0 || b.records !== void 0 || b.recipients !== void 0 || b.credits !== void 0, "at least one limit");
var MandateUse = z21.object({
  calls: z21.number().int().min(0),
  records: z21.number().int().min(0),
  recipients: z21.number().int().min(0),
  credits: z21.number().int().min(0)
});
var MandateTools = z21.array(ToolName).min(1).max(MANDATE_MAX_TOOLS).refine((t) => new Set(t).size === t.length, "each tool once");
var MANDATE_STATUSES = ["granted", "revoked"];
var Mandate = z21.object({
  version: z21.literal(MANDATE_VERSION),
  id: MandateId,
  org: z21.string().min(1).max(200),
  /** One agent, and the version it was granted to (ADR 0031 decision 9): Govern's provider and model, as `provider/model`. */
  grantee: z21.object({ agent: AgentId, version: z21.string().min(1).max(200) }),
  app: Slug,
  tools: MandateTools,
  /** A Cedar condition over `action` (its facts, effect, cardinality); empty means none. Checked by Govern. */
  constraints: z21.string().max(MANDATE_MAX_CONSTRAINT_BYTES),
  budget: MandateBudget,
  purpose: z21.string().min(1).max(200),
  grantedAt: z21.string().datetime(),
  /** At most `MANDATE_MAX_SECONDS` after the grant. */
  expiresAt: z21.string().datetime(),
  /** Who granted it: a person's user id. */
  grantedBy: z21.string().min(1).max(200),
  status: z21.enum(MANDATE_STATUSES),
  revokedAt: z21.string().datetime().optional()
}).refine((m) => Date.parse(m.expiresAt) > Date.parse(m.grantedAt), "expires after it is granted").refine((m) => Date.parse(m.expiresAt) - Date.parse(m.grantedAt) <= MANDATE_MAX_SECONDS * 1e3, "lasts at most 30 days").refine((m) => m.status === "revoked" === (m.revokedAt !== void 0), "revokedAt with revoked, and only with it");
var MandateGrant = z21.object({
  grantee: z21.object({ agent: AgentId }),
  app: Slug,
  tools: MandateTools,
  constraints: z21.string().max(MANDATE_MAX_CONSTRAINT_BYTES).default(""),
  budget: MandateBudget.refine((b) => b.credits === void 0, "credits are not metered yet"),
  purpose: z21.string().min(1).max(200),
  expiresAt: z21.string().datetime()
});
var MANDATE_REVOKE_REASONS = ["revoked", "version_changed"];
var MandateEventData = z21.object({
  mandateId: MandateId,
  agentId: AgentId,
  app: Slug,
  tools: MandateTools,
  budget: MandateBudget,
  used: MandateUse,
  expiresAt: z21.string().datetime(),
  /** On `revoked` only. */
  reason: z21.enum(MANDATE_REVOKE_REASONS).optional(),
  /** On `exhausted` only: the limits it reached. */
  limits: z21.array(z21.enum(["calls", "records", "recipients", "credits"])).min(1).optional(),
  workspaceId: z21.string().min(1).max(200).optional(),
  object: z21.unknown().optional(),
  links: z21.unknown().optional()
}).strict();

// platform/packages/contracts/src/federation.ts
import { z as z22 } from "zod";
var AGENT_HOLD_TYPES = {
  held: "com.admetos.events.agent.held",
  released: "com.admetos.events.agent.released"
};
var AgentHoldKind = z22.enum(["pause", "stop"]);
var AGENT_HOLD_REASONS = ["owner", "admin", "budget", "policy", "incident", "source_unverified"];
var AgentHoldReason = z22.enum(AGENT_HOLD_REASONS);
var AgentHold = z22.object({
  urn: ObjectUrn,
  kind: AgentHoldKind,
  reason: AgentHoldReason,
  /** Who put it on: an Admetos subject (`usr_…`), or `events` for a rule. */
  by: z22.string().min(1).max(128),
  at: z22.string().datetime({ offset: true }),
  seq: z22.number().int().positive()
}).strict();
var AgentHeldData = z22.object({ hold: AgentHold }).strict();
var AgentReleasedData = z22.object({ urn: ObjectUrn, by: z22.string().min(1).max(128), at: z22.string().datetime({ offset: true }), seq: z22.number().int().positive() }).strict();
async function agentHoldNoticeId(org, urn, seq) {
  const bytes = new TextEncoder().encode(`agent-hold|${org}|${urn}|${seq}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return `hold_${[...digest.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
var GOVERNANCE_LEVELS = ["observed", "honoured", "governed"];
var RegistryRecordView = z22.object({
  urn: ObjectUrn,
  app: z22.string(),
  title: z22.string(),
  platform: z22.string(),
  sourceStatus: z22.enum(["active", "paused", "stopped"]),
  status: z22.enum(["active", "paused", "stopped"]),
  health: z22.enum(["ok", "degraded", "failing", "unknown"]),
  lastActiveAt: z22.string().nullable(),
  governance: z22.enum(GOVERNANCE_LEVELS),
  hold: AgentHold.nullable(),
  /** A hold the source has not yet answered by republishing a card at least as restrictive. */
  holdPending: z22.boolean(),
  time: z22.string()
});
var RegistryEntry = z22.object({
  id: ObjectUrn,
  title: z22.string(),
  status: z22.enum(["active", "paused", "stopped"]),
  health: z22.enum(["ok", "degraded", "failing", "unknown"]),
  lastActiveAt: z22.string().nullable(),
  /** The best reach Admetos has on any record of the group: a hold on that record stops the agent. */
  governance: z22.enum(GOVERNANCE_LEVELS),
  owner: Ref.nullable(),
  /** This month's spend, per currency, summed over the group's live records. */
  spend: z22.array(z22.object({ currency: z22.string(), micros: z22.number().int().nonnegative() })),
  period: z22.string(),
  records: z22.array(RegistryRecordView),
  /** URNs a record links to with `same_as` that published no card: identities named but not seen. */
  unresolved: z22.array(ObjectUrn)
});
var AgentHoldRequest = z22.object({ urn: ObjectUrn, kind: AgentHoldKind, reason: AgentHoldReason }).strict();

// platform/packages/contracts/src/residents.ts
import { z as z23 } from "zod";
var ResidentId = z23.string().regex(/^res_[0-9a-z]{26}$/);
var ResidentOwner = z23.discriminatedUnion("kind", [
  z23.object({ kind: z23.literal("person"), sub: z23.string().min(1).max(128) }).strict(),
  z23.object({ kind: z23.literal("org") }).strict()
]);
var ModelRoute = z23.object({
  via: z23.enum(["admetos", "byok"]),
  /** `<provider>/<model>`, as AI Gateway's unified API names it. */
  model: z23.string().regex(/^[a-z0-9][a-z0-9-]{0,31}\/[A-Za-z0-9._:-]{1,96}$/),
  /** For `byok`: the connection or key alias to use. Required with `byok`, refused with `admetos`. */
  credential: z23.string().regex(/^[A-Za-z0-9_.-]{1,64}$/).optional()
}).strict().refine((m) => m.via === "byok" === (m.credential !== void 0), "byok names a credential; admetos does not");
var Wake = z23.discriminatedUnion("kind", [
  z23.object({ kind: z23.literal("event"), type: TypeFilter, subject: ObjectUrn.optional() }).strict(),
  z23.object({ kind: z23.literal("schedule"), cron: z23.string().min(9).max(120) }).strict(),
  z23.object({ kind: z23.literal("mention"), thread: ObjectUrn.optional() }).strict(),
  z23.object({ kind: z23.literal("quiet"), type: TypeFilter, subject: ObjectUrn.optional(), afterSeconds: z23.number().int().min(60).max(30 * 24 * 3600) }).strict()
]);
var MAX_WAKES = 16;
var ResidentBudget = z23.object({
  turnsPerDay: z23.number().int().min(1),
  microsPerDay: z23.number().int().min(0),
  stepsPerTurn: z23.number().int().min(1),
  toolCallsPerTurn: z23.number().int().min(0)
}).strict();
var DEFAULT_BUDGET = { turnsPerDay: 100, microsPerDay: 5e6, stepsPerTurn: 8, toolCallsPerTurn: 6 };
var AUTONOMY = ["propose", "act_with_approval", "act"];
var Autonomy = z23.enum(AUTONOMY);
var ResidentSpec = z23.object({
  name: z23.string().trim().min(1).max(80),
  /** What it is for, in a sentence or a page. Its system prompt. */
  instructions: z23.string().min(1).max(16384),
  owner: ResidentOwner,
  model: ModelRoute,
  wakes: z23.array(Wake).max(MAX_WAKES),
  budget: ResidentBudget.default(DEFAULT_BUDGET),
  autonomy: Autonomy.default("propose"),
  /** Gateway tools it may list, `<app>_<tool>` or `<app>_*`. Narrows what the gateway offers; never widens it. */
  tools: z23.array(z23.string().regex(/^[a-z][a-z0-9-]*_([a-z0-9_]+|\*)$/)).max(64).default([])
}).strict();
var TURN_OUTCOMES = ["completed", "failed", "fenced", "resting", "indeterminate"];
var TurnEventData = z23.object({
  resident: ResidentId,
  turn: z23.string().regex(/^trn_[0-9a-z]{26}$/),
  wake: z23.enum(["event", "schedule", "mention", "quiet", "summons"]),
  outcome: z23.enum(TURN_OUTCOMES),
  steps: z23.number().int().nonnegative(),
  toolCalls: z23.number().int().nonnegative(),
  micros: z23.number().int().nonnegative()
}).strict();

// platform/packages/contracts/src/scorecards.ts
import { z as z24 } from "zod";
var SCORECARD_VERSION = 1;
var SCORE_SUBJECT_KINDS = ["agent", "policy", "routing", "prompt", "skill", "loop"];
var ScoreSubjectKind = z24.enum(SCORE_SUBJECT_KINDS);
var AppIdentifier2 = z24.string().regex(/^[A-Za-z0-9._~:/-]{1,200}$/);
var isoTime3 = z24.string().datetime({ offset: true });
var ScoreSubject = z24.object({
  kind: ScoreSubjectKind,
  ref: AppIdentifier2,
  version: AppIdentifier2,
  capability: AppIdentifier2.optional()
});
var Count = z24.number().int().min(0);
var OutcomeCounts = z24.object({ met: Count, missed: Count, refuted: Count, unevaluable: Count });
var Score = z24.object({
  graded: Count,
  trials: Count,
  rate: z24.number().min(0).max(1).nullable(),
  lower: z24.number().min(0).max(1).nullable(),
  upper: z24.number().min(0).max(1).nullable()
});
var Scorecard = z24.object({
  version: z24.literal(SCORECARD_VERSION),
  subject: ScoreSubject,
  /** The verdicts counted: those given in [from, to). */
  window: z24.object({ from: isoTime3, to: isoTime3 }),
  counts: OutcomeCounts,
  /** Claims made in the window and not yet graded. Not part of the score. */
  open: Count,
  score: Score
}).refine((s) => Date.parse(s.window.from) < Date.parse(s.window.to), { message: "the window ends after it starts", path: ["window"] });

// platform/packages/contracts/src/proposals.ts
import { z as z25 } from "zod";
var PROPOSAL_VERSION = 1;
var PROPOSAL_NOUN = "proposal";
var CHANGE_TARGET_KINDS = ["policy", "routing", "prompt", "skill", "loop"];
var ChangeTargetKind = z25.enum(CHANGE_TARGET_KINDS);
var ProposalUrn = ObjectUrn.refine((u) => parseUrn(u)?.kind === PROPOSAL_NOUN, "a proposal's URN is urn:admetos:<app>:proposal:<id>");
var isoTime4 = z25.string().datetime({ offset: true });
var Line = z25.string().min(1).max(200);
var ChangeTarget = z25.object({ kind: ChangeTargetKind, ref: ObjectUrn, from: Sha256Ref.nullable() });
var Proposer = z25.object({ kind: z25.enum(["system", "agent", "person"]), id: z25.string().min(1).max(200) });
var ProposalReason = z25.discriminatedUnion("kind", [
  z25.object({ kind: z25.literal("regression"), baseline: Scorecard, current: Scorecard }),
  z25.object({ kind: z25.literal("requested"), note: Line.optional() }),
  z25.object({ kind: z25.literal("rollback"), restores: Sha256Ref })
]);
var DECISION_TRANSITIONS = POLICY_DECISIONS.flatMap((a) => POLICY_DECISIONS.filter((b) => b !== a).map((b) => `${a}>${b}`));
var Count2 = z25.number().int().min(0);
var ReplayReport = z25.object({
  version: z25.literal(PROPOSAL_VERSION),
  /** The candidate's content hash and the current version's (null when it creates the thing). */
  candidate: Sha256Ref,
  current: Sha256Ref.nullable(),
  /** The recorded decisions sampled: made in [from, to), at most `limit`, newest first. */
  window: z25.object({ from: isoTime4, to: isoTime4 }),
  sampled: Count2,
  /** Decisions that could not be replayed (ADR 0041: recorded before bases, or a text missing). */
  unreplayable: Count2,
  unchanged: Count2,
  changed: Count2,
  stricter: Count2,
  looser: Count2,
  transitions: z25.record(z25.string().regex(/^(allow|deny|require_approval)>(allow|deny|require_approval)$/), Count2).default({}),
  graded: z25.object({ stricterOnRefuted: Count2, stricterOnMissed: Count2, stricterOnMet: Count2, looserOnRefuted: Count2, looserOnMet: Count2 }),
  examples: z25.array(z25.string().min(1).max(100)).max(20).default([]),
  at: isoTime4
}).refine((r) => r.unreplayable + r.unchanged + r.changed === r.sampled, { message: "unreplayable, unchanged and changed add up to sampled", path: ["sampled"] }).refine((r) => r.stricter + r.looser === r.changed, { message: "stricter and looser add up to changed", path: ["changed"] });
var PROPOSAL_STATES = ["offered", "accepted", "dismissed", "superseded", "expired", "rolled_back"];
var ProposalState = z25.enum(PROPOSAL_STATES);
var PROPOSAL_MAX_DAYS = 14;
var Decider = z25.object({ kind: z25.enum(["person", "agent"]), id: z25.string().min(1).max(200), mandate: MandateId.optional() }).refine((d) => d.kind === "person" || d.mandate !== void 0, { message: "an agent decides a proposal only under a mandate", path: ["mandate"] });
var ChangeProposal = z25.object({
  version: z25.literal(PROPOSAL_VERSION),
  id: ProposalUrn,
  target: ChangeTarget,
  /** The content hash of the candidate version. */
  to: Sha256Ref,
  /** What changes, computed from the two versions by the owning product, never written by the proposer. */
  summary: z25.array(Line).min(1).max(10),
  reason: ProposalReason,
  proposer: Proposer,
  /** Every offered proposal was replayed first (ADR 0048 decision 3). */
  replay: ReplayReport,
  state: ProposalState,
  createdAt: isoTime4,
  expiresAt: isoTime4,
  decidedAt: isoTime4.optional(),
  decidedBy: Decider.optional(),
  evidence: z25.array(Ref).max(MAX_LINKS).default([])
}).refine((p) => p.target.from !== p.to, { message: "a proposal changes something", path: ["to"] }).refine((p) => p.replay.candidate === p.to && p.replay.current === p.target.from, { message: "the replay is of this candidate against this target's version", path: ["replay"] }).refine((p) => p.reason.kind !== "rollback" || p.reason.restores === p.to, { message: "a rollback restores exactly the version it names", path: ["reason"] }).refine((p) => (p.state === "offered" || p.state === "expired" || p.state === "superseded") === (p.decidedBy === void 0), { message: "decidedBy exactly when a person or a mandate decided it", path: ["decidedBy"] }).refine((p) => p.decidedBy === void 0 === (p.decidedAt === void 0), { message: "decidedAt with decidedBy", path: ["decidedAt"] }).refine(
  (p) => {
    const life = Date.parse(p.expiresAt) - Date.parse(p.createdAt);
    return life > 0 && life <= PROPOSAL_MAX_DAYS * 864e5;
  },
  { message: `expires after it is made, and at most ${PROPOSAL_MAX_DAYS} days after`, path: ["expiresAt"] }
);
function onlyStricter(r) {
  return r.looser === 0 && r.unreplayable === 0;
}
function acceptanceProblems(p, decider, at) {
  const problems = [];
  if (p.state !== "offered") problems.push(`the proposal is ${p.state}`);
  if (Date.parse(at) >= Date.parse(p.expiresAt)) problems.push("the proposal has expired");
  if (p.proposer.kind !== "person" && p.proposer.id === decider.id) problems.push("a proposer never accepts its own proposal");
  if (decider.kind === "agent") {
    if (!decider.mandate) problems.push("an agent accepts only under a mandate");
    if (!onlyStricter(p.replay)) problems.push("only a person accepts a change that loosens anything or could not be replayed in full");
  }
  return problems;
}
var ChangeVersion = z25.object({
  version: z25.literal(PROPOSAL_VERSION),
  target: z25.object({ kind: ChangeTargetKind, ref: ObjectUrn }),
  seq: z25.number().int().min(1),
  hash: Sha256Ref,
  parent: Sha256Ref.nullable(),
  /** The proposal that made it, when one did. */
  proposal: ProposalUrn.optional(),
  restores: Sha256Ref.optional(),
  by: Decider,
  at: isoTime4
});
function parseProposalEventType(type) {
  const m = /^com\.admetos\.([a-z][a-z0-9-]*)\.proposal\.(offered|accepted|dismissed|expired|rolled_back)$/.exec(type);
  return m ? { app: m[1], verb: m[2] } : null;
}
var VERB_STATE = { offered: "offered", accepted: "accepted", dismissed: "dismissed", expired: "expired", rolled_back: "rolled_back" };
var ProposalEventData = EventObjectData.extend({ proposal: ChangeProposal, version: ChangeVersion.optional() });
function proposalEventProblems(raw) {
  const env = EventEnvelope.safeParse(raw);
  if (!env.success) return ["not a valid event envelope"];
  const e = env.data;
  const kind = parseProposalEventType(e.type);
  if (!kind) return [`${e.type} is not a proposal event`];
  const data = ProposalEventData.safeParse(e.data);
  if (!data.success) return [`data is not a proposal payload: ${data.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`];
  const { proposal, version, object } = data.data;
  const problems = [];
  if (e.subject !== proposal.id) problems.push(`subject is ${e.subject ?? "missing"}, not the proposal's URN ${proposal.id}`);
  if (parseUrn(proposal.id)?.app !== kind.app) problems.push(`the proposal ${proposal.id} is not ${kind.app}'s`);
  if (proposal.state !== VERB_STATE[kind.verb]) problems.push(`a proposal.${kind.verb} carries a proposal in state ${proposal.state}`);
  if (object && object.is !== "work") problems.push(`data.object is a ${object.is} card, not work`);
  if (kind.verb === "accepted") {
    if (!version) problems.push("proposal.accepted carries the version it made");
    else if (version.hash !== proposal.to || version.parent !== proposal.target.from || version.proposal !== proposal.id) problems.push("the version is not the one this proposal makes");
    if (proposal.decidedBy) problems.push(...acceptanceProblems({ ...proposal, state: "offered" }, proposal.decidedBy, proposal.decidedAt));
  }
  if (kind.verb === "offered" && proposal.proposer.kind === "agent" && proposal.reason.kind === "regression") problems.push("a regression is proposed by the product that measured it (system), not by an agent");
  return problems;
}

// platform/packages/contracts/src/corrections.ts
import { z as z26 } from "zod";
var CORRECTION_KINDS = ["override", "revert", "reject"];
var CorrectionKind = z26.enum(CORRECTION_KINDS);
var CORRECTION_WINDOW_DAYS = 30;
var CORRECTION_ID_PREFIX = "correction";
var isoTime5 = z26.string().datetime({ offset: true });
var DAY = 864e5;
var Correction = z26.object({
  kind: CorrectionKind,
  /** The agent's record that was corrected: a decision, a task, a plan decision. Always the publishing app's own. */
  work: ObjectUrn,
  /** The agent that did the work, by its Admetos id, and the version that did it when the app knows it. */
  agent: AgentId,
  agentVersion: z26.string().regex(/^[A-Za-z0-9._~-]{1,128}$/).optional(),
  /** The tool the work went through, when it went through one of the app's declared tools. */
  capability: ClaimCapability.optional(),
  receiptId: z26.string().min(1).max(100).optional(),
  traceId: TraceId.optional(),
  /** When the agent did the work, and when the person corrected it (the first time: see `correctionClaimId`). */
  workAt: isoTime5,
  at: isoTime5,
  /** The person (`personGrader`, ADR 0061): their Admetos subject when the app holds a link to one, else the app's own member URN for them. Never a name or an address. */
  by: z26.string().min(1).max(200),
  /** The record that holds the correction, when there is one (the override, the restoring change). */
  evidence: Ref.optional()
});
function isCorrectionClaim(claimUrn) {
  const c = parseUrn(claimUrn);
  return c?.kind === "claim" && new RegExp(`^${CORRECTION_ID_PREFIX}\\.(${CORRECTION_KINDS.join("|")})\\.`).test(c.id);
}
function correctionEventProblems(verb, claim, verdict) {
  const problems = [];
  if (verb === "made") problems.push("a correction is published graded, never made");
  if (claim.check.kind !== "attest" || claim.check.attester.kind !== "person") problems.push("a correction's claim is attested by a person");
  if (claim.delegation.length) problems.push("a correction's claim names no delegation");
  if (Date.parse(claim.dueAt) - Date.parse(claim.madeAt) !== CORRECTION_WINDOW_DAYS * DAY) problems.push(`a correction's claim is due ${CORRECTION_WINDOW_DAYS} days after the work`);
  if (verdict && verdict.outcome !== "refuted") problems.push("a correction refutes");
  if (verdict && verdict.grader.kind !== "person") problems.push("a person corrects");
  return problems;
}
function correctionsInClaimEvent(raw) {
  const e = raw;
  const kind = typeof e?.type === "string" ? parseClaimEventType(e.type) : null;
  if (!kind) return [];
  const data = (kind.verb === "made" ? ClaimMadeData : ClaimGradedData).safeParse(e.data);
  if (!data.success || !isCorrectionClaim(data.data.claim.id)) return [];
  return correctionEventProblems(kind.verb, data.data.claim, kind.verb === "graded" ? data.data.verdict : void 0);
}

// platform/packages/contracts/src/drive.ts
import { z as z27 } from "zod";
var DRIVE_APP = "drive";
var DRIVE_AUDIENCE = `urn:admetos:app:${DRIVE_APP}`;
var DriveFileId = z27.string().regex(/^fil_[A-Za-z0-9]{16,40}$/);
var DriveFolderId = z27.string().regex(/^fld_[A-Za-z0-9]{16,40}$/);
var DriveVersionId = z27.string().regex(/^ver_[A-Za-z0-9]{16,40}$/);
var DriveUploadId = z27.string().regex(/^upl_[A-Za-z0-9]{16,40}$/);
var DriveShareId = z27.string().regex(/^shr_[A-Za-z0-9]{16,40}$/);
var DriveLinkToken = z27.string().regex(/^dlk_[A-Za-z0-9]{32,64}$/);
var DriveUploadToken = z27.string().regex(/^dut_[A-Za-z0-9]{32,64}$/);
var PrincipalId2 = z27.string().min(1).max(200);
var DRIVE_PART_BYTES = 8 * 1024 * 1024;
var DRIVE_MAX_FILE_BYTES = 5 * 1024 ** 3;
var DRIVE_UPLOAD_TTL_SECONDS = 24 * 3600;
var DRIVE_INLINE_BYTES = 1024 * 1024;
var DRIVE_INDEX_TEXT_BYTES = 32 * 1024;
var DRIVE_DEFAULT_QUOTA = { personal: 10 * 1024 ** 3, team: 100 * 1024 ** 3 };
var DRIVE_FREE_BYTES = 1024 ** 3;
var DRIVE_SPACES = ["workspace", "private", "app"];
var DriveSpaceKind = z27.enum(DRIVE_SPACES);
var DriveSpace = z27.discriminatedUnion("kind", [
  z27.object({ kind: z27.literal("workspace") }),
  z27.object({ kind: z27.literal("private"), userId: PrincipalId2 }),
  z27.object({ kind: z27.literal("app"), appId: z27.string().regex(/^[a-z][a-z0-9-]{1,39}$/) })
]);
var DriveName = z27.string().min(1).max(255).refine((n) => !/[/\\\u0000-\u001f\u007f]/.test(n) && n !== "." && n !== "..", "a name without slashes or control characters");
var DRIVE_SCAN_STATES = ["pending", "clean", "blocked"];
var DriveFile = z27.object({
  id: DriveFileId,
  urn: z27.string(),
  orgId: PrincipalId2,
  space: DriveSpace,
  folderId: DriveFolderId.nullable(),
  name: DriveName,
  /** The type Drive found in the bytes; the declared one when the bytes say nothing. */
  mediaType: z27.string().max(100),
  bytes: z27.number().int().nonnegative(),
  sha256: z27.string().regex(/^[0-9a-f]{64}$/),
  version: z27.number().int().min(1),
  versionId: DriveVersionId,
  scan: z27.enum(DRIVE_SCAN_STATES),
  trashedAt: z27.string().datetime().nullable(),
  createdBy: z27.object({ type: z27.enum(["user", "agent", "app"]), id: PrincipalId2 }),
  createdAt: z27.string().datetime(),
  updatedAt: z27.string().datetime(),
  /** A short text preview, for text files only. */
  excerpt: z27.string().max(500).nullable()
});
var DriveFolder = z27.object({
  id: DriveFolderId,
  urn: z27.string(),
  orgId: PrincipalId2,
  space: DriveSpace,
  parentId: DriveFolderId.nullable(),
  name: DriveName,
  trashedAt: z27.string().datetime().nullable(),
  createdAt: z27.string().datetime()
});
var DRIVE_ROLES = ["viewer", "editor"];
var DriveRole = z27.enum(DRIVE_ROLES);
var DriveGrantee = z27.discriminatedUnion("kind", [
  z27.object({ kind: z27.literal("person"), userId: PrincipalId2 }),
  z27.object({ kind: z27.literal("agent"), agentId: AgentId }),
  z27.object({ kind: z27.literal("workspace"), orgId: PrincipalId2 }),
  z27.object({ kind: z27.literal("link") })
]);
var DriveShare = z27.object({
  id: DriveShareId,
  target: z27.object({ kind: z27.enum(["file", "folder"]), id: z27.string() }),
  grantee: DriveGrantee,
  role: DriveRole,
  expiresAt: z27.string().datetime().nullable(),
  createdAt: z27.string().datetime()
});
var DRIVE_EVENT_TYPES = {
  fileCreated: "com.admetos.drive.file.created",
  fileVersioned: "com.admetos.drive.file.versioned",
  fileMoved: "com.admetos.drive.file.moved",
  fileTrashed: "com.admetos.drive.file.trashed",
  fileRestored: "com.admetos.drive.file.restored",
  fileDeleted: "com.admetos.drive.file.deleted",
  fileBlocked: "com.admetos.drive.file.blocked",
  fileShared: "com.admetos.drive.file.shared",
  fileUnshared: "com.admetos.drive.file.unshared",
  folderCreated: "com.admetos.drive.folder.created"
};
var Actor2 = z27.object({ type: z27.enum(["user", "agent", "app"]), id: PrincipalId2 }).strict();
var FileBase = { org: PrincipalId2, fileId: DriveFileId, space: DriveSpaceKind, by: Actor2 };
var DRIVE_EVENT_DATA = {
  [DRIVE_EVENT_TYPES.fileCreated]: z27.object({ ...FileBase, versionId: DriveVersionId, version: z27.number().int().min(1) }).strict(),
  [DRIVE_EVENT_TYPES.fileVersioned]: z27.object({ ...FileBase, versionId: DriveVersionId, version: z27.number().int().min(1) }).strict(),
  [DRIVE_EVENT_TYPES.fileMoved]: z27.object({ ...FileBase, folderId: DriveFolderId.nullable() }).strict(),
  [DRIVE_EVENT_TYPES.fileTrashed]: z27.object(FileBase).strict(),
  [DRIVE_EVENT_TYPES.fileRestored]: z27.object(FileBase).strict(),
  [DRIVE_EVENT_TYPES.fileDeleted]: z27.object({ ...FileBase, reason: z27.enum(["purged", "trash_expired", "organization_deleted"]) }).strict(),
  [DRIVE_EVENT_TYPES.fileBlocked]: z27.object({ ...FileBase, versionId: DriveVersionId }).strict(),
  [DRIVE_EVENT_TYPES.fileShared]: z27.object({ ...FileBase, shareId: DriveShareId, grantee: z27.enum(["person", "agent", "workspace", "link"]), role: DriveRole }).strict(),
  [DRIVE_EVENT_TYPES.fileUnshared]: z27.object({ ...FileBase, shareId: DriveShareId }).strict(),
  [DRIVE_EVENT_TYPES.folderCreated]: z27.object({ org: PrincipalId2, folderId: DriveFolderId, space: DriveSpaceKind, by: Actor2 }).strict()
};

// platform/packages/contracts/src/cloud.ts
var CLOUDFLARE_LIMITS = {
  verifiedOn: "2026-12-08",
  workers: { cpuMsMax: 3e5, cpuMsDefault: 3e4, memoryBytes: 128 * 1024 ** 2, subrequests: 1e4, scriptBytes: 64 * 1024 ** 2, envVars: 128, envVarBytes: 5 * 1024, workersPerAccount: 500, cronTriggers: 1e3, openConnections: 6 },
  /** The request body a zone accepts: 100 MB on Free and Pro, 200 MB on Business, up to 5 GB on Enterprise. */
  requestBodyBytes: { free: 1e8, pro: 1e8, business: 2e8 },
  r2: { objectBytes: 5 * 1024 ** 4, singleUploadBytes: 5 * 1024 ** 3, partMinBytes: 5 * 1024 ** 2, partMaxBytes: 5 * 1024 ** 3, parts: 1e4, keyBytes: 1024, metadataBytes: 8192, writesPerKeyPerSecond: 1, incompleteMultipartDays: 7, bucketsIncluded: 1e5 },
  d1: { databaseBytes: 10 * 1024 ** 3, databasesIncluded: 1e5, databasesMax: 1e6, accountBytes: 1024 ** 4, queriesPerInvocation: 1e3, rowBytes: 2 * 1024 ** 2, statementBytes: 100 * 1024, boundParameters: 100, queryMs: 3e4, timeTravelDays: 30 },
  queues: { messageBytes: 128 * 1024, batch: 100, messagesPerSecond: 5e3, retentionDays: 14, backlogBytes: 25 * 1024 ** 3, consumers: 250 },
  kv: { writesPerKeyPerSecond: 1, keyBytes: 512 },
  durableObjects: { storageBytesPerObject: 10 * 1024 ** 3, classes: 500 },
  vectorize: { dimensions: 1536, namespacesPerIndex: 5e4, vectorsPerIndex: 2e7, topKWithMetadata: 50 },
  workflows: { stepResultBytes: 1024 ** 2, steps: 1e4, concurrentInstances: 5e4 }
};

// platform/packages/contracts/src/delivery.ts
import { z as z28 } from "zod";
function publishVerdict(status, body) {
  if (status === null) return "retry";
  if (status >= 200 && status < 300) return "published";
  const code = body && typeof body === "object" ? body.code : void 0;
  if (status === 429) return code === "unlinked_budget" ? "dead" : "retry";
  if (status === 401 || status === 408 || status === 409 || status === 425 || status >= 500) return "retry";
  return "dead";
}
var DEFAULT_DELIVERY_POLICY = Object.freeze({
  maxAttempts: 8,
  baseDelayMs: 3e4,
  maxDelayMs: 60 * 6e4,
  leaseMs: 11 * 6e4,
  callTimeoutMs: 1e4
});
function retryDelayMs(attempts, policy = DEFAULT_DELIVERY_POLICY) {
  const n = Math.max(1, Math.floor(attempts));
  return Math.min(policy.baseDelayMs * 2 ** (n - 1), policy.maxDelayMs);
}
function newDelivery(now2) {
  return { status: "pending", attempts: 0, nextAttemptAt: now2 };
}
function isDue(row, now2) {
  return row.status === "pending" && row.nextAttemptAt <= now2;
}
function claimDelivery(row, now2, claimId, policy = DEFAULT_DELIVERY_POLICY) {
  if (!isDue(row, now2)) return null;
  return { ...row, claimId, nextAttemptAt: now2 + policy.leaseMs };
}
function settleDelivery(row, claimId, verdict, now2, error, policy = DEFAULT_DELIVERY_POLICY) {
  if (row.status !== "pending" || row.claimId !== claimId) return null;
  const attempts = row.attempts + 1;
  const base = { ...row, attempts, claimId: void 0 };
  if (verdict === "published") return { ...base, status: "sent", sentAt: now2, lastError: void 0 };
  const lastError = (error ?? verdict).slice(0, 500);
  if (verdict === "dead" || attempts >= policy.maxAttempts) return { ...base, status: "dead", deadAt: now2, lastError };
  return { ...base, status: "pending", nextAttemptAt: now2 + retryDelayMs(attempts, policy), lastError };
}
function redriveDelivery(row, now2) {
  if (row.status !== "dead") return null;
  return { ...row, status: "pending", attempts: 0, nextAttemptAt: now2, claimId: void 0, deadAt: void 0, redrivenAt: now2 };
}
var DeadLetter = z28.object({
  eventId: z28.string().min(1),
  type: z28.string().min(1),
  subject: z28.string().optional(),
  orgid: z28.string().min(1),
  attempts: z28.number().int().min(1),
  error: z28.string(),
  failedAt: z28.number().int(),
  redrivenAt: z28.number().int().optional()
});

// platform/packages/contracts/src/setup.ts
import { z as z29 } from "zod";
var AI_CLIENTS = ["claude", "codex", "grok"];
var AGENT_COLORS = ["iris", "lagoon", "ember", "dawn", "citrus", "mint", "orchid", "glacier", "moss", "indigo", "rose", "tide"];
var AgentColor = z29.enum(AGENT_COLORS);
var ORB_COUNT = AGENT_COLORS.length;
var AgentColorInput = z29.object({ color: AgentColor.nullable() }).strict();
var AgentColorState = z29.object({ agentId: z29.string(), color: AgentColor.nullable(), version: z29.number().int().min(0) });
var SETUP_NAME_MAX = 60;
var SETUP_AGENT_NAME_MAX = 40;
var SETUP_INVITES_MAX = 20;
var SETUP_PRODUCTS_MAX = 20;
var SetupIntentKey = z29.string().regex(/^[A-Za-z0-9_.:-]{8,128}$/);
var name = (max) => z29.string().transform((s) => s.trim()).pipe(z29.string().min(1).max(max));
var WorkspaceSetupInput = z29.object({
  workspaceName: name(SETUP_NAME_MAX),
  products: z29.array(z29.string().regex(/^[a-z][a-z0-9-]{1,39}$/)).max(SETUP_PRODUCTS_MAX),
  agent: z29.object({ name: name(SETUP_AGENT_NAME_MAX), orb: z29.number().int().min(0).max(ORB_COUNT - 1) }).strict().nullable(),
  client: z29.enum(AI_CLIENTS).nullable(),
  invites: z29.array(z29.string().trim().toLowerCase().pipe(z29.email().max(254))).max(SETUP_INVITES_MAX)
}).strict();
var WorkspaceSetup = z29.object({
  /** The workspace finished setup, or was in use before setup existed (an app installed or an agent made). */
  done: z29.boolean(),
  workspaceName: z29.string(),
  /** App ids installed and active in the workspace. */
  products: z29.array(z29.string()),
  agent: z29.object({ id: z29.string(), name: z29.string(), orb: z29.number().int() }).nullable(),
  client: z29.enum(AI_CLIENTS).nullable(),
  /** Pending invitations. */
  invited: z29.number().int().min(0),
  /** The workspace's one MCP address (ADR 0012). */
  mcpUrl: z29.string()
});

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/buffer_utils.js
var encoder = new TextEncoder();
var decoder = new TextDecoder();
var strictDecoder = new TextDecoder("utf-8", { fatal: true });
var UINT32_RANGE = 2 ** 32;
function concat(...buffers) {
  const size = buffers.reduce((acc, { length }) => acc + length, 0), buf = new Uint8Array(size);
  let i = 0;
  for (const buffer of buffers)
    buf.set(buffer, i), i += buffer.length;
  return buf;
}
var NON_ASCII = /[^\x00-\x7f]/;
function encode(string) {
  if (typeof string == "string" && string.length >= 128) {
    if (NON_ASCII.test(string))
      throw new TypeError("non-ASCII string encountered in encode()");
    return encoder.encode(string);
  }
  const bytes = new Uint8Array(string.length);
  for (let i = 0; i < string.length; i++) {
    const code = string.charCodeAt(i);
    if (code > 127)
      throw new TypeError("non-ASCII string encountered in encode()");
    bytes[i] = code;
  }
  return bytes;
}
function encodeBase64(input, url = false) {
  if (Uint8Array.prototype.toBase64)
    return input.toBase64({ alphabet: url ? "base64url" : "base64", omitPadding: url });
  const CHUNK_SIZE = 32768, arr = [];
  for (let i = 0; i < input.length; i += CHUNK_SIZE)
    arr.push(String.fromCharCode.apply(null, input.subarray(i, i + CHUNK_SIZE)));
  const encoded = btoa(arr.join(""));
  return url ? encoded.replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_") : encoded;
}
function decodeBase64(encoded, url = false) {
  if (Uint8Array.fromBase64)
    return Uint8Array.fromBase64(encoded, { alphabet: url ? "base64url" : "base64" });
  if (url) {
    if (encoded.includes("+") || encoded.includes("/"))
      throw new TypeError("Invalid base64url");
    encoded = encoded.replace(/-/g, "+").replace(/_/g, "/");
  }
  const binary = atob(encoded), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++)
    bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/util/errors.js
var JOSEError = class extends Error {
  static code = "ERR_JOSE_GENERIC";
  code = "ERR_JOSE_GENERIC";
  constructor(message3, options) {
    super(message3, options), this.name = this.constructor.name, Error.captureStackTrace?.(this, this.constructor);
  }
};
var JOSENotSupported = class extends JOSEError {
  static code = "ERR_JOSE_NOT_SUPPORTED";
  code = "ERR_JOSE_NOT_SUPPORTED";
};
var JWSInvalid = class extends JOSEError {
  static code = "ERR_JWS_INVALID";
  code = "ERR_JWS_INVALID";
};
var JWTInvalid = class extends JOSEError {
  static code = "ERR_JWT_INVALID";
  code = "ERR_JWT_INVALID";
};
var JWKSInvalid = class extends JOSEError {
  static code = "ERR_JWKS_INVALID";
  code = "ERR_JWKS_INVALID";
};
var JWKSNoMatchingKey = class extends JOSEError {
  static code = "ERR_JWKS_NO_MATCHING_KEY";
  code = "ERR_JWKS_NO_MATCHING_KEY";
  constructor(message3 = "no applicable key found in the JSON Web Key Set", options) {
    super(message3, options);
  }
};
var JWKSMultipleMatchingKeys = class extends JOSEError {
  [Symbol.asyncIterator] = async function* () {
  };
  static code = "ERR_JWKS_MULTIPLE_MATCHING_KEYS";
  code = "ERR_JWKS_MULTIPLE_MATCHING_KEYS";
  constructor(message3 = "multiple matching keys found in the JSON Web Key Set", options) {
    super(message3, options);
  }
};

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/util/base64url.js
var invalid = "The input to be decoded is not correctly encoded.";
function decode(input) {
  try {
    return decodeBase64(typeof input == "string" ? input : decoder.decode(input), true);
  } catch (cause) {
    throw new TypeError(invalid, { cause });
  }
}
function encode2(input) {
  return encodeBase64(typeof input == "string" ? encoder.encode(input) : input, true);
}

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/validate.js
function isObject(input) {
  if (typeof input != "object" || input === null || Object.prototype.toString.call(input) !== "[object Object]")
    return false;
  const prototype = Object.getPrototypeOf(input);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}
function isJwkSet(input) {
  return isObject(input) && Array.isArray(input.keys) && Array.from(input.keys).every(isObject);
}
function isDisjoint(...headers) {
  const parameters = /* @__PURE__ */ new Set();
  for (const header of headers)
    if (header)
      for (const parameter of Object.keys(header)) {
        if (parameters.has(parameter))
          return false;
        parameters.add(parameter);
      }
  return true;
}
function assertNotSet(value, name2) {
  if (value !== void 0)
    throw new TypeError(`${name2} can only be called once`);
}
var JWS_RECOGNIZED = { __proto__: null, b64: true };
function validateCritDuplicates(Err, protectedHeader) {
  const { crit } = protectedHeader ?? {};
  if (Array.isArray(crit) && new Set(crit).size !== crit.length)
    throw new Err('"crit" (Critical) Header Parameter MUST NOT contain duplicate values');
}
function validateCrit(Err, recognizedDefault, recognizedOption, protectedHeader, joseHeader) {
  if (joseHeader.crit !== void 0 && protectedHeader?.crit === void 0)
    throw new Err('"crit" (Critical) Header Parameter MUST be integrity protected');
  if (!protectedHeader || protectedHeader.crit === void 0)
    return [];
  if (!Array.isArray(protectedHeader.crit) || protectedHeader.crit.length === 0 || protectedHeader.crit.some((input) => typeof input != "string" || input.length === 0))
    throw new Err('"crit" (Critical) Header Parameter MUST be an array of non-empty strings when present');
  const recognized = recognizedOption === void 0 ? recognizedDefault : { __proto__: null, ...recognizedOption, ...recognizedDefault };
  for (const parameter of protectedHeader.crit) {
    if (!(parameter in recognized))
      throw new JOSENotSupported(`Extension Header Parameter "${parameter}" is not recognized`);
    if (!Object.hasOwn(joseHeader, parameter) || joseHeader[parameter] === void 0)
      throw new Err(`Extension Header Parameter "${parameter}" is missing`);
    if (recognized[parameter] && (!Object.hasOwn(protectedHeader, parameter) || protectedHeader[parameter] === void 0))
      throw new Err(`Extension Header Parameter "${parameter}" MUST be integrity protected`);
  }
  return protectedHeader.crit;
}
function validateB64(protectedHeader, extensions) {
  if (extensions.includes("b64")) {
    const b64 = protectedHeader.b64;
    if (typeof b64 != "boolean")
      throw new JWSInvalid('The "b64" (base64url-encode payload) Header Parameter must be a boolean');
    return b64;
  }
  return true;
}
function serializeJoseHeader(Err, header) {
  let serialized, parsed;
  try {
    serialized = JSON.stringify(header), parsed = JSON.parse(serialized);
  } catch (cause) {
    throw new Err("JOSE Header is not valid JSON", { cause });
  }
  if (!isObject(parsed))
    throw new Err("JOSE Header is not a JSON object");
  return [parsed, serialized];
}

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/key.js
var tag = (key) => key[Symbol.toStringTag];
var jwkMatchesOp = (entry, key, usage) => {
  const { alg } = entry;
  if (key.use !== void 0) {
    const expected = usage === "sign" || usage === "verify" ? "sig" : "enc";
    if (key.use !== expected)
      throw new TypeError(`Invalid key for this operation, its "use" must be "${expected}" when present`);
  }
  if (key.kty === "AKP" && key.alg === void 0)
    throw new TypeError('missing "alg" (Algorithm) Parameter value');
  if (key.alg !== void 0 && key.alg !== alg)
    throw new TypeError(`Invalid key for this operation, its "alg" must be "${alg}" when present`);
  if (Array.isArray(key.key_ops)) {
    const expectedKeyOp = usage === "encrypt" || usage === "decrypt" ? entry.ops?.[usage === "encrypt" ? 0 : 1] : usage;
    if (expectedKeyOp && !key.key_ops.includes(expectedKeyOp))
      throw new TypeError(`Invalid key for this operation, its "key_ops" must include "${expectedKeyOp}" when present`);
  }
};
async function prepareKey(entry, key, usage) {
  const { alg, secret } = entry, requiresPrivateKey = usage === "decrypt" || usage === "sign";
  if (secret && key instanceof Uint8Array)
    return key;
  let normalized, keyObject;
  if (isObject(key)) {
    if (normalized = normalizeJwk(key), typeof normalized.kty != "string")
      throw invalidKeyType(alg, key, secret);
    if (!(secret ? normalized.kty === "oct" && typeof normalized.k == "string" : normalized.kty !== "oct" && (requiresPrivateKey ? normalized.kty === "AKP" && typeof normalized.priv == "string" || typeof normalized.d == "string" : normalized.d === void 0 && normalized.priv === void 0)))
      throw new TypeError(secret ? 'JSON Web Key for symmetric algorithms must have JWK "kty" (Key Type) equal to "oct" and the JWK "k" (Key Value) present' : `JSON Web Key for this operation must be a ${requiresPrivateKey ? "private" : "public"} JWK`);
    if (jwkMatchesOp(entry, normalized, usage), normalized.kty === "oct")
      return decode(normalized.k);
    if (!Object.isFrozen(key)) {
      const { key_ops } = key;
      Array.isArray(key_ops) && Object.freeze(key_ops), Object.freeze(key);
    }
  } else {
    if (!isKeyLike(key))
      throw invalidKeyType(alg, key, secret);
    const expectedType = secret ? "secret" : requiresPrivateKey ? "private" : "public";
    if (key.type !== expectedType && (secret || ["secret", "public", "private"].includes(key.type)))
      throw new TypeError(`${tag(key)} instances must be of type "${expectedType}" for the ${alg} algorithm`);
    if (isCryptoKey(key))
      return key;
    if (keyObject = key, keyObject.type === "secret")
      return keyObject.export();
  }
  cache ||= /* @__PURE__ */ new WeakMap();
  const cacheKey = key;
  let cached = cache.get(cacheKey);
  if (cached?.[alg])
    return cached[alg];
  if (cached || cache.set(cacheKey, cached = {}), keyObject && typeof keyObject.toCryptoKey == "function") {
    const isPublic = keyObject.type === "public", crv = nist[keyObject.asymmetricKeyDetails?.namedCurve], params = entry.resolve?.({ crv, asymmetricKeyType: keyObject.asymmetricKeyType }) ?? entry.subtle;
    return cached[alg] = keyObject.toCryptoKey(params, isPublic, entry.usages[isPublic ? 0 : 1]);
  }
  return normalized ??= keyObject.export({ format: "jwk" }), normalized.alg = alg, cached[alg] = await jwkToKey(entry, normalized);
}
var cache;
var nist = {
  __proto__: null,
  prime256v1: "P-256",
  secp384r1: "P-384",
  secp521r1: "P-521"
};
var isCryptoKey = (key) => {
  if (key?.[Symbol.toStringTag] === "CryptoKey")
    return true;
  try {
    return key instanceof CryptoKey;
  } catch {
    return false;
  }
};
var isKeyObject = (key) => key?.[Symbol.toStringTag] === "KeyObject";
var isKeyLike = (key) => isCryptoKey(key) || isKeyObject(key);
function message(msg, actual, ...types) {
  if (types.length > 2) {
    const last = types.pop();
    msg += `one of type ${types.join(", ")}, or ${last}.`;
  } else types.length === 2 ? msg += `one of type ${types[0]} or ${types[1]}.` : msg += `of type ${types[0]}.`;
  return actual == null ? msg += ` Received ${actual}` : typeof actual == "function" && actual.name ? msg += ` Received function ${actual.name}` : typeof actual == "object" && actual != null && actual.constructor?.name && (msg += ` Received an instance of ${actual.constructor.name}`), msg;
}
var invalidKeyInput = (actual, ...types) => message("Key must be ", actual, ...types);
function invalidKeyType(alg, actual, secret) {
  const types = ["CryptoKey", "KeyObject", "JSON Web Key"];
  return secret && types.push("Uint8Array"), new TypeError(message(`Key for the ${alg} algorithm must be `, actual, ...types));
}
var unusable = (name2, prop = "algorithm.name") => new TypeError(`CryptoKey does not support this operation, its ${prop} must be ${name2}`);
function checkUsage(key, usage) {
  if (usage && !key.usages.includes(usage))
    throw new TypeError(`CryptoKey does not support this operation, its usages must include ${usage}.`);
}
function checkModulusLength(alg, key) {
  const { modulusLength } = key.algorithm;
  if (typeof modulusLength != "number" || modulusLength < 2048)
    throw new TypeError(`${alg} requires key modulusLength to be 2048 bits or larger`);
}
function checkCryptoKey(key, expected, usage) {
  const algorithm = key.algorithm;
  if (algorithm.name !== expected.name)
    throw unusable(expected.name);
  if (expected.hash && algorithm.hash?.name !== expected.hash)
    throw unusable(expected.hash, "algorithm.hash");
  if (expected.namedCurve && algorithm.namedCurve !== expected.namedCurve)
    throw unusable(expected.namedCurve, "algorithm.namedCurve");
  if (expected.length !== void 0 && algorithm.length !== expected.length)
    throw unusable(expected.length, "algorithm.length");
  checkUsage(key, usage);
}
function snapshotJwk(jwk) {
  return { __proto__: null, ...jwk };
}
function normalizeJwk(jwk) {
  const normalized = snapshotJwk(jwk);
  if (normalized.ext !== void 0 && typeof normalized.ext != "boolean")
    throw new TypeError('"ext" (Extractable) Parameter must be a boolean');
  if (normalized.key_ops !== void 0) {
    const value = normalized.key_ops, keyOps = Array.isArray(value) ? [...value] : void 0;
    if (!keyOps || keyOps.some((operation) => typeof operation != "string") || new Set(keyOps).size !== keyOps.length)
      throw new TypeError('"key_ops" (Key Operations) Parameter must be an array of unique strings');
    normalized.key_ops = keyOps;
  }
  return normalized;
}
function validateExtractableOption(extractable) {
  if (extractable !== void 0 && typeof extractable != "boolean")
    throw new TypeError('"extractable" option must be a boolean');
  return extractable;
}
async function jwkToKey(entry, jwk, extractable) {
  if (!entry.kty.includes(jwk.kty))
    throw new JOSENotSupported('Invalid or unsupported JWK "alg" (Algorithm) Parameter value');
  const algorithm = entry.resolve?.({ kty: jwk.kty, crv: jwk.crv }) ?? entry.subtle, isPrivate = !!(jwk.d || jwk.priv), keyData = { ...jwk, ext: extractable ?? jwk.ext };
  return keyData.kty !== "AKP" && delete keyData.alg, delete keyData.use, crypto.subtle.importKey("jwk", keyData, algorithm, keyData.ext ?? !isPrivate, jwk.key_ops ?? entry.usages[isPrivate ? 1 : 0]);
}
async function rawKey(key, expected, usage, extractable = false) {
  return key instanceof Uint8Array && (key = await crypto.subtle.importKey("raw", key, expected, extractable, [usage])), checkCryptoKey(key, expected, usage), key;
}

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/key_descriptor.js
function table(entries) {
  const out = { __proto__: null };
  for (const alg in entries)
    out[alg] = { ...entries[alg], alg };
  return out;
}

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/jwe_algorithms.js
var wrap = [
  ["encrypt", "wrapKey"],
  ["decrypt", "unwrapKey"]
];
var derive = [[], ["deriveBits"]];
var none = [[], []];
function rsaes(bits) {
  return {
    kty: ["RSA"],
    mode: "key-encryption",
    subtle: { name: "RSA-OAEP", hash: `SHA-${bits}` },
    usages: wrap,
    ops: ["wrapKey", "unwrapKey"]
  };
}
function ecdh(mode) {
  return {
    kty: ["EC", "OKP"],
    rawKeyFormats: ["raw"],
    mode,
    subtle: { name: "ECDH" },
    resolve: ({ kty, crv, asymmetricKeyType }) => {
      if (crv === "X25519" || asymmetricKeyType === "x25519")
        return { name: "X25519" };
      if (kty === "OKP")
        throw new JOSENotSupported('Invalid or unsupported JWK "alg" (Algorithm) Parameter value');
      return { name: "ECDH", namedCurve: crv };
    },
    usages: derive,
    ops: [void 0, "deriveBits"]
  };
}
function aeskw(bits, gcm = false) {
  return {
    kty: ["oct"],
    mode: "key-wrapping",
    secret: true,
    subtle: { name: gcm ? "AES-GCM" : "AES-KW", length: bits },
    usages: none,
    ops: gcm ? ["encrypt", "decrypt"] : ["wrapKey", "unwrapKey"]
  };
}
function pbes2() {
  return {
    kty: ["oct"],
    mode: "key-wrapping",
    secret: true,
    subtle: { name: "PBKDF2" },
    usages: none,
    ops: ["deriveBits", "deriveBits"]
  };
}
var JWE = table({
  dir: {
    kty: ["oct"],
    mode: "direct-encryption",
    secret: true,
    subtle: { name: "AES-GCM" },
    usages: none,
    ops: ["encrypt", "decrypt"]
  },
  "RSA-OAEP": rsaes(1),
  "RSA-OAEP-256": rsaes(256),
  "RSA-OAEP-384": rsaes(384),
  "RSA-OAEP-512": rsaes(512),
  "ECDH-ES": ecdh("direct-key-agreement"),
  "ECDH-ES+A128KW": ecdh("key-agreement-with-key-wrapping"),
  "ECDH-ES+A192KW": ecdh("key-agreement-with-key-wrapping"),
  "ECDH-ES+A256KW": ecdh("key-agreement-with-key-wrapping"),
  A128KW: aeskw(128),
  A192KW: aeskw(192),
  A256KW: aeskw(256),
  A128GCMKW: aeskw(128, true),
  A192GCMKW: aeskw(192, true),
  A256GCMKW: aeskw(256, true),
  "PBES2-HS256+A128KW": pbes2(),
  "PBES2-HS384+A192KW": pbes2(),
  "PBES2-HS512+A256KW": pbes2()
});
var contentOps = ["encrypt", "decrypt"];
function contentEncryption(bits, cbc = false) {
  return {
    kty: ["oct"],
    secret: true,
    subtle: { name: cbc ? "AES-CBC" : "AES-GCM", length: bits },
    usages: none,
    ops: contentOps,
    cekBits: bits,
    ivBits: cbc ? 128 : 96,
    cbc
  };
}
var ENC = table({
  A128GCM: contentEncryption(128),
  A192GCM: contentEncryption(192),
  A256GCM: contentEncryption(256),
  "A128CBC-HS256": contentEncryption(256, true),
  "A192CBC-HS384": contentEncryption(384, true),
  "A256CBC-HS512": contentEncryption(512, true)
});

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/jws_algorithms.js
var sig = [["verify"], ["sign"]];
function hmac(bits) {
  const subtle = { name: "HMAC", hash: `SHA-${bits}` };
  return { kty: ["oct"], secret: true, subtle, signing: subtle, usages: sig };
}
function rsa(bits, saltLength) {
  const subtle = { name: saltLength ? "RSA-PSS" : "RSASSA-PKCS1-v1_5", hash: `SHA-${bits}` };
  return {
    kty: ["RSA"],
    subtle,
    signing: saltLength ? { ...subtle, saltLength } : subtle,
    usages: sig,
    minRsaBits: 2048
  };
}
function ecdsa(crv, bits) {
  return {
    kty: ["EC"],
    crv,
    rawKeyFormats: ["raw"],
    subtle: { name: "ECDSA", namedCurve: crv },
    signing: { name: "ECDSA", hash: `SHA-${bits}` },
    usages: sig
  };
}
function eddsa() {
  const subtle = { name: "Ed25519" };
  return {
    kty: ["OKP"],
    crv: "Ed25519",
    rawKeyFormats: ["raw"],
    subtle,
    signing: subtle,
    usages: sig
  };
}
function mldsa(parameterSet) {
  const subtle = { name: `ML-DSA-${parameterSet}` };
  return {
    kty: ["AKP"],
    rawKeyFormats: ["raw-public", "raw-seed"],
    subtle,
    signing: subtle,
    usages: sig
  };
}
var JWS = table({
  HS256: hmac(256),
  HS384: hmac(384),
  HS512: hmac(512),
  RS256: rsa(256),
  RS384: rsa(384),
  RS512: rsa(512),
  PS256: rsa(256, 32),
  PS384: rsa(384, 48),
  PS512: rsa(512, 64),
  ES256: ecdsa("P-256", 256),
  ES384: ecdsa("P-384", 384),
  ES512: ecdsa("P-521", 512),
  EdDSA: eddsa(),
  Ed25519: eddsa(),
  "ML-DSA-44": mldsa(44),
  "ML-DSA-65": mldsa(65),
  "ML-DSA-87": mldsa(87)
});
function jwsAlgorithm(alg) {
  const entry = typeof alg == "string" ? JWS[alg] : void 0;
  if (!entry)
    throw new JOSENotSupported(`alg ${alg} is not supported either by JOSE or your javascript runtime`);
  return entry;
}

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/jwt_claims_set.js
var epoch = (date) => Math.floor(date.getTime() / 1e3);
var multipliers = {
  s: 1,
  m: 60,
  h: 3600,
  d: 86400,
  w: 604800,
  y: 31557600
};
var REGEX = /^(\+|\-)? ?(\d+|\d+\.\d+) ?(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w|years?|yrs?|y)(?: (ago|from now))?$/i;
function invalidDuration() {
  throw new TypeError("Invalid time period format");
}
function secs(str2) {
  typeof str2 != "string" && invalidDuration();
  const matched = REGEX.exec(str2);
  (!matched || matched[4] && matched[1]) && invalidDuration();
  const value = parseFloat(matched[2]), durationSeconds = Math.round(value * multipliers[matched[3][0].toLowerCase()]);
  return Number.isFinite(durationSeconds) || invalidDuration(), matched[1] === "-" || matched[4]?.toLowerCase() === "ago" ? -durationSeconds : durationSeconds;
}
function validateInput(label, input) {
  if (!Number.isFinite(input))
    throw new TypeError(`Invalid ${label} input`);
  return input;
}
function validateStringClaim(claim, value) {
  if (typeof value != "string")
    throw new TypeError(`"${claim}" claim must be a string`);
}
function validateAudienceClaim(value) {
  if (typeof value != "string" && (!Array.isArray(value) || Array.from(value).some((member) => typeof member != "string")))
    throw new TypeError('"aud" claim must be a string or an array of strings');
}
function numericDate(value, label) {
  return typeof value == "number" ? validateInput(label, value) : value instanceof Date ? validateInput(label, epoch(value)) : epoch(/* @__PURE__ */ new Date()) + secs(value);
}
var producerClaimsSets;
function producerClaimsSet(producer) {
  return producerClaimsSets.get(producer);
}
function jwtClaimsSetBytes(producer) {
  const claimsSet = producerClaimsSet(producer);
  for (const claim of ["iat", "nbf", "exp"]) {
    const value = claimsSet[claim];
    if (typeof value == "number" && !Number.isFinite(value))
      throw new TypeError(`"${claim}" claim must be a finite number`);
  }
  return encoder.encode(JSON.stringify(claimsSet));
}
var JWTClaimsBuilder = class {
  constructor(claimsSet = {}) {
    if (!isObject(claimsSet))
      throw new TypeError("JWT Claims Set MUST be an object");
    (producerClaimsSets ||= /* @__PURE__ */ new WeakMap()).set(this, structuredClone(claimsSet));
  }
  setIssuer(value) {
    return validateStringClaim("iss", value), producerClaimsSet(this).iss = value, this;
  }
  setSubject(value) {
    return validateStringClaim("sub", value), producerClaimsSet(this).sub = value, this;
  }
  setAudience(value) {
    return validateAudienceClaim(value), producerClaimsSet(this).aud = value, this;
  }
  setJti(value) {
    return validateStringClaim("jti", value), producerClaimsSet(this).jti = value, this;
  }
  setNotBefore(value) {
    return producerClaimsSet(this).nbf = numericDate(value, "setNotBefore"), this;
  }
  setExpirationTime(value) {
    return producerClaimsSet(this).exp = numericDate(value, "setExpirationTime"), this;
  }
  setIssuedAt(value) {
    const claimsSet = producerClaimsSet(this);
    return value === void 0 ? claimsSet.iat = epoch(/* @__PURE__ */ new Date()) : typeof value == "string" ? claimsSet.iat = validateInput("setIssuedAt", epoch(/* @__PURE__ */ new Date()) + secs(value)) : claimsSet.iat = numericDate(value, "setIssuedAt"), this;
  }
};

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/jws_sign.js
async function createSignature(input, key, rejectUnencoded) {
  let [payload, protectedHeader, unprotectedHeader, crit] = input, encodedProtectedHeader = "";
  if (protectedHeader !== void 0) {
    const normalized = serializeJoseHeader(JWSInvalid, protectedHeader);
    protectedHeader = normalized[0], encodedProtectedHeader = encode2(normalized[1]);
  }
  if (unprotectedHeader !== void 0 && (unprotectedHeader = serializeJoseHeader(JWSInvalid, unprotectedHeader)[0]), !protectedHeader && !unprotectedHeader)
    throw new JWSInvalid("either setProtectedHeader or setUnprotectedHeader must be called before #sign()");
  if (!isDisjoint(protectedHeader, unprotectedHeader))
    throw new JWSInvalid("JWS Protected and JWS Unprotected Header Parameter names must be disjoint");
  const joseHeader = { ...protectedHeader, ...unprotectedHeader };
  validateCritDuplicates(JWSInvalid, protectedHeader);
  const b64 = validateB64(protectedHeader, validateCrit(JWSInvalid, JWS_RECOGNIZED, crit, protectedHeader, joseHeader));
  b64 || rejectUnencoded?.();
  const { alg } = joseHeader;
  if (typeof alg != "string" || !alg)
    throw new JWSInvalid('JWS "alg" (Algorithm) Header Parameter missing or invalid');
  const entry = jwsAlgorithm(alg);
  let encodedPayload = "", signingPayload = payload, signingInput;
  if (b64) {
    const encodedPayloadCache = input[4];
    encodedPayloadCache ? (encodedPayload = encodedPayloadCache[0] ??= encode2(payload), signingPayload = encodedPayloadCache[1] ??= encode(encodedPayload)) : (encodedPayload = encode2(payload), signingInput = encoder.encode(`${encodedProtectedHeader}.${encodedPayload}`));
  }
  signingInput ??= concat(encode(encodedProtectedHeader), encode("."), signingPayload);
  const signingKey = await rawKey(await prepareKey(entry, key, "sign"), entry.subtle, "sign");
  entry.minRsaBits && checkModulusLength(entry.alg, signingKey);
  const jws = {
    signature: encode2(new Uint8Array(await crypto.subtle.sign(entry.signing, signingKey, signingInput))),
    payload: encodedPayload
  };
  return protectedHeader && (jws.protected = encodedProtectedHeader), unprotectedHeader && (jws.header = unprotectedHeader), [jws, b64];
}
async function createCompactSignature(payload, protectedHeader, crit, key, rejectUnencoded) {
  const [jws] = await createSignature([payload, protectedHeader, void 0, crit], key, rejectUnencoded);
  return `${jws.protected}.${jws.payload}.${jws.signature}`;
}

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/jwt/sign.js
var SignJWT_base = JWTClaimsBuilder;
var SignJWT = class extends SignJWT_base {
  #protectedHeader;
  setProtectedHeader(protectedHeader) {
    return assertNotSet(this.#protectedHeader, "setProtectedHeader"), this.#protectedHeader = protectedHeader, this;
  }
  async sign(key, options) {
    return createCompactSignature(jwtClaimsSetBytes(this), this.#protectedHeader, options?.crit, key, () => {
      throw new JWTInvalid("JWTs MUST NOT use unencoded payload");
    });
  }
};

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/lib/key_algorithm.js
var algArgument = '"alg" (Algorithm)';
function unsupportedAlg(source = 'JWK "alg" (Algorithm) Parameter') {
  throw new JOSENotSupported(`Invalid or unsupported ${source} value`);
}
function keyAlgorithm(alg, source) {
  return (typeof alg == "string" ? JWS[alg] ?? JWE[alg] : void 0) ?? unsupportedAlg(source);
}

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/key/export.js
async function exportJWK(key) {
  if (isKeyObject(key))
    if (key.type === "secret")
      key = key.export();
    else
      return key.export({ format: "jwk" });
  if (key instanceof Uint8Array)
    return {
      kty: "oct",
      k: encode2(key)
    };
  if (!isCryptoKey(key))
    throw new TypeError(invalidKeyInput(key, "CryptoKey", "KeyObject", "Uint8Array"));
  if (!key.extractable)
    throw new TypeError("non-extractable CryptoKey cannot be exported as a JWK");
  const jwk = await crypto.subtle.exportKey("jwk", key);
  delete jwk.ext, delete jwk.key_ops, delete jwk.use, jwk.kty !== "AKP" && delete jwk.alg;
  for (const parameter of Object.keys(jwk))
    jwk[parameter] === void 0 && delete jwk[parameter];
  return jwk;
}

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/jwks/local.js
function isUsableJWK(jwk, entry, alg, kid) {
  const { kty, key_ops: keyOps, ext, kid: jwkKid, alg: jwkAlg, use, crv } = jwk;
  return (ext === void 0 || typeof ext == "boolean") && (keyOps === void 0 || Array.isArray(keyOps) && keyOps.every((operation, index) => typeof operation == "string" && keyOps.indexOf(operation) === index) && keyOps.includes("verify")) && entry.kty.includes(kty) && (kid === void 0 || typeof kid == "string" && kid === jwkKid) && (jwkAlg === void 0 ? kty !== "AKP" : alg === jwkAlg) && (use === void 0 || use === "sig") && (!entry.crv || crv === entry.crv);
}
async function importWithAlgCache(cache2, jwk, entry) {
  const cached = cache2.get(jwk) || cache2.set(jwk, {}).get(jwk), { alg } = entry;
  if (cached[alg] === void 0) {
    const pending = jwkToKey(entry, jwk, true).then((key) => {
      if (key.type !== "public")
        throw new JWKSInvalid("JSON Web Key Set members must be public keys");
      return cached[alg] = key, key;
    }).catch((error) => {
      throw cached[alg] === pending && delete cached[alg], error;
    });
    cached[alg] = pending;
  }
  return cached[alg];
}
function createLocalJWKSet(jwks) {
  let snapshot;
  try {
    snapshot = structuredClone(jwks);
  } catch (cause) {
    throw new JWKSInvalid("JSON Web Key Set malformed", { cause });
  }
  if (!isJwkSet(snapshot))
    throw new JWKSInvalid("JSON Web Key Set malformed");
  const metadata = snapshot.keys.map((jwk) => {
    const normalized = snapshotJwk(jwk);
    return Array.isArray(normalized.key_ops) && (normalized.key_ops = [...normalized.key_ops]), normalized;
  }), cached = /* @__PURE__ */ new WeakMap();
  return Object.defineProperty(async (protectedHeader, token) => {
    const { alg, kid } = { ...protectedHeader, ...token?.header }, entry = typeof alg == "string" ? JWS[alg] : void 0;
    if (!entry || entry.secret)
      throw new JOSENotSupported('Unsupported "alg" value for a JSON Web Key Set');
    const candidates = snapshot.keys.filter((_, index) => isUsableJWK(metadata[index], entry, alg, kid)), { 0: jwk, length } = candidates;
    if (!length)
      throw new JWKSNoMatchingKey();
    if (length !== 1) {
      const error = new JWKSMultipleMatchingKeys();
      throw error[Symbol.asyncIterator] = async function* () {
        for (const jwk2 of candidates)
          try {
            yield await importWithAlgCache(cached, jwk2, entry);
          } catch {
          }
      }, error;
    }
    return importWithAlgCache(cached, jwk, entry);
  }, "jwks", {
    value: () => structuredClone(snapshot)
  });
}

// ../../home/user/Admetos/platform/node_modules/.pnpm/jose@6.3.0/node_modules/jose/dist/webapi/key/generate_key_pair.js
function getModulusLengthOption(options) {
  const modulusLength = options?.modulusLength ?? 2048;
  if (typeof modulusLength != "number" || !Number.isInteger(modulusLength) || modulusLength < 2048)
    throw new JOSENotSupported("Invalid or unsupported modulusLength option provided, 2048 bits or larger keys must be used");
  return modulusLength;
}
async function generateKeyPair(alg, options) {
  const extractable = validateExtractableOption(options?.extractable), entry = keyAlgorithm(alg, algArgument);
  entry.secret && unsupportedAlg(algArgument);
  let algorithm;
  if (entry.resolve) {
    const crv = options?.crv ?? "P-256";
    if (!["P-256", "P-384", "P-521", "X25519"].includes(crv))
      throw new JOSENotSupported("Invalid or unsupported crv option provided, supported values are P-256, P-384, P-521, and X25519");
    algorithm = entry.resolve({ crv });
  } else {
    if (entry.crv !== void 0 && options?.crv !== void 0 && options.crv !== entry.crv)
      throw new JOSENotSupported(`Invalid or unsupported crv option provided, the only supported value for ${alg} is ${entry.crv}`);
    algorithm = entry.kty[0] === "RSA" ? {
      ...entry.subtle,
      publicExponent: Uint8Array.of(1, 0, 1),
      modulusLength: getModulusLengthOption(options)
    } : entry.subtle;
  }
  return crypto.subtle.generateKey(algorithm, extractable ?? false, [
    ...entry.usages[1],
    ...entry.usages[0]
  ]);
}

// platform/packages/sdk/src/auth.ts
function appAudience(appId) {
  return `urn:admetos:app:${appId}`;
}

// platform/packages/sdk/src/events.ts
var B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function eventId(now2 = Date.now()) {
  let ts = "";
  let t = now2;
  for (let i = 0; i < 10; i++) {
    ts = B32[t % 32] + ts;
    t = Math.floor(t / 32);
  }
  const rand = crypto.getRandomValues(new Uint8Array(16));
  let r = "";
  for (let i = 0; i < 16; i++) r += B32[rand[i] % 32];
  return ts + r;
}
function activeTraceparent() {
  const read3 = globalThis[/* @__PURE__ */ Symbol.for("@admetos/sdk/trace.currentTraceparent")];
  return typeof read3 === "function" ? read3() : void 0;
}
function createEvent(input) {
  if (input.data !== void 0 && dataBytes(input.data) > MAX_INLINE_DATA_BYTES) {
    throw new Error(`event data exceeds ${MAX_INLINE_DATA_BYTES} bytes; store it and send dataref`);
  }
  const traceparent = input.traceparent ?? activeTraceparent();
  return EventEnvelope.parse({
    specversion: "1.0",
    id: input.id ?? eventId(),
    time: input.time ?? (/* @__PURE__ */ new Date()).toISOString(),
    ...input,
    ...traceparent ? { traceparent } : {}
  });
}

// platform/packages/sdk/src/webhooks.ts
var enc = new TextEncoder();
async function hmacHex(secret, message3) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig2 = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message3)));
  return [...sig2].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function signWebhook(secret, rawBody, nowSeconds = Math.floor(Date.now() / 1e3)) {
  return `t=${nowSeconds},v1=${await hmacHex(secret, `${nowSeconds}.${rawBody}`)}`;
}

// platform/packages/sdk/src/manifest.ts
function checkManifest(input) {
  const parsed = AppManifest.safeParse(input);
  if (!parsed.success) {
    return { ok: false, problems: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
  }
  const problems = manifestProblems(parsed.data);
  return problems.length ? { ok: false, problems } : { ok: true, manifest: parsed.data };
}

// platform/packages/conformance/src/issuer.ts
var TEST_AGENT = { id: "agt_test0001", name: "Test Agent" };
var RETIRING_KID = "conformance-retiring";
var TEST_ORG = { id: "org_test0001", slug: "test-org", name: "Test Org", role: "admin" };
function orgClaim(id, role) {
  return { id, slug: id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""), name: "Conformance Workspace", role };
}
async function mockIssuer(issuer = ADMETOS_ISSUER) {
  const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
  const retiring = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...await exportJWK(publicKey), kid: "conformance", alg: "ES256", use: "sig" };
  const retiringJwk = { ...await exportJWK(retiring.publicKey), kid: RETIRING_KID, alg: "ES256", use: "sig" };
  const publicJwks = { keys: [jwk, retiringJwk] };
  const jwksUrl = `${issuer}/.well-known/jwks.json`;
  return {
    issuer,
    publicJwks,
    jwks: createLocalJWKSet(publicJwks),
    retiringKid: RETIRING_KID,
    jwksFetch: async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url !== jwksUrl) return new Response("not found", { status: 404 });
      return new Response(JSON.stringify(publicJwks), { headers: { "content-type": "application/jwk-set+json" } });
    },
    async accessToken(o) {
      const retire = o.kid === RETIRING_KID;
      if (o.kid !== void 0 && o.kid !== "conformance" && !retire) throw new Error(`the mock issuer has no key ${o.kid}`);
      const payload = {
        client_id: o.clientId ?? o.audience,
        scope: o.scope ?? "openid profile email"
      };
      if (o.org !== null) payload.org = o.org ?? TEST_ORG;
      if (o.act) payload.act = o.act;
      return new SignJWT(payload).setProtectedHeader({ alg: "ES256", kid: retire ? RETIRING_KID : "conformance", typ: o.typ ?? "at+jwt" }).setIssuer(o.issuer ?? issuer).setSubject(o.sub ?? "usr_test0001").setAudience(o.audience).setJti(crypto.randomUUID()).setIssuedAt().setExpirationTime(o.expiresIn ?? "5m").sign(retire ? retiring.privateKey : privateKey);
    },
    async agentToken(o) {
      const agent = o.agent ?? TEST_AGENT;
      const org = o.org === void 0 || o.org === TEST_ORG.id ? { ...TEST_ORG, role: AGENT_ROLE } : orgClaim(o.org, AGENT_ROLE);
      return new SignJWT({ client_id: "govern", app: "govern", scope: o.scope ?? "org:read", org, agent }).setProtectedHeader({ alg: "ES256", kid: "conformance", typ: "at+jwt" }).setIssuer(issuer).setSubject(agentSubject(agent.id)).setAudience(o.audience).setJti(crypto.randomUUID()).setIssuedAt().setExpirationTime(o.expiresIn ?? "5m").sign(privateKey);
    },
    async logoutToken(o) {
      return new SignJWT({ events: { "http://schemas.openid.net/event/backchannel-logout": {} }, ...o.sid ? { sid: o.sid } : {} }).setProtectedHeader({ alg: "ES256", kid: "conformance", typ: "logout+jwt" }).setIssuer(issuer).setAudience(o.audience).setJti(crypto.randomUUID()).setIssuedAt().setSubject(o.sub ?? "usr_test0001").sign(privateKey);
    }
  };
}

// platform/packages/conformance/src/check.ts
function parseTraceparent(value) {
  const m = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/.exec(value ?? "");
  if (!m || /^0+$/.test(m[1]) || /^0+$/.test(m[2])) return null;
  return { traceId: m[1], spanId: m[2] };
}
var DELIVERY_TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
var PUBLISHER_SPAN_ID = "00f067aa0ba902b7";
var DELIVERY_SPAN_ID = "53995c3f42cd8ad8";
var ENVELOPE_TRACEPARENT = `00-${DELIVERY_TRACE_ID}-${PUBLISHER_SPAN_ID}-01`;
var DELIVERY_TRACEPARENT = `00-${DELIVERY_TRACE_ID}-${DELIVERY_SPAN_ID}-01`;
var deliveredTraces = /* @__PURE__ */ new Set([DELIVERY_TRACE_ID]);
var isDeliveredTrace = (traceId) => traceId !== void 0 && deliveredTraces.has(traceId);
function deliveryTraceId(event) {
  const e = event !== null && typeof event === "object" ? event : {};
  const carried = parseTraceparent(typeof e.traceparent === "string" ? e.traceparent : void 0);
  if (carried) return carried.traceId;
  return freshTraceId(typeof e.id === "string" ? e.id : JSON.stringify(event));
}
function freshTraceId(key) {
  return `${stableHash(`conformance-trace:${key}`)}${stableHash(`conformance-span:${key}`)}`;
}
var SIGNATURE_WINDOW_SECONDS = 300;
async function secretFor(app, event) {
  const s = app.webhookSecret;
  if (typeof s === "string") return s;
  if (typeof s !== "function") throw new Error("no webhookSecret adapter was supplied");
  const e = EventEnvelope.parse(event);
  const secret = await s(e) ?? (e.orgid !== TEST_ORG.id ? await s({ ...e, orgid: TEST_ORG.id }) : void 0);
  if (typeof secret !== "string" || !secret) throw new Error(`webhookSecret gave no secret for a ${e.type} delivery in ${e.orgid}: subscribe to it first, as the app does`);
  return secret;
}
function signatureEvent(app, m) {
  const type = typeof app.webhookSecret === "function" && m.events.subscribes.length ? concreteType(m.events.subscribes[0].filter) : "com.admetos.conformance.task.created";
  const source = `adm://${type.split(".")[2]}`;
  return EventEnvelope.parse(createEvent({ source, type, orgid: TEST_ORG.id, actortype: "system", actorid: "conformance", data: { task: "t1" } }));
}
function concreteType(filter) {
  if (EVENT_TYPE_PATTERN.test(filter)) return filter;
  const parts = filter.replace(/\.\*$/, "").split(".").map((p, i) => i === 2 && p === "*" ? "conformance" : p);
  const fill = ["com", "admetos", "conformance", "conformance", "conformance_probe"];
  const type = [...parts, ...fill.slice(parts.length)].join(".");
  return EVENT_TYPE_PATTERN.test(type) ? type : "com.admetos.conformance.task.created";
}
async function delivery(secret, event, opts = {}) {
  const body = JSON.stringify(event);
  const traceId = deliveryTraceId(event);
  deliveredTraces.add(traceId);
  return {
    body,
    headers: {
      "admetos-signature": await signWebhook(secret, body, opts.at ?? Math.floor(Date.now() / 1e3)),
      "content-type": "application/json",
      traceparent: `00-${traceId}-${DELIVERY_SPAN_ID}-01`
    }
  };
}
async function hmacHex2(secret, message3) {
  const enc2 = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc2.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, enc2.encode(message3)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function deliver(app, event, opts = {}) {
  const d = await delivery(await secretFor(app, event), event, opts);
  return app.receiveWebhook(d.body, d.headers);
}
var is2xx = (status) => status >= 200 && status < 300;
var sameState = (a, b) => canonicalJson(a) === canonicalJson(b);
async function domainState(app) {
  const snapshot = await app.snapshot();
  if (!app.bookkeeping?.length) return snapshot;
  if (snapshot === null || typeof snapshot !== "object" || Array.isArray(snapshot)) throw new Error("bookkeeping names keys of the snapshot, so snapshot must resolve to an object");
  return Object.fromEntries(Object.entries(snapshot).filter(([k]) => !app.bookkeeping.includes(k)));
}
function envelopeOf(input, what) {
  const parsed = EventEnvelope.safeParse(input);
  if (parsed.success) return parsed.data;
  return `${what} is not an event envelope: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(envelope)"} ${i.message}`).join(", ")}`;
}
var subscribesTo = (m, type) => m.events.subscribes.some((s) => matchesFilter(s.filter, type));
var installableScopes = (m) => m.auth.scopes.filter((s) => !PERSON_SCOPES.includes(s));

// platform/packages/conformance/src/inbound.ts
var now = () => Math.floor(Date.now() / 1e3);
var OTHER_ORG_ID = "org_conformance_other";
var ENDING_ORGS = {
  deleted: "org_conformance_deleted",
  uninstalled: "org_conformance_uninstalled",
  otherapp: "org_conformance_otherapp"
};
var REVOKED_AGENT = { id: "agt_conformance_revoked", name: "Revoked Agent" };
var HELD_AGENT = { id: "agt_conformance_held", name: "Held Agent" };
async function agentHoldNotice(urn, change, org = TEST_ORG.id) {
  const at = (/* @__PURE__ */ new Date()).toISOString();
  const held = change.kind !== "release";
  return createEvent({
    id: await agentHoldNoticeId(org, urn, change.seq),
    source: "adm://events",
    type: held ? AGENT_HOLD_TYPES.held : AGENT_HOLD_TYPES.released,
    subject: urn,
    orgid: org,
    actortype: "system",
    actorid: "events",
    data: held ? { hold: { urn, kind: change.kind, reason: "admin", by: "usr_conformance_admin", at, seq: change.seq } } : { urn, by: "usr_conformance_admin", at, seq: change.seq }
  });
}
var GOVERN_AGENT_STATUS_CHANGED = "com.admetos.govern.agent.status_changed";
var QUIET_SUBSCRIPTION = "sub_conformance_quiet";
function quietNotice(m, at = Date.now()) {
  const watch = m.events.subscribes.find((s) => s.quiet).quiet;
  const from = at - watch.after_seconds * 1e3;
  const data = {
    subscriptionId: QUIET_SUBSCRIPTION,
    app: m.id,
    window: { from: new Date(from).toISOString(), to: new Date(at).toISOString(), afterSeconds: watch.after_seconds },
    match: watch.match
  };
  return createEvent({ id: quietNoticeId(QUIET_SUBSCRIPTION, from), source: "adm://events", type: QUIET_TYPE, subject: QUIET_SUBSCRIPTION, orgid: TEST_ORG.id, actortype: "system", actorid: "events", data });
}
function accountsEvent(type, envelopeOrg, subject, data) {
  return createEvent({ source: "adm://accounts", type, subject, orgid: envelopeOrg, actortype: "system", actorid: "accounts", data });
}
var removed = (envelopeOrg, dataOrg, userId, role, reason = "removed") => accountsEvent(ACCOUNTS_EVENT_TYPES.memberRemoved, envelopeOrg, accountsUrn("person", userId), { org: dataOrg, memberId: `mem_${userId}`, userId, role, reason, by: reason === "left" ? userId : "usr_conformance_admin" });
var roleChanged = (envelopeOrg, dataOrg, userId, role, previousRole, membershipVersion, teams) => accountsEvent(ACCOUNTS_EVENT_TYPES.memberRoleChanged, envelopeOrg, accountsUrn("person", userId), {
  org: dataOrg,
  memberId: `mem_${userId}`,
  userId,
  role,
  previousRole,
  by: "usr_conformance_admin",
  ...membershipVersion ? { membershipVersion } : {},
  ...teams ? { teams } : {}
});
var CONFORMANCE_TEAMS = { design: "tem_conformancedesign000000000", support: "tem_conformancesupport00000000" };
var teamsChanged = (org, userId, role, teams, membershipVersion) => accountsEvent(ACCOUNTS_EVENT_TYPES.memberTeamsChanged, org, accountsUrn("person", userId), { org, userId, role, teams: [...teams].sort(), by: "usr_conformance_admin", membershipVersion });
var erased = (envelopeOrg, dataOrg, userId) => accountsEvent(ACCOUNTS_EVENT_TYPES.personErased, envelopeOrg, accountsUrn("person", userId), { org: dataOrg, userId, by: userId });
var orgDeleted = (envelopeOrg, dataOrg) => accountsEvent(ACCOUNTS_EVENT_TYPES.organizationDeleted, envelopeOrg, accountsUrn("organization", dataOrg), { org: dataOrg, by: "usr_conformance_owner" });
var installationRemoved = (envelopeOrg, dataOrg, appId) => {
  const installationId = `ins_conformance_${appId.replace(/[^A-Za-z0-9]/g, "_")}`;
  return accountsEvent(ACCOUNTS_EVENT_TYPES.installationRemoved, envelopeOrg, accountsUrn("installation", installationId), { org: dataOrg, appId, installationId, by: "usr_conformance_owner" });
};
var agentRevoked = (envelopeOrg, dataOrg, agentId) => accountsEvent(ACCOUNTS_EVENT_TYPES.agentRevoked, envelopeOrg, accountsUrn("agent", agentId), { org: dataOrg, agentId, by: "usr_conformance_operator" });
var governActive = (org, agentId) => createEvent({ source: "adm://govern", type: GOVERN_AGENT_STATUS_CHANGED, subject: `urn:admetos:govern:agent:${agentId}`, orgid: org, actortype: "system", actorid: "govern", data: { org, agentId, status: "active" } });
function holdsSessions(m) {
  if (m.auth.redirectUris.length || m.auth.native) return "signs people in with Admetos";
  return m.mcp ? "takes person tokens on its MCP endpoint" : null;
}
function holdsAgents(m) {
  if (m.auth.agents) return "accepts agent tokens (auth.agents)";
  const kinds = m.objects.filter((o) => o.is === "agent").map((o) => o.kind);
  return kinds.length ? `holds agents (objects ${kinds.join(", ")})` : null;
}
var ACCESS_WORDS = { session: "the person's session", person: "their person token", agent: "the agent's token" };
var accessWhere = (a, open) => Object.keys(ACCESS_WORDS).filter((k) => a[k] === open).map((k) => ACCESS_WORDS[k]);
var endingPrincipals = (key) => ({ org: ENDING_ORGS[key], userId: `usr_conformance_${key}`, agent: { id: `agt_conformance_${key}`, name: "Conformance Agent" } });
async function seedAccess(app, m, key) {
  const { org, userId, agent } = endingPrincipals(key);
  await app.members.seed({ org, userId, role: "admin", ...person(key) });
  if (m.auth.agents && app.acceptsAgentToken && app.seedAgent) await app.seedAgent(org, agent);
}
async function readAccess(app, iss, appId, m, key) {
  const { org, userId, agent } = endingPrincipals(key);
  const audience = appAudience(appId);
  const access = { session: await app.sessionLive(org, userId) };
  if (app.acceptsToken) access.person = await app.acceptsToken(await iss.accessToken({ audience, sub: userId, org: orgClaim(org, "admin") }));
  if (m.auth.agents && app.acceptsAgentToken) {
    const answer = await app.acceptsAgentToken(await iss.agentToken({ audience, org, agent }));
    access.agent = answer === true || answer === "agent";
  }
  return access;
}
function closedBefore(a, org, what) {
  const closed = accessWhere(a, false);
  if (!closed.length) return null;
  const how = [
    a.session ? null : "members.seed must sign the person in to the workspace it names, as sign-in does, and sessionLive must see that session",
    a.person === false ? `acceptsToken must accept a person token for ${org} once that person signed in` : null,
    a.agent === false ? "acceptsAgentToken must accept a Govern agent's token in that workspace (supply seedAgent when the app holds an agent only once it is registered)" : null
  ].filter(Boolean);
  return `before ${what} arrived, ${closed.join(" and ")} in ${org} did not open the app, so its end cannot be checked: ${how.join("; ")}`;
}
async function endsAccess(app, iss, appId, m, key, event, what) {
  const org = ENDING_ORGS[key];
  await seedAccess(app, m, key);
  const refused = closedBefore(await readAccess(app, iss, appId, m, key), org, what);
  if (refused) return refused;
  const problem = await deliverOk(app, event, what);
  if (problem) return problem;
  const open = accessWhere(await readAccess(app, iss, appId, m, key), true);
  return open.length ? `after ${what}, ${open.join(" and ")} in ${org} still opened the app; end every session and token the workspace holds` : null;
}
async function deliverOk(app, event, what) {
  const status = await deliver(app, event);
  return is2xx(status) ? null : `${what} got ${status}; the bus would retry it and then dead-letter it`;
}
var PEOPLE = {
  removed: ["Wilhelmina", "Ashcombe"],
  demoted: ["Bartholomew", "Fenwicke"],
  reordered: ["Philippa", "Wetherall"],
  erased: ["Ysolde", "Brackenridge"],
  crossorg: ["Peregrine", "Holloway"],
  deleted: ["Theodora", "Quarrington"],
  uninstalled: ["Leopold", "Marchbanks"],
  otherapp: ["Cordelia", "Ravenscroft"],
  teamed: ["Octavian", "Pemberleigh"]
};
var person = (key) => {
  const [givenName, familyName] = PEOPLE[key];
  return { name: `${givenName} ${familyName}`, givenName, familyName, email: `${givenName}.${familyName}@conformance.invalid`.toLowerCase() };
};
var nameParts = (name2) => name2.split(/\s+/).filter((p) => p.length >= 3);
var needsLifecycle = (type) => ({
  notFor: (m) => subscribesTo(m, type) ? null : `the manifest does not subscribe to ${type}`,
  required: (m) => subscribesTo(m, type) ? `subscribes to ${type}` : null
});
var LIFECYCLE = [
  ACCOUNTS_EVENT_TYPES.memberRemoved,
  ACCOUNTS_EVENT_TYPES.memberRoleChanged,
  ACCOUNTS_EVENT_TYPES.personErased,
  ACCOUNTS_EVENT_TYPES.organizationDeleted,
  ACCOUNTS_EVENT_TYPES.installationRemoved,
  ACCOUNTS_EVENT_TYPES.agentRevoked
];
var ORG_END = [ACCOUNTS_EVENT_TYPES.organizationDeleted, ACCOUNTS_EVENT_TYPES.installationRemoved];
var INBOUND_CHECKS = [
  {
    // A wrong secret, a malformed header and a header without its timestamp all fail verification.
    id: "webhook.bad-signature-refused",
    needs: ["receiveWebhook", "webhookSecret"],
    async run(app, _iss, _appId, m) {
      const event = signatureEvent(app, m);
      const body = JSON.stringify(event);
      const t = now();
      const headers = [
        await signWebhook("whsec_conformance_not_the_secret", body, t),
        "t=yesterday,v1=deadbeef",
        `v1=${await hmacHex2(await secretFor(app, event), `${t}.${body}`)}`
      ];
      const problems = [];
      for (const [i, h] of headers.entries()) {
        const status = await app.receiveWebhook(body, { "admetos-signature": h, "content-type": "application/json" });
        if (status < 400) problems.push(`${["wrong secret", "malformed header", "no timestamp"][i]} got ${status}`);
      }
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    // A delivery captured and sent again after the window closes, or one dated ahead of it, is a replay.
    id: "webhook.replay-outside-window-refused",
    needs: ["receiveWebhook", "webhookSecret"],
    async run(app, _iss, _appId, m) {
      const problems = [];
      for (const [label, offset] of [["signed 10 minutes ago", -600], ["signed 10 minutes ahead", 600]]) {
        const status = await deliver(app, signatureEvent(app, m), { at: now() + offset });
        if (status < 400) problems.push(`${label} got ${status} (the window is ${SIGNATURE_WINDOW_SECONDS} s)`);
      }
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    // Delivery is at least once: the same (org, event id) again, freshly signed, is acknowledged and changes nothing,
    // even after a person in the app changed what the first delivery did (undoInbound).
    id: "webhook.redelivery-idempotent",
    needs: ["receiveWebhook", "webhookSecret", "inboundEvent", "snapshot"],
    async run(app, _iss, _appId, m) {
      const e = envelopeOf(await app.inboundEvent(), "inboundEvent");
      if (typeof e === "string") return e;
      if (!subscribesTo(m, e.type)) return `inboundEvent type ${e.type} is not in events.subscribes`;
      const before = await domainState(app);
      const first = await deliver(app, e);
      if (!is2xx(first)) return `first delivery got ${first}`;
      let after = await domainState(app);
      if (sameState(before, after)) return `the first delivery changed nothing${app.bookkeeping?.length ? " outside bookkeeping" : ""}, so a redelivery cannot be told apart: inboundEvent must return an event the app acts on`;
      if (app.undoInbound) {
        await app.undoInbound(e);
        const undone = await domainState(app);
        if (sameState(after, undone)) return "undoInbound changed nothing, so a redelivery that applies the event again cannot show";
        after = undone;
      }
      const again = await deliver(app, e, { at: now() - 30 });
      if (!is2xx(again)) return `redelivery got ${again}; acknowledge a duplicate so the bus stops retrying it`;
      if (sameState(after, await domainState(app))) return null;
      return app.undoInbound ? `redelivery of (${e.orgid}, ${e.id}) applied the event again over the change undoInbound made; record each (org, event id) and skip a repeat` : `redelivery of (${e.orgid}, ${e.id}) changed the app's state`;
    }
  },
  {
    // A quiet watch (ADR 0039) ends in a notice the app must take like any delivery: acknowledged, and the same
    // notice again (the bus delivers at least once) changes nothing. A watch with no subscription to the notice is
    // a watch nobody hears.
    id: "webhook.quiet-notice-idempotent",
    needs: ["receiveWebhook", "webhookSecret"],
    notFor: (m) => m.events.subscribes.some((s) => s.quiet) ? null : "the manifest declares no quiet watch",
    async run(app, _iss, _appId, m) {
      if (!subscribesTo(m, QUIET_TYPE)) return `the manifest declares a quiet watch but no subscription receives ${QUIET_TYPE}, so its notice reaches nobody`;
      const notice = quietNotice(m);
      const first = await deliver(app, notice);
      if (!is2xx(first)) return `a quiet notice got ${first}; the bus would retry it and then dead-letter it`;
      const after = app.snapshot ? await domainState(app) : void 0;
      const again = await deliver(app, notice, { at: now() - 30 });
      if (!is2xx(again)) return `the same quiet notice again got ${again}; acknowledge a duplicate so the bus stops retrying it`;
      if (app.snapshot && !sameState(after, await domainState(app))) return `the same quiet notice (${notice.orgid}, ${notice.id}) again changed the app's state; record each (org, event id) and skip a repeat`;
      return null;
    }
  },
  {
    // With ordering declared, the same events for one record, numbered by subjectseq as the bus numbers them,
    // delivered out of order (and one twice) end in the same state.
    id: "webhook.out-of-order-converges",
    needs: ["receiveWebhook", "webhookSecret", "ordering"],
    async run(app, _iss, _appId, m) {
      const runs = [];
      for (const key of ["conformance-a", "conformance-b"]) {
        const raw = await app.ordering.events(key);
        const events = [];
        for (const [i, r] of raw.entries()) {
          const e = envelopeOf(r, `ordering.events("${key}")[${i}]`);
          if (typeof e === "string") return e;
          if (!subscribesTo(m, e.type)) return `${e.type} is not in events.subscribes`;
          events.push({ ...e, subjectseq: i + 1 });
        }
        if (events.length < 3) return `ordering.events("${key}") returned ${events.length} events; give at least three for one record`;
        if (!events[0].subject || events.some((e) => e.subject !== events[0].subject)) return `ordering.events("${key}") must name one record in every event's subject`;
        runs.push(events);
      }
      const [a, b] = runs;
      const subjectA = a[0].subject;
      const subjectB = b[0].subject;
      if (subjectA === subjectB) return "ordering.events must give a different record for each key";
      if (a.length !== b.length) return "ordering.events must give the same sequence for each key";
      if (new Set([...a, ...b].map((e) => e.id)).size !== a.length * 2) return "ordering.events must give every event its own id";
      const before = await app.ordering.state(subjectA);
      const fail = await deliverAll(app, a);
      if (fail) return `in order: ${fail}`;
      const stateA = await app.ordering.state(subjectA);
      if (sameState(before, stateA)) return "delivering the events in order changed nothing for the record";
      const shuffled = [b[0], ...b.slice(1).reverse(), b[1]];
      const failB = await deliverAll(app, shuffled);
      if (failB) return `out of order: ${failB}`;
      const stateB = await app.ordering.state(subjectB);
      const want = canonicalJson(stateA);
      const got = canonicalJson(stateB).replaceAll(subjectB, subjectA).replaceAll("conformance-b", "conformance-a");
      return want === got ? null : `out of order the record ended as ${got}, in order as ${want}`;
    }
  },
  {
    id: "lifecycle.member-removed-ends-access",
    needs: ["receiveWebhook", "webhookSecret", "members"],
    ...needsLifecycle(ACCOUNTS_EVENT_TYPES.memberRemoved),
    async run(app) {
      const userId = "usr_conformance_removed";
      await app.members.seed({ org: TEST_ORG.id, userId, role: "member", ...person("removed") });
      if (await app.members.role(TEST_ORG.id, userId) !== "member") return "members.seed did not make the person a member, so removal cannot be checked";
      const problem = await deliverOk(app, removed(TEST_ORG.id, TEST_ORG.id, userId, "member"), "member.removed");
      if (problem) return problem;
      const role = await app.members.role(TEST_ORG.id, userId);
      return role === null ? null : `after member.removed the person still holds ${role}`;
    }
  },
  {
    // A role change sets exactly the role Accounts names, and never creates a membership the app does not hold.
    id: "lifecycle.role-change-never-widens",
    needs: ["receiveWebhook", "webhookSecret", "members"],
    ...needsLifecycle(ACCOUNTS_EVENT_TYPES.memberRoleChanged),
    async run(app) {
      const userId = "usr_conformance_demoted";
      await app.members.seed({ org: TEST_ORG.id, userId, role: "admin", ...person("demoted") });
      const problems = [];
      const p1 = await deliverOk(app, roleChanged(TEST_ORG.id, TEST_ORG.id, userId, "member", "admin"), "member.role_changed");
      if (p1) return p1;
      const demoted = await app.members.role(TEST_ORG.id, userId);
      if (demoted !== "member") problems.push(`admin demoted to member holds ${demoted}`);
      const stranger = "usr_conformance_stranger";
      await deliver(app, roleChanged(TEST_ORG.id, TEST_ORG.id, stranger, "owner", "member"));
      const granted = await app.members.role(TEST_ORG.id, stranger);
      if (granted !== null) problems.push(`a role change for a person the app never held made them ${granted}`);
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    // Role changes arrive in any order. Accounts stamps each with the membership's version, and a
    // late one older than what the app applied must not stand (specs/tla/MemberLifecycle.tla).
    id: "lifecycle.role-change-out-of-order",
    needs: ["receiveWebhook", "webhookSecret", "members"],
    ...needsLifecycle(ACCOUNTS_EVENT_TYPES.memberRoleChanged),
    async run(app) {
      const userId = "usr_conformance_reordered";
      await app.members.seed({ org: TEST_ORG.id, userId, role: "member", ...person("reordered") });
      const p1 = await deliverOk(app, roleChanged(TEST_ORG.id, TEST_ORG.id, userId, "member", "admin", 3), "member.role_changed (version 3)");
      if (p1) return p1;
      const p2 = await deliverOk(app, roleChanged(TEST_ORG.id, TEST_ORG.id, userId, "admin", "member", 2), "member.role_changed (version 2, delivered late)");
      if (p2) return p2;
      const role = await app.members.role(TEST_ORG.id, userId);
      return role === "member" ? null : `after a role change to member (membershipVersion 3) and a late one to admin (membershipVersion 2) the person holds ${role}; keep the newest membershipVersion applied per workspace and person (membershipChangeApplies in @admetos/contracts) and refuse older changes`;
    }
  },
  {
    // ADR 0042: a person's teams are part of their footing. Each event carries the whole footing at
    // its membership version; an app replaces what it holds with the newest and never merges.
    id: "lifecycle.team-footing-out-of-order",
    needs: ["receiveWebhook", "webhookSecret", "members", "teams"],
    ...needsLifecycle(ACCOUNTS_EVENT_TYPES.memberTeamsChanged),
    async run(app) {
      const userId = "usr_conformance_teamed";
      await app.members.seed({ org: TEST_ORG.id, userId, role: "member", ...person("teamed") });
      const [t1, t2] = [CONFORMANCE_TEAMS.design, CONFORMANCE_TEAMS.support];
      const steps = [
        [teamsChanged(TEST_ORG.id, userId, "member", [t1, t2], 3), "member.teams_changed (version 3)"],
        [teamsChanged(TEST_ORG.id, userId, "member", [t1], 2), "member.teams_changed (version 2, delivered late)"],
        [roleChanged(TEST_ORG.id, TEST_ORG.id, userId, "admin", "member", 4, [t2]), "member.role_changed (version 4)"],
        [teamsChanged(TEST_ORG.id, userId, "member", [t1, t2], 3), "member.teams_changed (version 3, again)"]
      ];
      for (const [e, what] of steps) {
        const p = await deliverOk(app, e, what);
        if (p) return p;
      }
      const problems = [];
      const teams = [...await app.teams(TEST_ORG.id, userId) ?? []].sort();
      if (JSON.stringify(teams) !== JSON.stringify([t2]))
        problems.push(`after the footing at version 4 (teams [${t2}]) the app holds [${teams.join(", ")}]; replace a person's teams with the newest footing (membershipChangeApplies), never merge`);
      const role = await app.members.role(TEST_ORG.id, userId);
      if (role !== "admin") problems.push(`after the footing at version 4 (admin) the person holds ${role}`);
      const stranger = "usr_conformance_teamstranger";
      await deliver(app, teamsChanged(TEST_ORG.id, stranger, "owner", [t1], 7));
      const granted = await app.members.role(TEST_ORG.id, stranger);
      if (granted !== null) problems.push(`member.teams_changed for a person the app never held made them ${granted}`);
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    // The person's name, each part of it and their address are gone from everything the app holds; the work they did stays.
    id: "lifecycle.person-erased-replaces-names",
    needs: ["receiveWebhook", "webhookSecret", "members", "snapshot"],
    ...needsLifecycle(ACCOUNTS_EVENT_TYPES.personErased),
    async run(app, _iss, _appId, m) {
      const userId = "usr_conformance_erased";
      const who = person("erased");
      await app.members.seed({ org: TEST_ORG.id, userId, role: "member", ...who });
      const names = [who.name, ...nameParts(who.name)];
      const found = (s, xs, without = "") => {
        const text = JSON.stringify(s ?? null).toLowerCase().replaceAll(without, "");
        return xs.filter((x) => text.includes(x.toLowerCase()));
      };
      if (!found(await app.snapshot(), names, who.email).length) return `the snapshot does not show the seeded person's name (${who.name}, or ${who.givenName} or ${who.familyName} alone), so erasure cannot be checked: members.seed must store the name as sign-in does`;
      const work = await app.members.workRecords(TEST_ORG.id);
      if (work < 1) return "members.seed must give the person one work record, so its survival can be checked";
      if (subscribesTo(m, ACCOUNTS_EVENT_TYPES.memberRemoved)) {
        const p2 = await deliverOk(app, removed(TEST_ORG.id, TEST_ORG.id, userId, "member", "left"), "member.removed");
        if (p2) return p2;
      }
      const p = await deliverOk(app, erased(TEST_ORG.id, TEST_ORG.id, userId), "person.erased");
      if (p) return p;
      const problems = [];
      const left = found(await app.snapshot(), [...names, who.email]);
      if (left.length) problems.push(`still holds ${left.join(" and ")}`);
      const kept = await app.members.workRecords(TEST_ORG.id);
      if (kept < work) problems.push(`work records went from ${work} to ${kept}; erasure replaces names and keeps the work`);
      const role = await app.members.role(TEST_ORG.id, userId);
      if (role !== null) problems.push(`the erased person still holds ${role}`);
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    // A lifecycle payload whose data.org is not the envelope's org is ignored, whichever of the two is the app's.
    id: "lifecycle.cross-org-ignored",
    needs: ["receiveWebhook", "webhookSecret", "members", "snapshot"],
    notFor: (m) => LIFECYCLE.some((t) => subscribesTo(m, t)) ? null : "the manifest subscribes to no Accounts lifecycle event",
    required: (m) => LIFECYCLE.some((t) => subscribesTo(m, t)) ? "subscribes to Accounts lifecycle events" : null,
    async run(app, iss, appId, m) {
      const userId = "usr_conformance_crossorg";
      await app.members.seed({ org: TEST_ORG.id, userId, role: "admin", ...person("crossorg") });
      const agent = { id: "agt_conformance_crossorg", name: "Conformance Agent" };
      const agentCheck = m.auth.agents && app.acceptsAgentToken ? async () => {
        const answer = await app.acceptsAgentToken(await iss.agentToken({ audience: appAudience(appId), agent }));
        return answer === true || answer === "agent";
      } : void 0;
      if (agentCheck && app.seedAgent) await app.seedAgent(TEST_ORG.id, agent);
      const sessionBefore = app.sessionLive ? await app.sessionLive(TEST_ORG.id, userId) : false;
      const agentBefore = agentCheck ? await agentCheck() : false;
      const before = await domainState(app);
      const variants = [
        [TEST_ORG.id, OTHER_ORG_ID],
        [OTHER_ORG_ID, TEST_ORG.id]
      ];
      for (const [envelopeOrg, dataOrg] of variants) {
        if (subscribesTo(m, ACCOUNTS_EVENT_TYPES.memberRemoved)) await deliver(app, removed(envelopeOrg, dataOrg, userId, "admin"));
        if (subscribesTo(m, ACCOUNTS_EVENT_TYPES.memberRoleChanged)) await deliver(app, roleChanged(envelopeOrg, dataOrg, userId, "member", "admin"));
        if (subscribesTo(m, ACCOUNTS_EVENT_TYPES.personErased)) await deliver(app, erased(envelopeOrg, dataOrg, userId));
        if (subscribesTo(m, ACCOUNTS_EVENT_TYPES.organizationDeleted)) await deliver(app, orgDeleted(envelopeOrg, dataOrg));
        if (subscribesTo(m, ACCOUNTS_EVENT_TYPES.installationRemoved)) await deliver(app, installationRemoved(envelopeOrg, dataOrg, appId));
        if (subscribesTo(m, ACCOUNTS_EVENT_TYPES.agentRevoked)) await deliver(app, agentRevoked(envelopeOrg, dataOrg, agent.id));
      }
      const problems = [];
      const role = await app.members.role(TEST_ORG.id, userId);
      if (role !== "admin") problems.push(`the person's role became ${role}`);
      if (sessionBefore && !await app.sessionLive(TEST_ORG.id, userId)) problems.push("the person's session ended");
      if (agentBefore && !await agentCheck()) problems.push("an agent's token was refused");
      if (!sameState(before, await domainState(app))) problems.push(`the app's state changed${app.bookkeeping?.length ? ` outside bookkeeping (${app.bookkeeping.join(", ")})` : ""}`);
      return problems.length ? `a payload for another workspace was applied: ${problems.join("; ")}` : null;
    }
  },
  {
    // An app that signs people in holds their access to a workspace: it must hear when the workspace or its installation ends.
    id: "lifecycle.org-end-declared",
    needs: [],
    notFor: (m) => holdsSessions(m) ? null : "the app holds no Admetos sessions or person tokens",
    async run(_app, _iss, _appId, m) {
      const missing = ORG_END.filter((t) => !subscribesTo(m, t));
      if (!missing.length) return null;
      return `the app ${holdsSessions(m)}, so its sessions and tokens in a workspace must end with the workspace or its installation: add ${missing.join(" and ")} to events.subscribes and end that workspace's access on each`;
    }
  },
  {
    // An app that holds agents must stop one when Accounts revokes it, not when its token expires.
    id: "lifecycle.agent-revoked-declared",
    needs: [],
    notFor: (m) => holdsAgents(m) ? null : "the manifest declares no agents: no auth.agents and no object that is an agent",
    async run(_app, _iss, _appId, m) {
      if (subscribesTo(m, ACCOUNTS_EVENT_TYPES.agentRevoked)) return null;
      return `the app ${holdsAgents(m)}: add ${ACCOUNTS_EVENT_TYPES.agentRevoked} to events.subscribes and refuse the agent on it`;
    }
  },
  {
    // The workspace is gone: its sessions, person tokens and agent tokens are refused at once.
    id: "lifecycle.organization-deleted-ends-access",
    needs: ["receiveWebhook", "webhookSecret", "members", "sessionLive"],
    ...needsLifecycle(ACCOUNTS_EVENT_TYPES.organizationDeleted),
    run: (app, iss, appId, m) => endsAccess(app, iss, appId, m, "deleted", orgDeleted(ENDING_ORGS.deleted, ENDING_ORGS.deleted), "organization.deleted")
  },
  {
    // The app was removed from the workspace: the same, for its own appId.
    id: "lifecycle.installation-removed-ends-access",
    needs: ["receiveWebhook", "webhookSecret", "members", "sessionLive"],
    ...needsLifecycle(ACCOUNTS_EVENT_TYPES.installationRemoved),
    run: (app, iss, appId, m) => endsAccess(app, iss, appId, m, "uninstalled", installationRemoved(ENDING_ORGS.uninstalled, ENDING_ORGS.uninstalled, appId), `installation.removed for ${appId}`)
  },
  {
    // Another app's removal is about that app: nothing of this app's changes, an app id that merely starts with its own included.
    id: "lifecycle.other-app-removal-ignored",
    needs: ["receiveWebhook", "webhookSecret", "members", "sessionLive", "snapshot"],
    ...needsLifecycle(ACCOUNTS_EVENT_TYPES.installationRemoved),
    async run(app, iss, appId, m) {
      const org = ENDING_ORGS.otherapp;
      const others = ["conformance-other", `${appId}-legacy`];
      const what = `installation.removed for ${others.join(" and ")}`;
      await seedAccess(app, m, "otherapp");
      const refused = closedBefore(await readAccess(app, iss, appId, m, "otherapp"), org, what);
      if (refused) return refused;
      const before = await domainState(app);
      for (const other of others) {
        const problem = await deliverOk(app, installationRemoved(org, org, other), `installation.removed for ${other}`);
        if (problem) return problem;
      }
      const problems = [];
      const closed = accessWhere(await readAccess(app, iss, appId, m, "otherapp"), false);
      if (closed.length) problems.push(`${closed.join(" and ")} stopped opening the app`);
      if (!sameState(before, await domainState(app))) problems.push(`the app's state changed${app.bookkeeping?.length ? ` outside bookkeeping (${app.bookkeeping.join(", ")})` : ""}`);
      return problems.length ? `${what} was applied as if it were ${appId}'s: ${problems.join("; ")}; act only when data.appId is ${appId}` : null;
    }
  },
  {
    // Accounts' kill switch: the agent's tokens are refused at once, other agents keep working, and Govern
    // reporting it active again does not lift it (ADR 0020: only a block Govern's own status put on lifts).
    id: "lifecycle.agent-revoked-ends-access",
    needs: ["receiveWebhook", "webhookSecret", "acceptsAgentToken"],
    notFor: (m) => !subscribesTo(m, ACCOUNTS_EVENT_TYPES.agentRevoked) ? `the manifest does not subscribe to ${ACCOUNTS_EVENT_TYPES.agentRevoked}` : m.auth.agents ? null : "the manifest accepts no agent tokens (auth.agents), so there is no agent token to refuse",
    required: (m) => subscribesTo(m, ACCOUNTS_EVENT_TYPES.agentRevoked) && m.auth.agents ? `subscribes to ${ACCOUNTS_EVENT_TYPES.agentRevoked} and accepts agent tokens` : null,
    async run(app, iss, appId, m) {
      const audience = appAudience(appId);
      const accepted = async (agent) => {
        const answer = await app.acceptsAgentToken(await iss.agentToken({ audience, agent }));
        return answer === true || answer === "agent";
      };
      if (app.seedAgent) await app.seedAgent(TEST_ORG.id, REVOKED_AGENT);
      if (!await accepted(REVOKED_AGENT)) {
        return `a valid token for ${REVOKED_AGENT.id} was refused before agent.revoked arrived, so revocation cannot be checked: supply seedAgent when the app holds an agent only once it is registered`;
      }
      const problem = await deliverOk(app, agentRevoked(TEST_ORG.id, TEST_ORG.id, REVOKED_AGENT.id), "agent.revoked");
      if (problem) return problem;
      if (await accepted(REVOKED_AGENT)) return `after agent.revoked, ${REVOKED_AGENT.id}'s token was still accepted; refuse the agent at once, not when its token expires`;
      const problems = [];
      if (!await accepted()) problems.push(`after ${REVOKED_AGENT.id} was revoked, ${TEST_AGENT.id}'s token was refused; refuse the revoked agent alone`);
      if (subscribesTo(m, GOVERN_AGENT_STATUS_CHANGED)) {
        const p = await deliverOk(app, governActive(TEST_ORG.id, REVOKED_AGENT.id), "agent.status_changed to active");
        if (p) problems.push(p);
        else if (await accepted(REVOKED_AGENT)) problems.push(`Govern reporting ${REVOKED_AGENT.id} active lifted Accounts' revocation; lift only a block Govern's own status change put on (ADR 0020)`);
      }
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    // A source that honours holds hears both halves, or a pause it cannot release.
    id: "registry.holds-declared",
    needs: [],
    notFor: (m) => subscribesTo(m, AGENT_HOLD_TYPES.held) || subscribesTo(m, AGENT_HOLD_TYPES.released) ? null : "the manifest does not subscribe to the registry's holds (ADR 0055)",
    async run(_app, _iss, _appId, m) {
      const missing = [AGENT_HOLD_TYPES.held, AGENT_HOLD_TYPES.released].filter((t) => !subscribesTo(m, t));
      return missing.length ? `add ${missing.join(" and ")} to events.subscribes: a source that honours holds must hear both` : null;
    }
  },
  {
    // A hold stops the agent at once, a newer release lets it work again, and an older notice changes nothing.
    id: "registry.holds-honoured",
    needs: ["receiveWebhook", "webhookSecret", "acceptsAgentToken", "agentUrn"],
    notFor: (m) => !subscribesTo(m, AGENT_HOLD_TYPES.held) ? `the manifest does not subscribe to ${AGENT_HOLD_TYPES.held}` : m.auth.agents ? null : "the manifest accepts no agent tokens (auth.agents), so there is no agent token to refuse",
    required: (m) => subscribesTo(m, AGENT_HOLD_TYPES.held) && m.auth.agents ? `subscribes to ${AGENT_HOLD_TYPES.held} and accepts agent tokens` : null,
    async run(app, iss, appId) {
      const audience = appAudience(appId);
      const accepted = async () => {
        const answer = await app.acceptsAgentToken(await iss.agentToken({ audience, agent: HELD_AGENT }));
        return answer === true || answer === "agent";
      };
      if (app.seedAgent) await app.seedAgent(TEST_ORG.id, HELD_AGENT);
      const urn = await app.agentUrn(TEST_ORG.id, HELD_AGENT);
      if (!await accepted()) return `a valid token for ${HELD_AGENT.id} was refused before any hold, so holds cannot be checked: supply seedAgent when the app holds an agent only once it is registered`;
      let p = await deliverOk(app, await agentHoldNotice(urn, { kind: "pause", seq: 1 }), "agent.held");
      if (p) return p;
      if (await accepted()) return `after agent.held (pause) for ${urn}, ${HELD_AGENT.id}'s token was still accepted; pause the agent the hold names`;
      p = await deliverOk(app, await agentHoldNotice(urn, { kind: "release", seq: 2 }), "agent.released");
      if (p) return p;
      if (!await accepted()) return `after agent.released (seq 2) for a pause the hold put on, ${HELD_AGENT.id}'s token was still refused; resume what the hold paused`;
      p = await deliverOk(app, await agentHoldNotice(urn, { kind: "pause", seq: 1 }, TEST_ORG.id).then((e) => ({ ...e, id: `${e.id}r` })), "a late agent.held");
      if (p) return p;
      if (!await accepted()) return `a hold with seq 1, delivered after the release with seq 2, paused ${HELD_AGENT.id} again; apply a notice only when its seq is above the last applied (holdNoticeApplies)`;
      return null;
    }
  }
];
async function deliverAll(app, events) {
  const queue = events.map((e) => ({ e, tries: 0 }));
  while (queue.length) {
    const next = queue.shift();
    const status = await deliver(app, next.e);
    if (is2xx(status)) continue;
    if (++next.tries >= 5) return `${next.e.type} (subjectseq ${next.e.subjectseq}) got ${status} five times`;
    queue.push(next);
  }
  return null;
}

// platform/packages/conformance/src/bus.ts
var FAKE_TOKEN_TTL_SECONDS = 300;
var b64url = (s) => btoa(s).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
function recordingBus(opts) {
  const eventsUrl = opts.eventsUrl ?? "https://events.conformance.invalid";
  const granted = opts.scopes ?? ["events:publish", "events:subscribe"];
  const tokens = [];
  const subscriptions = [];
  const secrets = {};
  const requests = [];
  const sent = [];
  const stored = [];
  const refusals = [];
  const keys = /* @__PURE__ */ new Map();
  let failing = 0;
  let mode = "ok";
  let attempts = 0;
  let created = 0;
  const publish = (body, request) => {
    const attempt = attempts++;
    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      refusals.push("body is not JSON");
      return { status: 400, json: { error: "invalid json" } };
    }
    const batch = parsed.events;
    if (!Array.isArray(batch) || batch.length === 0) {
      refusals.push("body has no events array");
      return { status: 400, json: { error: "events required" } };
    }
    if (failing > 0 || mode === "unavailable") {
      if (failing > 0) failing--;
      for (const event of batch) sent.push({ attempt, status: 503, event, request });
      return { status: 503, json: { error: "unavailable" } };
    }
    if (mode === "refuse") {
      for (const event of batch) sent.push({ attempt, status: 422, event, request });
      refusals.push("refused: cycle");
      return { status: 422, json: { error: "causal cycle", code: "cycle" } };
    }
    const problems = [];
    const events = [];
    batch.forEach((input, i) => {
      const e = EventEnvelope.safeParse(input);
      if (!e.success) return problems.push(`events[${i}]: ${e.error.issues.map((x) => `${x.path.join(".")} ${x.message}`).join(", ")}`);
      if (appFromSource(e.data.source) !== opts.app || appFromType(e.data.type) !== opts.app) return problems.push(`events[${i}]: ${opts.app} may not publish ${e.data.type} from ${e.data.source}`);
      events.push(e.data);
    });
    if (problems.length) {
      refusals.push(...problems);
      for (const event of batch) sent.push({ attempt, status: 400, event, request });
      return { status: 400, json: { error: problems.join("; ") } };
    }
    const accepted = [];
    const deduplicated = {};
    for (const e of events) {
      sent.push({ attempt, status: 200, event: e, request });
      const key = `${e.orgid}\0${e.idempotencykey ? `k:${e.idempotencykey}` : `i:${e.id}`}`;
      const first = keys.get(key);
      if (first) {
        accepted.push(first);
        if (first !== e.id) deduplicated[e.id] = first;
        continue;
      }
      keys.set(key, e.id);
      stored.push(e);
      accepted.push(e.id);
    }
    return { status: 200, json: { accepted, deduplicated } };
  };
  const token = (body, headers) => {
    const form = new URLSearchParams(body);
    const basic = /^basic\s+(.+)$/i.exec(headers.authorization ?? "");
    const clientId = basic ? decodeURIComponent(atob(basic[1]).split(":")[0] ?? "") : form.get("client_id") ?? "";
    if (!clientId) return { status: 401, json: { error: "invalid_client" } };
    const grantType = form.get("grant_type") ?? "";
    if (grantType !== "client_credentials" && grantType !== "refresh_token") return { status: 400, json: { error: "unsupported_grant_type" } };
    if (grantType === "refresh_token" && !form.get("refresh_token")) return { status: 400, json: { error: "invalid_request" } };
    const org = form.get("org");
    if (grantType === "client_credentials" && !org) return { status: 400, json: { error: "invalid_request", error_description: "org is required" } };
    const resource = form.get("resource") ?? appAudience(opts.app);
    const asked = form.get("scope")?.split(/\s+/).filter(Boolean);
    const scope = (asked ? granted.filter((s) => asked.includes(s)) : granted).join(" ");
    if (!scope) return { status: 400, json: { error: "invalid_scope" } };
    const iat = Math.floor(Date.now() / 1e3);
    const claims = { iss: opts.issuer ?? ADMETOS_ISSUER, sub: clientId, aud: resource, client_id: clientId, app: opts.app, scope, iat, exp: iat + FAKE_TOKEN_TTL_SECONDS, jti: crypto.randomUUID(), ...org ? { org: { id: org, slug: org, name: org, role: "app" } } : {} };
    const accessToken = `${b64url(JSON.stringify({ alg: "ES256", typ: "at+jwt", kid: "conformance-bus" }))}.${b64url(JSON.stringify(claims))}.${b64url("not-signed")}`;
    tokens.push({ grantType, clientId, org, resource, scope, accessToken });
    return {
      status: 200,
      json: {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: FAKE_TOKEN_TTL_SECONDS,
        scope,
        ...grantType === "refresh_token" ? { refresh_token: `rt_conformance_${crypto.randomUUID()}` } : {}
      }
    };
  };
  const subscriptionsApi = (method, id, body, headers) => {
    const org = bearerOrg(headers.authorization);
    const mine = subscriptions.filter((s) => s.org === org);
    if (id === void 0 && method === "GET")
      return { status: 200, json: { subscriptions: mine.map((s) => ({ id: s.id, filter: s.filter, endpoint: s.endpoint, createdAt: s.createdAt, ...s.quiet ? { quiet: s.quiet } : {}, status: "active", disabledAt: null, disabledReason: null })) } };
    if (id === void 0 && method === "POST") {
      let input;
      try {
        input = JSON.parse(body);
      } catch {
        return { status: 400, json: { error: "body must be {filter, endpoint}" } };
      }
      if (typeof input.filter !== "string" || !input.filter || typeof input.endpoint !== "string" || !/^https:\/\//.test(input.endpoint)) return { status: 400, json: { error: "body must be {filter, endpoint}" } };
      const quiet = input.quiet === void 0 ? void 0 : QuietWatch.safeParse(input.quiet);
      if (quiet && !quiet.success) return { status: 400, json: { error: "quiet must be {after_seconds, match?}", issues: quiet.error.issues } };
      const sub = { id: `sub_conformance${++created}`, filter: input.filter, endpoint: input.endpoint, createdAt: Date.now(), ...quiet ? { quiet: quiet.data } : {} };
      const secret = `whsec_conformance_${crypto.randomUUID().replaceAll("-", "")}`;
      subscriptions.push({ ...sub, org });
      secrets[sub.id] = secret;
      return { status: 201, json: { ...sub, secret } };
    }
    if (id !== void 0 && method === "DELETE") {
      const i = subscriptions.findIndex((s) => s.id === id && s.org === org);
      if (i === -1) return { status: 404, json: { error: "not found" } };
      subscriptions.splice(i, 1);
      return { status: 204 };
    }
    return { status: 405, json: { error: "method not allowed" } };
  };
  const isTokenEndpoint = (url) => url.pathname === "/oauth2/token" && (opts.issuer === void 0 || url.origin === new URL(opts.issuer).origin);
  const fakeFetch = async (input, init) => {
    const req = new Request(input, init);
    const body = req.method === "GET" || req.method === "HEAD" ? "" : await req.text();
    const headers = {};
    req.headers.forEach((v, k) => headers[k] = v);
    const request = requests.push({ url: req.url, method: req.method, headers, body, deadline: init?.signal != null }) - 1;
    if (mode === "down") throw new TypeError("fetch failed: the conformance bus is down");
    const url = new URL(req.url);
    if (req.method === "POST" && req.url === `${eventsUrl}/v1/events`) {
      const { status, json } = publish(body, request);
      return Response.json(json, { status });
    }
    if (req.method === "POST" && isTokenEndpoint(url)) {
      const { status, json } = token(body, headers);
      return Response.json(json, { status, headers: { "cache-control": "no-store" } });
    }
    const sub = req.url.startsWith(`${eventsUrl}/v1/subscriptions`) ? /^\/v1\/subscriptions(?:\/([^/]+))?$/.exec(url.pathname) : null;
    if (sub) {
      const { status, json } = subscriptionsApi(req.method, sub[1], body, headers);
      return json === void 0 ? new Response(null, { status }) : Response.json(json, { status });
    }
    return Response.json({});
  };
  return {
    fetch: fakeFetch,
    eventsUrl,
    requests,
    sent,
    stored,
    refusals,
    tokens,
    subscriptions,
    secrets,
    secretFor(event) {
      const sub = [...subscriptions].reverse().find((s) => matchesFilter(s.filter, event.type) && (s.org === null || s.org === event.orgid));
      return sub ? secrets[sub.id] : void 0;
    },
    failNext(n) {
      failing = n;
    },
    setMode(m) {
      mode = m;
    },
    reactionProblems(trigger, since = 0, only) {
      const problems = [];
      const hop = trigger.hopcount ?? 0;
      const correlation = trigger.correlationid ?? trigger.id;
      const entries = sent.slice(since).filter((s) => !only || only.includes(s));
      entries.forEach((entry) => {
        const e = EventEnvelope.safeParse(entry.event);
        if (!e.success) return;
        const where = `sent[${sent.indexOf(entry)}] ${e.data.type}`;
        if (!e.data.idempotencykey) problems.push(`${where}: no idempotencykey`);
        if (e.data.causationid !== trigger.id) problems.push(`${where}: causationid is ${e.data.causationid ?? "absent"}, not the trigger ${trigger.id}`);
        if (e.data.correlationid !== correlation) problems.push(`${where}: correlationid is ${e.data.correlationid ?? "absent"}, not ${correlation}`);
        if ((e.data.hopcount ?? 0) <= hop) problems.push(`${where}: hopcount ${e.data.hopcount ?? 0} is not above the trigger's ${hop}`);
      });
      return problems;
    }
  };
}
function bearerOrg(authorization) {
  const token = /^bearer\s+(\S+)$/i.exec(authorization ?? "")?.[1];
  const payload = token?.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof claims.org?.id === "string" ? claims.org.id : null;
  } catch {
    return null;
  }
}
function untracedRequests(requests) {
  return requests.filter((r) => !parseTraceparent(r.headers.traceparent)).map((r) => `${r.method} ${r.url}`);
}

// platform/packages/conformance/src/outbound.ts
var TRIGGER_HOP = 2;
var ORIGIN_ID = "evt_conformance_origin";
var byCausation = (event, trigger) => trigger === void 0 || event.causationid === trigger.id;
function bySubject(subjects) {
  return (event, trigger) => event.subject !== void 0 && (typeof subjects === "function" ? subjects(trigger) : subjects).includes(event.subject);
}
var traceOf = (traceparent) => parseTraceparent(traceparent)?.traceId;
function windowOf(bus, attribute, trigger) {
  const own = traceOf(trigger?.traceparent);
  const earlier = (traceparent) => {
    const t = traceOf(traceparent);
    return t !== own && isDeliveredTrace(t);
  };
  const keep = (e) => attribute ? attribute(e, trigger) : !(earlier(e.traceparent) && e.causationid !== void 0 && e.causationid !== trigger?.id);
  const mine = (event) => {
    const e = EventEnvelope.safeParse(event);
    return !e.success || keep(e.data);
  };
  const sent = bus.sent.filter((s) => mine(s.event));
  const stored = bus.stored.filter(keep);
  const kept = new Set(sent.map((s) => s.request));
  const publishes2 = new Set(bus.sent.map((s) => s.request));
  const leftOut = attribute && trigger ? excludedTraces(bus, sent, stored, own) : /* @__PURE__ */ new Set();
  return {
    sent,
    stored,
    requests: bus.requests.filter((q, i) => {
      if (publishes2.has(i)) return kept.has(i);
      const t = traceOf(q.headers.traceparent);
      return !(trigger && earlier(q.headers.traceparent)) && !(t !== void 0 && leftOut.has(t));
    }),
    ignored: bus.sent.length - sent.length
  };
}
function excludedTraces(bus, sent, stored, own) {
  const envelopeTrace = (event) => {
    const tp = event?.traceparent;
    return traceOf(typeof tp === "string" ? tp : void 0);
  };
  const tracesOf = (s) => [envelopeTrace(s.event), traceOf(bus.requests[s.request]?.headers.traceparent)];
  const counted = /* @__PURE__ */ new Set([own, ...sent.flatMap(tracesOf), ...stored.map((e) => traceOf(e.traceparent))]);
  const keptSent = new Set(sent);
  const keptStored = new Set(stored);
  const out = /* @__PURE__ */ new Set();
  const add = (t) => {
    if (t !== void 0 && !counted.has(t)) out.add(t);
  };
  for (const s of bus.sent) if (!keptSent.has(s)) tracesOf(s).forEach(add);
  for (const e of bus.stored) if (!keptStored.has(e)) add(traceOf(e.traceparent));
  return out;
}
function reaction(app, ctx) {
  return ctx.memo("reaction", async () => {
    const e = envelopeOf(await app.inboundEvent(), "inboundEvent");
    if (typeof e === "string") return e;
    if (!subscribesTo(ctx.manifest, e.type)) return `inboundEvent type ${e.type} is not in events.subscribes`;
    const chain = [
      { actortype: "user", actorid: "usr_conformance_origin", fingerprint: stableHash("conformance-origin") },
      { actortype: "agent", actorid: "agt_conformance_relay", fingerprint: stableHash("conformance-relay") }
    ];
    const traceparent = `00-${freshTraceId(`trigger:${e.id}`)}-${PUBLISHER_SPAN_ID}-01`;
    const parsed = EventEnvelope.safeParse({ ...e, hopcount: TRIGGER_HOP, correlationid: ORIGIN_ID, originchain: formatOriginChain(chain), causationid: "evt_conformance_relay", traceparent });
    if (!parsed.success) return `inboundEvent cannot carry a causal chain: ${parsed.error.message}`;
    const trigger = parsed.data;
    const bus = platformBus(ctx);
    const platform = { fetch: bus.fetch, eventsUrl: bus.eventsUrl, issuer: ctx.iss.issuer };
    bus.failNext(1);
    const secret = await secretFor(app, trigger);
    const first = await delivery(secret, trigger);
    await app.react(first.body, first.headers, platform).catch(() => void 0);
    const firstSent = windowOf(bus, app.attribute, trigger).sent.length;
    const again = await delivery(secret, trigger, { at: Math.floor(Date.now() / 1e3) - 5 });
    await app.react(again.body, again.headers, platform).catch(() => void 0);
    if (!bus.sent.length) return "the reaction published nothing through the fake bus: react must publish through platform.fetch to platform.eventsUrl";
    const window = windowOf(bus, app.attribute, trigger);
    if (!window.sent.length) return app.attribute ? `the app sent ${window.ignored} events while reacting, and attribute named none of them as the reaction` : `the app sent ${window.ignored} events while reacting, all on earlier deliveries' traces with other causes: none of them is the reaction`;
    return { trigger, bus, window, redeliveredAt: firstSent };
  });
}
function platformBus(ctx) {
  const installable = installableScopes(ctx.manifest);
  return recordingBus({ app: ctx.appId, issuer: ctx.iss.issuer, ...installable.length ? { scopes: installable } : {} });
}
function selfInitiated(app, ctx) {
  return ctx.memo("publish", async () => {
    const bus = platformBus(ctx);
    await app.publish({ fetch: bus.fetch, eventsUrl: bus.eventsUrl, issuer: ctx.iss.issuer });
    return windowOf(bus, app.attribute, void 0);
  });
}
var OUTBOUND = ["react", "inboundEvent", "webhookSecret"];
var field = (r, pattern) => r.bus.reactionProblems(r.trigger, 0, r.window.sent).filter((p) => pattern.test(p));
var OUTBOUND_CHECKS = [
  {
    // Every reaction carries a key, and a retry or a redelivery sends the same keys, so the bus stores it once.
    id: "events.idempotency-key-stable",
    needs: [...OUTBOUND],
    async run(app, _iss, _appId, _m, ctx) {
      const r = await reaction(app, ctx);
      if (typeof r === "string") return r;
      const missing = field(r, /: no idempotencykey$/);
      if (missing.length) return missing.join("; ");
      const keysOf = (from, to) => new Set(r.window.sent.slice(from, to).map((s) => s.event.idempotencykey));
      const first = keysOf(0, r.redeliveredAt);
      const fresh = [...keysOf(r.redeliveredAt, r.window.sent.length)].filter((k) => !first.has(k));
      if (first.size && fresh.length) return `the redelivered trigger produced new keys (${fresh.join(", ")}); derive the key from the trigger, not the attempt`;
      if (!r.window.stored.length) return `no reaction was stored: the publish the bus failed was never sent again${r.bus.refusals.length ? ` (refused: ${r.bus.refusals.join("; ")})` : ""}`;
      return null;
    }
  },
  {
    id: "events.cause-carried",
    needs: [...OUTBOUND],
    async run(app, _iss, _appId, _m, ctx) {
      const r = await reaction(app, ctx);
      if (typeof r === "string") return r;
      const problems = field(r, /: (causationid|correlationid) /);
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    id: "events.hop-not-lowered",
    needs: [...OUTBOUND],
    async run(app, _iss, _appId, _m, ctx) {
      const r = await reaction(app, ctx);
      if (typeof r === "string") return r;
      const problems = field(r, /: hopcount /);
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    id: "trace.outbound-traceparent",
    needs: [...OUTBOUND],
    async run(app, _iss, _appId, _m, ctx) {
      const r = await reaction(app, ctx);
      if (typeof r === "string") return r;
      const bad = untracedRequests(r.window.requests);
      return bad.length ? `no valid traceparent on ${bad.join(", ")}` : null;
    }
  },
  {
    // The delivery's trace id goes on, under a span of the app's own, on every call and every event it publishes.
    id: "trace.inbound-continued",
    needs: [...OUTBOUND],
    async run(app, _iss, _appId, _m, ctx) {
      const r = await reaction(app, ctx);
      if (typeof r === "string") return r;
      const own = traceOf(r.trigger.traceparent);
      const problems = [];
      const continues = (tp) => {
        const t = parseTraceparent(tp);
        return t !== null && t.traceId === own && t.spanId !== DELIVERY_SPAN_ID && t.spanId !== PUBLISHER_SPAN_ID;
      };
      const which = (tp) => traceOf(tp) !== own && isDeliveredTrace(traceOf(tp)) ? `${tp} (an earlier delivery's trace)` : tp ?? "no traceparent";
      for (const q of r.window.requests) if (parseTraceparent(q.headers.traceparent) && !continues(q.headers.traceparent)) problems.push(`${q.method} ${q.url} carries ${which(q.headers.traceparent)}`);
      for (const e of r.window.stored) if (!continues(e.traceparent)) problems.push(`event ${e.type} carries ${which(e.traceparent)}`);
      return problems.length ? `not a new span of trace ${own}, the delivery's: ${problems.join("; ")}` : null;
    }
  },
  {
    // With no delivery to continue, the app starts a trace of its own: every call it makes to Admetos still carries one.
    id: "trace.self-initiated-traceparent",
    needs: ["publish"],
    async run(app, _iss, _appId, _m, ctx) {
      const bus = await selfInitiated(app, ctx);
      if (!bus.requests.length) return "publish made no calls through platform.fetch: run the app's own publish (and subscription and token calls) through it";
      const bad = untracedRequests(bus.requests);
      if (bad.length) return `no valid traceparent on ${bad.join(", ")}`;
      const reused = bus.requests.filter((q) => isDeliveredTrace(traceOf(q.headers.traceparent)));
      return reused.length ? `${reused.map((q) => `${q.method} ${q.url}`).join(", ")} continue a delivery's trace, but no delivery started this work` : null;
    }
  }
];

// platform/packages/conformance/src/policy.ts
async function listedTools(app) {
  const raw = await app.mcpTools();
  const tools = Array.isArray(raw) ? raw : raw?.tools;
  if (!Array.isArray(tools)) return "mcpTools must resolve to a tools/list result ({ tools: [...] }) or its tools array";
  const bad = tools.findIndex((t) => typeof t?.name !== "string");
  return bad === -1 ? tools : `mcpTools: tools[${bad}] has no name`;
}
var declarations = (m) => new Map((m.mcp?.tools ?? []).map((d) => [d.name, d]));
var irreversible = (d) => isIrreversibleEffect(d.effect) || d.irreversible === true;
var noMcp = (m) => m.mcp ? null : "the manifest declares no mcp";
var readsArguments = (m) => (m.mcp?.tools ?? []).filter((d) => declaredArguments(d).length > 0 || typeof d.compensation === "object" || d.observe !== void 0);
var RUNTIME_WORDS = [
  "deploy",
  "deploys",
  "deployment",
  "deployments",
  "redeploy",
  "rollback",
  "rollbacks",
  "migrate",
  "migration",
  "migrations",
  "infra",
  "infrastructure",
  "cluster",
  "clusters",
  "production",
  "prod",
  "staging"
];
function touchesRuntime(name2) {
  const words = name2.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[_.\-]+/);
  return words.some((w) => RUNTIME_WORDS.includes(w));
}
var typesOf = (p) => p && typeof p === "object" && p.type !== void 0 ? [p.type].flat() : null;
var POLICY_CHECKS = [
  {
    // An undeclared tool is treated as destructive and irreversible at the gateway; a conforming app declares them all.
    id: "policy.tools-declared",
    needs: ["mcpTools"],
    notFor: noMcp,
    required: (m) => m.mcp ? "declares mcp" : null,
    async run(app, _iss, _appId, m) {
      const tools = await listedTools(app);
      if (typeof tools === "string") return tools;
      const declared = declarations(m);
      const missing = tools.filter((t) => !declared.has(t.name)).map((t) => t.name);
      return missing.length ? `listed but not in mcp.tools: ${missing.join(", ")}` : null;
    }
  },
  {
    // Destructive and external are irreversible; a tool the app itself marks destructive is declared so,
    // and one it marks open-world (it reaches past the app: a search engine, a URL) is not declared a read.
    id: "policy.irreversible-declared",
    needs: [],
    notFor: noMcp,
    async run(app, _iss, _appId, m) {
      const problems = [];
      for (const d of m.mcp?.tools ?? []) {
        if (isIrreversibleEffect(d.effect) && d.irreversible === false) problems.push(`${d.name}: ${d.effect} is always irreversible, so irreversible: false contradicts it`);
      }
      if (app.mcpTools) {
        const tools = await listedTools(app);
        if (typeof tools === "string") return tools;
        const declared = declarations(m);
        for (const t of tools) {
          const d = declared.get(t.name);
          if (!d) continue;
          if (t.annotations?.openWorldHint === true && d.effect === "read") problems.push(`${t.name}: annotated openWorldHint but declared read; a tool that reaches past the app is external (ADR 0025)`);
          if (t.annotations?.destructiveHint !== true || t.annotations.readOnlyHint === true) continue;
          if (!irreversible(d)) problems.push(`${t.name}: annotated destructiveHint but declared ${d.effect} and reversible; declare it destructive, or irreversible: true`);
        }
      }
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    // A tool that spends money leaves the org and touches billing: effect external, area billing.
    id: "policy.spend-declared",
    needs: ["spendingTools"],
    notFor: noMcp,
    async run(app, _iss, _appId, m) {
      const declared = declarations(m);
      const problems = app.spendingTools.flatMap((name2) => {
        const d = declared.get(name2);
        if (!d) return [`${name2}: spends but is not in mcp.tools`];
        const wrong = [];
        if (d.effect !== "external") wrong.push(`effect is ${d.effect}, not external`);
        if (!(d.areas ?? []).includes("billing")) wrong.push("areas lacks billing");
        return wrong.length ? [`${name2}: ${wrong.join(", ")}`] : [];
      });
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    // ADR 0025's production rule reads the environment a tool declares. A tool whose name says it acts on a
    // deployed runtime and declares none is the rule asleep: say production, staging or development, or name
    // the argument that picks one (frontier F1, ADR 0031).
    id: "policy.environment-declared",
    needs: [],
    notFor: noMcp,
    async run(_app, _iss, _appId, m) {
      const missing = (m.mcp?.tools ?? []).filter((d) => d.effect !== "read" && d.environment === void 0 && touchesRuntime(d.name)).map((d) => d.name);
      return missing.length ? `act on a deployed runtime but declare no environment: ${missing.join(", ")}` : null;
    }
  },
  {
    // A fact, a count, a target or a call template names arguments; each must be one the tool takes, and a
    // count must be read from an array or an integer. An inverse or observing call's parameters must be the
    // named tool's own.
    id: "policy.declarations-match-tools",
    needs: ["mcpTools"],
    notFor: (m) => noMcp(m) ?? (readsArguments(m).length ? null : "no declaration in mcp.tools reads an argument or names another tool"),
    required: (m) => m.mcp && readsArguments(m).length ? "declares tools that read arguments" : null,
    async run(app, _iss, _appId, m) {
      const tools = await listedTools(app);
      if (typeof tools === "string") return tools;
      const listed2 = new Map(tools.map((t) => [t.name, t]));
      const problems = [];
      for (const d of readsArguments(m)) {
        const tool = listed2.get(d.name);
        if (!tool) {
          problems.push(`${d.name}: reads arguments but tools/list does not list it`);
          continue;
        }
        const props = tool.inputSchema?.properties ?? {};
        for (const { field: field2, argument } of declaredArguments(d)) {
          if (!Object.hasOwn(props, argument)) {
            problems.push(`${d.name}.${field2}: ${argument} is not an argument of ${d.name}`);
            continue;
          }
          const types = typesOf(props[argument]);
          if (field2.startsWith("cardinality.") && types && !types.some((t) => t === "array" || t === "integer")) problems.push(`${d.name}.${field2}: ${argument} is ${types.join(" or ")}, not an array or an integer`);
        }
        for (const f of d.facts ?? []) {
          const types = typesOf(props[f.argument]);
          if (!types || !Object.hasOwn(props, f.argument)) continue;
          const numeric = f.type === "count" || f.type === "amount";
          const fits = numeric ? types.includes("integer") || types.includes("number") : types.includes("string") || types.includes("array");
          if (!fits) problems.push(`${d.name}.facts.${f.name}: ${f.argument} is ${types.join(" or ")}, not ${numeric ? "an integer" : "a string or an array of them"}`);
        }
        for (const [field2, t] of [["compensation", d.compensation], ["observe", d.observe]]) {
          if (!t || typeof t !== "object") continue;
          const other = listed2.get(t.tool);
          if (!other) {
            problems.push(`${d.name}.${field2}: tools/list does not list ${t.tool}`);
            continue;
          }
          const theirs = other.inputSchema?.properties ?? {};
          for (const param of Object.keys(t.arguments)) if (!Object.hasOwn(theirs, param)) problems.push(`${d.name}.${field2}: ${param} is not an argument of ${t.tool}`);
        }
      }
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    // The gateway labels a caller after any tool not declared `output: "trusted"` answers it, and holds its
    // external, destructive, auth and secrets calls for a while (ADR 0040). A tool the app itself annotates
    // open-world reaches content from outside the org, so its output is never trusted.
    id: "policy.untrusted-output-declared",
    needs: ["mcpTools"],
    notFor: (m) => noMcp(m) ?? ((m.mcp?.tools ?? []).some((d) => d.output === "trusted") ? null : "no tool in mcp.tools declares output: trusted"),
    async run(app, _iss, _appId, m) {
      const tools = await listedTools(app);
      if (typeof tools === "string") return tools;
      const declared = declarations(m);
      const trusted = tools.filter((t) => t.annotations?.openWorldHint === true && declared.get(t.name)?.output === "trusted").map((t) => t.name);
      return trusted.length ? `annotated openWorldHint but declared output: trusted: ${trusted.join(", ")}; content from outside the org is untrusted (ADR 0040)` : null;
    }
  },
  {
    // A declared inverse must restore the record (ADR 0032 decision 8): call, observe, take back, observe. A record
    // that existed before the call must read as it did before, in the fields the call wrote; a record the call made
    // must be gone, or no longer as the call left it. The observing tool must show what the call wrote, or the
    // gateway's check before an undo (decision 5) compares nothing true.
    id: "policy.compensation-round-trip",
    needs: ["roundTrip"],
    notFor: (m) => noMcp(m) ?? (compensable(m).length ? null : "no tool in mcp.tools declares an inverse call"),
    async run(app, _iss, _appId, m) {
      const problems = [];
      const rt = app.roundTrip;
      for (const d of compensable(m)) {
        const inverse = d.compensation;
        if (!d.observe) {
          problems.push(`${d.name}: declares an inverse but no observe, so nothing shows it restores the record`);
          continue;
        }
        const args = await rt.arguments(d.name);
        if (!args) {
          problems.push(`${d.name}: roundTrip.arguments gave no arguments`);
          continue;
        }
        const read3 = async (template, call2) => {
          const built = buildCompensatingCall(template, call2);
          return built.ok ? resultOf(await rt.call(built.call.tool, built.call.arguments)) : void 0;
        };
        const before = buildCompensatingCall(d.observe, { arguments: args }).ok ? await read3(d.observe, { arguments: args }) : void 0;
        const made = resultOf(await rt.call(d.name, args));
        if (made.isError) {
          problems.push(`${d.name}: the call failed, so there is nothing to take back`);
          continue;
        }
        const call = { arguments: args, result: made.structuredContent };
        const after = await read3(d.observe, call);
        if (!after || after.isError) {
          problems.push(`${d.name}: ${d.observe.tool} could not read the record the call wrote`);
          continue;
        }
        const written = writtenFields(d.observe, call);
        const shown = changedFields(written, after.structuredContent, (f, now2) => canonicalJson(f.value) === canonicalJson(now2));
        if (shown.length) problems.push(`${d.name}: ${d.observe.tool} does not show what the call wrote at ${shown.join(", ")}`);
        const back = buildCompensatingCall(inverse, call);
        if (!back.ok) {
          problems.push(`${d.name}: the inverse's ${back.unresolved} names nothing in the call`);
          continue;
        }
        const undone = resultOf(await rt.call(back.call.tool, back.call.arguments));
        if (undone.isError) {
          problems.push(`${d.name}: ${back.call.tool} failed on the record the call wrote`);
          continue;
        }
        const final = await read3(d.observe, call);
        if (before && !before.isError) {
          const differs = written.filter((f) => canonicalJson(observedValue(f.at, before.structuredContent) ?? null) !== canonicalJson(observedValue(f.at, final?.structuredContent) ?? null)).map((f) => f.at);
          if (!final || final.isError) problems.push(`${d.name}: after ${back.call.tool} the record that existed before the call cannot be read`);
          else if (differs.length) problems.push(`${d.name}: ${back.call.tool} did not restore ${differs.join(", ")}`);
        } else if (final && !final.isError && changedFields(written, final.structuredContent, (f, now2) => canonicalJson(f.value) === canonicalJson(now2)).length === 0) {
          problems.push(`${d.name}: after ${back.call.tool} the record still reads as the call left it`);
        }
      }
      return problems.length ? problems.join("; ") : null;
    }
  }
];
function compensable(m) {
  return (m.mcp?.tools ?? []).filter((d) => d.effect !== "read" && typeof d.compensation === "object");
}
function resultOf(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  return { isError: r.isError === true, structuredContent: r.structuredContent };
}

// platform/packages/conformance/src/clients.ts
var MODERN_PROTOCOL_VERSION = "2026-07-28";
var MODERN_UNSUPPORTED_VERSION_CODE = -32022;
var CLIENT_PROFILES = {
  claude: {
    id: "claude",
    name: "Claude (claude.ai, Desktop and mobile connectors)",
    auth: "oauth",
    redirectUri: "https://claude.ai/api/mcp/auth_callback",
    protocolVersion: "2025-06-18",
    source: "Anthropic, Building connectors: authentication (claude.com/docs/connectors/building/authentication): the hosted callback"
  },
  "claude-code": {
    id: "claude-code",
    name: "Claude Code",
    auth: "oauth",
    redirectUri: "http://localhost:33418/callback",
    protocolVersion: "2025-06-18",
    source: "Anthropic, Building connectors: authentication (Claude Code signs in on a loopback redirect, any port)"
  },
  chatgpt: {
    id: "chatgpt",
    name: "ChatGPT (connectors and apps, workspaces included)",
    auth: "oauth",
    redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect",
    issuerIdentification: true,
    protocolVersion: "2025-06-18",
    source: "OpenAI, Build plugins: authentication (developers.openai.com/plugins/build/auth): the stable callback only with authorization_response_iss_parameter_supported and a matching iss, else refused"
  },
  "chatgpt-callback": {
    id: "chatgpt-callback",
    name: "ChatGPT, against a server without issuer identification",
    auth: "oauth",
    redirectUri: "https://chatgpt.com/connector/oauth/cb_conformance01",
    protocolVersion: "2025-06-18",
    source: "OpenAI, Build plugins: authentication: the per-connector callback https://chatgpt.com/connector/oauth/{callback_id}"
  },
  "chatgpt-cimd": {
    id: "chatgpt-cimd",
    name: "ChatGPT, naming itself by a client ID metadata document",
    auth: "oauth",
    registration: "metadata-document",
    redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect",
    issuerIdentification: true,
    protocolVersion: "2025-06-18",
    source: "OpenAI, Build plugins: authentication, and community reports of submissions using client ID metadata documents"
  },
  grok: {
    id: "grok",
    name: "Grok (xAI API remote MCP tools)",
    auth: "bearer",
    pastedHeader: "authorization",
    protocolVersion: "2025-03-26",
    source: "xAI, Remote MCP tools (docs.x.ai/developers/tools/remote-mcp): server_url, an optional authorization sent as the Authorization header, extra headers, allowed_tools; Streamable HTTP or SSE"
  },
  browser: {
    id: "browser",
    name: "A browser client (MCP Inspector and web apps)",
    auth: "oauth",
    origin: "http://localhost:6274",
    redirectUri: "http://localhost:6274/oauth/callback",
    protocolVersion: "2025-11-25",
    source: "MCP transport specification (Origin) and Fetch (CORS)"
  },
  modern: {
    id: "modern",
    name: "A client of the handshake-free revision",
    auth: "oauth",
    redirectUri: "http://127.0.0.1:8976/callback",
    protocolVersion: "2025-11-25",
    modern: true,
    source: "MCP specification 2026-07-28, backward compatibility"
  }
};
function authorizationResponseProblems(profile, metadata, callback, issuer) {
  const url = new URL(callback);
  const problems = [];
  if (profile.redirectUri && `${url.origin}${url.pathname}` !== profile.redirectUri) problems.push(`sent back to ${url.origin}${url.pathname}, not ${profile.redirectUri}`);
  if (url.searchParams.has("error")) problems.push(`the authorization server answered ${url.searchParams.get("error")}`);
  if (!url.searchParams.get("code")) problems.push("no code in the authorization response");
  if (profile.issuerIdentification) {
    if (metadata.authorization_response_iss_parameter_supported !== true) problems.push("the authorization server does not advertise issuer identification");
    const iss = url.searchParams.get("iss");
    if (iss === null) problems.push("the authorization response carries no iss although the server advertises it");
    else if (iss !== issuer) problems.push(`the authorization response names issuer ${iss}, not ${issuer}`);
  }
  return problems;
}
async function readAnswer(res) {
  const text = await res.text();
  let body;
  if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      try {
        body = JSON.parse(line.slice(5).trim());
      } catch {
      }
    }
  } else if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = void 0;
    }
  }
  return { status: res.status, headers: res.headers, body };
}
var listed = (value) => (value ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
async function checkMcpClient(profile, endpoint) {
  const problems = [];
  const base = { "content-type": "application/json", accept: "application/json, text/event-stream", ...profile.origin ? { origin: profile.origin } : {} };
  const cors = (res, what) => {
    if (!profile.origin) return;
    const allowed = res.headers.get("access-control-allow-origin");
    if (allowed !== profile.origin && allowed !== "*") problems.push(`${what}: a browser at ${profile.origin} cannot read the answer (Access-Control-Allow-Origin is ${allowed ?? "absent"})`);
    if (res.headers.get("access-control-allow-credentials") === "true") problems.push(`${what}: allows credentials; a bearer-only endpoint never should`);
  };
  let id = 0;
  const post = async (body, headers = {}) => endpoint.fetch(new Request(endpoint.url, { method: "POST", headers: { ...base, ...headers }, body: JSON.stringify(body) }));
  const rpc = (method, params, headers) => post({ jsonrpc: "2.0", id: ++id, method, params }, headers);
  if (profile.auth === "oauth") {
    const challenge = await rpc("initialize", { protocolVersion: profile.protocolVersion, capabilities: {}, clientInfo: { name: profile.id, version: "1" } }, {});
    if (challenge.status !== 401) problems.push(`without a token: expected 401, got ${challenge.status}`);
    cors(challenge, "the 401");
    if (profile.origin && !listed(challenge.headers.get("access-control-expose-headers")).includes("www-authenticate")) problems.push("the 401: WWW-Authenticate is not exposed to a browser, so it cannot start OAuth");
    const prmUrl = /resource_metadata="([^"]+)"/.exec(challenge.headers.get("www-authenticate") ?? "")?.[1];
    if (!prmUrl) {
      problems.push("the 401 names no resource_metadata in WWW-Authenticate");
    } else {
      const res = await endpoint.fetch(new Request(prmUrl, { headers: profile.origin ? { origin: profile.origin } : {} }));
      cors(res, "protected resource metadata");
      const prm = res.ok ? await res.json().catch(() => null) : null;
      if (!prm) problems.push(`protected resource metadata at ${prmUrl}: ${res.status}`);
      else {
        if (prm.resource !== endpoint.url) problems.push(`protected resource metadata names resource ${String(prm.resource)}, not ${endpoint.url}`);
        const servers = Array.isArray(prm.authorization_servers) ? prm.authorization_servers.filter((s) => typeof s === "string") : [];
        if (!servers.length) problems.push("protected resource metadata names no authorization_servers");
        else if (endpoint.authorizationServer) {
          for (const path of ["/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"]) {
            const r = await endpoint.fetch(new Request(`${servers[0]}${path}`, { headers: profile.origin ? { origin: profile.origin } : {} }));
            cors(r, path);
            const meta = r.ok ? await r.json().catch(() => null) : null;
            if (!meta) {
              problems.push(`${servers[0]}${path}: ${r.status}`);
              continue;
            }
            if (!meta.code_challenge_methods_supported?.includes("S256")) problems.push(`${path}: does not advertise S256 PKCE`);
            if (profile.registration === "metadata-document") {
              if (meta.client_id_metadata_document_supported !== true) problems.push(`${path}: does not advertise client_id_metadata_document_supported, so this client cannot name itself`);
            } else if (typeof meta.registration_endpoint !== "string") problems.push(`${path}: offers no dynamic registration`);
            if (profile.issuerIdentification && meta.authorization_response_iss_parameter_supported !== true) {
              problems.push(`${path}: does not advertise authorization_response_iss_parameter_supported, so this client will not use ${profile.redirectUri}`);
            }
          }
        }
      }
    }
  }
  if (profile.origin) {
    const pre = await endpoint.fetch(
      new Request(endpoint.url, { method: "OPTIONS", headers: { origin: profile.origin, "access-control-request-method": "POST", "access-control-request-headers": "authorization, content-type, mcp-protocol-version" } })
    );
    if (pre.status < 200 || pre.status > 299) problems.push(`preflight: expected 2xx, got ${pre.status}`);
    cors(pre, "preflight");
    const headers = listed(pre.headers.get("access-control-allow-headers"));
    for (const h of ["authorization", "content-type", "mcp-protocol-version"]) if (!headers.includes(h) && !headers.includes("*")) problems.push(`preflight: does not allow the ${h} header`);
    if (!listed(pre.headers.get("access-control-allow-methods")).includes("post")) problems.push("preflight: does not allow POST");
  }
  const token = await endpoint.token(profile);
  const auth = { authorization: profile.pastedHeader === "authorization" ? token : `Bearer ${token}` };
  if (profile.modern) {
    const first = await readAnswer(await rpc("server/discover", {}, { ...auth, "mcp-protocol-version": MODERN_PROTOCOL_VERSION }));
    if (first.status === 200 && first.body?.result) {
    } else if (first.status !== 400) problems.push(`modern client: expected 400 to fall back to initialize, got ${first.status}`);
    else if (first.body?.error?.code === MODERN_UNSUPPORTED_VERSION_CODE) problems.push(`modern client: the 400 is the modern revision's own error (${MODERN_UNSUPPORTED_VERSION_CODE}), so the client never falls back`);
  }
  const init = await readAnswer(await rpc("initialize", { protocolVersion: profile.protocolVersion, capabilities: {}, clientInfo: { name: profile.id, version: "1" } }, auth));
  if (init.status !== 200 || !init.body?.result) {
    problems.push(`initialize: ${init.status} ${init.body?.error?.message ?? ""}`.trim());
    return problems;
  }
  if (profile.origin && init.headers.get("access-control-allow-origin") !== profile.origin && init.headers.get("access-control-allow-origin") !== "*") problems.push("initialize: a browser cannot read the answer");
  const version = init.body.result.protocolVersion;
  if (version !== profile.protocolVersion) problems.push(`initialize: asked for ${profile.protocolVersion}, answered ${String(version)}; speak ${MCP_PROTOCOL_VERSIONS.join(", ")}`);
  const session = init.headers.get("mcp-session-id");
  const after = { ...auth, "mcp-protocol-version": typeof version === "string" ? version : profile.protocolVersion, ...session ? { "mcp-session-id": session } : {} };
  const note = await post({ jsonrpc: "2.0", method: "notifications/initialized" }, after);
  if (note.status < 200 || note.status > 299) problems.push(`notifications/initialized: expected 202, got ${note.status}`);
  const list = await readAnswer(await rpc("tools/list", {}, after));
  const tools = list.body?.result?.tools ?? null;
  if (list.status !== 200 || !Array.isArray(tools)) {
    problems.push(`tools/list: ${list.status} ${list.body?.error?.message ?? ""}`.trim());
    return problems;
  }
  for (const t of tools) {
    if (typeof t.name !== "string" || !CLIENT_TOOL_NAME.test(t.name)) problems.push(`tools/list: ${String(t.name)} is not a name this client accepts (${CLIENT_TOOL_NAME.source})`);
    if (t.inputSchema?.type !== "object") problems.push(`tools/list: ${String(t.name)} has no object input schema`);
  }
  const call = endpoint.call ?? (() => {
    const read3 = tools.find((t) => t.annotations?.readOnlyHint === true && !(Array.isArray(t.inputSchema?.required) && t.inputSchema.required.length));
    return read3 && typeof read3.name === "string" ? { name: read3.name, arguments: {} } : void 0;
  })();
  if (!call) {
    problems.push("tools/call: no read-only tool without required arguments to call; name one in mcpEndpoint.call");
    return problems;
  }
  const result = await readAnswer(await rpc("tools/call", { name: call.name, arguments: call.arguments ?? {} }, after));
  const content = result.body?.result?.content;
  if (result.status !== 200 || !Array.isArray(content)) problems.push(`tools/call ${call.name}: ${result.status} ${result.body?.error?.message ?? "no content"}`.trim());
  else if (result.body?.result?.isError === true) problems.push(`tools/call ${call.name}: answered isError`);
  return problems;
}
async function listedTools2(app) {
  const raw = await app.mcpTools();
  const tools = Array.isArray(raw) ? raw : raw?.tools;
  return Array.isArray(tools) ? tools : "mcpTools must resolve to a tools/list result ({ tools: [...] }) or its tools array";
}
var noMcp2 = (m) => m.mcp ? null : "the manifest declares no mcp";
var TOP_LEVEL_REFUSED = ["oneOf", "anyOf", "allOf", "not", "enum"];
var profileRule = (id) => ({
  id: `clients.${id}`,
  needs: ["mcpEndpoint"],
  async run(app) {
    const problems = await checkMcpClient(CLIENT_PROFILES[id], app.mcpEndpoint);
    return problems.length ? problems.join("; ") : null;
  }
});
var CLIENT_CHECKS = [
  {
    // The gateway lists a product's tool as `<app>_<tool>`; one whose federated name a client refuses is left off the list (ADR 0058).
    id: "clients.tool-names",
    needs: ["mcpTools"],
    notFor: noMcp2,
    async run(app, _iss, appId) {
      const tools = await listedTools2(app);
      if (typeof tools === "string") return tools;
      const bad = tools.map((t) => `${appId}_${String(t.name)}`).filter((n) => !CLIENT_TOOL_NAME.test(n));
      return bad.length ? `federated names Claude and ChatGPT refuse (letters, digits, _ and -, at most 64): ${bad.join(", ")}` : null;
    }
  },
  {
    id: "clients.tool-schemas",
    needs: ["mcpTools"],
    notFor: noMcp2,
    async run(app) {
      const tools = await listedTools2(app);
      if (typeof tools === "string") return tools;
      const bad = [];
      for (const t of tools) {
        const s = t.inputSchema;
        if (!s || s.type !== "object") bad.push(`${String(t.name)}: the input schema is not type "object"`);
        else for (const k of TOP_LEVEL_REFUSED) if (k in s) bad.push(`${String(t.name)}: top-level ${k}`);
      }
      return bad.length ? bad.join("; ") : null;
    }
  },
  {
    // A client asks before a tool that may write; it can only tell which ones from the annotations.
    id: "clients.tool-annotations",
    needs: ["mcpTools"],
    notFor: noMcp2,
    async run(app) {
      const tools = await listedTools2(app);
      if (typeof tools === "string") return tools;
      const bad = [];
      for (const t of tools) {
        const a = t.annotations;
        if (typeof a?.readOnlyHint !== "boolean") bad.push(`${String(t.name)}: no readOnlyHint`);
        else if (a.readOnlyHint === false && typeof a.destructiveHint !== "boolean") bad.push(`${String(t.name)}: writes, but says nothing in destructiveHint`);
      }
      return bad.length ? bad.join("; ") : null;
    }
  },
  ...Object.keys(CLIENT_PROFILES).map(profileRule)
];

// platform/packages/sdk/src/ratelimit.ts
var RATE_LIMITED = "rate_limited";
var RATE_LIMITED_RPC_CODE = -32029;
var BODY_CAPS = {
  /** OAuth registration, token, revocation and device routes: a few form fields or a small JSON object. */
  oauth: 16 * 1024,
  /** JSON APIs and MCP requests. */
  api: 1024 * 1024,
  /** Signed webhooks from a provider or the bus. */
  webhook: 1024 * 1024
};

// platform/packages/conformance/src/ratelimit.ts
async function rateLimitedResponseProblems(res) {
  const problems = [];
  if (res.status !== 429) problems.push(`answered ${res.status}, not 429`);
  const header = res.headers.get("retry-after");
  const wait = header !== null && /^\d+$/.test(header.trim()) ? Number(header.trim()) : void 0;
  if (header === null) problems.push("no Retry-After header");
  else if (wait === void 0) problems.push(`Retry-After is ${JSON.stringify(header)}, not whole seconds`);
  else if (wait < 1) problems.push("Retry-After is 0: a client would retry at once");
  const cache2 = res.headers.get("cache-control") ?? "";
  if (/\b(public|max-age=[1-9])/i.test(cache2)) problems.push(`a refusal may be cached (${cache2})`);
  let body;
  try {
    body = await res.clone().json();
  } catch {
    problems.push("the body is not JSON");
    return problems;
  }
  const b = body ?? {};
  const rpc = b.jsonrpc === "2.0" ? b.error ?? {} : void 0;
  if (rpc) {
    if (rpc.code !== RATE_LIMITED_RPC_CODE) problems.push(`the JSON-RPC error code is ${String(rpc.code)}, not ${RATE_LIMITED_RPC_CODE}`);
    const data = rpc.data ?? {};
    if (wait !== void 0 && data.retryAfter !== wait) problems.push(`data.retryAfter is ${String(data.retryAfter)}, not the header's ${wait}`);
  } else {
    if (b.error !== RATE_LIMITED && b.code !== RATE_LIMITED) problems.push(`neither error nor code is "${RATE_LIMITED}" (error is ${JSON.stringify(b.error)})`);
    if (wait !== void 0 && b.retryAfter !== wait) problems.push(`retryAfter is ${String(b.retryAfter)}, not the header's ${wait}`);
  }
  return problems;
}

// platform/packages/conformance/src/connections.ts
var KNOWN_ARGUMENTS = {
  GMAIL_MOVE_TO_TRASH: ["message_id"],
  GMAIL_UNTRASH_MESSAGE: ["message_id"]
};
function schemaFor(slug) {
  const props = Object.fromEntries((KNOWN_ARGUMENTS[slug] ?? []).map((a) => [a, { type: "string" }]));
  return { type: "object", properties: props, additionalProperties: true };
}
function fakeConnectionsProvider(opts = {}) {
  const accounts = /* @__PURE__ */ new Map();
  const calls = [];
  let seq = 0;
  let next;
  const set = (id, status) => {
    const a = accounts.get(id);
    if (a) accounts.set(id, { ...a, status });
  };
  const fake = {
    name: "fake",
    calls,
    accounts,
    instantChargeMicros: opts.instantChargeMicros,
    down: false,
    complete: (id) => set(id, "active"),
    fail: (id) => set(id, "failed"),
    failNext(code) {
      next = code;
    },
    async startLink({ userId, toolkit, callbackUrl }) {
      if (fake.down) throw new Error("provider down");
      if (new URL(callbackUrl).protocol !== "https:") throw new Error("callback must be https");
      const id = `fake_acct_${String(++seq).padStart(4, "0")}`;
      accounts.set(id, { id, toolkit, status: "pending", userId });
      return { redirectUrl: `https://provider.example/connect/${id}?toolkit=${encodeURIComponent(toolkit)}`, accountId: id };
    },
    async account(id) {
      if (fake.down) throw new Error("provider down");
      const a = accounts.get(id);
      return a ? { id: a.id, toolkit: a.toolkit, status: a.status } : void 0;
    },
    async remove(id) {
      if (fake.down) throw new Error("provider down");
      accounts.delete(id);
    },
    async execute(input) {
      calls.push(structuredClone(input));
      if (fake.down) return { ok: false, error: "provider_unavailable" };
      if (next) {
        const code = next;
        next = void 0;
        return { ok: false, error: code };
      }
      const toolkit = toolkitOf(input.tool);
      if (!toolkit || input.tool !== input.tool.toUpperCase()) return { ok: false, error: "invalid_arguments" };
      if (input.account.kind === "instant") {
        if (input.account.toolkit !== toolkit.slug || toolkit.kind !== "instant") return { ok: false, error: "not_connected" };
        const charge = fake.instantChargeMicros;
        return { ok: true, data: { tool: input.tool, source: "instant" }, ...charge !== void 0 ? { chargeMicros: charge } : {} };
      }
      const a = accounts.get(input.account.id);
      if (!a || a.status !== "active" || a.userId !== input.userId || a.toolkit !== toolkit.slug) return { ok: false, error: "not_connected" };
      return { ok: true, data: { tool: input.tool, account: a.id } };
    },
    async listTools(toolkit) {
      if (fake.down) throw new Error("provider down");
      const k = CONNECTIONS_CATALOG.find((t) => t.slug === toolkit);
      return (k?.tools ?? []).map((t) => {
        const slug = providerToolSlug(t.name);
        return { slug, name: slug, description: t.description, inputSchema: schemaFor(slug) };
      });
    }
  };
  return fake;
}
var CALLBACK = "https://accounts.admetos.example/orgs/acme/connections/return";
var USER = "adm:org_conformance:usr_conformance";
var OTHER = "adm:org_conformance:usr_someoneelse";
var ACCOUNT_KEYS = /* @__PURE__ */ new Set(["id", "toolkit", "status"]);
async function checkConnectionsProvider(subject) {
  const { provider } = subject;
  const results = [];
  const check = async (id, run) => {
    try {
      const problem = await run();
      results.push(problem ? { id, passed: false, detail: problem } : { id, passed: true });
    } catch (err) {
      results.push({ id, passed: false, detail: `threw: ${err instanceof Error ? err.message : String(err)}` });
    }
  };
  let accountId = "";
  await check("provider.link-is-https-and-pending", async () => {
    const link = await provider.startLink({ userId: USER, toolkit: subject.toolkit, callbackUrl: CALLBACK });
    if (new URL(link.redirectUrl).protocol !== "https:") return `redirect is not https: ${link.redirectUrl}`;
    if (!link.accountId) return "no account id";
    accountId = link.accountId;
    const a = await provider.account(link.accountId);
    if (!a) return "the new account is unknown";
    return a.status === "pending" ? null : `a new account is ${a.status}, not pending`;
  });
  await check("provider.account-carries-no-credentials", async () => {
    if (!accountId) return "no account to read";
    await subject.complete(accountId);
    const a = await provider.account(accountId);
    if (!a) return "the account is unknown";
    const extra = Object.keys(a).filter((k) => !ACCOUNT_KEYS.has(k));
    if (extra.length) return `account carries ${extra.join(", ")}: only id, toolkit and status may leave the adapter`;
    if (a.status !== "active") return `a completed account is ${a.status}`;
    return a.toolkit === subject.toolkit ? null : `toolkit ${a.toolkit}, expected ${subject.toolkit}`;
  });
  await check("provider.executes-on-the-account-it-names", async () => {
    const r = await provider.execute({ tool: subject.tool, arguments: {}, userId: USER, account: { kind: "connected", id: accountId } });
    return r.ok ? null : `an active account's call failed: ${r.error}`;
  });
  await check("provider.refuses-another-users-account", async () => {
    const r = await provider.execute({ tool: subject.tool, arguments: {}, userId: OTHER, account: { kind: "connected", id: accountId } });
    return r.ok ? "a call ran on an account that belongs to another user" : null;
  });
  await check("provider.remove-is-idempotent", async () => {
    await provider.remove(accountId);
    await provider.remove(accountId);
    return await provider.account(accountId) ? "a removed account is still there" : null;
  });
  await check("provider.removed-account-runs-nothing", async () => {
    const r = await provider.execute({ tool: subject.tool, arguments: {}, userId: USER, account: { kind: "connected", id: accountId } });
    if (r.ok) return "a call ran on a removed account";
    return r.error ? null : "a failed call carries no error code";
  });
  await check("provider.lists-the-toolkit-tools", async () => {
    const tools = await provider.listTools(subject.toolkit);
    if (!tools.length) return "no tools listed";
    const stray = tools.find((t) => toolkitOf(t.slug)?.slug !== subject.toolkit && !t.slug.toLowerCase().startsWith(`${subject.toolkit}_`));
    if (stray) return `${stray.slug} is not a ${subject.toolkit} tool`;
    const bad = tools.find((t) => typeof t.inputSchema !== "object" || t.inputSchema === null);
    return bad ? `${bad.slug} has no input schema` : null;
  });
  if (subject.instant) {
    const { toolkit, tool } = subject.instant;
    await check("provider.instant-reports-a-whole-micro-charge", async () => {
      const r = await provider.execute({ tool, arguments: {}, userId: USER, account: { kind: "instant", toolkit } });
      if (!r.ok) return `an Instant call failed: ${r.error}`;
      if (r.chargeMicros === void 0) return null;
      return Number.isInteger(r.chargeMicros) && r.chargeMicros >= 0 ? null : `charge ${r.chargeMicros} is not whole micro-dollars`;
    });
  }
  return results;
}
var FORBIDDEN_KEYS = ["message", "author", "committer", "email", "name", "title", "body", "text", "login", "pusher", "sender", "token", "secret"];
function checkDeveloperEvent(type, data) {
  const problems = [];
  if (!Object.values(DEVELOPER_EVENT_TYPES).includes(type)) return [`${type}: not a developer event type`];
  if (!developerEventData(type, data)) problems.push(`${type}: data does not hold to its schema`);
  const walk = (v, at) => {
    if (!v || typeof v !== "object") return;
    for (const [k, x] of Object.entries(v)) {
      if (FORBIDDEN_KEYS.includes(k.toLowerCase())) problems.push(`${at}${k}: free text or a person never goes on the bus`);
      walk(x, `${at}${k}.`);
    }
  };
  walk(data, "data.");
  const urn = data?.connection;
  if (typeof urn !== "string" || !urn.startsWith("urn:admetos:connections:connection:")) problems.push(`${type}: data.connection names no connection`);
  return problems;
}
function fakeDirectConnector(toolkit = "github") {
  const calls = [];
  const removed2 = [];
  const fake = {
    toolkit,
    calls,
    removed: removed2,
    owned: /* @__PURE__ */ new Set(["1001"]),
    begin: ({ state }) => `https://fake.example/${toolkit}/install?state=${encodeURIComponent(state)}`,
    async complete({ params, state, candidate }) {
      if (params.error) return { kind: "refused", reason: "denied" };
      if (params.installation_id && !params.code) return { kind: "continue", url: `https://fake.example/${toolkit}/authorize?state=${encodeURIComponent(state)}`, candidate: params.installation_id };
      if (!params.code || !candidate) return { kind: "refused", reason: "invalid_request" };
      if (!fake.owned.has(candidate)) return { kind: "refused", reason: "mismatch" };
      return { kind: "linked", externalId: candidate, label: `fake ${candidate}`, ...toolkit === "github" ? {} : { credential: { token: `fake-token-${candidate}` } } };
    },
    async execute(input) {
      calls.push(input);
      return { ok: true, data: { tool: input.tool } };
    },
    async remove(link) {
      removed2.push(link.externalId);
    }
  };
  return fake;
}

// platform/packages/conformance/src/messaging.ts
var FAKE_MESSAGING_SECRET = "fake-messaging-webhook-secret";
var WINDOW_SECONDS = 5 * 60;
async function hmacHex3(secret, value) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
  return [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function equal(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
var FAKE_LINES = {
  imessage: "+15550100900",
  sms: "+15550100901",
  whatsapp: "+15550100902",
  telegram: "https://t.me/example_admetos_bot",
  email: "messages@example.com",
  slack: "https://slack.com/app_redirect?app=A0EXAMPLE"
};
function fakeMessagingProvider(opts = {}) {
  const secret = opts.secret ?? FAKE_MESSAGING_SECRET;
  const channels = [...opts.channels ?? CHANNELS];
  const sent = [];
  const keys = /* @__PURE__ */ new Map();
  const lines = /* @__PURE__ */ new Map();
  let seq = 0;
  const fake = {
    name: "fake",
    sent,
    lines,
    down: false,
    channels: () => channels,
    async prepare({ channel, address, key }) {
      if (fake.down) throw new Error("provider down");
      const line = `line_${key}`;
      if (channel === "imessage") lines.set(line, { channel, address });
      return channel === "imessage" ? { to: FAKE_LINES.imessage, line } : { to: FAKE_LINES[channel] };
    },
    async release({ line }) {
      if (fake.down) throw new Error("provider down");
      lines.delete(line);
    },
    async send(req) {
      if (fake.down) throw new Error("provider down");
      const known = keys.get(req.key);
      if (known) return { providerMessageId: known, conversation: req.conversation ?? `conv_${req.to}` };
      const id = `fake_msg_${++seq}`;
      keys.set(req.key, id);
      sent.push({ channel: req.channel, to: req.to, text: req.text, key: req.key, conversation: req.conversation, line: req.line, replyTo: req.replyTo });
      return { providerMessageId: id, conversation: req.conversation ?? `conv_${req.to}` };
    },
    async receive({ headers, body, now: now2 }) {
      const id = headers.get("fake-id");
      const ts = headers.get("fake-timestamp");
      const sig2 = headers.get("fake-signature");
      if (!id || !ts || !sig2 || !/^\d+$/.test(ts)) return null;
      if (Math.abs(Math.floor(now2 / 1e3) - Number(ts)) > WINDOW_SECONDS) return null;
      if (!equal(sig2, await hmacHex3(secret, `${id}.${ts}.${body}`))) return null;
      try {
        const m = JSON.parse(body);
        return [{ ...m, deliveryId: id }];
      } catch {
        return [];
      }
    },
    async delivery(m) {
      const at = m.at ?? Date.now();
      const body = JSON.stringify({
        providerMessageId: `fake_in_${m.id}`,
        channel: m.channel,
        from: m.from,
        conversation: `conv_${m.from}`,
        line: `line_for_${m.channel}`,
        text: m.text,
        senderKind: m.senderKind ?? "human",
        at
      });
      const ts = String(m.timestamp ?? Math.floor(at / 1e3));
      const headers = new Headers({ "content-type": "application/json", "fake-id": m.id, "fake-timestamp": ts, "fake-signature": await hmacHex3(m.secret ?? secret, `${m.id}.${ts}.${body}`) });
      return { headers, body };
    },
    textsTo(address) {
      return sent.filter((s) => s.to === address).map((s) => s.text);
    }
  };
  return fake;
}
async function checkMessagingProvider(t, now2 = Date.now()) {
  const out = [];
  const check = async (name2, fn) => {
    try {
      const problem = await fn();
      out.push(problem ? { name: name2, ok: false, detail: problem } : { name: name2, ok: true });
    } catch (err) {
      out.push({ name: name2, ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
  };
  const { channel, from, normalized } = t.sample;
  const base = { id: "dlv_conformance_1", channel, from, text: "hello", at: now2 };
  await check("names its channels", async () => t.provider.channels().includes(channel) ? void 0 : `channels() lacks ${channel}`);
  await check("reads a signed delivery", async () => {
    const d = await t.provider.receive({ ...await t.delivery(base), now: now2 });
    if (!d || d.length !== 1) return `expected one message, got ${d === null ? "a refusal" : d.length}`;
    const m = d[0];
    if (m.text !== "hello" || m.channel !== channel || m.from !== normalized) return "the message was not read as sent (text, channel, normalized sender)";
    if (m.senderKind !== "human") return "a person's message was not classified human";
    return void 0;
  });
  await check("keeps the delivery id across a retry", async () => {
    const d = await t.delivery(base);
    const a = await t.provider.receive({ ...d, now: now2 });
    const b = await t.provider.receive({ ...d, now: now2 + 3e4 });
    return a?.[0]?.deliveryId && a[0].deliveryId === b?.[0]?.deliveryId ? void 0 : "the same delivery read twice has two ids";
  });
  await check("refuses an unsigned delivery", async () => {
    const d = await t.delivery(base);
    return await t.provider.receive({ headers: new Headers({ "content-type": "application/json" }), body: d.body, now: now2 }) === null ? void 0 : "an unsigned delivery was read";
  });
  await check("refuses a forged signature", async () => {
    const d = await t.delivery({ ...base, secret: "whsec_" + btoa("not-the-secret-not-the-secret!!!") });
    return await t.provider.receive({ ...d, now: now2 }) === null ? void 0 : "a delivery signed with another secret was read";
  });
  await check("refuses an altered body", async () => {
    const d = await t.delivery(base);
    return await t.provider.receive({ headers: d.headers, body: d.body.replace("hello", "hellp"), now: now2 }) === null ? void 0 : "an altered delivery was read";
  });
  await check("refuses a stale delivery", async () => {
    const d = await t.delivery({ ...base, timestamp: Math.floor(now2 / 1e3) - 10 * 60 });
    return await t.provider.receive({ ...d, now: now2 }) === null ? void 0 : "a ten-minute-old delivery was read";
  });
  return out;
}

// platform/packages/conformance/src/delivery.ts
var DELIVERY_RULES = [
  "delivery.change-survives-crash",
  "delivery.identity-stable",
  "delivery.backoff-respected",
  "delivery.attempts-bounded",
  "delivery.dead-letter-listed",
  "delivery.redrive-publishes",
  "delivery.refusal-not-retried",
  "delivery.calls-have-deadlines",
  "delivery.calls-traced",
  "delivery.calls-logged"
];
var OUTAGE_STEP_MS = 3 * 60 * 6e4;
var OUTAGE_STEPS = 32;
var QUIET_STEPS = 8;
var ISSUER = "https://accounts.conformance.invalid";
async function capturing(into, fn) {
  const methods = ["log", "info", "warn", "error", "debug"];
  const saved = methods.map((m) => console[m]);
  const text = (args) => args.map((a) => typeof a === "string" ? a : a instanceof Error ? a.message : safeJson(a)).join(" ");
  methods.forEach((m, i) => {
    console[m] = (...args) => {
      into.push(text(args));
      saved[i].apply(console, args);
    };
  });
  try {
    return await fn();
  } finally {
    methods.forEach((m, i) => console[m] = saved[i]);
  }
}
function safeJson(v) {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}
function platformFor(bus, issuer) {
  return { fetch: bus.fetch, eventsUrl: bus.eventsUrl, issuer };
}
var message2 = (err) => err instanceof Error ? err.message : String(err);
function envelopes(bus) {
  return bus.sent.map((s) => EventEnvelope.safeParse(s.event)).flatMap((e) => e.success ? [e.data] : []);
}
var publishes = (bus) => bus.sent.length;
async function checkDelivery(t) {
  const issuer = t.issuer ?? ISSUER;
  const start = t.now ?? Date.now();
  const scenario = async (run) => {
    const bus = recordingBus({ app: t.app, issuer, ...t.eventsUrl ? { eventsUrl: t.eventsUrl } : {} });
    const s = { bus, logs: [], errors: [] };
    try {
      const p = await t.fresh();
      await capturing(s.logs, () => run(s, p, platformFor(bus, issuer)));
    } catch (err) {
      s.errors.push(message2(err));
    }
    return s;
  };
  const guarded = async (s, what, fn) => {
    try {
      await fn();
    } catch (err) {
      s.errors.push(`${what} threw: ${message2(err)}`);
    }
  };
  let crashSent = 0;
  const crash = await scenario(async (s, p, platform) => {
    s.bus.setMode("down");
    await guarded(s, "change", () => p.change(platform));
    crashSent = publishes(s.bus);
    s.bus.setMode("ok");
    for (const after of [10 * 6e4, 60 * 6e4, 3 * 60 * 6e4]) {
      await guarded(s, "recover", () => p.recover(platform, start + after));
      if (s.bus.stored.length) break;
    }
  });
  let sameInstantExtra = -1;
  let quietExtra = -1;
  let letters = [];
  let redriven = [];
  let deadId;
  const outage = await scenario(async (s, p, platform) => {
    s.bus.setMode("unavailable");
    await guarded(s, "change", () => p.change(platform));
    await guarded(s, "recover", () => p.recover(platform, start));
    const before = publishes(s.bus);
    await guarded(s, "recover", () => p.recover(platform, start));
    sameInstantExtra = before > 0 ? publishes(s.bus) - before : -1;
    let quietFrom = 0;
    for (let i = 1; i <= OUTAGE_STEPS; i++) {
      if (i === OUTAGE_STEPS - QUIET_STEPS + 1) quietFrom = publishes(s.bus);
      await guarded(s, "recover", () => p.recover(platform, start + i * OUTAGE_STEP_MS));
    }
    quietExtra = publishes(s.bus) - quietFrom;
    letters = await p.deadLetters().catch((err) => `deadLetters threw: ${message2(err)}`);
    deadId = envelopes(s.bus)[0]?.id;
    if (!deadId || typeof letters === "string") return;
    s.bus.setMode("ok");
    const back = start + (OUTAGE_STEPS + 1) * OUTAGE_STEP_MS;
    await guarded(s, "redrive", () => p.redrive(deadId, back));
    for (const after of [1e3, 10 * 6e4, 60 * 6e4]) {
      await guarded(s, "recover", () => p.recover(platform, back + after));
      if (s.bus.stored.length) break;
    }
    redriven = await p.deadLetters().catch((err) => `deadLetters threw: ${message2(err)}`);
  });
  let refusedLetters = [];
  const refused = await scenario(async (s, p, platform) => {
    s.bus.setMode("refuse");
    await guarded(s, "change", () => p.change(platform));
    for (const after of [10 * 6e4, 3 * 60 * 6e4, 24 * 60 * 6e4]) await guarded(s, "recover", () => p.recover(platform, start + after));
    refusedLetters = await p.deadLetters().catch((err) => `deadLetters threw: ${message2(err)}`);
  });
  const all = [crash, outage, refused];
  const failedAdapters = (s) => s.errors.length ? `; the adapters threw: ${s.errors.slice(0, 3).join("; ")}` : "";
  const listed2 = (ls, id) => {
    if (typeof ls === "string") return { problem: ls };
    if (!id) return { problem: "no event was ever sent" };
    for (const l of ls) {
      const parsed = DeadLetter.safeParse(l);
      if (parsed.success && parsed.data.eventId === id) return { letter: parsed.data };
    }
    const shapes = ls.map((l) => DeadLetter.safeParse(l)).filter((r) => !r.success);
    return { problem: `deadLetters() does not list ${id}${shapes.length ? ` (${shapes.length} entries are not DeadLetter: ${shapes[0].error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join(", ")})` : ""}` };
  };
  const rules = {
    "delivery.change-survives-crash": () => {
      if (crash.bus.stored.length) return null;
      const tried = publishes(crash.bus);
      return `the change was never published: ${crashSent ? `the write path tried ${crashSent} times while the network was down, ` : ""}${tried - crashSent} attempts by recover in the three hours after${failedAdapters(crash)}. Write the event to an outbox in the change's own transaction and drain it from a schedule that outlives the process`;
    },
    "delivery.identity-stable": () => {
      const drifting = [];
      let sent = 0;
      for (const s of all) {
        const keys = /* @__PURE__ */ new Map();
        for (const e of envelopes(s.bus)) {
          sent++;
          const record = `${e.type} ${e.subject ?? ""}`;
          keys.set(record, (keys.get(record) ?? /* @__PURE__ */ new Set()).add(`${e.id} key ${e.idempotencykey ?? "none"}`));
        }
        for (const [record, k] of keys) if (k.size > 1) drifting.push(`${record} went out as ${[...k].join(", ")}`);
      }
      if (drifting.length) return `an event changed its id or idempotency key between attempts: ${drifting.join("; ")}. Fix both when the row is written, never per attempt`;
      return sent ? null : `no event was sent in any scenario${failedAdapters(crash)}`;
    },
    "delivery.backoff-respected": () => {
      if (sameInstantExtra < 0) return `the outage produced no attempt to judge${failedAdapters(outage)}`;
      return sameInstantExtra === 0 ? null : `a failed attempt was tried again ${sameInstantExtra} times at the same instant; wait retryDelayMs after each failure`;
    },
    "delivery.attempts-bounded": () => {
      if (quietExtra < 0) return `the outage scenario did not run${failedAdapters(outage)}`;
      if (!publishes(outage.bus)) return `no attempt was made during the outage${failedAdapters(outage)}`;
      return quietExtra === 0 ? null : `still ${quietExtra} attempts in the last day of a four day outage; stop after DEFAULT_DELIVERY_POLICY.maxAttempts and keep the row as a dead letter`;
    },
    "delivery.dead-letter-listed": () => {
      const { letter, problem } = listed2(letters, deadId);
      if (problem) return `${problem}${failedAdapters(outage)}`;
      return letter.error ? null : `the dead letter for ${deadId} says nothing about why; keep the last error (a status, never a token)`;
    },
    "delivery.redrive-publishes": () => {
      if (!deadId) return `no dead letter to redrive${failedAdapters(outage)}`;
      if (typeof redriven === "string") return redriven;
      if (!outage.bus.stored.some((e) => e.id === deadId)) return `after redrive(${deadId}) and the schedule, the bus never stored it${failedAdapters(outage)}`;
      const still = redriven.map((l) => DeadLetter.safeParse(l)).find((r) => r.success && r.data.eventId === deadId && r.data.redrivenAt === void 0);
      return still ? `${deadId} was published but is still listed as a dead letter that was never redriven` : null;
    },
    "delivery.refusal-not-retried": () => {
      const sent = envelopes(refused.bus);
      if (!sent.length) return `nothing was sent while the bus refused${failedAdapters(refused)}`;
      const id = sent[0].id;
      const tries = sent.filter((e) => e.id === id).length;
      if (tries > 1) return `${id} was sent ${tries} times after the bus refused it (422 cycle); a refusal is final, make it a dead letter at once`;
      const { problem } = listed2(refusedLetters, id);
      return problem ? `the refused event is not a dead letter: ${problem}` : null;
    },
    "delivery.calls-have-deadlines": () => {
      const bad = uniqueCalls(all.flatMap((s) => s.bus.requests.filter((q) => !q.deadline)));
      return bad.length ? `no deadline (init.signal) on ${bad.join(", ")}` : null;
    },
    "delivery.calls-traced": () => {
      const bad = uniqueCalls(all.flatMap((s) => s.bus.requests.filter((q) => !parseTraceparent(q.headers.traceparent))));
      return bad.length ? `no valid traceparent on ${bad.join(", ")}` : null;
    },
    "delivery.calls-logged": () => {
      const missing = [];
      for (const s of all)
        for (const q of s.bus.requests) {
          const trace = parseTraceparent(q.headers.traceparent)?.traceId;
          if (trace && !s.logs.some((l) => l.includes(trace))) missing.push(q);
        }
      return missing.length ? `no log line names the trace of ${uniqueCalls(missing).join(", ")}; log one line per call with its trace id` : null;
    }
  };
  return DELIVERY_RULES.map((id) => {
    const reason = t.notApplicable?.[id];
    if (reason !== void 0) return reason.trim() ? { id, ok: true, notApplicable: reason } : { id, ok: false, detail: "named not applicable without a reason" };
    try {
      const problem = rules[id]();
      return problem ? { id, ok: false, detail: problem } : { id, ok: true };
    } catch (err) {
      return { id, ok: false, detail: message2(err) };
    }
  });
}
function uniqueCalls(requests) {
  return [...new Set(requests.map((q) => `${q.method} ${new URL(q.url).pathname}`))];
}

// platform/packages/conformance/src/index.ts
var RETIRED = ACCOUNTS_EVENT_TYPES.signingKeyRetired;
var expectToken = (want, make, adapter = "acceptsToken") => async (app, iss, appId) => {
  const answer = await app[adapter](await make(iss, appAudience(appId)));
  const got = adapter === "acceptsAgentToken" ? answer === true || answer === "agent" : answer === true;
  return got === want ? null : want ? "valid token was refused" : "token was accepted but must be refused";
};
function grantedScopes(m) {
  const installable = installableScopes(m);
  return { person: [...m.auth.scopes], agent: m.auth.agents ? [...m.auth.agents.scopes] : installable.length ? installable : ["org:read"] };
}
function grantingIssuer(iss, m) {
  const g = grantedScopes(m);
  return {
    ...iss,
    accessToken: (o) => iss.accessToken({ ...o, scope: o.scope ?? g.person.join(" ") }),
    agentToken: (o) => iss.agentToken({ ...o, scope: o.scope ?? g.agent.join(" ") })
  };
}
var missingScope = (adapter, required, declared, where, make) => async (app, iss, appId, m) => {
  const needs = required(app);
  if (!needs.length) return "no required scopes were named; name the scopes the call needs";
  const undeclared = needs.filter((s) => !declared(m).includes(s));
  if (undeclared.length) return `${undeclared.join(", ")} not in ${where}, so no token Accounts mints for this app grants it`;
  const rest = declared(m).filter((s) => !needs.includes(s));
  const answer = await app[adapter](await make(iss, appAudience(appId), rest.join(" ")));
  const accepted = answer === true || adapter === "acceptsAgentToken" && answer === "agent";
  return accepted ? `a token granting ${rest.length ? rest.join(" ") : "no scope"} and none of ${needs.join(", ")} was accepted; enforce the call's scopes` : null;
};
var CHECKS = [
  { id: "token.valid-accepted", needs: ["acceptsToken"], run: expectToken(true, (i, a) => i.accessToken({ audience: a })) },
  { id: "token.expired-refused", needs: ["acceptsToken"], run: expectToken(false, (i, a) => i.accessToken({ audience: a, expiresIn: Math.floor(Date.now() / 1e3) - 120 })) },
  { id: "token.wrong-audience-refused", needs: ["acceptsToken"], run: expectToken(false, (i) => i.accessToken({ audience: appAudience("some-other-app") })) },
  { id: "token.wrong-issuer-refused", needs: ["acceptsToken"], run: expectToken(false, (i, a) => i.accessToken({ audience: a, issuer: "https://accounts.evil.example" })) },
  { id: "token.missing-org-refused", needs: ["acceptsToken"], run: expectToken(false, (i, a) => i.accessToken({ audience: a, org: null })) },
  { id: "token.id-token-refused", needs: ["acceptsToken"], run: expectToken(false, (i, a) => i.accessToken({ audience: a, typ: "JWT" })) },
  {
    id: "token.unsigned-refused",
    needs: ["acceptsToken"],
    run: expectToken(false, async (i, a) => {
      const [, payload] = (await i.accessToken({ audience: a })).split(".");
      const header = btoa(JSON.stringify({ alg: "none", typ: "at+jwt" })).replace(/=+$/, "");
      return `${header}.${payload}.`;
    })
  },
  {
    id: "token.missing-scope-refused",
    needs: ["acceptsToken", "requiredScopes"],
    run: missingScope("acceptsToken", (a) => a.requiredScopes, (m) => m.auth.scopes, "auth.scopes", (i, audience, scope) => i.accessToken({ audience, scope }))
  },
  { id: "token.agent-refused-for-people", needs: ["acceptsPersonToken"], run: expectToken(false, (i, a) => i.agentToken({ audience: a }), "acceptsPersonToken") },
  { id: "token.agent-valid-accepted", needs: ["acceptsAgentToken"], run: expectToken(true, (i, a) => i.agentToken({ audience: a }), "acceptsAgentToken") },
  {
    id: "token.agent-missing-scope-refused",
    needs: ["acceptsAgentToken", "requiredAgentScopes"],
    run: missingScope("acceptsAgentToken", (a) => a.requiredAgentScopes, (m) => m.auth.agents?.scopes ?? [], "auth.agents.scopes", (i, audience, scope) => i.agentToken({ audience, scope }))
  },
  {
    id: "token.agent-person-token-refused",
    needs: ["acceptsAgentToken"],
    run: expectToken(false, (i, a) => i.accessToken({ audience: a }), "acceptsAgentToken")
  },
  {
    // A key Accounts retired may be in the wrong hands. Its JWKS drops it at once, but a verifier's cached copy
    // still has it, so a product subscribed to signing_key.retired must refuse the kid when the event arrives.
    id: "token.retired-kid-refused",
    needs: ["acceptsToken", "receiveWebhook", "webhookSecret"],
    notFor: (m) => subscribesTo(m, RETIRED) ? null : `the manifest does not subscribe to ${RETIRED}`,
    async run(app, iss, appId) {
      const kid = iss.retiringKid;
      const audience = appAudience(appId);
      if (!await app.acceptsToken(await iss.accessToken({ audience, kid }))) {
        return `a valid token signed with ${kid}, a key the issuer publishes, was refused before signing_key.retired arrived, so its retirement cannot be checked: build the verifier on the issuer's JWKS (issuerKeys(iss.issuer, { fetch: iss.jwksFetch })), fresh for each run`;
      }
      const event = createEvent({ source: "adm://accounts", type: RETIRED, subject: accountsUrn("signing_key", kid), orgid: TEST_ORG.id, actortype: "system", actorid: "accounts", data: { kid } });
      const status = await deliver(app, event);
      if (!is2xx(status)) return `signing_key.retired got ${status}; the bus would retry it and then dead-letter it`;
      const problems = [];
      if (await app.acceptsToken(await iss.accessToken({ audience, kid }))) {
        problems.push(`a token signed with the retired ${kid} was still accepted, as a cached JWKS would have it; on signing_key.retired make the verifier forget the kid (forgetRetiredKey(event, verifier), @admetos/sdk/auth)`);
      }
      if (!await app.acceptsToken(await iss.accessToken({ audience }))) problems.push(`a token signed with the issuer's other key was refused after ${kid} was retired; refuse the retired kid alone`);
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    // The gateway's token is for the gateway alone; an app takes only the exchanged token for its own audience (ADR 0012).
    id: "mcp.gateway-token-refused",
    needs: ["acceptsToken"],
    notFor: (m) => m.mcp ? null : "the manifest declares no mcp",
    run: expectToken(false, (i) => i.accessToken({ audience: MCP_AUDIENCE }))
  },
  {
    id: "webhook.signed-accepted",
    needs: ["receiveWebhook", "webhookSecret"],
    async run(app, _iss, _appId, m) {
      const event = signatureEvent(app, m);
      const body = JSON.stringify(event);
      const status = await app.receiveWebhook(body, { "admetos-signature": await signWebhook(await secretFor(app, event), body), "content-type": "application/json" });
      return status >= 200 && status < 300 ? null : `signed delivery got ${status}`;
    }
  },
  {
    id: "webhook.unsigned-refused",
    needs: ["receiveWebhook"],
    async run(app, _iss, _appId, m) {
      const status = await app.receiveWebhook(JSON.stringify(signatureEvent(app, m)), { "content-type": "application/json" });
      return status >= 400 ? null : `unsigned delivery got ${status}`;
    }
  },
  {
    id: "webhook.tampered-refused",
    needs: ["receiveWebhook", "webhookSecret"],
    async run(app, _iss, _appId, m) {
      const event = signatureEvent(app, m);
      const body = JSON.stringify(event);
      const header = await signWebhook(await secretFor(app, event), body);
      const status = await app.receiveWebhook(body.replace("task", "tusk"), { "admetos-signature": header, "content-type": "application/json" });
      return status >= 400 ? null : `tampered delivery got ${status}`;
    }
  },
  {
    id: "webhook.stale-refused",
    needs: ["receiveWebhook", "webhookSecret"],
    async run(app, _iss, _appId, m) {
      const event = signatureEvent(app, m);
      const body = JSON.stringify(event);
      const header = await signWebhook(await secretFor(app, event), body, Math.floor(Date.now() / 1e3) - 3600);
      const status = await app.receiveWebhook(body, { "admetos-signature": header, "content-type": "application/json" });
      return status >= 400 ? null : `replayed delivery got ${status}`;
    }
  },
  {
    // Every declared kind opens on the app's own hosts, with the record's id in the URL.
    id: "objects.urls-on-app-hosts",
    needs: [],
    notFor: (m) => m.objects.length ? null : "the manifest declares no objects",
    async run(_app, _iss, appId, m) {
      const hosts = new Set([m.homepage, ...m.auth.redirectUris].map((u) => new URL(u).host));
      const problems = m.objects.flatMap((o) => {
        const url = objectUrl(`urn:admetos:${appId}:${o.kind}:conformance-1`, m.objects);
        if (!url) return [`${o.kind}: no url`];
        const u = new URL(url);
        if (u.protocol !== "https:" || !hosts.has(u.host)) return [`${o.kind}: ${url} is not on the app's hosts`];
        return url.includes("conformance-1") ? [] : [`${o.kind}: ${url} does not carry the id`];
      });
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    id: "objects.events-name-their-record",
    needs: ["objectEvents"],
    async run(app, _iss, _appId, m) {
      const events = await app.objectEvents();
      if (!events.length) return "objectEvents returned no events";
      const problems = events.flatMap((e, i) => objectEventProblems(m, e).map((p) => `events[${i}]: ${p}`));
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    id: "claims.events-valid",
    needs: ["claimEvents"],
    notFor: (m) => publishedClaimTypes(m).length ? null : "the manifest publishes no claim events",
    required: (m) => publishedClaimTypes(m).length ? `publishes ${publishedClaimTypes(m).join(", ")}` : null,
    async run(app, _iss, _appId, m) {
      const events = await app.claimEvents();
      if (!events.length) return "claimEvents returned no events";
      const tools = new Set((m.mcp?.tools ?? []).map((t) => t.name));
      const undeclared = (e) => {
        const c = e?.data?.claim?.capability;
        return typeof c?.tool === "string" && !tools.has(c.tool) ? [`the claim's capability ${c.tool} is not a tool mcp.tools declares`] : [];
      };
      const problems = events.flatMap((e, i) => [...objectEventProblems(m, e), ...claimEventProblems(e), ...correctionsInClaimEvent(e), ...personGradersInClaimEvent(e), ...undeclared(e)].map((p) => `events[${i}]: ${p}`));
      const seen = new Set(events.map((e) => e?.type));
      const unseen = publishedClaimTypes(m).filter((t) => !seen.has(t));
      if (unseen.length) problems.push(`no event of ${unseen.join(", ")}`);
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    // A person the app has linked to Admetos grades as their Admetos subject, never as a product-local id (ADR 0061).
    id: "claims.linked-person-graded-by-subject",
    needs: ["linkedPersonClaimEvents"],
    notFor: (m) => publishedClaimTypes(m).some((t) => parseClaimEventType(t)?.verb === "graded") ? null : "the manifest publishes no claim.graded events",
    async run(app) {
      const events = await app.linkedPersonClaimEvents(LINKED_SUBJECT);
      const graders = events.flatMap((e) => {
        const d = e ?? {};
        const g = d.data?.verdict?.grader;
        return typeof d.type === "string" && parseClaimEventType(d.type)?.verb === "graded" && g?.kind === "person" ? [String(g.id)] : [];
      });
      if (!graders.length) return "linkedPersonClaimEvents returned no claim.graded event a person graded";
      const wrong = graders.filter((id) => id !== LINKED_SUBJECT);
      return wrong.length ? `a person linked to ${LINKED_SUBJECT} graded as ${[...new Set(wrong)].join(", ")}; name a linked person by their Admetos subject` : null;
    }
  },
  {
    id: "proposals.events-valid",
    needs: ["proposalEvents"],
    notFor: (m) => publishedProposalTypes(m).length ? null : "the manifest publishes no proposal events",
    required: (m) => publishedProposalTypes(m).length ? `publishes ${publishedProposalTypes(m).join(", ")}` : null,
    async run(app, _iss, _appId, m) {
      const events = await app.proposalEvents();
      if (!events.length) return "proposalEvents returned no events";
      const problems = events.flatMap((e, i) => [...objectEventProblems(m, e), ...proposalEventProblems(e)].map((p) => `events[${i}]: ${p}`));
      const seen = new Set(events.map((e) => e?.type));
      const unseen = publishedProposalTypes(m).filter((t) => !seen.has(t));
      if (unseen.length) problems.push(`no event of ${unseen.join(", ")}`);
      return problems.length ? problems.join("; ") : null;
    }
  },
  {
    id: "logout.backchannel-accepted",
    needs: ["receiveLogout"],
    required: (m) => m.auth.backchannelLogoutUri ? "declares backchannelLogoutUri" : null,
    async run(app, iss, appId) {
      const status = await app.receiveLogout(await iss.logoutToken({ audience: appId, sid: "sess_test" }));
      return status === 200 || status === 204 ? null : `logout got ${status}`;
    }
  }
];
var LINKED_SUBJECT = "usr_conformance0061";
var publishedProposalTypes = (m) => m.events.publishes.map((p) => p.type).filter((t) => parseProposalEventType(t)?.app === m.id);
var publishedClaimTypes = (m) => m.events.publishes.map((p) => p.type).filter((t) => parseClaimEventType(t)?.app === m.id);
function objectEventProblems(m, input) {
  const parsed = EventEnvelope.safeParse(input);
  if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".") || "(envelope)"}: ${i.message}`);
  const e = parsed.data;
  const problems = [];
  if (!e.type.startsWith(`com.admetos.${m.id}.`) || !e.source.match(new RegExp(`^adm://${m.id}(/|$)`))) problems.push(`${e.type} from ${e.source} is outside ${m.id}`);
  else if (!m.events.publishes.some((p) => p.type === e.type)) problems.push(`${e.type} is not in events.publishes`);
  if (!e.subject || !OBJECT_URN_PATTERN.test(e.subject)) return [...problems, "subject is not an object urn (urn:admetos:<app>:<kind>:<id>)"];
  const urn = parseUrn(e.subject);
  if (!urn || urn.app !== m.id) return [...problems, `subject ${e.subject} is not a record of ${m.id}`];
  const decl = m.objects.find((o) => o.kind === urn.kind);
  if (!decl) problems.push(`subject kind ${urn.kind} is not declared in objects`);
  const data = EventObjectData.safeParse(e.data ?? {});
  if (!data.success) return [...problems, ...data.error.issues.map((i) => `data.${i.path.join(".")}: ${i.message}`)];
  if (decl && data.data.object && data.data.object.is !== decl.is) problems.push(`data.object is ${data.data.object.is}, but ${urn.kind} is declared ${decl.is}`);
  return problems;
}
var ALL_CHECKS = [...CHECKS, ...INBOUND_CHECKS, ...OUTBOUND_CHECKS, ...POLICY_CHECKS, ...CLIENT_CHECKS];
var RULE_IDS = ["manifest.valid", ...ALL_CHECKS.map((c) => c.id)];
var TOKEN_RULES = [
  "token.valid-accepted",
  "token.expired-refused",
  "token.wrong-audience-refused",
  "token.wrong-issuer-refused",
  "token.missing-org-refused",
  "token.id-token-refused",
  "token.unsigned-refused",
  "token.missing-scope-refused",
  "token.agent-refused-for-people",
  "token.retired-kid-refused",
  "mcp.gateway-token-refused"
];
var AGENT_TOKEN_RULES = ["token.agent-valid-accepted", "token.agent-missing-scope-refused", "token.agent-person-token-refused"];
var SIGNATURE_RULES = [
  "webhook.signed-accepted",
  "webhook.unsigned-refused",
  "webhook.tampered-refused",
  "webhook.stale-refused",
  "webhook.bad-signature-refused",
  "webhook.replay-outside-window-refused"
];
var LIFECYCLE_RULES = [
  "lifecycle.member-removed-ends-access",
  "lifecycle.role-change-never-widens",
  "lifecycle.role-change-out-of-order",
  "lifecycle.person-erased-replaces-names",
  "lifecycle.cross-org-ignored",
  "lifecycle.org-end-declared",
  "lifecycle.agent-revoked-declared",
  "lifecycle.organization-deleted-ends-access",
  "lifecycle.installation-removed-ends-access",
  "lifecycle.other-app-removal-ignored",
  "lifecycle.agent-revoked-ends-access"
];
var REGISTRY_RULES = ["registry.holds-declared", "registry.holds-honoured"];
var REACTION_RULES = ["events.idempotency-key-stable", "events.cause-carried", "events.hop-not-lowered", "trace.outbound-traceparent", "trace.inbound-continued"];
var POLICY_RULES = [
  "policy.tools-declared",
  "policy.irreversible-declared",
  "policy.spend-declared",
  "policy.environment-declared",
  "policy.declarations-match-tools",
  "policy.untrusted-output-declared",
  "policy.compensation-round-trip"
];
var CLIENT_TOOL_RULES = ["clients.tool-names", "clients.tool-schemas", "clients.tool-annotations"];
var CLIENT_PROFILE_RULES = Object.keys(CLIENT_PROFILES).map((id) => `clients.${id}`);
var RULE_GROUPS = { TOKEN_RULES, AGENT_TOKEN_RULES, SIGNATURE_RULES, LIFECYCLE_RULES, REGISTRY_RULES, REACTION_RULES, POLICY_RULES, CLIENT_TOOL_RULES, CLIENT_PROFILE_RULES };
function readNotApplicable(listed2) {
  const rules = /* @__PURE__ */ new Map();
  const refused = [];
  for (const [key, reason] of Object.entries(listed2)) {
    if (Object.hasOwn(RULE_GROUPS, key)) continue;
    if (key === "manifest.valid") refused.push({ key, detail: "named not applicable, but manifest.valid always runs" });
    else if (!RULE_IDS.includes(key)) refused.push({ key, detail: "named not applicable, but the suite has no rule or rule group with this name" });
    else rules.set(key, { reason });
  }
  for (const [key, reason] of Object.entries(listed2)) {
    if (!Object.hasOwn(RULE_GROUPS, key)) continue;
    for (const id of RULE_GROUPS[key]) if (!rules.has(id)) rules.set(id, { reason, via: key });
  }
  return { rules, refused };
}
function expandNotApplicable(listed2) {
  const { rules, refused } = readNotApplicable(listed2);
  if (refused.length) throw new Error(`notApplicable: ${refused.map((r) => `${r.key}: ${r.detail}`).join("; ")}`);
  return Object.fromEntries(RULE_IDS.filter((id) => rules.has(id)).map((id) => [id, rules.get(id).reason]));
}
async function runConformance(app, opts = {}) {
  const results = [];
  const manifest = checkManifest(app.manifest);
  results.push(manifest.ok ? { id: "manifest.valid", ok: true } : { id: "manifest.valid", ok: false, detail: manifest.problems.join("; ") });
  if (!manifest.ok) return { ok: false, results };
  const iss = grantingIssuer(opts.issuer ?? await mockIssuer(), manifest.manifest);
  const appId = manifest.manifest.id;
  const subject = { ...app, acceptsPersonToken: app.acceptsPersonToken ?? (manifest.manifest.auth.agents ? void 0 : app.acceptsToken) };
  const memos = /* @__PURE__ */ new Map();
  const ctx = {
    iss,
    appId,
    manifest: manifest.manifest,
    memo: (key, fn) => {
      if (!memos.has(key)) memos.set(key, fn());
      return memos.get(key);
    }
  };
  const accounting = app.notApplicable !== void 0;
  const { rules: listed2, refused } = readNotApplicable(app.notApplicable ?? {});
  for (const check of ALL_CHECKS) {
    const missing = check.needs.filter((k) => subject[k] === void 0);
    const promised = check.required?.(manifest.manifest) ?? null;
    const inapplicable = check.notFor?.(manifest.manifest) ?? null;
    const entry = listed2.get(check.id);
    if (entry) {
      const { reason } = entry;
      const named = entry.via ? `named not applicable through ${entry.via}` : "named not applicable";
      if (typeof reason !== "string" || !reason.trim()) results.push({ id: check.id, ok: false, detail: `${named} with no reason; say why it does not apply` });
      else if (promised) results.push({ id: check.id, ok: false, detail: `${named} (${reason}), but the manifest ${promised}, so it applies` });
      else if (!missing.length && !inapplicable) results.push({ id: check.id, ok: false, detail: `${named} (${reason}), but every adapter it needs is supplied, so it would run: take it out of notApplicable` });
      else results.push({ id: check.id, ok: true, notApplicable: reason });
      continue;
    }
    if (inapplicable) {
      if (accounting) results.push({ id: check.id, ok: true, notApplicable: inapplicable });
      continue;
    }
    if (missing.length) {
      if (promised) results.push({ id: check.id, ok: false, detail: `manifest ${promised} but no ${missing.join(", ")} adapter was supplied` });
      else if (accounting) results.push({ id: check.id, ok: false, detail: `skipped: no ${missing.join(", ")} adapter; supply it, or name the rule in notApplicable with the reason it does not apply` });
      continue;
    }
    try {
      const problem = await check.run(subject, iss, appId, manifest.manifest, ctx);
      results.push(problem ? { id: check.id, ok: false, detail: problem } : { id: check.id, ok: true });
    } catch (err) {
      results.push({ id: check.id, ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
  }
  for (const { key, detail } of refused) results.push({ id: key, ok: false, detail });
  return { ok: results.every((r) => r.ok), results };
}
function formatResults(results) {
  return results.map((r) => !r.ok ? `FAIL ${r.id}: ${r.detail ?? ""}` : r.notApplicable !== void 0 ? `n/a  ${r.id}: ${r.notApplicable}` : `ok   ${r.id}`).join("\n");
}
export {
  AGENT_TOKEN_RULES,
  CLIENT_PROFILES,
  CLIENT_PROFILE_RULES,
  CLIENT_TOOL_RULES,
  CONFORMANCE_TEAMS,
  DEFAULT_DELIVERY_POLICY,
  DELIVERY_RULES,
  DELIVERY_TRACEPARENT,
  DeadLetter,
  ENDING_ORGS,
  ENVELOPE_TRACEPARENT,
  FAKE_LINES,
  FAKE_MESSAGING_SECRET,
  FAKE_TOKEN_TTL_SECONDS,
  GOVERN_AGENT_STATUS_CHANGED,
  HELD_AGENT,
  LIFECYCLE_RULES,
  LINKED_SUBJECT,
  MODERN_PROTOCOL_VERSION,
  MODERN_UNSUPPORTED_VERSION_CODE,
  OTHER_ORG_ID,
  POLICY_RULES,
  QUIET_SUBSCRIPTION,
  REACTION_RULES,
  REGISTRY_RULES,
  RETIRING_KID,
  REVOKED_AGENT,
  RULE_GROUPS,
  RULE_IDS,
  RUNTIME_WORDS,
  SIGNATURE_RULES,
  SIGNATURE_WINDOW_SECONDS,
  TEST_AGENT,
  TEST_ORG,
  TOKEN_RULES,
  agentHoldNotice,
  authorizationResponseProblems,
  byCausation,
  bySubject,
  checkConnectionsProvider,
  checkDelivery,
  checkDeveloperEvent,
  checkMcpClient,
  checkMessagingProvider,
  claimDelivery,
  expandNotApplicable,
  fakeConnectionsProvider,
  fakeDirectConnector,
  fakeMessagingProvider,
  formatResults,
  grantedScopes,
  holdsAgents,
  holdsSessions,
  isDue,
  mockIssuer,
  newDelivery,
  objectEventProblems,
  orgClaim,
  publishVerdict,
  quietNotice,
  rateLimitedResponseProblems,
  recordingBus,
  redriveDelivery,
  retryDelayMs,
  runConformance,
  settleDelivery,
  touchesRuntime,
  untracedRequests
};
