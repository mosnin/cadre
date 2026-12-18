import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  addressBucket,
  clientAddress,
  createFailureLimiter,
  type FailureLimiter,
  parseClientAddressSource,
  retryAfterSeconds,
} from "./credential-failures.js";

describe("client addresses", () => {
  it("count IPv4 as is and IPv6 by its /64", () => {
    expect(addressBucket("203.0.113.9")).toBe("203.0.113.9");
    expect(addressBucket("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(addressBucket("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(addressBucket("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(addressBucket(" ")).toBe("unknown");
  });
  it("are what the trusted proxy saw, never an entry the client wrote", async () => {
    const app = new Hono();
    app.get("/", (c) => c.text(clientAddress(c)));
    const at = async (headers: Record<string, string>, env?: unknown) =>
      (await app.request("/", { headers }, env as never)).text();
    const socket = { incoming: { socket: { remoteAddress: "192.0.2.10" } } };
    // Caddy replaces the header with its peer; a proxy that appends leaves the client's entries left of it.
    expect(await at({ "x-forwarded-for": "198.51.100.7" })).toBe("198.51.100.7");
    expect(await at({ "x-forwarded-for": "6.6.6.6, 198.51.100.7" })).toBe("198.51.100.7");
    expect(await at({ "x-forwarded-for": `${Math.random()}, 198.51.100.7` })).toBe("198.51.100.7");
    // A header the client could set alone is not read.
    expect(await at({ "x-real-ip": "6.6.6.6" }, socket)).toBe("192.0.2.10");
    expect(await at({}, { incoming: { socket: { remoteAddress: "::1" } } })).toBe("0:0:0:0::/64");
    expect(await at({})).toBe("unknown");
  });
  it("follow the configured source", async () => {
    const read = async (source: string | undefined, headers: Record<string, string>) => {
      const app = new Hono();
      app.get("/", (c) => c.text(clientAddress(c, parseClientAddressSource(source))));
      const env = { incoming: { socket: { remoteAddress: "192.0.2.10" } } };
      return (await app.request("/", { headers }, env as never)).text();
    };
    const spoofed = { "x-forwarded-for": "6.6.6.6, 198.51.100.7, 10.0.0.2" };
    expect(await read("forwarded:2", spoofed)).toBe("198.51.100.7");
    expect(await read("forwarded:3", { "x-forwarded-for": "198.51.100.7" })).toBe("192.0.2.10");
    expect(await read("socket", spoofed)).toBe("192.0.2.10");
    // Behind Cloudflare, Caddy writes the edge's address; the client's is the header the edge sets.
    const edge = { "x-forwarded-for": "6.6.6.6, 172.70.1.1", "cf-connecting-ip": "198.51.100.9" };
    expect(await read("header:cf-connecting-ip", edge)).toBe("198.51.100.9");
    expect(await read("header:cf-connecting-ip", {})).toBe("192.0.2.10");
    expect(await read(undefined, spoofed)).toBe("10.0.0.2");
    for (const bad of ["forwarded:0", "forwarded:x", "header:", "header:a b", "proxy"])
      expect(() => parseClientAddressSource(bad)).toThrow(/CADRE_CLIENT_ADDRESS/);
  });
  it("wait until the window ends, at least a second", () => {
    const rule = { name: "r", limit: 1, windowMs: 60_000 };
    expect(retryAfterSeconds(rule, 60_000)).toBe(60);
    expect(retryAfterSeconds(rule, 119_500)).toBe(1);
  });
  it("never refuse when the count cannot be taken", async () => {
    const limiter = createFailureLimiter({
      query: async () => {
        throw new Error("down");
      },
    } as never);
    expect(await failFrom(limiter, "203.0.113.1")).toBeNull();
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
