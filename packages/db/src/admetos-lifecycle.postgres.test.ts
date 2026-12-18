import { afterAll, describe, expect, it } from "vitest";
import {
  applyExternalAgentEvent,
  ExternalAgentRefusal,
  externalAgentBot,
  externalAgentRuns,
  pauseIfWorkspaceEnded,
  resolveExternalPerson,
  resumeExternalAgentBot,
} from "./admetos-agents.js";
import {
  admitAccountSignIn,
  admitOrgSignIn,
  applyExternalOrgEnd,
  applyExternalPersonErasure,
  applySigningKeyRetired,
  ERASED_PERSON_NAME,
  isSigningKeyRetired,
} from "./admetos-lifecycle.js";
import { createDb, type PrismaClient } from "./client.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

describePostgres("Admetos lifecycle events (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const issuer = "https://accounts.example.com";
  const orgs = {
    deleted: `org_deleted${process.pid}`,
    uninstalled: `org_uninstalled${process.pid}`,
    erased: `org_erased${process.pid}`,
    erasedToo: `org_erasedtoo${process.pid}`,
    agents: `org_revoked${process.pid}`,
    revokedEnded: `org_revokedended${process.pid}`,
    endedRevoked: `org_endedrevoked${process.pid}`,
    relinkedFrom: `org_relinkedfrom${process.pid}`,
    relinkedTo: `org_relinkedto${process.pid}`,
    raced: `org_raced${process.pid}`,
  };
  const users: string[] = [];
  const organizations: string[] = [];
  let prisma: PrismaClient;
  let close: () => Promise<void> = async () => undefined;
  let n = 0;
  const event = (type: string) => ({ eventId: `evt-${suffix}-${++n}`, type });

  afterAll(async () => {
    if (!prisma) return;
    const orgIds = Object.values(orgs);
    await prisma.admetosInboundEvent.deleteMany({ where: { orgId: { in: orgIds } } });
    await prisma.admetosRetiredSigningKey.deleteMany({ where: { kid: `kid-${suffix}` } });
    await prisma.admetosOrgEnd.deleteMany({ where: { orgId: { in: orgIds } } });
    await prisma.admetosAgentBlock.deleteMany({ where: { orgId: { in: orgIds } } });
    await prisma.admetosErasedAccount.deleteMany({ where: { accountId: { contains: suffix } } });
    await prisma.verification.deleteMany({ where: { identifier: { contains: suffix } } });
    await prisma.adminAudit.deleteMany({
      where: { requestId: { startsWith: "admetos:" }, reason: { contains: String(process.pid) } },
    });
    await prisma.organization.deleteMany({ where: { id: { in: organizations } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await close();
  });

  const connect = () => {
    if (prisma) return;
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
  };

  /** A person signed in with Admetos, owning an organization linked to `orgId`. */
  const person = async (name: string, orgId: string, role = "owner") => {
    const id = `${name}-${suffix}`;
    users.push(id);
    organizations.push(id);
    await prisma.user.create({
      data: { id, name: `${name} Person`, email: `${id}@cadre.test`, emailVerified: true },
    });
    await prisma.account.create({
      data: {
        id: `acct-${id}`,
        providerId: "admetos",
        accountId: `sub-${id}`,
        userId: id,
        idToken: "eyJ.fixture.token",
        refreshToken: "refresh-fixture",
      },
    });
    await prisma.organization.create({
      data: {
        id,
        name: id,
        slug: id,
        createdAt: new Date(),
        admetosIssuer: issuer,
        admetosOrgId: orgId,
        admetosOrgRole: role,
      },
    });
    await prisma.member.create({
      data: { id, organizationId: id, userId: id, role: "owner", createdAt: new Date() },
    });
    await prisma.space.create({
      data: { id, organizationId: id, name: id, isDefault: true, createdByUserId: id },
    });
    await prisma.spaceMember.upsert({
      where: { spaceId_userId: { spaceId: id, userId: id } },
      create: {
        id,
        spaceId: id,
        organizationId: id,
        userId: id,
        role: "owner",
        createdAt: new Date(),
      },
      update: {},
    });
    await prisma.session.create({
      data: {
        id: `s-${id}`,
        token: `s-${id}`,
        userId: id,
        expiresAt: new Date(Date.now() + 3600_000),
        admetosSid: `sid-${id}`,
      },
    });
    return {
      id,
      external: { issuer, orgId, providerId: "admetos", accountId: `sub-${id}` },
    };
  };

  /** `member` joins `owner`'s organization and its default space. */
  const join = async (ownerId: string, memberId: string) => {
    await prisma.member.create({
      data: {
        id: `${ownerId}-${memberId}`,
        organizationId: ownerId,
        userId: memberId,
        role: "member",
        createdAt: new Date(),
      },
    });
    await prisma.spaceMember.upsert({
      where: { spaceId_userId: { spaceId: ownerId, userId: memberId } },
      create: {
        id: `${ownerId}-${memberId}`,
        spaceId: ownerId,
        organizationId: ownerId,
        userId: memberId,
        role: "member",
        createdAt: new Date(),
      },
      update: {},
    });
  };

  const refusal = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (error) => (error instanceof ExternalAgentRefusal ? error.reason : error),
    );

  it("a deleted workspace ends every session, person token and agent token it held", async () => {
    connect();
    const orgId = orgs.deleted;
    const owner = await person("deleted-owner", orgId);
    const ada = await person("deleted-ada", orgId, "member");
    const bystander = await person("deleted-bystander", `org_bystander${process.pid}`);
    await join(owner.id, ada.id);
    const agent = { issuer, orgId, agentId: `agt_${process.pid}deleted`, name: "Scout" };
    const bot = await externalAgentBot(prisma, agent);
    expect(await resolveExternalPerson(prisma, ada.external, owner.id)).not.toBeNull();

    const deleted = event("com.admetos.accounts.organization.deleted");
    expect(
      await applyExternalOrgEnd(prisma, deleted, { issuer, orgId, kind: "organization_deleted" }),
    ).toBe("applied");
    expect(
      await applyExternalOrgEnd(prisma, deleted, { issuer, orgId, kind: "organization_deleted" }),
    ).toBe("duplicate");

    expect(await resolveExternalPerson(prisma, ada.external)).toBeNull();
    expect(await resolveExternalPerson(prisma, owner.external)).toBeNull();
    expect(await refusal(externalAgentBot(prisma, agent))).toBe("elsewhere");
    expect(
      await prisma.bot.findUniqueOrThrow({
        where: { id: bot.botId },
        select: { admetosPausedAt: true, admetosPauseReason: true },
      }),
    ).toMatchObject({
      admetosPausedAt: expect.any(Date),
      admetosPauseReason: "organization_deleted",
    });
    expect(await prisma.session.count({ where: { userId: { in: [owner.id, ada.id] } } })).toBe(0);
    // The membership the workspace granted in the owner's organization ends; organizations and work stay.
    expect(
      await prisma.member.findMany({ where: { userId: ada.id }, select: { organizationId: true } }),
    ).toEqual([{ organizationId: ada.id }]);
    expect(await prisma.organization.count({ where: { id: { in: [owner.id, ada.id] } } })).toBe(2);
    expect(await prisma.bot.count({ where: { id: bot.botId } })).toBe(1);
    // Another workspace's people are untouched.
    expect(await prisma.session.count({ where: { userId: bystander.id } })).toBe(1);
    expect(await resolveExternalPerson(prisma, bystander.external)).not.toBeNull();
    expect(
      await prisma.adminAudit.findFirst({
        where: { requestId: `admetos:${orgId}:${deleted.eventId}` },
      }),
    ).toMatchObject({ actorId: "admetos", action: "external.org.organization_deleted" });
    // A sign-in whose ID token predates the deletion links nothing; a later token may.
    const admit = (org: string, issuedAt: number | undefined) =>
      prisma.$transaction((tx) => admitOrgSignIn(tx, { issuer, orgId: org }, issuedAt));
    const before = Math.floor(Date.now() / 1000) - 60;
    expect(await admit(orgId, before)).toBe(false);
    expect(await admit(orgId, undefined)).toBe(false);
    expect(await admit(orgId, before + 3600)).toBe(true);
    expect(await admit(`${orgId}-elsewhere`, before)).toBe(true);
  });

  it("Cadre's removal from a workspace ends its access and keeps memberships", async () => {
    const orgId = orgs.uninstalled;
    const owner = await person("uninstalled-owner", orgId);
    const ada = await person("uninstalled-ada", orgId, "member");
    await join(owner.id, ada.id);
    const agent = { issuer, orgId, agentId: `agt_${process.pid}uninstall`, name: "Scout" };
    await externalAgentBot(prisma, agent);
    expect(
      await applyExternalOrgEnd(prisma, event("com.admetos.accounts.installation.removed"), {
        issuer,
        orgId,
        kind: "installation_removed",
      }),
    ).toBe("applied");
    expect(await resolveExternalPerson(prisma, ada.external)).toBeNull();
    expect(await refusal(externalAgentBot(prisma, agent))).toBe("elsewhere");
    expect(await prisma.session.count({ where: { userId: { in: [owner.id, ada.id] } } })).toBe(0);
    expect(await prisma.member.count({ where: { userId: ada.id } })).toBe(2);
    // Deleted afterwards: the memberships it granted still end, though its links are already gone.
    expect(
      await applyExternalOrgEnd(prisma, event("com.admetos.accounts.organization.deleted"), {
        issuer,
        orgId,
        kind: "organization_deleted",
      }),
    ).toBe("applied");
    expect(
      (
        await prisma.member.findMany({
          where: { userId: ada.id },
          select: { organizationId: true },
        })
      ).map((m) => m.organizationId),
    ).toEqual([ada.id]);
    expect(
      await prisma.member.count({ where: { userId: owner.id, organizationId: owner.id } }),
    ).toBe(1);
    // A workspace Cadre holds nothing in asks nothing.
    expect(
      await applyExternalOrgEnd(prisma, event("com.admetos.accounts.installation.removed"), {
        issuer,
        orgId: `org_unknown${process.pid}`,
        kind: "installation_removed",
      }),
    ).toBe("nothing_linked");
  });

  it("an erased person keeps no name, email or way in, and their work stays", async () => {
    const owner = await person("erased-owner", orgs.erased);
    const ada = await person("erased-ada", orgs.erased, "member");
    const other = await person("erased-other", orgs.erasedToo);
    await join(owner.id, ada.id);
    await join(other.id, ada.id);
    await prisma.account.create({
      data: {
        id: `pw-${ada.id}`,
        providerId: "credential",
        accountId: ada.id,
        userId: ada.id,
        password: "hash",
      },
    });
    await prisma.session.create({
      data: {
        id: `l-${ada.id}`,
        token: `l-${ada.id}`,
        userId: ada.id,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    await prisma.invitation.create({
      data: {
        id: `inv-${ada.id}`,
        organizationId: owner.id,
        email: `${ada.id}@CADRE.test`,
        status: "pending",
        expiresAt: new Date(Date.now() + 3600_000),
        inviterId: owner.id,
      },
    });
    const email = `${ada.id}@cadre.test`;
    // A run Ada started is still going when she is erased.
    const helper = {
      issuer,
      orgId: orgs.erased,
      agentId: `agt_${process.pid}erasedrun`,
      name: "Aide",
    };
    const helperBot = await externalAgentBot(prisma, helper);
    const thread = await prisma.thread.findFirstOrThrow({ where: { botId: helperBot.botId } });
    const task = await prisma.task.create({
      data: {
        spaceId: owner.id,
        botId: helperBot.botId,
        threadId: thread.id,
        userId: ada.id,
        prompt: "x",
        status: "running",
      },
    });
    await prisma.run.create({
      data: {
        spaceId: owner.id,
        botId: helperBot.botId,
        threadId: thread.id,
        taskId: task.id,
        userId: ada.id,
        status: "running",
        trigger: "manual",
      },
    });
    const verification = (identifier: string, value: string) =>
      prisma.verification.create({
        data: { id: identifier, identifier, value, expiresAt: new Date(Date.now() + 3600_000) },
      });
    // Ada's own reset token and one-time code go; codes for addresses that merely contain hers stay.
    await verification(`reset-password:tok-${suffix}`, ada.id);
    await verification(`sign-in-otp-${email}`, "123456");
    await verification(`sign-in-otp-x${email}`, "234567");
    await verification(`sign-in-otp-${email}.other`, "345678");
    await verification(`reset-password:other-${suffix}`, other.id);

    const erased = event("com.admetos.accounts.person.erased");
    expect(await applyExternalPersonErasure(prisma, erased, ada.external)).toBe("applied");
    expect(await applyExternalPersonErasure(prisma, erased, ada.external)).toBe("duplicate");

    const user = await prisma.user.findUniqueOrThrow({ where: { id: ada.id } });
    expect(user).toMatchObject({
      name: ERASED_PERSON_NAME,
      email: `erased-${ada.id}@erased.invalid`,
      emailVerified: false,
      image: null,
      suspendedAt: expect.any(Date),
    });
    expect(JSON.stringify(user)).not.toContain("erased-ada Person");
    expect(await prisma.session.count({ where: { userId: ada.id } })).toBe(0);
    expect(
      await prisma.account.findMany({
        where: { userId: ada.id },
        select: { providerId: true, idToken: true, refreshToken: true, password: true },
      }),
    ).toEqual([{ providerId: "admetos", idToken: null, refreshToken: null, password: null }]);
    expect(await prisma.invitation.count({ where: { email: { contains: ada.id } } })).toBe(0);
    expect((await externalAgentRuns(prisma, helperBot)).map((r) => r.status)).toEqual([
      "cancelled",
    ]);
    expect(
      (
        await prisma.verification.findMany({
          where: { identifier: { contains: suffix } },
          select: { identifier: true },
          orderBy: { identifier: "asc" },
        })
      ).map((v) => v.identifier),
    ).toEqual(
      [
        `reset-password:other-${suffix}`,
        `sign-in-otp-${email}.other`,
        `sign-in-otp-x${email}`,
      ].sort(),
    );
    expect(await resolveExternalPerson(prisma, ada.external)).toBeNull();
    // The membership this workspace granted ends; another workspace's waits for its own event.
    expect(
      (
        await prisma.member.findMany({
          where: { userId: ada.id },
          select: { organizationId: true },
          orderBy: { organizationId: "asc" },
        })
      ).map((m) => m.organizationId),
    ).toEqual([ada.id, other.id].sort());
    // Their own organization and its work stay, under the erased name.
    expect(await prisma.organization.count({ where: { id: ada.id } })).toBe(1);
    expect(email).not.toBe(user.email);

    // The other workspace's event still finds them, and ends what it granted.
    expect(
      await applyExternalPersonErasure(prisma, event("com.admetos.accounts.person.erased"), {
        ...ada.external,
        orgId: orgs.erasedToo,
      }),
    ).toBe("applied");
    expect(await prisma.member.count({ where: { userId: ada.id, organizationId: other.id } })).toBe(
      0,
    );
    expect(
      await applyExternalPersonErasure(prisma, event("com.admetos.accounts.person.erased"), {
        ...ada.external,
        accountId: `sub-nobody-${suffix}`,
      }),
    ).toBe("no_person");
  });

  it("a revoked agent stays paused whatever Govern says next", async () => {
    const orgId = orgs.agents;
    await person("revoked-owner", orgId);
    const agent = { issuer, orgId, agentId: `agt_${process.pid}revoked`, name: "Scout" };
    const keeps = { issuer, orgId, agentId: `agt_${process.pid}keepsgoing`, name: "Keeper" };
    const bot = await externalAgentBot(prisma, agent);
    await externalAgentBot(prisma, keeps);
    const at = { issuer, orgId };
    expect(
      await applyExternalAgentEvent(
        prisma,
        { ...at, ...event("com.admetos.accounts.agent.revoked") },
        { agentId: agent.agentId, kind: "revoked" },
      ),
    ).toBe("applied");
    expect(await refusal(externalAgentBot(prisma, agent))).toBe("removed");
    expect(await refusal(externalAgentBot(prisma, keeps))).toBeNull();
    await applyExternalAgentEvent(
      prisma,
      { ...at, ...event("com.admetos.govern.agent.status_changed") },
      { agentId: agent.agentId, kind: "stopped" },
    );
    expect(
      (await prisma.bot.findUniqueOrThrow({ where: { id: bot.botId } })).admetosPauseReason,
    ).toBe("revoked");
  });

  it("a revoked agent stays revoked when its workspace ends, so no person can resume it", async () => {
    const orgId = orgs.revokedEnded;
    const owner = await person("revended-owner", orgId);
    const agent = { issuer, orgId, agentId: `agt_${process.pid}revended`, name: "Scout" };
    const bot = await externalAgentBot(prisma, agent);
    await applyExternalAgentEvent(
      prisma,
      { issuer, orgId, ...event("com.admetos.accounts.agent.revoked") },
      { agentId: agent.agentId, kind: "revoked" },
    );
    expect(
      await applyExternalOrgEnd(prisma, event("com.admetos.accounts.organization.deleted"), {
        issuer,
        orgId,
        kind: "organization_deleted",
      }),
    ).toBe("applied");
    const after = await prisma.bot.findUniqueOrThrow({ where: { id: bot.botId } });
    expect(after.admetosPauseReason).toBe("revoked");
    const ownerActor = { spaceId: owner.id, userId: owner.id, email: "", isDeploymentOwner: false };
    expect(await resumeExternalAgentBot(prisma, ownerActor, bot.botId)).toBe(false);
    expect(
      (await prisma.bot.findUniqueOrThrow({ where: { id: bot.botId } })).admetosPausedAt,
    ).toEqual(expect.any(Date));
  });

  it("a revocation after its workspace was removed still pauses the bot for good", async () => {
    const orgId = orgs.endedRevoked;
    const owner = await person("endrev-owner", orgId);
    const agent = { issuer, orgId, agentId: `agt_${process.pid}endrev`, name: "Scout" };
    const bot = await externalAgentBot(prisma, agent);
    await applyExternalOrgEnd(prisma, event("com.admetos.accounts.installation.removed"), {
      issuer,
      orgId,
      kind: "installation_removed",
    });
    // The owner resumes it once the workspace is gone, before the revocation arrives.
    const ownerActor = { spaceId: owner.id, userId: owner.id, email: "", isDeploymentOwner: false };
    expect(await resumeExternalAgentBot(prisma, ownerActor, bot.botId)).toBe(true);
    expect(
      await applyExternalAgentEvent(
        prisma,
        { issuer, orgId, ...event("com.admetos.accounts.agent.revoked") },
        { agentId: agent.agentId, kind: "revoked" },
      ),
    ).toBe("applied");
    const after = await prisma.bot.findUniqueOrThrow({ where: { id: bot.botId } });
    expect(after.admetosPauseReason).toBe("revoked");
    expect(after.admetosPausedAt).toEqual(expect.any(Date));
    expect(await resumeExternalAgentBot(prisma, ownerActor, bot.botId)).toBe(false);
    // Even a pause a person could otherwise lift stays while the block holds.
    await prisma.bot.update({
      where: { id: bot.botId },
      data: { admetosPauseReason: "installation_removed" },
    });
    expect(await resumeExternalAgentBot(prisma, ownerActor, bot.botId)).toBe(false);
  });

  it("an agent's events reach its bot after its organization links to another workspace", async () => {
    const orgId = orgs.relinkedFrom;
    const owner = await person("relink-owner", orgId);
    const agent = { issuer, orgId, agentId: `agt_${process.pid}relink`, name: "Scout" };
    const ended = { issuer, orgId, agentId: `agt_${process.pid}relinkend`, name: "Keeper" };
    const bot = await externalAgentBot(prisma, agent);
    const endedBot = await externalAgentBot(prisma, ended);
    // The owner signs in to another workspace, which relinks their organization.
    await prisma.organization.update({
      where: { id: owner.id },
      data: { admetosOrgId: orgs.relinkedTo },
    });
    expect(
      await applyExternalAgentEvent(
        prisma,
        { issuer, orgId, ...event("com.admetos.accounts.agent.revoked") },
        { agentId: agent.agentId, kind: "revoked" },
      ),
    ).toBe("applied");
    const revoked = await prisma.bot.findUniqueOrThrow({ where: { id: bot.botId } });
    expect(revoked.admetosPauseReason).toBe("revoked");
    expect(revoked.admetosPausedAt).toEqual(expect.any(Date));
    // Another workspace's revocation of the same id does not reach it.
    const elsewhere = { issuer, orgId: orgs.relinkedTo };
    expect(
      await applyExternalAgentEvent(
        prisma,
        { ...elsewhere, ...event("com.admetos.accounts.agent.revoked") },
        { agentId: ended.agentId, kind: "revoked" },
      ),
    ).toBe("no_bot");
    // The first workspace ends: its other agent's bot is paused, and the relinked organization stays linked.
    expect(
      await applyExternalOrgEnd(prisma, event("com.admetos.accounts.organization.deleted"), {
        issuer,
        orgId,
        kind: "organization_deleted",
      }),
    ).toBe("applied");
    const paused = await prisma.bot.findUniqueOrThrow({ where: { id: endedBot.botId } });
    expect(paused.admetosPauseReason).toBe("organization_deleted");
    expect(
      (await prisma.organization.findUniqueOrThrow({ where: { id: owner.id } })).admetosOrgId,
    ).toBe(orgs.relinkedTo);
  });

  it("a bot provisioned while its workspace ended is paused as the end would have", async () => {
    const orgId = orgs.raced;
    const owner = await person("raced-owner", orgId);
    const agent = { issuer, orgId, agentId: `agt_${process.pid}raced`, name: "Scout" };
    const bot = await externalAgentBot(prisma, agent);
    // Still linked: nothing to do.
    await pauseIfWorkspaceEnded(prisma, agent);
    expect((await prisma.bot.findUniqueOrThrow({ where: { id: bot.botId } })).admetosPausedAt).toBe(
      null,
    );
    // The end committed after reading the workspace's bots and before this one existed.
    await prisma.admetosOrgEnd.create({
      data: { issuer, orgId, reason: "organization_deleted", organizationIds: [owner.id] },
    });
    await prisma.organization.update({
      where: { id: owner.id },
      data: { admetosIssuer: null, admetosOrgId: null, admetosOrgRole: null },
    });
    await pauseIfWorkspaceEnded(prisma, agent);
    const after = await prisma.bot.findUniqueOrThrow({ where: { id: bot.botId } });
    expect(after.admetosPauseReason).toBe("organization_deleted");
    expect(after.admetosPausedAt).toEqual(expect.any(Date));
  });

  it("a sign-in already under way when the person was erased opens nothing and keeps no copy", async () => {
    const orgId = orgs.erased;
    const late = { issuer, orgId, providerId: "admetos", accountId: `sub-late-${suffix}` };
    const erased = event("com.admetos.accounts.person.erased");
    expect(await applyExternalPersonErasure(prisma, erased, late)).toBe("no_person");
    // The callback finishes afterwards and creates the person's copy.
    const { id } = await person("late", orgId);
    const admit = (accountId: string) =>
      prisma.$transaction((tx) => admitAccountSignIn(tx, { providerId: "admetos", accountId }));
    expect(await admit(late.accountId)).toBe(false);
    expect(
      await prisma.user.findUniqueOrThrow({
        where: { id },
        select: { name: true, email: true, suspendedAt: true },
      }),
    ).toEqual({
      name: ERASED_PERSON_NAME,
      email: `erased-${id}@erased.invalid`,
      suspendedAt: expect.any(Date),
    });
    expect(
      await prisma.account.findFirstOrThrow({
        where: { userId: id },
        select: { idToken: true, refreshToken: true },
      }),
    ).toEqual({ idToken: null, refreshToken: null });
    // A callback that fetched tokens before the erasure stores them on the emptied link afterwards;
    // the next admission erases them again.
    await prisma.account.updateMany({
      where: { userId: id, providerId: "admetos" },
      data: { idToken: "eyJ.late.token", accessToken: "late-access", refreshToken: "late-refresh" },
    });
    expect(await admit(late.accountId)).toBe(false);
    expect(
      await prisma.account.findFirstOrThrow({
        where: { userId: id },
        select: { idToken: true, accessToken: true, refreshToken: true },
      }),
    ).toEqual({ idToken: null, accessToken: null, refreshToken: null });
    // Anyone else signs in as usual.
    const other = await person("not-erased", orgId);
    expect(await admit(other.external.accountId)).toBe(true);
  });

  it("a retired signing key is refused from the first delivery on", async () => {
    const kid = `kid-${suffix}`;
    expect(await isSigningKeyRetired(prisma, issuer, kid)).toBe(false);
    const retired = { orgId: orgs.agents, ...event("com.admetos.accounts.signing_key.retired") };
    expect(await applySigningKeyRetired(prisma, retired, { issuer, kid })).toBe("applied");
    expect(await applySigningKeyRetired(prisma, retired, { issuer, kid })).toBe("duplicate");
    // Another org's delivery of the same key is recorded and changes nothing more.
    expect(
      await applySigningKeyRetired(
        prisma,
        { orgId: orgs.deleted, ...event("com.admetos.accounts.signing_key.retired") },
        { issuer, kid },
      ),
    ).toBe("applied");
    expect(await isSigningKeyRetired(prisma, issuer, kid)).toBe(true);
    expect(await isSigningKeyRetired(prisma, "https://other.example.com", kid)).toBe(false);
  });
});
