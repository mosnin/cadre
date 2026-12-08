import { afterAll, describe, expect, it } from "vitest";
import { resolveExternalPerson } from "./admetos-agents.js";
import { applyExternalMembershipEvent, membershipMark } from "./admetos-members.js";
import { createDb, type PrismaClient } from "./client.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

describePostgres("Admetos membership versions (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const issuer = "https://accounts.example.com";
  const orgId = `org_versions${process.pid}`;
  const ada = `versions-ada-${suffix}`;
  const adaOrg = `versions-ada-org-${suffix}`;
  const person = { issuer, orgId, providerId: "admetos", accountId: `hash-${ada}` };
  const stranger = { issuer, orgId, providerId: "admetos", accountId: `hash-stranger-${suffix}` };
  let prisma: PrismaClient;
  let close: () => Promise<void> = async () => undefined;
  let n = 0;
  const event = (type: string) => ({ eventId: `evt-${suffix}-${++n}`, type });
  const roleChanged = (role: "owner" | "admin" | "member", membershipVersion?: number) =>
    applyExternalMembershipEvent(prisma, event("com.admetos.accounts.member.role_changed"), {
      ...person,
      kind: "role_changed",
      role,
      ...(membershipVersion ? { membershipVersion } : {}),
    });
  const role = async () =>
    (await prisma.organization.findUniqueOrThrow({ where: { id: adaOrg } })).admetosOrgRole;

  afterAll(async () => {
    if (!prisma) return;
    await prisma.admetosInboundEvent.deleteMany({ where: { orgId } });
    await prisma.admetosMembershipMark.deleteMany({ where: { orgId } });
    await prisma.adminAudit.deleteMany({ where: { targetId: ada } });
    await prisma.organization.deleteMany({ where: { id: adaOrg } });
    await prisma.user.deleteMany({ where: { id: ada } });
    await close();
  });

  it("applies membership changes newest first, and refuses a person token from before them", async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    const now = new Date();
    await prisma.user.create({
      data: { id: ada, name: ada, email: `${ada}@cadre.test`, emailVerified: true },
    });
    await prisma.account.create({
      data: { id: `acct-${ada}`, providerId: "admetos", accountId: person.accountId, userId: ada },
    });
    await prisma.organization.create({
      data: {
        id: adaOrg,
        name: adaOrg,
        slug: adaOrg,
        createdAt: now,
        admetosIssuer: issuer,
        admetosOrgId: orgId,
        admetosOrgRole: "member",
      },
    });
    await prisma.member.create({
      data: { id: adaOrg, organizationId: adaOrg, userId: ada, role: "owner", createdAt: now },
    });
    await prisma.space.create({
      data: {
        id: adaOrg,
        organizationId: adaOrg,
        name: adaOrg,
        isDefault: true,
        createdByUserId: ada,
      },
    });
    // Creating the space may already have added Ada to it; either way she is in it.
    await prisma.spaceMember.upsert({
      where: { spaceId_userId: { spaceId: adaOrg, userId: ada } },
      update: {},
      create: {
        id: adaOrg,
        spaceId: adaOrg,
        organizationId: adaOrg,
        userId: ada,
        role: "owner",
        createdAt: now,
      },
    });

    // Two role changes delivered out of order: the newer stands.
    expect(await roleChanged("owner", 8)).toBe("applied");
    expect(await roleChanged("admin", 7)).toBe("stale");
    expect(await role()).toBe("owner");
    // Once a stamped change applied, an unstamped one is older; the same version is not.
    expect(await roleChanged("admin")).toBe("stale");
    expect(await roleChanged("admin", 8)).toBe("applied");
    expect(await role()).toBe("admin");
    expect(await membershipMark(prisma, person)).toBe(8);

    // A person token from before the newest change reaches nothing; a current one does.
    expect(await resolveExternalPerson(prisma, { ...person, membershipVersion: 7 })).toBeNull();
    expect(await resolveExternalPerson(prisma, person)).toBeNull();
    expect(await resolveExternalPerson(prisma, { ...person, membershipVersion: 8 })).toMatchObject({
      userId: ada,
    });
    expect(await membershipMark(prisma, person)).toBe(8);

    // A removal of someone Cadre has not seen still sets their mark, so an
    // older change for them that arrives later is ignored.
    const removal = (membershipVersion: number) =>
      applyExternalMembershipEvent(prisma, event("com.admetos.accounts.member.removed"), {
        ...stranger,
        kind: "removed",
        membershipVersion,
      });
    expect(await removal(5)).toBe("no_person");
    expect(await membershipMark(prisma, stranger)).toBe(5);
    expect(await removal(4)).toBe("stale");
    expect(await membershipMark(prisma, stranger)).toBe(5);
  });
});
