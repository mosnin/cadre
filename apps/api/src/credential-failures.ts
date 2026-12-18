import type { Pool } from "@cadre/db";
import { getLogger } from "@cadre/logging";
import type { Context } from "hono";

/**
 * Credentials that fail, counted per client address (the Admetos ecosystem's
 * rate-limit rule, ADR 0062): an unknown, expired or revoked bearer on the MCP
 * endpoint, a refused grant at the Codex OAuth token endpoint. Past the limit a
 * failing credential is answered 429 with `Retry-After` instead of 401 or 400.
 *
 * A valid credential is always looked up and served whatever its address has
 * spent: an address is often shared (an office, a carrier NAT, a proxy), and
 * one client looping on a revoked token must not lock out everyone behind it.
 * Every credential Cadre issues is random enough that this is not what stops
 * guessing; it bounds the load a flood of made-up credentials puts on the
 * token tables and makes the flood visible.
 *
 * Counts live in Postgres (`rate_limits`, fixed windows), so every API
 * instance shares them. A count that cannot be taken never refuses anyone.
 */

export interface RateLimitRule {
  name: string;
  /** Failures permitted per window. */
  limit: number;
  windowMs: number;
}

/** A client retrying a stale token once a second for a minute still fits. */
export const CREDENTIAL_FAILURE_RULE: RateLimitRule = {
  name: "credential_failure",
  limit: 60,
  windowMs: 60_000,
};

/** The stable code of every refusal for rate. */
export const RATE_LIMITED = "rate_limited";
/** The JSON-RPC error code of a refused MCP request (the Admetos gateway's). */
export const RATE_LIMITED_RPC_CODE = -32029;

/** Rows from older windows removed per counted failure, so a flood cannot grow the table. */
const PRUNE_BATCH = 100;

export interface FailureLimiter {
  /** Count one failure from the request's address. Null while under the limit, else the seconds to wait. */
  fail(c: Context): Promise<number | null>;
}

/** Seconds until the window `now` falls in ends, at least 1. */
export function retryAfterSeconds(rule: RateLimitRule, now: number) {
  const end = (Math.floor(now / rule.windowMs) + 1) * rule.windowMs;
  return Math.max(1, Math.ceil((end - now) / 1000));
}

/**
 * The bucket an address counts in: IPv4 as is, IPv6 by its /64 (one
 * subscriber normally holds a whole /64).
 */
export function addressBucket(ip: string): string {
  const v = ip.trim().toLowerCase();
  if (!v) return "unknown";
  if (!v.includes(":")) return v.slice(0, 64);
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(v);
  if (mapped) return mapped[1]!;
  const [head = "", tail] = v.split("::", 2);
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const missing = Math.max(0, 8 - left.length - right.length);
  const groups =
    tail === undefined ? left : [...left, ...Array<string>(missing).fill("0"), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => (g || "0").replace(/^0+(?=.)/, "").slice(0, 4))
    .join(":")}::/64`;
}

/**
 * Who a request comes from: the address the proxy in front of Cadre wrote
 * (Caddy, Fly and Render write X-Forwarded-For, the client first), else the
 * socket's peer.
 */
export function clientAddress(c: Context): string {
  const forwarded =
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || c.req.header("x-real-ip")?.trim();
  if (forwarded) return addressBucket(forwarded);
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
    ?.incoming;
  return addressBucket(incoming?.socket?.remoteAddress ?? "");
}

export function createFailureLimiter(
  pool: Pick<Pool, "query">,
  rule: RateLimitRule = CREDENTIAL_FAILURE_RULE,
  now: () => number = Date.now,
): FailureLimiter {
  return {
    async fail(c) {
      const at = now();
      const window = Math.floor(at / rule.windowMs);
      try {
        const counted = await pool.query<{ count: number }>(
          `INSERT INTO "rate_limits" ("name", "subject", "window", "count")
           VALUES ($1, $2, $3, 1)
           ON CONFLICT ("name", "subject") DO UPDATE SET
             "count" = CASE WHEN "rate_limits"."window" = EXCLUDED."window"
                            THEN "rate_limits"."count" + 1 ELSE 1 END,
             "window" = EXCLUDED."window"
           RETURNING "count"`,
          [rule.name, clientAddress(c), window],
        );
        const count = Number(counted.rows[0]?.count ?? 0);
        if (count === 1)
          await pool.query(
            `DELETE FROM "rate_limits" WHERE ctid IN (
               SELECT ctid FROM "rate_limits" WHERE "name" = $1 AND "window" < $2 LIMIT ${PRUNE_BATCH})`,
            [rule.name, window],
          );
        return count > rule.limit ? retryAfterSeconds(rule, at) : null;
      } catch (error) {
        getLogger().warn("rate_limit.unavailable", {
          rule: rule.name,
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      }
    },
  };
}
