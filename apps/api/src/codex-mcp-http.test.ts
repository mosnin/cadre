import { ExternalTokenError } from "@cadre/adapter-kit";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EXTERNAL_RPC_ENV, type ExternalMcpAccess, mountCodexMcp } from "./codex-mcp-http.js";

const service = { authenticate: vi.fn(), approve: vi.fn(), exchange: vi.fn(), revoke: vi.fn() };
let app: Hono;
beforeEach(() => {
  vi.resetAllMocks();
  service.authenticate.mockResolvedValue({ scope: "cadre:read", userId: "u1" });
  app = new Hono();
  mountCodexMcp(app, service, "https://api.cadre.test");
});
const post = (method: string, params?: unknown) =>
  app.request("/rpc/mcp", {
    method: "POST",
    headers: { authorization: "Bearer cdr_at_fixture" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
it("challenges a revoked credential before listing tools", async () => {
  service.authenticate.mockResolvedValue(null);
  const r = await post("tools/list");
  expect(r.status).toBe(401);
  expect(r.headers.get("www-authenticate")).toContain("/oauth-protected-resource/rpc/mcp");
});
it("does not list or dispatch mutations under a read grant", async () => {
  const b = await (await post("tools/list")).json();
  expect(b.result.tools.some((t: { name: string }) => t.name === "cadre_list_spaces")).toBe(true);
  expect(b.result.tools.some((t: { name: string }) => t.name === "cadre_send_task")).toBe(false);
  expect(
    (
      await (
        await post("tools/call", { name: "cadre_send_task", arguments: { message: "x" } })
      ).json()
    ).error.code,
  ).toBe(-32602);
});
it("reuses product RPC and forwards explicit space for its membership check", async () => {
  app.post("/rpc/me", async (c) =>
    c.json({
      json: {
        spaceId: c.req.header("x-cadre-space-id"),
        body: await c.req.json(),
        authorizationPresent: c.req.header("authorization") === "Bearer cdr_at_fixture",
      },
    }),
  );
  const b = await (
    await post("tools/call", { name: "cadre_me", arguments: { spaceId: "s2" } })
  ).json();
  expect(JSON.parse(b.result.content[0].text)).toEqual({
    spaceId: "s2",
    body: { json: {} },
    authorizationPresent: true,
  });
});
it("does not swallow product membership denials", async () => {
  app.post("/rpc/me", (c) => c.json({ error: "not a member" }, 403));
  const b = await (
    await post("tools/call", { name: "cadre_me", arguments: { spaceId: "forbidden" } })
  ).json();
  expect(b.result.isError).toBe(true);
});
it("rejects extra arguments and unreviewed capabilities", async () => {
  for (const params of [
    { name: "cadre_me", arguments: { organizationId: "other" } },
    { name: "arbitrary_shell", arguments: {} },
  ])
    expect((await (await post("tools/call", params)).json()).error.code).toBe(-32602);
});
describe("Admetos tokens", () => {
  const jwt = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJhZ2VudDphZ3RfMSJ9.c2ln";
  const person = {
    kind: "person" as const,
    issuer: "https://accounts.example.com",
    orgId: "org_1",
    providerId: "admetos",
    accountId: "acct_1",
    access: "read" as const,
  };
  const agent = {
    kind: "agent" as const,
    issuer: "https://accounts.example.com",
    orgId: "org_1",
    agentId: "agt_1",
    name: "Scout",
    access: "read" as const,
  };
  const bot = { botId: "b1", spaceId: "s1", threadId: "t1", name: "Scout" };
  class Refusal extends Error {}
  const access = {
    verify: vi.fn(),
    person: vi.fn(),
    agent: vi.fn(),
    agentMessages: vi.fn(),
    agentRuns: vi.fn(),
    isRefusal: (error: unknown): error is Error => error instanceof Refusal,
  } satisfies ExternalMcpAccess;
  const call = (target: Hono, method: string, params?: unknown) =>
    target.request("/rpc/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  const withAdmetos = () => {
    const target = new Hono();
    mountCodexMcp(target, service, "https://api.cadre.test", access);
    return target;
  };
  it("refuses a token that does not verify with its status", async () => {
    access.verify.mockRejectedValue(new ExternalTokenError(401, "Invalid token"));
    const r = await call(withAdmetos(), "tools/list");
    expect(r.status).toBe(401);
    expect((await r.json()).error.message).toBe("Invalid token");
    expect(service.authenticate).not.toHaveBeenCalled();
    access.verify.mockRejectedValue(new ExternalTokenError(503, "Admetos is unavailable"));
    expect((await call(withAdmetos(), "tools/list")).status).toBe(503);
  });
  it("refuses a person whose org reaches no Cadre space", async () => {
    access.verify.mockResolvedValue(person);
    access.person.mockResolvedValue(null);
    const r = await call(withAdmetos(), "tools/list");
    expect(r.status).toBe(403);
    expect(access.verify).toHaveBeenCalledWith(jwt);
  });
  it("lets a person act as the member, with the routes their access allows", async () => {
    access.verify.mockResolvedValue(person);
    access.person.mockResolvedValue({ userId: "u9", spaceId: "s9" });
    const target = withAdmetos();
    target.post("/rpc/me", (c) =>
      c.json({
        json: {
          caller: (c.env as Record<string, unknown> | undefined)?.[EXTERNAL_RPC_ENV],
          authorizationPresent: c.req.header("authorization") !== undefined,
        },
      }),
    );
    const tools = (await (await call(target, "tools/list")).json()).result.tools;
    expect(tools.some((t: { name: string }) => t.name === "cadre_me")).toBe(true);
    expect(tools.some((t: { name: string }) => t.name === "cadre_send_task")).toBe(false);
    const b = await (
      await call(target, "tools/call", { name: "cadre_me", arguments: { spaceId: "s9" } })
    ).json();
    expect(JSON.parse(b.result.content[0].text)).toEqual({
      caller: { userId: "u9", spaceId: "s9", scope: "cadre:read" },
      authorizationPresent: false,
    });
    expect(access.person).toHaveBeenLastCalledWith(person, "s9");
  });
  it("refuses a space the person's org does not reach", async () => {
    access.verify.mockResolvedValue(person);
    access.person.mockImplementation(async (_p: unknown, spaceId?: string) =>
      spaceId ? null : { userId: "u9", spaceId: "s9" },
    );
    const b = await (
      await call(withAdmetos(), "tools/call", { name: "cadre_me", arguments: { spaceId: "x" } })
    ).json();
    expect(b.error.code).toBe(-32602);
  });
  it("gives an agent its own bot, read only", async () => {
    access.verify.mockResolvedValue(agent);
    access.agent.mockResolvedValue(bot);
    access.agentRuns.mockResolvedValue([{ id: "r1" }]);
    const target = withAdmetos();
    const tools = (await (await call(target, "tools/list")).json()).result.tools;
    expect(tools.map((t: { name: string }) => t.name)).toEqual([
      "cadre_agent_me",
      "cadre_agent_messages",
      "cadre_agent_runs",
    ]);
    const me = await (await call(target, "tools/call", { name: "cadre_agent_me" })).json();
    expect(JSON.parse(me.result.content[0].text)).toEqual({
      botId: "b1",
      name: "Scout",
      spaceId: "s1",
      conversationId: "t1",
    });
    const runs = await (
      await call(target, "tools/call", { name: "cadre_agent_runs", arguments: { limit: 5 } })
    ).json();
    expect(JSON.parse(runs.result.content[0].text)).toEqual([{ id: "r1" }]);
    expect(access.agentRuns).toHaveBeenCalledWith(bot, 5);
    for (const params of [
      { name: "cadre_send_task", arguments: { message: "x" } },
      { name: "cadre_agent_runs", arguments: { limit: 1000 } },
      { name: "cadre_agent_me", arguments: { botId: "other" } },
    ])
      expect((await (await call(target, "tools/call", params)).json()).error.code).toBe(-32602);
  });
  it("answers 403 when the agent is refused, such as paused", async () => {
    access.verify.mockResolvedValue(agent);
    access.agent.mockRejectedValue(new Refusal("This agent is paused."));
    const r = await call(withAdmetos(), "tools/list");
    expect(r.status).toBe(403);
    expect((await r.json()).error.message).toBe("This agent is paused.");
  });
  it("is off without Admetos, and Cadre tokens never reach the verifier", async () => {
    expect((await call(app, "tools/list")).status).toBe(401);
    const r = await withAdmetos().request("/rpc/mcp", {
      method: "POST",
      headers: { authorization: "Bearer cdr_at_fixture" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(r.status).toBe(200);
    expect(access.verify).not.toHaveBeenCalled();
  });
});
describe("failing credentials", () => {
  const fail = vi.fn();
  beforeEach(() => {
    fail.mockReset().mockResolvedValue(null);
    app = new Hono();
    mountCodexMcp(app, service, "https://api.cadre.test", null, { fail });
  });
  it("count against their address and get 429 past the limit, and a good token is still served", async () => {
    service.authenticate.mockResolvedValue(null);
    expect((await post("tools/list")).status).toBe(401);
    expect(fail).toHaveBeenCalledTimes(1);
    fail.mockResolvedValue(17);
    const limited = await post("tools/list");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("17");
    expect((await limited.json()).error).toEqual({
      code: -32029,
      message: "Too many requests. Retry after 17 seconds.",
      data: { error: "rate_limited", retryAfter: 17 },
    });
    service.authenticate.mockResolvedValue({ scope: "cadre:read", userId: "u1" });
    fail.mockClear();
    expect((await post("tools/list")).status).toBe(200);
    expect(fail).not.toHaveBeenCalled();
  });
  it("do not include a client asking without a credential", async () => {
    fail.mockResolvedValue(17);
    const r = await app.request("/rpc/mcp", {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(r.status).toBe(401);
    expect(fail).not.toHaveBeenCalled();
  });
});
