import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@cadre/db";
import {
  type EnvironmentOperation,
  type EnvironmentRow,
  type EnvironmentScope,
  type EnvironmentStore,
  STALE_CLAIM_MS,
} from "./environments.js";

const MAX_LOG_LINES = 200;

type StoredRow = {
  id: string;
  spaceId: string;
  botId: string | null;
  kind: string;
  providerRef: string;
  digest: string;
  network: string;
  parentId: string | null;
  keeps: string | null;
  expiresAt: Date;
  createdAt: Date;
  reapedAt: Date | null;
};

function toRow(row: StoredRow): EnvironmentRow {
  return {
    id: row.id,
    kind: row.kind as EnvironmentRow["kind"],
    providerRef: row.providerRef,
    digest: row.digest,
    network: row.network as EnvironmentRow["network"],
    parentId: row.parentId,
    keeps: row.keeps as EnvironmentRow["keeps"],
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    reapedAt: row.reapedAt,
  };
}

function isUniqueViolation(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002");
}

/**
 * Marks an agent's environments and snapshots for the reaper, in the
 * transaction that deletes the agent. The rows outlive the agent (its id is
 * set to null), so a provider that is down cannot block the deletion or lose
 * what the agent held: the next reaper pass releases them.
 */
export async function releaseAgentEnvironments(
  tx: Pick<PrismaClient, "sandboxEnvironment">,
  botId: string,
  now: Date,
) {
  await tx.sandboxEnvironment.updateMany({
    where: { botId, reapedAt: null, expiresAt: { gt: now } },
    data: { expiresAt: now },
  });
}

/** Environments in Postgres. Every query names the space and the agent. */
export class PrismaEnvironmentStore implements EnvironmentStore {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private where(scope: EnvironmentScope, route: string, key: string) {
    return { spaceId_botId_route_key: { spaceId: scope.spaceId, botId: scope.botId, route, key } };
  }

  async begin(scope: EnvironmentScope, route: string, key: string): Promise<EnvironmentOperation> {
    const token = randomUUID();
    try {
      await this.prisma.sandboxEnvironmentOperation.create({
        data: {
          spaceId: scope.spaceId,
          botId: scope.botId,
          route,
          key,
          token,
          createdAt: this.now(),
        },
      });
      return { state: "new", token };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
    const existing = await this.prisma.sandboxEnvironmentOperation.findUnique({
      where: this.where(scope, route, key),
    });
    if (!existing) return this.begin(scope, route, key);
    if (existing.done) return { state: "done", result: existing.result };
    const stale = existing.createdAt.getTime() < this.now().getTime() - STALE_CLAIM_MS;
    if (!stale) return { state: "pending" };
    // Taken over only by the one caller whose update still sees the stale claim.
    // A fresh token fences the old claim out: its late finish or abandon no longer matches.
    const taken = await this.prisma.sandboxEnvironmentOperation.updateMany({
      where: { ...scope, route, key, done: false, createdAt: existing.createdAt },
      data: { createdAt: this.now(), token },
    });
    return taken.count === 1 ? { state: "new", token } : { state: "pending" };
  }

  async renew(scope: EnvironmentScope, route: string, key: string, token: string) {
    const renewed = await this.prisma.sandboxEnvironmentOperation.updateMany({
      where: { ...scope, route, key, token, done: false },
      data: { createdAt: this.now() },
    });
    return renewed.count === 1;
  }

  async finish(
    scope: EnvironmentScope,
    route: string,
    key: string,
    token: string,
    result: unknown,
  ) {
    const finished = await this.prisma.sandboxEnvironmentOperation.updateMany({
      where: { ...scope, route, key, token, done: false },
      data: { done: true, result: result as Prisma.InputJsonValue },
    });
    return finished.count === 1;
  }

  async abandon(scope: EnvironmentScope, route: string, key: string, token: string) {
    await this.prisma.sandboxEnvironmentOperation.deleteMany({
      where: { ...scope, route, key, token, done: false },
    });
  }

  async expire(scope: EnvironmentScope, ids: string[], at: Date) {
    await this.prisma.sandboxEnvironment.updateMany({
      where: { id: { in: ids }, ...scope, reapedAt: null, expiresAt: { gt: at } },
      data: { expiresAt: at },
    });
  }

  async reserve(scope: EnvironmentScope, count: number, max: number, now: Date, until: Date) {
    // One reservation at a time per agent: the advisory lock serialises the count and the hold.
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`cadre-environments:${scope.spaceId}:${scope.botId}`}, 0))`;
      const live = await tx.sandboxEnvironment.count({
        where: { ...scope, kind: "environment", expiresAt: { gt: now }, reapedAt: null },
      });
      const held = await tx.sandboxEnvironmentReservation.aggregate({
        where: { ...scope, expiresAt: { gt: now } },
        _sum: { count: true },
      });
      if (live + (held._sum.count ?? 0) + count > max) return null;
      const id = randomUUID();
      await tx.sandboxEnvironmentReservation.create({
        data: { id, ...scope, count, expiresAt: until },
      });
      return id;
    });
  }

  async renewReservation(scope: EnvironmentScope, reservation: string, until: Date) {
    const renewed = await this.prisma.sandboxEnvironmentReservation.updateMany({
      where: { id: reservation, ...scope },
      data: { expiresAt: until },
    });
    return renewed.count === 1;
  }

  async release(scope: EnvironmentScope, reservation: string) {
    await this.prisma.sandboxEnvironmentReservation.deleteMany({
      where: { id: reservation, ...scope },
    });
  }

  async insert(
    scope: EnvironmentScope,
    rows: EnvironmentRow[],
    reservation?: string,
    limit?: { max: number; now: Date },
  ) {
    // The rows replace their hold in one transaction, so nobody sees both or neither.
    return this.prisma.$transaction(async (tx) => {
      let fits = true;
      if (limit) {
        // Counted again under reserve's lock, so a hold that lapsed cannot take the agent past its limit.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`cadre-environments:${scope.spaceId}:${scope.botId}`}, 0))`;
        const live = await tx.sandboxEnvironment.count({
          where: { ...scope, kind: "environment", expiresAt: { gt: limit.now }, reapedAt: null },
        });
        const held = await tx.sandboxEnvironmentReservation.aggregate({
          where: {
            ...scope,
            expiresAt: { gt: limit.now },
            ...(reservation ? { id: { not: reservation } } : {}),
          },
          _sum: { count: true },
        });
        const adding = rows.filter(
          (row) => row.kind === "environment" && row.expiresAt > limit.now,
        ).length;
        fits = live + (held._sum.count ?? 0) + adding <= limit.max;
      }
      await tx.sandboxEnvironment.createMany({
        data: rows.map((row) => ({
          ...row,
          ...(fits || !limit ? {} : { expiresAt: limit.now }),
          ...scope,
        })),
      });
      if (reservation)
        await tx.sandboxEnvironmentReservation.deleteMany({
          where: { id: reservation, ...scope },
        });
      return fits;
    });
  }

  async get(scope: EnvironmentScope, kind: EnvironmentRow["kind"], id: string) {
    const row = await this.prisma.sandboxEnvironment.findFirst({
      where: { id, kind, spaceId: scope.spaceId, botId: scope.botId },
    });
    return row ? toRow(row) : null;
  }

  async remove(scope: EnvironmentScope, kind: EnvironmentRow["kind"], id: string) {
    const removed = await this.prisma.sandboxEnvironment.deleteMany({
      where: { id, kind, spaceId: scope.spaceId, botId: scope.botId },
    });
    return removed.count > 0;
  }

  async claimExpired(now: Date, limit: number, leaseUntil: Date) {
    // Leased in one statement; SKIP LOCKED keeps two reapers off the same rows.
    const rows = await this.prisma.$queryRaw<StoredRow[]>`
      UPDATE "sandbox_environments" SET "reapingUntil" = ${leaseUntil}
      WHERE "id" IN (
        SELECT "id" FROM "sandbox_environments"
        WHERE "reapedAt" IS NULL AND "expiresAt" <= ${now}
          AND ("reapingUntil" IS NULL OR "reapingUntil" <= ${now})
        ORDER BY "expiresAt"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING "id", "spaceId", "botId", "kind", "providerRef", "digest", "network",
        "parentId", "keeps", "expiresAt", "createdAt", "reapedAt"`;
    return rows.map((row) => ({ ...toRow(row), spaceId: row.spaceId, botId: row.botId ?? "" }));
  }

  async markReaped(id: string, at: Date) {
    await this.prisma.sandboxEnvironment.updateMany({ where: { id }, data: { reapedAt: at } });
  }

  async appendLog(scope: EnvironmentScope, id: string, line: string) {
    // Appended and trimmed in one statement, so concurrent lines are neither lost nor unbounded.
    await this.prisma.$executeRaw`
      UPDATE "sandbox_environments"
      SET "logLines" = (array_append("logLines", ${line}))[greatest(1, cardinality("logLines") + 2 - ${MAX_LOG_LINES}::int):]
      WHERE "id" = ${id} AND "spaceId" = ${scope.spaceId} AND "botId" = ${scope.botId}`;
  }

  async logs(scope: EnvironmentScope, id: string) {
    const row = await this.prisma.sandboxEnvironment.findFirst({
      where: { id, spaceId: scope.spaceId, botId: scope.botId },
      select: { logLines: true },
    });
    return row?.logLines ?? [];
  }
}
