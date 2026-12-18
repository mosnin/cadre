import { createDb, type Pool } from "@cadre/db";
import { Hono } from "hono";
import { afterAll, describe, expect, it } from "vitest";
import { createFailureLimiter, type FailureLimiter } from "./credential-failures.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl ? describe.sequential : describe.skip;

describePostgres("failure counts (PostgreSQL)", () => {
  const name = `credential_failure_test_${process.pid}`;
  let pool: Pool;
  let close: () => Promise<void> = async () => undefined;
  afterAll(async () => {
    await pool?.query(`DELETE FROM "rate_limits" WHERE "name" = $1`, [name]);
    await close();
  });
  it("refuse past the limit per address and window, and forget older windows", async () => {
    const db = createDb(databaseUrl!);
    pool = db.pool;
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    let now = 10 * 60_000 + 5_000;
    const limiter = createFailureLimiter(pool, { name, limit: 3, windowMs: 60_000 }, () => now);
    for (let i = 0; i < 3; i++) expect(await failFrom(limiter, "203.0.113.1")).toBeNull();
    expect(await failFrom(limiter, "203.0.113.1")).toBe(55);
    // Another address has its own count.
    expect(await failFrom(limiter, "203.0.113.2")).toBeNull();
    // Concurrent failures are each counted once.
    await Promise.all(Array.from({ length: 5 }, () => failFrom(limiter, "203.0.113.3")));
    const counted = await pool.query(
      `SELECT "count" FROM "rate_limits" WHERE "name" = $1 AND "subject" = $2`,
      [name, "203.0.113.3"],
    );
    expect(counted.rows[0].count).toBe(5);
    // The next window starts again, and the rows of the old one are pruned.
    now += 60_000;
    expect(await failFrom(limiter, "203.0.113.1")).toBeNull();
    const left = await pool.query(`SELECT "subject" FROM "rate_limits" WHERE "name" = $1`, [name]);
    expect(left.rows.map((r) => r.subject)).toEqual(["203.0.113.1"]);
  });
});

async function failFrom(limiter: FailureLimiter, ip: string) {
  const app = new Hono();
  let wait: number | null = null;
  app.get("/", async (c) => {
    wait = await limiter.fail(c);
    return c.text("ok");
  });
  await app.request("/", { headers: { "x-forwarded-for": ip } });
  return wait;
}
