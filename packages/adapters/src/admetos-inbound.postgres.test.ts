import { createDb, type PrismaClient } from "@cadre/db";
import { afterAll, describe, expect, it } from "vitest";
import {
  ACCOUNTS_MEMBER_REMOVED,
  ACCOUNTS_MEMBER_ROLE_CHANGED,
  admetosSecretAad,
  handleAdmetosDelivery,
  sealAdmetosSecret,
  signAdmetosDelivery,
  startAdmetosEventConsumer,
} from "./admetos-inbound.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

describePostgres("Admetos membership events (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const issuer = "https://accounts.example.com";
  const orgId = `org_members${process.pid}`;
  const otherOrgId = `org_others${process.pid}`;
  const key = Buffer.alloc(32, 3);
  const owner = `member-owner-${suffix}`;
  const ada = `member-ada-${suffix}`;
  const ownerOrg = `member-owner-org-${suffix}`;
  const adaOrg = `member-ada-org-${suffix}`;
  const otherOrg = `member-other-org-${suffix}`;
  let prisma: PrismaClient;
  let close: () => Promise<void> = async () => undefined;

  afterAll(async () => {
    if (!prisma) return;
    await prisma.admetosInboundEvent.deleteMany({ where: { orgId: { in: [orgId, otherOrgId] } } });
    await prisma.admetosSubscription.deleteMany({ where: { orgId: { in: [orgId, otherOrgId] } } });
    await prisma.adminAudit.deleteMany({ where: { targetId: { in: [owner, ada] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [ownerOrg, adaOrg, otherOrg] } } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, ada] } } });
    await close();
  });

  it("a signed removal ends access once; another org's event touches nothing", async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    const consumer = startAdmetosEventConsumer(prisma, {
      apiUrl: "https://cadre.example.com",
      reconcile: false,
      personAccount: (subject) => ({ providerId: "admetos", accountId: `hash-${subject}` }),
      source: {
        ADMETOS_EVENTS_URL: "https://events.example.com",
        ADMETOS_ISSUER: issuer,
        ADMETOS_CLIENT_ID: "cadre",
        ADMETOS_CLIENT_SECRET: "fixture-secret",
        ADMETOS_WEBHOOK_SECRET_KEY: key.toString("base64"),
      },
    });
    expect(consumer).not.toBeNull();
    const deps = consumer!.deliveryDeps;

    const now = new Date();
    for (const id of [owner, ada]) {
      await prisma.user.create({
        data: { id, name: id, email: `${id}@cadre.test`, emailVerified: true },
      });
      await prisma.account.create({
        data: { id: `acct-${id}`, providerId: "admetos", accountId: `hash-usr-${id}`, userId: id },
      });
    }
    // The owner's organization (Ada is a member of it), Ada's own one, and one in another org.
    for (const [id, userId, linkedOrg] of [
      [ownerOrg, owner, orgId],
      [adaOrg, ada, orgId],
      [otherOrg, owner, otherOrgId],
    ] as const) {
      await prisma.organization.create({
        data: {
          id,
          name: id,
          slug: id,
          createdAt: now,
          admetosIssuer: issuer,
          admetosOrgId: linkedOrg,
          admetosOrgRole: "member",
        },
      });
      await prisma.member.create({
        data: { id, organizationId: id, userId, role: "owner", createdAt: now },
      });
      await prisma.space.create({
        data: { id, organizationId: id, name: id, isDefault: true, createdByUserId: userId },
      });
    }
    await prisma.member.create({
      data: {
        id: `${ownerOrg}-ada`,
        organizationId: ownerOrg,
        userId: ada,
        role: "member",
        createdAt: now,
      },
    });
    // Joining an organization may already have added the default space; either way Ada is in it.
    await prisma.spaceMember.upsert({
      where: { spaceId_userId: { spaceId: ownerOrg, userId: ada } },
      update: {},
      create: {
        id: `${ownerOrg}-ada`,
        spaceId: ownerOrg,
        organizationId: ownerOrg,
        userId: ada,
        role: "member",
        createdAt: now,
      },
    });
    await prisma.session.create({
      data: {
        id: `s-${ada}`,
        token: `t-${ada}`,
        userId: ada,
        expiresAt: new Date(Date.now() + 3600_000),
        admetosSid: "sid-1",
      },
    });
    await prisma.session.create({
      data: {
        id: `l-${ada}`,
        token: `l-${ada}`,
        userId: ada,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    for (const org of [orgId, otherOrgId]) {
      const id = `sub-${org}`;
      await prisma.admetosSubscription.create({
        data: {
          id,
          orgId: org,
          filter: ACCOUNTS_MEMBER_REMOVED,
          endpoint: "https://cadre.example.com/api/admetos/events",
          sealedSecret: sealAdmetosSecret(key, `whsec-${org}`, admetosSecretAad(org, id)),
        },
      });
    }
    const event = (org: string, id: string, type: string, data: Record<string, unknown>) =>
      JSON.stringify({
        specversion: "1.0",
        id,
        source: "adm://accounts",
        type,
        orgid: org,
        subject: `urn:admetos:accounts:person:${data.userId}`,
        data: { org, memberId: "mem_1", by: "usr_admin", ...data },
      });
    const deliver = (org: string, body: string, secret = `whsec-${org}`) =>
      handleAdmetosDelivery(
        body,
        signAdmetosDelivery(secret, body, Math.floor(Date.now() / 1000)),
        deps,
      );

    // A forged delivery changes nothing.
    const removal = event(orgId, `evt-rm-${suffix}`, ACCOUNTS_MEMBER_REMOVED, {
      userId: `usr-${ada}`,
      role: "member",
      reason: "removed",
    });
    expect((await deliver(orgId, removal, "guess")).status).toBe(401);
    // Another org's removal of Ada, signed by that org, touches nothing of this org's.
    const elsewhere = event(otherOrgId, `evt-other-${suffix}`, ACCOUNTS_MEMBER_REMOVED, {
      userId: `usr-${ada}`,
      role: "member",
      reason: "removed",
    });
    expect(await deliver(otherOrgId, elsewhere)).toEqual({ status: 200, result: "applied" });
    expect(await prisma.member.count({ where: { userId: ada } })).toBe(2);
    expect(await prisma.session.count({ where: { userId: ada } })).toBe(1);

    // Signed by Ada's own org: access ends.
    expect(await deliver(orgId, removal)).toEqual({ status: 200, result: "applied" });
    expect(
      await prisma.member.findMany({ where: { userId: ada }, select: { organizationId: true } }),
    ).toEqual([{ organizationId: adaOrg }]);
    expect(await prisma.spaceMember.count({ where: { userId: ada, spaceId: ownerOrg } })).toBe(0);
    expect(await prisma.organization.findUniqueOrThrow({ where: { id: adaOrg } })).toMatchObject({
      admetosIssuer: null,
      admetosOrgId: null,
      admetosOrgRole: null,
    });
    expect(await prisma.session.findMany({ where: { userId: ada }, select: { id: true } })).toEqual(
      [{ id: `l-${ada}` }],
    );
    expect(
      await prisma.adminAudit.findFirst({
        where: { targetId: ada, action: "external.member.removed" },
      }),
    ).toMatchObject({ actorId: "admetos" });
    // The owner and their organization are untouched.
    expect(await prisma.organization.findUniqueOrThrow({ where: { id: ownerOrg } })).toMatchObject({
      admetosOrgId: orgId,
    });

    // A replay is a no-op.
    await prisma.member.create({
      data: {
        id: `${ownerOrg}-ada2`,
        organizationId: ownerOrg,
        userId: ada,
        role: "member",
        createdAt: now,
      },
    });
    expect(await deliver(orgId, removal)).toEqual({ status: 200, result: "duplicate" });
    expect(await prisma.member.count({ where: { userId: ada, organizationId: ownerOrg } })).toBe(1);

    // A role change mirrors onto the person's own linked organization only.
    const promoted = event(orgId, `evt-role-${suffix}`, ACCOUNTS_MEMBER_ROLE_CHANGED, {
      userId: `usr-${owner}`,
      role: "owner",
      previousRole: "member",
    });
    expect(await deliver(orgId, promoted)).toEqual({ status: 200, result: "applied" });
    expect(
      (await prisma.organization.findUniqueOrThrow({ where: { id: ownerOrg } })).admetosOrgRole,
    ).toBe("owner");
    expect(
      (await prisma.organization.findUniqueOrThrow({ where: { id: otherOrg } })).admetosOrgRole,
    ).toBe("member");
    expect(
      (await prisma.member.findFirstOrThrow({ where: { userId: ada, organizationId: ownerOrg } }))
        .role,
    ).toBe("member");
  });
});
