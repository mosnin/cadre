import { spawnSync } from "node:child_process";
import { codexMcpTools } from "@cadre/contracts";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { mountCodexMcp } from "./codex-mcp-http.js";
import { formatMcpCheck, runMcpCheck, runMcpEvals } from "./test-support/mcp-check.js";

// The MCPJam check against the real /rpc/mcp handler: token verification is a fake that knows two grants, and the
// RPC routes the tools forward to answer fixed fixtures, so the MCP layer (auth, scope fence, tool list, argument
// checks, dispatch) is the real code and nothing leaves the process. Telemetry stays off in CI via DO_NOT_TRACK and
// MCPJAM_TELEMETRY_DISABLED.

const URL_ = "https://api.cadre.test/rpc/mcp";
const READ = "cdr_at_fixtureread";
const EXECUTE = "cdr_at_fixtureexecute";
// The snapshot is written through the repo's own formatter so a regenerated file passes `biome check`.
const formatJson = (text: string) => {
  const r = spawnSync("pnpm", ["exec", "biome", "format", "--stdin-file-path=mcp-surface.json"], {
    input: text,
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`biome format failed: ${r.stderr}`);
  return r.stdout;
};
const SNAPSHOT = new URL("./test-support/mcp-surface.json", import.meta.url).pathname;

function build() {
  const service = {
    authenticate: vi.fn(async (token: string) =>
      token === READ
        ? { userId: "user_fixture", scope: "cadre:read" }
        : token === EXECUTE
          ? { userId: "user_fixture", scope: "cadre:read cadre:execute" }
          : null,
    ),
    approve: vi.fn(),
    exchange: vi.fn(),
    revoke: vi.fn(),
  };
  const app = new Hono();
  // The RPC routes behind the tools: one fixed answer each, enough to prove the dispatch end to end.
  for (const tool of codexMcpTools) {
    app.post(`/rpc/${tool.route}`, (c) => c.json({ json: { route: tool.route, ok: true } }));
  }
  mountCodexMcp(app, service as never, "https://api.cadre.test");
  return app;
}

const fetcher =
  (app: Hono): typeof fetch =>
  async (input, init) => {
    const request = new Request(input, init);
    return app.fetch(request);
  };

describe("Cadre MCP check", { timeout: 120_000 }, () => {
  it("passes the MCPJam check against /rpc/mcp", async () => {
    const report = await runMcpCheck({
      name: "cadre",
      target: { url: URL_, fetch: fetcher(build()), token: EXECUTE },
      fixtures: {
        cadre_get_agent: { botId: "bot_fixture" },
        cadre_computer_status: { botId: "bot_fixture" },
        cadre_list_runs: { filter: "recent" },
        cadre_search: { q: "fixture" },
      },
      snapshot: { path: SNAPSHOT, format: formatJson },
      auth: {
        // A read grant is a valid credential; what it may not do is run a mutation.
        forbidden: {
          token: READ,
          why: "a read-only grant calling a tool that sends a task",
          method: "tools/call",
          params: { name: "cadre_send_task", arguments: {} },
          status: 200,
        },
      },
    });
    expect(report.failures, formatMcpCheck(report)).toEqual([]);
  });

  it("answers 401 with a challenge for no credential", async () => {
    const res = await build().request("/rpc/mcp", {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("resource_metadata=");
  });

  it("shows a read grant only the read tools and refuses a mutation by name", async () => {
    const app = build();
    const post = (body: object) =>
      app.request("/rpc/mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${READ}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }),
      });
    const listed = (await (await post({ method: "tools/list" })).json()) as {
      result: { tools: { name: string; annotations?: { readOnlyHint?: boolean } }[] };
    };
    expect(listed.result.tools.length).toBeGreaterThan(0);
    expect(listed.result.tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    const refused = (await (
      await post({ method: "tools/call", params: { name: "cadre_send_task", arguments: {} } })
    ).json()) as { error?: { message: string } };
    expect(refused.error?.message).toMatch(/unavailable/i);
  });

  it("model evals pick the tool a person means (only with MCP_EVALS=1)", async () => {
    const out = await runMcpEvals({
      target: { url: URL_, fetch: fetcher(build()), token: EXECUTE },
      cases: [
        {
          id: "spaces",
          prompt: "Which spaces can I use in Cadre?",
          expectTool: "cadre_list_spaces",
        },
      ],
    });
    if (out) for (const r of out) expect(r.accuracy, r.id).toBeGreaterThanOrEqual(0.66);
  });
});
