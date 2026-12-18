import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  addressBucket,
  clientAddress,
  createFailureLimiter,
  type FailureLimiter,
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
  it("are read from the proxy's header, the client first, else the socket", async () => {
    const app = new Hono();
    app.get("/", (c) => c.text(clientAddress(c)));
    const at = async (headers: Record<string, string>, env?: unknown) =>
      (await app.request("/", { headers }, env as never)).text();
    expect(await at({ "x-forwarded-for": "198.51.100.7, 10.0.0.1" })).toBe("198.51.100.7");
    expect(await at({ "x-real-ip": "198.51.100.8" })).toBe("198.51.100.8");
    expect(await at({}, { incoming: { socket: { remoteAddress: "::1" } } })).toBe("0:0:0:0::/64");
    expect(await at({})).toBe("unknown");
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
