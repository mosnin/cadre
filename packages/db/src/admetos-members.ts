import { createHash } from "node:crypto";
import { type ExternalMembershipChange, membershipChangeApplies } from "@cadre/adapter-kit";
import { recordInboundEvent } from "./admetos-agents.js";
import type { Prisma, PrismaClient } from "./client.js";

/** `stale`: an older membership change than one already applied, recorded and ignored. */
export type AppliedMemberEvent = "applied" | "duplicate" | "no_person" | "stale";

/** One person in one provider org, as membership marks are keyed. */
export interface MembershipMarkKey {
  issuer: string;
  orgId: string;
  accountId: string;
}

const markId = ({ issuer, orgId, accountId }: MembershipMarkKey) => ({ issuer, orgId, accountId });

/** The newest membership version admitted for the person, if any. Read only. */
export async function membershipMark(
  db: Pick<PrismaClient, "admetosMembershipMark"> | Prisma.TransactionClient,
  key: MembershipMarkKey,
): Promise<number | undefined> {
  const mark = await db.admetosMembershipMark.findUnique({
    where: { issuer_orgId_accountId: markId(key) },
    select: { version: true },
  });
  return mark ? Number(mark.version) : undefined;
}

/**
 * Whether a membership change stamped `version` applies (membershipChangeApplies),
 * moving the mark when it does. A transaction-scoped advisory lock on the
 * person orders two changes for them, even before any mark exists, so the
 * newer always wins. Call inside the transaction that applies the change.
 */
export async function admitMembershipChange(
  tx: Prisma.TransactionClient,
  key: MembershipMarkKey,
  version: number | undefined,
): Promise<boolean> {
  const lock = JSON.stringify([key.issuer, key.orgId, key.accountId]);
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))) AS locked`;
  if (!membershipChangeApplies(await membershipMark(tx, key), version)) return false;
  if (version !== undefined) {
    await tx.admetosMembershipMark.upsert({
      where: { issuer_orgId_accountId: markId(key) },
      create: { ...markId(key), version: BigInt(version) },
      update: { version: BigInt(version) },
    });
  }
  return true;
}

/** The audit actor for changes an identity provider asked for. */
export const EXTERNAL_IDENTITY_AUDIT_ACTOR = "admetos";

/**
 * Apply a membership change from the identity provider once, in one
 * transaction with its delivery record, so a redelivery is a no-op.
 *
 * Removed: the person's access ends in every Cadre organization linked to the
 * provider's org. In someone else's organization their membership (and with it
 * their space memberships) is deleted; their own organization stops being
 * linked, so person tokens for that org no longer reach it and its agents lose
 * their home there. Sessions that came from the provider's sign-in are ended.
 * Invitations they sent stay.
 *
 * Role changed: the mirrored role on their own linked organization follows it.
 * Cadre's own roles are untouched, so this never widens what Cadre grants.
 *
 * Changes apply newest first, whatever order they arrive in: one stamped older
 * than the person's mark, or unstamped once a stamped one applied, is recorded
 * and ignored (admitMembershipChange).
 *
 * Each applied change writes an admin audit row.
 */
export async function applyExternalMembershipEvent(
  prisma: PrismaClient,
  event: { eventId: string; type: string },
  change: ExternalMembershipChange,
): Promise<AppliedMemberEvent> {
  return prisma.$transaction(async (tx) => {
    if (!(await recordInboundEvent(tx, { orgId: change.orgId, ...event }))) return "duplicate";
    // Newest first: an older change than one already applied is ignored. The
    // mark moves even when Cadre does not know the person yet.
    const key = { issuer: change.issuer, orgId: change.orgId, accountId: change.accountId };
    if (!(await admitMembershipChange(tx, key, change.membershipVersion))) return "stale";
    const account = await tx.account.findFirst({
      where: { providerId: change.providerId, accountId: change.accountId },
      select: { userId: true },
    });
    if (!account) return "no_person";
    const userId = account.userId;
    const linked = { admetosIssuer: change.issuer, admetosOrgId: change.orgId };
    let detail: string;
    if (change.kind === "removed") {
      const memberships = await tx.member.deleteMany({
        where: { userId, role: { not: "owner" }, organization: linked },
      });
      const own = await tx.organization.updateMany({
        where: { ...linked, members: { some: { userId, role: "owner" } } },
        data: { admetosIssuer: null, admetosOrgId: null, admetosOrgRole: null },
      });
      const sessions = await tx.session.deleteMany({
        where: { userId, admetosSid: { not: null } },
      });
      detail = `memberships ${memberships.count}, unlinked ${own.count}, sessions ${sessions.count}`;
    } else {
      const own = await tx.organization.updateMany({
        where: { ...linked, members: { some: { userId, role: "owner" } } },
        data: { admetosOrgRole: change.role },
      });
      detail = `role ${change.role}, organizations ${own.count}`;
    }
    const requestId = `${EXTERNAL_IDENTITY_AUDIT_ACTOR}:${change.orgId}:${event.eventId}`;
    await tx.adminAudit.create({
      data: {
        actorId: EXTERNAL_IDENTITY_AUDIT_ACTOR,
        action: `external.member.${change.kind}`,
        targetId: userId,
        reason: `${event.type} for ${change.orgId}: ${detail}`,
        requestId,
        requestHash: createHash("sha256").update(JSON.stringify({ event, change })).digest("hex"),
      },
    });
    return "applied";
  });
}
