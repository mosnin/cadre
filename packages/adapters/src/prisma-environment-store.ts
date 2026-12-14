import type { Prisma, PrismaClient } from "@cadre/db";
import type {
  EnvironmentOperation,
  EnvironmentRow,
  EnvironmentScope,
  EnvironmentStore,
} from "./environments.js";

/** A claim this old belongs to a process that died holding it; the key may be tried again. */
const STALE_CLAIM_MS = 15 * 60_000;
const MAX_LOG_LINES = 200;

function isUniqueViolation(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002");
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
    try {
      await this.prisma.sandboxEnvironmentOperation.create({
        data: { spaceId: scope.spaceId, botId: scope.botId, route, key },
      });
      return { state: "new" };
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
    const taken = await this.prisma.sandboxEnvironmentOperation.updateMany({
      where: { ...scope, route, key, done: false, createdAt: existing.createdAt },
      data: { createdAt: this.now() },
    });
    return taken.count === 1 ? { state: "new" } : { state: "pending" };
  }

  async finish(scope: EnvironmentScope, route: string, key: string, result: unknown) {
    await this.prisma.sandboxEnvironmentOperation.update({
      where: this.where(scope, route, key),
      data: { done: true, result: result as Prisma.InputJsonValue },
    });
  }

  async abandon(scope: EnvironmentScope, route: string, key: string) {
    await this.prisma.sandboxEnvironmentOperation.deleteMany({
      where: { ...scope, route, key, done: false },
    });
  }

  async insert(scope: EnvironmentScope, rows: EnvironmentRow[]) {
    await this.prisma.sandboxEnvironment.createMany({
      data: rows.map((row) => ({ ...row, ...scope })),
    });
  }

  async get(scope: EnvironmentScope, kind: EnvironmentRow["kind"], id: string) {
    const row = await this.prisma.sandboxEnvironment.findFirst({
      where: { id, kind, spaceId: scope.spaceId, botId: scope.botId },
    });
    if (!row) return null;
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
    };
  }

  async remove(scope: EnvironmentScope, kind: EnvironmentRow["kind"], id: string) {
    const removed = await this.prisma.sandboxEnvironment.deleteMany({
      where: { id, kind, spaceId: scope.spaceId, botId: scope.botId },
    });
    return removed.count > 0;
  }

  async countLive(scope: EnvironmentScope, now: Date) {
    return this.prisma.sandboxEnvironment.count({
      where: {
        spaceId: scope.spaceId,
        botId: scope.botId,
        kind: "environment",
        expiresAt: { gt: now },
      },
    });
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
