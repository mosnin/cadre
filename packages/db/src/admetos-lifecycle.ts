import { createHash } from "node:crypto";
import { cancelBotRuns, nextPauseReason, recordInboundEvent } from "./admetos-agents.js";
import { EXTERNAL_IDENTITY_AUDIT_ACTOR } from "./admetos-members.js";
import type { Prisma, PrismaClient } from "./client.js";

/**
 * The identity provider's lifecycle events that end access outright (Admetos
 * Accounts today): a workspace deleted, Cadre removed from it, a person who
 * deleted their account, and a signing key retired because it may be stolen.
 * Each applies once, in one transaction with its delivery record, so a
 * redelivery is a no-op. Work records (bots, threads, runs) are never deleted
 * by an event.
 */

/** Why a workspace's access ended. */
export type ExternalOrgEnd = "organization_deleted" | "installation_removed";

export type AppliedLifecycleEvent = "applied" | "duplicate" | "nothing_linked" | "no_person";

/** The identifier prefixes better-auth's email one-time codes are stored under. */
const EMAIL_CODE_PREFIXES = [
  "email-verification-otp-",
  "sign-in-otp-",
  "forget-password-otp-",
  "change-email-otp-",
] as const;

/** The name an erased person reads as, wherever Cadre shows them. */
export const ERASED_PERSON_NAME = "Former member";

const audit = (
  tx: Prisma.TransactionClient,
  entry: {
    action: string;
    targetId: string | null;
    reason: string;
    orgId: string;
    eventId: string;
  },
) =>
  tx.adminAudit.create({
    data: {
      actorId: EXTERNAL_IDENTITY_AUDIT_ACTOR,
      action: entry.action,
      targetId: entry.targetId,
      reason: entry.reason,
      requestId: `${EXTERNAL_IDENTITY_AUDIT_ACTOR}:${entry.orgId}:${entry.eventId}`,
      requestHash: createHash("sha256")
        .update(JSON.stringify([entry.action, entry.orgId, entry.eventId, entry.targetId]))
        .digest("hex"),
    },
  });

/**
 * The provider's workspace is gone, or Cadre was removed from it. Every Cadre
 * organization linked to it stops being linked, so person tokens for that org
 * reach nothing and its agents have no home; its agents' bots are paused and
 * their active runs cancelled; sessions its members opened through the
 * provider's sign-in are ended. A deleted workspace also takes the memberships
 * it granted in someone else's organization, as a removal would for each
 * member. Organizations, their owners and their work stay.
 */
export async function applyExternalOrgEnd(
  prisma: PrismaClient,
  event: { eventId: string; type: string },
  change: { issuer: string; orgId: string; kind: ExternalOrgEnd },
): Promise<AppliedLifecycleEvent> {
  return prisma.$transaction(async (tx) => {
    if (!(await recordInboundEvent(tx, { orgId: change.orgId, ...event }))) return "duplicate";
    // Kept even when nothing is linked yet: a sign-in already under way must not link it afterwards.
    await lockOrgLink(tx, change);
    const key = { issuer_orgId: { issuer: change.issuer, orgId: change.orgId } };
    // An earlier end (Cadre removed, then the workspace deleted) already unlinked its
    // organizations; they are still this workspace's unless they linked elsewhere since.
    const earlier = await tx.admetosOrgEnd.findUnique({
      where: key,
      select: { organizationIds: true },
    });
    const linked = { admetosIssuer: change.issuer, admetosOrgId: change.orgId };
    const organizations = await tx.organization.findMany({
      where: {
        OR: [linked, { id: { in: earlier?.organizationIds ?? [] }, admetosOrgId: null }],
      },
      select: { id: true, members: { select: { userId: true } } },
    });
    const organizationIds = organizations.map((org) => org.id);
    const remembered = [...new Set([...(earlier?.organizationIds ?? []), ...organizationIds])];
    await tx.admetosOrgEnd.upsert({
      where: key,
      create: { ...key.issuer_orgId, reason: change.kind, organizationIds: remembered },
      update: { reason: change.kind, endedAt: new Date(), organizationIds: remembered },
    });
    const userIds = [...new Set(organizations.flatMap((org) => org.members.map((m) => m.userId)))];
    const bots = await tx.bot.findMany({
      where: {
        admetosIssuer: change.issuer,
        admetosAgentId: { not: null },
        // Its organizations' bots, and its agents' bots wherever their organization links now.
        OR: [
          { space: { organizationId: { in: organizationIds } } },
          { admetosOrgId: change.orgId },
        ],
      },
      select: { id: true, admetosPausedAt: true, admetosPauseReason: true },
    });
    if (!organizations.length && !bots.length) return "nothing_linked";
    for (const bot of bots) {
      await tx.bot.update({
        where: { id: bot.id },
        data: {
          admetosPausedAt: bot.admetosPausedAt ?? new Date(),
          // A revoked or deleted agent stays that way: a person must not lift it as a workspace end.
          admetosPauseReason: nextPauseReason(bot.admetosPauseReason, change.kind),
        },
      });
      await cancelBotRuns(tx, bot.id);
    }
    const sessions = await tx.session.deleteMany({
      where: { userId: { in: userIds }, admetosSid: { not: null } },
    });
    const memberships =
      change.kind === "organization_deleted"
        ? await tx.member.deleteMany({
            where: { organizationId: { in: organizationIds }, role: { not: "owner" } },
          })
        : { count: 0 };
    await tx.organization.updateMany({
      where: { id: { in: organizationIds } },
      data: { admetosIssuer: null, admetosOrgId: null, admetosOrgRole: null },
    });
    await audit(tx, {
      action: `external.org.${change.kind}`,
      targetId: null,
      orgId: change.orgId,
      eventId: event.eventId,
      reason: `${event.type} for ${change.orgId}: unlinked ${organizationIds.length}, agents ${bots.length}, sessions ${sessions.count}, memberships ${memberships.count}`,
    });
    return "applied";
  });
}

/**
 * Whether a sign-in whose ID token was issued at `issuedAt` (seconds) may link
 * a Cadre organization to the provider's org: not when the org ended at or
 * after that moment. The same lock as applyExternalOrgEnd orders the two, so a
 * sign-in that read no end cannot commit its link after the end unlinked.
 * Call inside the transaction that links.
 */
export async function admitOrgSignIn(
  tx: Prisma.TransactionClient,
  org: { issuer: string; orgId: string },
  issuedAt: number | undefined,
): Promise<boolean> {
  await lockOrgLink(tx, org);
  const ended = await tx.admetosOrgEnd.findUnique({
    where: { issuer_orgId: { issuer: org.issuer, orgId: org.orgId } },
    select: { endedAt: true },
  });
  if (!ended) return true;
  return issuedAt !== undefined && issuedAt * 1000 > ended.endedAt.getTime();
}

async function lockOrgLink(tx: Prisma.TransactionClient, org: { issuer: string; orgId: string }) {
  const lock = JSON.stringify(["org-link", org.issuer, org.orgId]);
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))) AS locked`;
}

/**
 * The person deleted their account with the provider. Cadre's copy of them is
 * erased: their name, email and picture are replaced, every other way they
 * sign in and every session is deleted, the provider's link keeps only its
 * key (no ID token, no tokens), invitations
 * sent to their address are withdrawn, the memberships the provider's org
 * granted them in someone else's organization end, and the account is
 * suspended, so nothing they held opens Cadre again. Their own organizations
 * and their work stay, read under the erased name.
 *
 * Erasure applies whatever its membership version: the account is gone.
 */
export async function applyExternalPersonErasure(
  prisma: PrismaClient,
  event: { eventId: string; type: string },
  person: { issuer: string; orgId: string; providerId: string; accountId: string },
): Promise<AppliedLifecycleEvent> {
  return prisma.$transaction(async (tx) => {
    if (!(await recordInboundEvent(tx, { orgId: person.orgId, ...event }))) return "duplicate";
    // Kept even when there is no copy yet: a sign-in already under way is refused and erased.
    await lockAccount(tx, person);
    await tx.admetosErasedAccount.createMany({
      data: { providerId: person.providerId, accountId: person.accountId },
      skipDuplicates: true,
    });
    const erased = await erasePerson(tx, person, {
      admetosIssuer: person.issuer,
      admetosOrgId: person.orgId,
    });
    if (!erased) return "no_person";
    await audit(tx, {
      action: "external.person.erased",
      targetId: erased.userId,
      orgId: person.orgId,
      eventId: event.eventId,
      reason: `${event.type} for ${person.orgId}: ${erased.counts}`,
    });
    return "applied";
  });
}

/**
 * Whether a sign-in through the provider may open a session for this account:
 * not once the provider erased the person. A copy the sign-in created after
 * the erasure is erased here. The same lock as applyExternalPersonErasure
 * orders the two. Call inside a transaction, after the account exists.
 */
export async function admitAccountSignIn(
  tx: Prisma.TransactionClient,
  account: { providerId: string; accountId: string },
): Promise<boolean> {
  await lockAccount(tx, account);
  const erased = await tx.admetosErasedAccount.findUnique({
    where: { providerId_accountId: account },
    select: { erasedAt: true },
  });
  if (!erased) return true;
  await erasePerson(tx, account, null);
  return false;
}

async function lockAccount(
  tx: Prisma.TransactionClient,
  account: { providerId: string; accountId: string },
) {
  const lock = JSON.stringify(["account", account.providerId, account.accountId]);
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))) AS locked`;
}

/** Erase Cadre's copy of a person; null when there is none. `linked` names the provider org whose grants end. */
async function erasePerson(
  tx: Prisma.TransactionClient,
  person: { providerId: string; accountId: string },
  linked: { admetosIssuer: string; admetosOrgId: string } | null,
): Promise<{ userId: string; counts: string } | null> {
  const account = await tx.account.findFirst({
    where: { providerId: person.providerId, accountId: person.accountId },
    select: { userId: true, user: { select: { email: true } } },
  });
  if (!account) return null;
  const { userId } = account;
  const email = account.user.email;
  const memberships = linked
    ? await tx.member.deleteMany({
        where: { userId, role: { not: "owner" }, organization: linked },
      })
    : { count: 0 };
  if (linked)
    await tx.organization.updateMany({
      where: { ...linked, members: { some: { userId, role: "owner" } } },
      data: { admetosIssuer: null, admetosOrgId: null, admetosOrgRole: null },
    });
  const invitations = await tx.invitation.deleteMany({
    where: { email: { equals: email, mode: "insensitive" } },
  });
  await tx.verification.deleteMany({
    where: {
      OR: [
        // Password reset and account deletion tokens carry the user's id as their value.
        { value: userId },
        // One-time email codes are keyed by the exact address, never a substring of it.
        { identifier: { in: EMAIL_CODE_PREFIXES.map((prefix) => `${prefix}${email}`) } },
      ],
    },
  });
  const sessions = await tx.session.deleteMany({ where: { userId } });
  // Every other way in goes. The provider's link stays, emptied of what it held,
  // so the next org's event finds them and a late token resolves to a suspended account.
  const accounts = await tx.account.deleteMany({
    where: { userId, NOT: { providerId: person.providerId, accountId: person.accountId } },
  });
  await tx.account.updateMany({
    where: { userId, providerId: person.providerId, accountId: person.accountId },
    data: {
      idToken: null,
      accessToken: null,
      refreshToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
      scope: null,
      password: null,
    },
  });
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { suspendedAt: true },
  });
  await tx.user.update({
    where: { id: userId },
    data: {
      name: ERASED_PERSON_NAME,
      // Unique and undeliverable (RFC 2606), so nothing reaches them or collides.
      email: `erased-${userId}@erased.invalid`,
      emailVerified: false,
      image: null,
      suspendedAt: user.suspendedAt ?? new Date(),
    },
  });
  return {
    userId,
    counts: `other accounts ${accounts.count}, sessions ${sessions.count}, memberships ${memberships.count}, invitations ${invitations.count}`,
  };
}

/**
 * The issuer retired a signing key at once. It is recorded for the whole
 * deployment (every org's delivery names the same key, so the first applies
 * it), and from then on a token it signed is refused (isSigningKeyRetired).
 */
export async function applySigningKeyRetired(
  prisma: PrismaClient,
  event: { orgId: string; eventId: string; type: string },
  key: { issuer: string; kid: string },
): Promise<"applied" | "duplicate"> {
  return prisma.$transaction(async (tx) => {
    if (!(await recordInboundEvent(tx, event))) return "duplicate";
    await tx.admetosRetiredSigningKey.createMany({ data: [key], skipDuplicates: true });
    return "applied";
  });
}

/** Whether the issuer retired this key. One indexed read. */
export async function isSigningKeyRetired(
  prisma: Pick<PrismaClient, "admetosRetiredSigningKey">,
  issuer: string,
  kid: string,
): Promise<boolean> {
  const row = await prisma.admetosRetiredSigningKey.findUnique({
    where: { issuer_kid: { issuer, kid } },
    select: { kid: true },
  });
  return row !== null;
}
