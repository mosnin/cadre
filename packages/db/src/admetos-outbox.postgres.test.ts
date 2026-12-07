import { afterAll, describe, expect, it } from "vitest";
import { enqueueAdmetosEvent, setAdmetosEventPublishing } from "./admetos-outbox.js";
import { createDb, type PrismaClient } from "./client.js";
import { createRepos } from "./repos.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

describePostgres("Admetos event outbox (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const issuer = "https://accounts.example.com";
  const userId = `outbox-user-${suffix}`;
  const linked = `outbox-linked-${suffix}`;
  const unlinked = `outbox-unlinked-${suffix}`;
  let prisma: PrismaClient;
  let close: () => Promise<void>;

  afterAll(async () => {
    setAdmetosEventPublishing(null);
    if (!prisma) return;
    await prisma.admetosEventOutbox.deleteMany({ where: { spaceId: { in: [linked, unlinked] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [linked, unlinked] } } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await close();
  });

  it("writes outbox rows only when the change commits, and only for linked organizations", async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    const createdAt = new Date();
    await prisma.user.create({
      data: { id: userId, name: "Outbox", email: `${userId}@cadre.test`, emailVerified: true },
    });
    for (const [id, admetosOrgId] of [
      [linked, "org_outboxtest01"],
      [unlinked, null],
    ] as const) {
      await prisma.organization.create({
        data: {
          id,
          name: id,
          slug: id,
          createdAt,
          admetosIssuer: admetosOrgId ? issuer : null,
          admetosOrgId,
        },
      });
      await prisma.member.create({
        data: { id, organizationId: id, userId, role: "owner", createdAt },
      });
      await prisma.space.create({
        data: { id, organizationId: id, name: id, isDefault: true, createdByUserId: userId },
      });
    }

    const repos = createRepos(prisma);
    const createBot = (spaceId: string) =>
      repos.createBot(
        { spaceId, userId, email: `${userId}@cadre.test`, isDeploymentOwner: false },
        { name: "Bot", title: "", description: "", instructions: "", notifyOnFinish: false },
      );

    // Off: nothing is written even for a linked organization.
    await createBot(linked);
    expect(await prisma.admetosEventOutbox.count({ where: { spaceId: linked } })).toBe(0);

    setAdmetosEventPublishing({ issuer });
    const bot = await createBot(linked);
    await createBot(unlinked);
    const rows = await prisma.admetosEventOutbox.findMany({
      where: { spaceId: { in: [linked, unlinked] } },
    });
    expect(rows).toEqual([
      expect.objectContaining({
        orgId: "org_outboxtest01",
        spaceId: linked,
        type: "agent.created",
        subject: `urn:admetos:cadre:bot:${bot.id}`,
        data: {
          agentId: bot.id,
          spaceId: linked,
          actor: { type: "user", id: userId },
          object: { is: "agent", title: "Agent", status: "active" },
        },
        attempts: 0,
      }),
    ]);

    // A change that rolls back takes its outbox row with it.
    await expect(
      prisma.$transaction(async (tx) => {
        await enqueueAdmetosEvent(tx, {
          type: "run.completed",
          sourceId: `rolled-back-${suffix}`,
          occurredAt: new Date(),
          spaceId: linked,
          subject: "urn:admetos:cadre:run:run",
          actor: { type: "agent", id: bot.id },
          data: { runId: "run" },
          object: { is: "run", title: "Run", state: "succeeded" },
        });
        throw new Error("change failed");
      }),
    ).rejects.toThrow("change failed");
    expect(await prisma.admetosEventOutbox.count({ where: { spaceId: linked } })).toBe(1);
  });
});
