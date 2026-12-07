import { createHash } from "node:crypto";
import type { ExternalMembershipChange } from "@cadre/adapter-kit";
import { recordInboundEvent } from "./admetos-agents.js";
import type { PrismaClient } from "./client.js";

export type AppliedMemberEvent = "applied" | "duplicate" | "no_person";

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
 * Each applied change writes an admin audit row.
 */
export async function applyExternalMembershipEvent(
  prisma: PrismaClient,
  event: { eventId: string; type: string },
  change: ExternalMembershipChange,
): Promise<AppliedMemberEvent> {
  return prisma.$transaction(async (tx) => {
    if (!(await recordInboundEvent(tx, { orgId: change.orgId, ...event }))) return "duplicate";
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
