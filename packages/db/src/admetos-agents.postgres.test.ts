import { afterAll, describe, expect, it } from "vitest";
import {
  applyExternalAgentEvent,
  ExternalAgentRefusal,
  externalAgentBot,
  externalAgentRuns,
  resolveExternalPerson,
  resumeExternalAgentBot,
} from "./admetos-agents.js";
import { setAdmetosEventPublishing } from "./admetos-outbox.js";
import { createDb, type PrismaClient } from "./client.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

describePostgres("Admetos agents and people (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const issuer = "https://accounts.example.com";
  const orgId = `org_agents${process.pid}`;
  const owner = `admetos-owner-${suffix}`;
  const member = `admetos-member-${suffix}`;
  const home = `admetos-home-${suffix}`;
  const elsewhere = `admetos-elsewhere-${suffix}`;
  const agent = { issuer, orgId, agentId: `agt_${process.pid}fixture`, name: "Scout" };
  let prisma: PrismaClient;
  let close: () => Promise<void> = async () => undefined;

  afterAll(async () => {
    setAdmetosEventPublishing(null);
    if (!prisma) return;
    await prisma.admetosEventOutbox.deleteMany({ where: { spaceId: { in: [home, elsewhere] } } });
    await prisma.admetosInboundEvent.deleteMany({ where: { orgId } });
    await prisma.admetosAgentBlock.deleteMany({
      where: { issuer, orgId: { in: [orgId, "org_other"] } },
    });
    await prisma.organization.deleteMany({ where: { id: { in: [home, elsewhere] } } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, member] } } });
    await close();
  });

  it("provisions an agent's bot in the org's home, pauses it on Govern's word, and only a person resumes it", async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    for (const id of [owner, member])
      await prisma.user.create({
        data: { id, name: id, email: `${id}@cadre.test`, emailVerified: true },
      });
    await prisma.account.create({
      data: {
        id: `acct-${member}`,
        providerId: "admetos",
        accountId: `sub-${member}`,
        userId: member,
      },
    });
    // The owner's org is the home; the member's own org is linked too, but as a member.
    for (const [id, userId, role] of [
      [home, owner, "owner"],
      [elsewhere, member, "member"],
    ] as const) {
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
        data: { id, organizationId: id, userId, role: "owner", createdAt: new Date() },
      });
      await prisma.space.create({
        data: { id, organizationId: id, name: id, isDefault: true, createdByUserId: userId },
      });
      await prisma.spaceMember.upsert({
        where: { spaceId_userId: { spaceId: id, userId } },
        create: {
          id,
          spaceId: id,
          organizationId: id,
          userId,
          role: "owner",
          createdAt: new Date(),
        },
        update: {},
      });
    }

    // A person acts only in spaces of orgs linked to the token's org.
    const person = { issuer, orgId, providerId: "admetos", accountId: `sub-${member}` };
    expect(await resolveExternalPerson(prisma, person)).toMatchObject({
      userId: member,
      spaceId: elsewhere,
    });
    expect(await resolveExternalPerson(prisma, person, home)).toBeNull();
    expect(await resolveExternalPerson(prisma, { ...person, orgId: "org_other" })).toBeNull();
    expect(await resolveExternalPerson(prisma, { ...person, accountId: "nobody" })).toBeNull();

    // First use provisions one bot in the home org's default space; later uses find it.
    setAdmetosEventPublishing({ issuer });
    const { provisioned, ...bot } = await externalAgentBot(prisma, agent);
    // This call made it: the agent's own change, which the API may publish as the agent.
    expect(provisioned).toBe(true);
    // Its creation names the Govern agent it is the same as.
    const created = await prisma.admetosEventOutbox.findFirstOrThrow({
      where: { spaceId: home, type: "agent.created" },
    });
    expect(created.data).toMatchObject({
      actor: { type: "agent", id: bot.botId },
      links: [{ rel: "same_as", urn: `urn:admetos:govern:agent:${agent.agentId}`, is: "agent" }],
    });
    expect(bot).toMatchObject({ spaceId: home, userId: owner, name: "Scout" });
    expect(await externalAgentBot(prisma, agent)).toEqual(bot);
    expect(
      await prisma.bot.count({ where: { admetosIssuer: issuer, admetosAgentId: agent.agentId } }),
    ).toBe(1);
    await expect(externalAgentBot(prisma, { ...agent, orgId: "org_other" })).rejects.toThrow(
      ExternalAgentRefusal,
    );
    await expect(
      externalAgentBot(prisma, { ...agent, agentId: "agt_nohome1", orgId: "org_nohome" }),
    ).rejects.toMatchObject({ reason: "no_home" });

    // An active run is cancelled at once when Govern stops the agent.
    const thread = await prisma.thread.findFirstOrThrow({ where: { botId: bot.botId } });
    const task = await prisma.task.create({
      data: {
        spaceId: home,
        botId: bot.botId,
        threadId: thread.id,
        userId: owner,
        prompt: "x",
        status: "running",
      },
    });
    await prisma.run.create({
      data: {
        spaceId: home,
        botId: bot.botId,
        threadId: thread.id,
        taskId: task.id,
        userId: owner,
        status: "running",
        trigger: "manual",
      },
    });
    const event = {
      issuer,
      orgId,
      eventId: `evt-${suffix}`,
      type: "com.admetos.govern.agent.status_changed",
    };
    const stopped = { agentId: agent.agentId, kind: "stopped" as const };
    expect(await applyExternalAgentEvent(prisma, event, stopped)).toBe("applied");
    expect(await applyExternalAgentEvent(prisma, event, stopped)).toBe("duplicate");
    expect((await externalAgentRuns(prisma, bot)).map((r) => r.status)).toEqual(["cancelled"]);
    await expect(externalAgentBot(prisma, agent)).rejects.toMatchObject({ reason: "paused" });
    // Another org's event cannot pause this org's agent.
    expect(
      await applyExternalAgentEvent(
        prisma,
        { ...event, orgId: "org_other", eventId: `evt-other-${suffix}` },
        stopped,
      ),
    ).toBe("no_bot");

    // Only the owner, in Cadre, resumes it; a member cannot.
    const memberActor = { spaceId: home, userId: member, email: "", isDeploymentOwner: false };
    expect(await resumeExternalAgentBot(prisma, memberActor, bot.botId)).toBe(false);
    const ownerActor = { spaceId: home, userId: owner, email: "", isDeploymentOwner: false };
    expect(await resumeExternalAgentBot(prisma, ownerActor, bot.botId)).toBe(true);
    expect(await externalAgentBot(prisma, agent)).toEqual(bot);

    // A deletion stays the reason even if a later stop arrives.
    await applyExternalAgentEvent(
      prisma,
      { ...event, eventId: `evt-del-${suffix}`, type: "com.admetos.govern.agent.deleted" },
      { agentId: agent.agentId, kind: "deleted" },
    );
    await applyExternalAgentEvent(prisma, { ...event, eventId: `evt-late-${suffix}` }, stopped);
    expect(
      (await prisma.bot.findUniqueOrThrow({ where: { id: bot.botId } })).admetosPauseReason,
    ).toBe("deleted");
  });

  it("never provisions an agent revoked before its first call, and only its own org can revoke it", async () => {
    const early = { ...agent, agentId: `agt_${process.pid}early` };
    const event = {
      issuer,
      orgId,
      eventId: `evt-early-${suffix}`,
      type: "com.admetos.accounts.agent.revoked",
    };
    const revoked = { agentId: early.agentId, kind: "revoked" as const };
    expect(await applyExternalAgentEvent(prisma, event, revoked)).toBe("no_bot");
    await expect(externalAgentBot(prisma, early)).rejects.toMatchObject({ reason: "removed" });
    expect(await prisma.bot.count({ where: { admetosAgentId: early.agentId } })).toBe(0);

    // A revocation in another org does not stop this org's agent of the same id.
    const other = { ...agent, agentId: `agt_${process.pid}other` };
    await applyExternalAgentEvent(
      prisma,
      { ...event, orgId: "org_other", eventId: `evt-other-early-${suffix}` },
      { agentId: other.agentId, kind: "revoked" },
    );
    const provisioned = await externalAgentBot(prisma, other);
    expect(provisioned).toMatchObject({ provisioned: true });

    // Revoked once its bot exists: refused, and the owner resuming the bot does not lift it.
    await applyExternalAgentEvent(
      prisma,
      { ...event, eventId: `evt-other-own-${suffix}` },
      { agentId: other.agentId, kind: "revoked" },
    );
    const ownerActor = { spaceId: home, userId: owner, email: "", isDeploymentOwner: false };
    expect(await resumeExternalAgentBot(prisma, ownerActor, provisioned.botId)).toBe(false);
    await expect(externalAgentBot(prisma, other)).rejects.toMatchObject({ reason: "removed" });
  });
});
