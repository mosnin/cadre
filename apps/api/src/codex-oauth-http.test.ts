import { CODEX_CLIENT, createCodexOAuth } from "@cadre/auth/codex-oauth";
import { Hono } from "hono";
import { beforeEach, expect, it, vi } from "vitest";
import { mountCodexOAuth } from "./codex-oauth-http.js";

vi.mock("@cadre/auth/codex-oauth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@cadre/auth/codex-oauth")>()),
  createCodexOAuth: vi.fn(),
}));
const api = "https://api.cadre.test",
  web = "https://app.cadre.test";
const p = {
  client_id: CODEX_CLIENT,
  response_type: "code",
  redirect_uri: "http://127.0.0.1:49152/oauth/callback",
  code_challenge: "a".repeat(43),
  code_challenge_method: "S256",
  scope: "cadre:read",
  resource: `${api}/rpc`,
  state: "fixture-state",
};
let app: Hono;
const service = { approve: vi.fn(), exchange: vi.fn(), authenticate: vi.fn(), revoke: vi.fn() };
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createCodexOAuth).mockReturnValue(service);
  app = new Hono();
  mountCodexOAuth(app, {
    pool: {} as never,
    apiUrl: api,
    webOrigin: web,
    session: async () => ({ user: { id: "actor", name: "Fixture" } }),
  });
});
const post = (path: string, body: Record<string, string>, origin = web) =>
  app.request(path, {
    method: "POST",
    headers: { origin, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
it("checks CSRF origin and the exact account shown before consent", async () => {
  expect(
    (
      await post(
        "/api/oauth/codex/consent",
        { ...p, expected_user_id: "actor", decision: "allow" },
        "https://attacker.test",
      )
    ).status,
  ).toBe(403);
  expect(
    (await post("/api/oauth/codex/consent", { ...p, expected_user_id: "other", decision: "allow" }))
      .status,
  ).toBe(401);
  expect(service.approve).not.toHaveBeenCalled();
  service.approve.mockResolvedValue(`${p.redirect_uri}?code=fixture`);
  expect(
    (await post("/api/oauth/codex/consent", { ...p, expected_user_id: "actor", decision: "allow" }))
      .status,
  ).toBe(200);
  expect(service.approve).toHaveBeenCalledWith(
    "actor",
    expect.objectContaining({ scope: "cadre:read" }),
  );
});
it("rejects wrong resource before token exchange and never caches tokens", async () => {
  expect(
    (
      await post("/api/oauth/codex/token", {
        client_id: CODEX_CLIENT,
        resource: "https://other.test",
      })
    ).status,
  ).toBe(400);
  expect(service.exchange).not.toHaveBeenCalled();
  service.exchange.mockResolvedValue({ access_token: "fixture" });
  const response = await post("/api/oauth/codex/token", {
    client_id: CODEX_CLIENT,
    resource: `${api}/rpc`,
    grant_type: "authorization_code",
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
});
it("cancel returns the original state without issuing a code", async () => {
  const response = await post("/api/oauth/codex/consent", {
    ...p,
    expected_user_id: "actor",
    decision: "deny",
  });
  const redirect = new URL((await response.json()).redirect);
  expect(redirect.searchParams.get("state")).toBe(p.state);
  expect(redirect.searchParams.get("error")).toBe("access_denied");
  expect(service.approve).not.toHaveBeenCalled();
});
it("rejects duplicate and oversized parameters", async () => {
  const response = await app.request("/api/oauth/codex/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "client_id=a&client_id=b",
  });
  expect(response.status).toBe(503);
  expect(service.exchange).not.toHaveBeenCalled();
  expect((await post("/api/oauth/codex/token", { padding: "x".repeat(17000) })).status).toBe(413);
});

it("accepts the native MCP URL for consent and token exchange", async () => {
  service.approve.mockResolvedValue(`${p.redirect_uri}?code=fixture`);
  const consent = await post("/api/oauth/codex/consent", {
    ...p,
    resource: `${api}/rpc/mcp`,
    expected_user_id: "actor",
    decision: "allow",
  });
  expect(consent.status).toBe(200);
  expect(service.approve).toHaveBeenCalledWith(
    "actor",
    expect.objectContaining({ resource: `${api}/rpc` }),
  );
  service.exchange.mockResolvedValue({ access_token: "fixture" });
  expect(
    (
      await post("/api/oauth/codex/token", {
        client_id: CODEX_CLIENT,
        resource: `${api}/rpc/mcp`,
        grant_type: "authorization_code",
      })
    ).status,
  ).toBe(200);
  expect(service.exchange).toHaveBeenCalledWith(
    expect.objectContaining({ resource: `${api}/rpc` }),
  );
});
it("does not treat other RPC subpaths or query variants as the MCP resource", async () => {
  for (const resource of [`${api}/rpc/other`, `${api}/rpc/mcp?other=1`, `${api}/rpc/mcp#x`]) {
    expect(
      (await post("/api/oauth/codex/token", { client_id: CODEX_CLIENT, resource })).status,
    ).toBe(400);
  }
  expect(service.exchange).not.toHaveBeenCalled();
});
it("answers refused grants 429 once their address has failed too often, and never a good one", async () => {
  const fail = vi.fn().mockResolvedValue(null);
  app = new Hono();
  mountCodexOAuth(app, {
    pool: {} as never,
    apiUrl: api,
    webOrigin: web,
    session: async () => null,
    failures: { fail },
  });
  const grant = { client_id: CODEX_CLIENT, grant_type: "refresh_token", refresh_token: "stale" };
  service.exchange.mockResolvedValue(null);
  const refused = await post("/api/oauth/codex/token", grant);
  expect(refused.status).toBe(400);
  expect(await refused.json()).toEqual({ error: "invalid_grant" });
  expect(fail).toHaveBeenCalledTimes(1);
  fail.mockResolvedValue(42);
  const limited = await post("/api/oauth/codex/token", grant);
  expect(limited.status).toBe(429);
  expect(limited.headers.get("retry-after")).toBe("42");
  expect(await limited.json()).toEqual({ error: "rate_limited", retryAfter: 42 });
  // A good grant is served whatever its address has spent, and costs nothing.
  service.exchange.mockResolvedValue({ access_token: "fixture" });
  fail.mockClear();
  expect((await post("/api/oauth/codex/token", grant)).status).toBe(200);
  expect(fail).not.toHaveBeenCalled();
});
