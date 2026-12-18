import { membershipChangeApplies } from "@cadre/adapter-kit";
import type { Actor } from "@cadre/contracts";
import { membershipMark } from "./admetos-members.js";
import type { Prisma, PrismaClient } from "./client.js";
import { createRepos } from "./repos.js";
import { requireMembership } from "./scope.js";

/**
 * People and agents another identity provider vouches for (Admetos today),
 * after its adapter verified their token. Two rules carry the boundary:
 *
 *   - An org is the boundary. A person acts only in spaces of Cadre
 *     organizations linked to the token's org under the same issuer, and an
 *     agent lands only in one of them.
 *   - Agents are bots, never members. An agent's bot is provisioned on first
 *     use with nothing beyond what every bot has, and an agent's authority
 *     (Govern) can pause it at once; only a person in Cadre resumes it.
 */

export interface ExternalPerson {
  issuer: string;
  orgId: string;
  providerId: string;
  accountId: string;
  /** The token's place among membership changes (membershipChangeApplies). */
  membershipVersion?: number;
}

export interface ExternalAgent {
  issuer: string;
  orgId: string;
  agentId: string;
  name: string;
}

/** Why an agent cannot act. Each is a 403 to the caller. */
export class ExternalAgentRefusal extends Error {
  constructor(
    readonly reason: "no_home" | "paused" | "removed" | "elsewhere",
    message: string,
  ) {
    super(message);
    this.name = "ExternalAgentRefusal";
  }
}

const linkedTo = (issuer: string, orgId: string) => ({
  admetosIssuer: issuer,
  admetosOrgId: orgId,
});

/**
 * The member a person token speaks for, in the requested space (or their
 * default one) when it belongs to an organization linked to the token's org.
 * Null for an unknown, suspended or unlinked person, or a space outside it.
 */
export async function resolveExternalPerson(
  prisma: PrismaClient,
  person: ExternalPerson,
  requestedSpaceId?: string | null,
): Promise<Actor | null> {
  const account = await prisma.account.findFirst({
    where: { providerId: person.providerId, accountId: person.accountId },
    select: { userId: true, user: { select: { suspendedAt: true } } },
  });
  if (!account || account.user.suspendedAt) return null;
  // A token issued before the newest membership change Cadre applied (a
  // removal, a demotion) reaches nothing. Read only: a token never moves the mark.
  const mark = await membershipMark(prisma, {
    issuer: person.issuer,
    orgId: person.orgId,
    accountId: person.accountId,
  });
  if (!membershipChangeApplies(mark, person.membershipVersion)) return null;
  const membership = await prisma.spaceMember.findFirst({
    where: {
      userId: account.userId,
      ...(requestedSpaceId ? { spaceId: requestedSpaceId } : {}),
      space: { organization: linkedTo(person.issuer, person.orgId) },
    },
    orderBy: [{ space: { isDefault: "desc" } }, { createdAt: "asc" }, { id: "asc" }],
    select: { spaceId: true },
  });
  if (!membership) return null;
  return requireMembership(prisma, account.userId, membership.spaceId).catch(() => null);
}

export interface ExternalAgentBot {
  botId: string;
  spaceId: string;
  userId: string;
  threadId: string | null;
  name: string;
  /** This call made the bot, so its `agent.created` change is this agent's own doing. */
  provisioned?: boolean;
}

const MAX_NAME = 80;

/**
 * The bot an agent token acts as, keyed by (issuer, agent id), provisioned on
 * first use in the default space of the org's home: the organization an owner
 * of the Admetos org signed in to first. The bot gets what every new bot gets
 * and nothing more: no instructions, connections, MCP servers or routines.
 */
export async function externalAgentBot(
  prisma: PrismaClient,
  agent: ExternalAgent,
): Promise<ExternalAgentBot> {
  // A deleted or revoked agent is never served or provisioned, whatever order the event and its
  // token arrive in, and a person resuming its bot does not bring it back.
  if (await isAgentBlocked(prisma, agent)) throw removedInAdmetos();
  const existing = await findAgentBot(prisma, agent);
  if (existing) return existing;
  const home = await prisma.organization.findFirst({
    where: { ...linkedTo(agent.issuer, agent.orgId), admetosOrgRole: "owner" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      members: { where: { role: "owner" }, select: { userId: true }, take: 1 },
      spaces: { where: { isDefault: true }, select: { id: true }, take: 1 },
    },
  });
  const ownerId = home?.members[0]?.userId;
  const spaceId = home?.spaces[0]?.id;
  if (!ownerId || !spaceId)
    throw new ExternalAgentRefusal(
      "no_home",
      "No owner of this organization has signed in to Cadre yet.",
    );
  const actor = await requireMembership(prisma, ownerId, spaceId).catch(() => null);
  if (!actor)
    throw new ExternalAgentRefusal(
      "no_home",
      "No owner of this organization has signed in to Cadre yet.",
    );
  let provisioned = false;
  try {
    await createRepos(prisma).createBot(actor, {
      name: agent.name.slice(0, MAX_NAME),
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: false,
      admetos: { issuer: agent.issuer, agentId: agent.agentId, orgId: agent.orgId },
    });
    provisioned = true;
  } catch (error) {
    // Two first calls raced on the (issuer, agent id) key; the winner's bot is the one.
    if (!(error && typeof error === "object" && "code" in error && error.code === "P2002"))
      throw error;
  }
  if (provisioned) await pauseIfWorkspaceEnded(prisma, agent);
  const created = await findAgentBot(prisma, agent);
  if (!created) throw new Error("Agent bot was not provisioned");
  // The event may have landed between the check above and the bot's creation.
  if (await isAgentBlocked(prisma, agent)) {
    await prisma.$transaction(async (tx) => {
      await tx.bot.update({
        where: { id: created.botId },
        data: { admetosPausedAt: new Date(), admetosPauseReason: "revoked" },
      });
      await cancelBotRuns(tx, created.botId);
    });
    throw removedInAdmetos();
  }
  return provisioned ? { ...created, provisioned } : created;
}

async function isAgentBlocked(prisma: PrismaClient, agent: ExternalAgent): Promise<boolean> {
  const block = await prisma.admetosAgentBlock.findUnique({
    where: {
      issuer_agentId_orgId: { issuer: agent.issuer, agentId: agent.agentId, orgId: agent.orgId },
    },
    select: { reason: true },
  });
  return block !== null;
}

function removedInAdmetos() {
  return new ExternalAgentRefusal("removed", "This agent was removed in Admetos.");
}

async function findAgentBot(
  prisma: PrismaClient,
  agent: ExternalAgent,
): Promise<ExternalAgentBot | null> {
  const bot = await prisma.bot.findFirst({
    where: { admetosIssuer: agent.issuer, admetosAgentId: agent.agentId },
    select: {
      id: true,
      spaceId: true,
      userId: true,
      name: true,
      archivedAt: true,
      admetosPausedAt: true,
      thread: { select: { id: true } },
      space: { select: { organization: { select: { admetosIssuer: true, admetosOrgId: true } } } },
    },
  });
  if (!bot) return null;
  if (bot.archivedAt)
    throw new ExternalAgentRefusal("removed", "This agent was removed from Cadre.");
  const org = bot.space.organization;
  if (org.admetosIssuer !== agent.issuer || org.admetosOrgId !== agent.orgId)
    throw new ExternalAgentRefusal("elsewhere", "This agent lives in another organization.");
  if (bot.admetosPausedAt) throw new ExternalAgentRefusal("paused", "This agent is paused.");
  return {
    botId: bot.id,
    spaceId: bot.spaceId,
    userId: bot.userId,
    threadId: bot.thread?.id ?? null,
    name: bot.name,
  };
}

const ACTIVE_RUN_STATUSES = ["queued", "leased", "running", "waiting_input", "waiting_takeover"];

/** Cancel a bot's active runs durably; the fenced worker releases provider work. */
/**
 * Serializes linking a Cadre organization to a provider org, ending that org,
 * and provisioning an agent's bot in it. Call inside a transaction.
 */
export async function lockOrgLink(
  tx: Prisma.TransactionClient,
  org: { issuer: string; orgId: string },
) {
  const lock = JSON.stringify(["org-link", org.issuer, org.orgId]);
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))) AS locked`;
}

/**
 * A workspace end that ran while this agent's bot was being provisioned read
 * its bots before the new one existed. Under the end's lock, pause the bot as
 * the end would have when its organization was unlinked by one. Nothing when
 * the organization is still linked to the agent's org.
 */
export async function pauseIfWorkspaceEnded(prisma: PrismaClient, agent: ExternalAgent) {
  await prisma.$transaction(async (tx) => {
    await lockOrgLink(tx, agent);
    const bot = await tx.bot.findFirst({
      where: { admetosIssuer: agent.issuer, admetosAgentId: agent.agentId },
      select: {
        id: true,
        admetosPausedAt: true,
        admetosPauseReason: true,
        space: {
          select: { organization: { select: { admetosIssuer: true, admetosOrgId: true } } },
        },
      },
    });
    if (!bot) return;
    const org = bot.space.organization;
    if (org.admetosIssuer === agent.issuer && org.admetosOrgId === agent.orgId) return;
    const ended = await tx.admetosOrgEnd.findUnique({
      where: { issuer_orgId: { issuer: agent.issuer, orgId: agent.orgId } },
      select: { reason: true },
    });
    if (!ended) return;
    await tx.bot.update({
      where: { id: bot.id },
      data: {
        admetosPausedAt: bot.admetosPausedAt ?? new Date(),
        admetosPauseReason: nextPauseReason(bot.admetosPauseReason, ended.reason),
      },
    });
    await cancelBotRuns(tx, bot.id);
  });
}

export async function cancelBotRuns(tx: Prisma.TransactionClient, botId: string) {
  const active = { botId, status: { in: ACTIVE_RUN_STATUSES } };
  await tx.task.updateMany({ where: { runs: { some: active } }, data: { status: "cancelled" } });
  await tx.attempt.updateMany({
    where: { run: active, status: "running" },
    data: { status: "cancelled", finishedAt: new Date() },
  });
  await tx.steeringMessage.deleteMany({ where: { botId } });
  await tx.run.updateMany({
    where: active,
    data: { status: "cancelled", completedAt: new Date(), leaseOwner: null, leaseExpiresAt: null },
  });
}

/** Stopped or deleted by the agent's authority (Govern); revoked by the identity provider's kill switch. */
export type ExternalAgentChange = "stopped" | "deleted" | "revoked";

/** A pause the agent's authority reporting it active again must not soften. */
const LASTING_PAUSES: readonly string[] = ["deleted", "revoked"];

/** The reason a bot is paused for after a new pause: a lasting one is never replaced. */
export function nextPauseReason(current: string | null, next: string): string {
  return current && LASTING_PAUSES.includes(current) ? current : next;
}

export type AppliedAgentEvent = "applied" | "duplicate" | "no_bot";

/**
 * Apply an agent lifecycle event from the agent's authority, once: the
 * delivery is recorded in the same transaction, so a redelivery is a no-op.
 * Stopped or deleted, the bot is paused and its active runs are cancelled at
 * once. A deleted or revoked agent stays paused for good (its reason is not
 * downgraded), and is recorded even when no bot exists yet, so it is never
 * provisioned afterwards.
 * Reactivation is not an event here: Cadre may have reasons of its own, so a
 * person resumes the bot.
 */
export async function applyExternalAgentEvent(
  prisma: PrismaClient,
  event: { issuer: string; orgId: string; eventId: string; type: string },
  change: { agentId: string; kind: ExternalAgentChange } | null,
): Promise<AppliedAgentEvent> {
  return prisma.$transaction(async (tx) => {
    if (!(await recordInboundEvent(tx, event))) return "duplicate";
    if (!change) return "no_bot";
    if (LASTING_PAUSES.includes(change.kind))
      await tx.admetosAgentBlock.createMany({
        data: {
          issuer: event.issuer,
          agentId: change.agentId,
          orgId: event.orgId,
          reason: change.kind,
        },
        skipDuplicates: true,
      });
    const bot = await tx.bot.findFirst({
      where: {
        admetosIssuer: event.issuer,
        admetosAgentId: change.agentId,
        OR: [
          // The org the agent was provisioned for, whatever its organization links to now.
          { admetosOrgId: event.orgId },
          // A bot from before that was recorded: its organization's link, or none, since a
          // workspace end unlinks the organization and keeps its agents' bots.
          {
            admetosOrgId: null,
            space: {
              organization: { OR: [linkedTo(event.issuer, event.orgId), { admetosOrgId: null }] },
            },
          },
        ],
      },
      select: { id: true, admetosPausedAt: true, admetosPauseReason: true },
    });
    if (!bot) return "no_bot";
    await tx.bot.update({
      where: { id: bot.id },
      data: {
        admetosPausedAt: bot.admetosPausedAt ?? new Date(),
        admetosPauseReason: nextPauseReason(bot.admetosPauseReason, change.kind),
      },
    });
    await cancelBotRuns(tx, bot.id);
    return "applied";
  });
}

/** Record a delivery once; false when it was already applied. Call inside the applying transaction. */
export async function recordInboundEvent(
  tx: Prisma.TransactionClient,
  event: { orgId: string; eventId: string; type: string },
): Promise<boolean> {
  const recorded = await tx.admetosInboundEvent.createMany({
    data: { orgId: event.orgId, eventId: event.eventId, type: event.type },
    skipDuplicates: true,
  });
  return recorded.count === 1;
}

/** A person resumes a paused agent bot they own. False when there is nothing to resume. */
export async function resumeExternalAgentBot(
  prisma: PrismaClient,
  actor: Actor,
  botId: string,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const bot = await tx.bot.findFirst({
      where: { id: botId, spaceId: actor.spaceId, userId: actor.userId },
      select: { admetosIssuer: true, admetosAgentId: true },
    });
    if (!bot) return false;
    // An agent its authority deleted or revoked stays paused, whichever pause its bot holds.
    if (
      bot.admetosIssuer &&
      bot.admetosAgentId &&
      (await tx.admetosAgentBlock.findFirst({
        where: { issuer: bot.admetosIssuer, agentId: bot.admetosAgentId },
        select: { reason: true },
      }))
    )
      return false;
    const resumed = await tx.bot.updateMany({
      where: {
        id: botId,
        spaceId: actor.spaceId,
        userId: actor.userId,
        admetosPausedAt: { not: null },
        // A deletion or revocation by the agent's authority is not a pause a person can lift.
        OR: [{ admetosPauseReason: null }, { admetosPauseReason: { notIn: [...LASTING_PAUSES] } }],
      },
      data: { admetosPausedAt: null, admetosPauseReason: null },
    });
    return resumed.count === 1;
  });
}

/** Delivered events older than this are forgotten; the bus never redelivers that late. */
export const ADMETOS_INBOUND_RETENTION_MS = 30 * 24 * 60 * 60_000;

export async function pruneAdmetosInboundEvents(prisma: PrismaClient, now = new Date()) {
  await prisma.admetosInboundEvent.deleteMany({
    where: { receivedAt: { lt: new Date(now.getTime() - ADMETOS_INBOUND_RETENTION_MS) } },
  });
}

/** Read-only views an agent token gets of its own bot. */
export async function externalAgentMessages(
  prisma: PrismaClient,
  bot: Pick<ExternalAgentBot, "threadId">,
  limit = 30,
) {
  if (!bot.threadId) return [];
  const rows = await prisma.message.findMany({
    where: { threadId: bot.threadId },
    orderBy: { seq: "desc" },
    take: Math.min(Math.max(limit, 1), 100),
    select: { id: true, role: true, blocks: true, createdAt: true },
  });
  return rows.reverse().map((row) => ({
    id: row.id,
    role: row.role,
    at: row.createdAt.toISOString(),
    text: (Array.isArray(row.blocks) ? row.blocks : [])
      .flatMap((block) =>
        block &&
        typeof block === "object" &&
        "kind" in block &&
        block.kind === "text" &&
        "text" in block &&
        typeof block.text === "string"
          ? [block.text]
          : [],
      )
      .join("\n"),
  }));
}

export async function externalAgentRuns(
  prisma: PrismaClient,
  bot: Pick<ExternalAgentBot, "botId">,
  limit = 20,
) {
  const rows = await prisma.run.findMany({
    where: { botId: bot.botId },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(limit, 1), 100),
    select: { id: true, status: true, trigger: true, createdAt: true, completedAt: true },
  });
  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    trigger: row.trigger,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  }));
}
