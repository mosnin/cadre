import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { type ExternalPrincipal, ExternalTokenError } from "@cadre/adapter-kit";
import { codexMcpTools } from "@cadre/contracts";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { admetosManifest } from "./admetos-manifest.js";
import {
  ADMETOS_SCOPES_META,
  ADMETOS_SPENDING_TOOLS,
  ADMETOS_TOOL_DECLARATIONS,
  admetosScopesFor,
  admetosToolListing,
  isIrreversible,
  TARGET_KINDS,
  targetArguments,
  toolDeclaration,
} from "./admetos-tool-policy.js";
import { type ExternalMcpAccess, mountCodexMcp } from "./codex-mcp-http.js";
import * as kit from "./test-support/admetos-conformance/index.js";

// The manifest's mcp.tools against the tools /rpc/mcp really serves. Under
// Admetos ADR 0025 and 0026 the gateway trusts only the manifest and treats a
// tool it does not name as destructive and irreversible, so an undeclared tool
// sends every agent call through approval. The catalogs here come from
// tools/list on the real route, never from a list retyped in this file.
// Adapted from Operate's tests/admetos-tool-policy.test.ts.

const API = "https://cadre.example.com";
const env = { authUrl: API, webOrigin: API, apiUrl: API };
const manifest = admetosManifest(env)!;
const CADRE_TOKEN = "cdr_at_fixtureexecute";
// Bearers the fake verifier knows, shaped like JWTs so the route hands them to it.
const PERSON = "eyJperson.payload.signature";
const AGENT = "eyJagent.payload.signature";

const issuer = "https://accounts.example.com";
const principals: Record<string, ExternalPrincipal> = {
  [PERSON]: {
    kind: "person",
    issuer,
    orgId: "org_1",
    providerId: "admetos",
    accountId: "usr_1",
    access: "execute",
  },
  [AGENT]: {
    kind: "agent",
    issuer,
    orgId: "org_1",
    agentId: "agt_1",
    name: "Scout",
    access: "read",
  },
};

const forwarded: { route: string; body: unknown }[] = [];
function build() {
  const service = {
    authenticate: vi.fn(async (token: string) =>
      token === CADRE_TOKEN ? { userId: "user_fixture", scope: "cadre:read cadre:execute" } : null,
    ),
    approve: vi.fn(),
    exchange: vi.fn(),
    revoke: vi.fn(),
  };
  const external: ExternalMcpAccess = {
    verify: async (token) => {
      const principal = principals[token];
      if (!principal) throw new ExternalTokenError(401, "Unknown token");
      return principal;
    },
    // A person with no space named acts in their default space, space_1.
    person: async (_principal, spaceId) =>
      ({ userId: "user_fixture", spaceId: spaceId ?? "space_1" }) as never,
    agent: async () => ({ botId: "bot_1", spaceId: "space_1", threadId: null, name: "Scout" }),
    agentMessages: async () => [],
    agentRuns: async () => [],
    isRefusal: (_error): _error is Error => false,
    // As app.ts composes it for Admetos.
    listing: (tool) => admetosToolListing(tool.name, tool.annotations?.idempotentHint),
    callArguments: targetArguments,
  };
  const app = new Hono();
  for (const tool of codexMcpTools) {
    app.post(`/rpc/${tool.route}`, async (c) => {
      forwarded.push({ route: tool.route, body: await c.req.json() });
      return c.json({ json: { ok: true } });
    });
  }
  mountCodexMcp(app, service as never, API, external);
  return app;
}
const app = build();

async function rpc(bearer: string, method: string, params?: unknown) {
  const response = await app.request(`${API}/rpc/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as { result?: Record<string, unknown>; error?: unknown };
}

type ListedTool = {
  name: string;
  inputSchema?: { properties?: Record<string, unknown> };
  annotations?: Record<string, boolean | undefined>;
  _meta?: Record<string, unknown>;
};
const toolsList = async (bearer: string) =>
  ((await rpc(bearer, "tools/list")).result as { tools: ListedTool[] }).tools;

const cadreCatalog = await toolsList(CADRE_TOKEN);
const personCatalog = await toolsList(PERSON);
const agentCatalog = await toolsList(AGENT);
const declared = manifest.mcp.tools.map((d) => d.name);
const names = (tools: ListedTool[]) => tools.map((t) => t.name).sort();

describe("the manifest declares every MCP tool", () => {
  it("names each tool an Admetos principal can call, and nothing else", () => {
    const served = new Set([...names(personCatalog), ...names(agentCatalog)]);
    expect([...declared].sort()).toEqual([...served].sort());
    expect(new Set(declared).size).toBe(declared.length);
    expect(manifest.mcp.tools).toEqual(ADMETOS_TOOL_DECLARATIONS);
  });

  it("serves an Admetos person the same tools as a Cadre token with the same access", () => {
    expect(names(personCatalog)).toEqual(names(cadreCatalog));
  });

  it("agrees with Cadre's own read and open-world classification", () => {
    for (const tool of cadreCatalog) {
      const { effect } = toolDeclaration(tool.name);
      expect([tool.name, tool.annotations?.readOnlyHint === true]).toEqual([
        tool.name,
        effect === "read",
      ]);
      if (tool.annotations?.openWorldHint === true)
        expect([tool.name, effect]).toEqual([tool.name, "external"]);
      if (tool.annotations?.destructiveHint === true)
        expect([tool.name, isIrreversible(toolDeclaration(tool.name))]).toEqual([tool.name, true]);
    }
  });

  it("tells an Admetos principal what it told the gateway", () => {
    for (const tool of [...personCatalog, ...agentCatalog]) {
      const d = toolDeclaration(tool.name);
      expect({ name: tool.name, ...tool.annotations }).toMatchObject({
        name: tool.name,
        readOnlyHint: d.effect === "read",
        openWorldHint: d.effect === "external",
        destructiveHint: isIrreversible(d),
      });
      expect([tool.name, tool._meta?.[ADMETOS_SCOPES_META]]).toEqual([
        tool.name,
        admetosScopesFor(d.effect),
      ]);
    }
  });

  it("lists a tool to a Cadre token exactly as before", () => {
    const own = new Map(codexMcpTools.map((t) => [t.name, t.annotations]));
    for (const tool of cadreCatalog) {
      expect(tool._meta).toBeUndefined();
      expect(tool.annotations).toEqual(own.get(tool.name as never));
    }
  });

  it("serves an agent reads only, under the read scope its token carries", () => {
    expect(agentCatalog.map((t) => toolDeclaration(t.name).effect)).toEqual(
      agentCatalog.map(() => "read"),
    );
  });

  it("declares what spends money external, with the billing area", () => {
    expect(ADMETOS_SPENDING_TOOLS.sort()).toEqual(["cadre_boot_computer", "cadre_send_task"]);
  });
});

describe("the Admetos conformance kit", () => {
  it("is the build its header names", () => {
    const text = readFileSync(
      new URL("./test-support/admetos-conformance/index.js", import.meta.url),
      "utf8",
    );
    const header = text.match(/^(?:\/\/.*\n)+/)?.[0] ?? "";
    expect(header).toMatch(/commit: [0-9a-f]{40}/);
    const hash = /content-sha256: ([0-9a-f]{64})/.exec(header)?.[1];
    const body = text.slice(text.indexOf("\n", text.indexOf("content-sha256:")) + 1);
    expect(createHash("sha256").update(body).digest("hex")).toBe(hash);
  });

  it("passes the manifest, policy and client tool rules", async () => {
    const { results } = await kit.runConformance({
      manifest,
      // What the gateway federates: the person and the agent catalogs.
      mcpTools: async () => [...personCatalog, ...agentCatalog],
      spendingTools: ADMETOS_SPENDING_TOOLS,
    });
    // compensation-round-trip needs Cadre's tools running against a database,
    // and untrusted-output only applies once a tool declares trusted output.
    const rules = [
      "manifest.valid",
      ...kit.POLICY_RULES.filter(
        (id) =>
          id !== "policy.compensation-round-trip" && id !== "policy.untrusted-output-declared",
      ),
      ...kit.CLIENT_TOOL_RULES,
    ];
    const ran = results.filter((r) => rules.includes(r.id));
    expect(ran.map((r) => r.id).sort()).toEqual([...rules].sort());
    expect(kit.formatResults(ran)).toBe(rules.map((id) => `ok   ${id}`).join("\n"));
  });
});

describe("what a call is declared to touch", () => {
  it("names the kind of record every target argument holds", () => {
    const targets = ADMETOS_TOOL_DECLARATIONS.flatMap((d) => (d.target ? [d.target.argument] : []));
    expect(targets.length).toBeGreaterThan(4);
    for (const argument of targets) expect(Object.keys(TARGET_KINDS)).toContain(argument);
  });

  it("takes a call back only inside Cadre, and never a destructive one", () => {
    for (const d of ADMETOS_TOOL_DECLARATIONS) {
      if (typeof d.compensation === "object")
        expect([d.name, toolDeclaration(d.compensation.tool).effect]).toEqual([
          d.name,
          "destructive",
        ]);
      if (d.effect === "destructive") expect([d.name, d.compensation]).toEqual([d.name, "none"]);
      if (d.observe) expect(toolDeclaration(d.observe.tool).effect).toBe("read");
    }
  });

  it("reads a target's URN back to the id, and nothing else", () => {
    expect(targetArguments("cadre_get_agent", { botId: "urn:admetos:cadre:bot:b_1" })).toEqual({
      botId: "b_1",
    });
    expect(targetArguments("cadre_get_agent", { botId: "b_1" })).toBeNull();
    expect(targetArguments("cadre_get_agent", { botId: "urn:admetos:cadre:run:b_1" })).toBeNull();
    expect(targetArguments("cadre_get_agent", { botId: "urn:admetos:operate:bot:b_1" })).toBeNull();
    expect(targetArguments("cadre_list_agents", { botId: "urn:admetos:cadre:bot:b_1" })).toBeNull();
  });

  it("hands the RPC the id when an Admetos person names a bot by URN", async () => {
    forwarded.length = 0;
    const reply = await rpc(PERSON, "tools/call", {
      name: "cadre_get_agent",
      arguments: { botId: "urn:admetos:cadre:bot:b_1" },
    });
    expect(reply.error).toBeUndefined();
    expect(forwarded).toEqual([{ route: "bots/get", body: { json: { botId: "b_1" } } }]);
  });

  type Template = { tool: string; arguments: Record<string, string> };
  const declaration = (name: string) => manifest.mcp.tools.find((d) => d.name === name)!;
  // The gateway's reading of a template (the kit's buildCompensatingCall):
  // every pointer must resolve against the call, or nothing is called.
  function instantiate(template: Template, call: { arguments: unknown; result: unknown }) {
    const args: Record<string, unknown> = {};
    for (const [name, pointer] of Object.entries(template.arguments)) {
      const [, root, ...path] = pointer.split("/");
      let at: unknown = root === "arguments" ? call.arguments : call.result;
      for (const key of path)
        at = at && typeof at === "object" ? (at as Record<string, unknown>)[key] : undefined;
      if (at === undefined || at === null) return null;
      args[name] = at;
    }
    return { name: template.tool, arguments: args };
  }
  // A person's call through the real route, then the follow-up the declared
  // template builds from it, through the same route.
  async function callThen(
    name: string,
    args: Record<string, unknown>,
    which: "observe" | "compensation",
  ) {
    forwarded.length = 0;
    const reply = await rpc(PERSON, "tools/call", { name, arguments: args });
    expect(reply.error).toBeUndefined();
    const call = { arguments: args, result: reply.result?.structuredContent };
    const followUp = instantiate(declaration(name)[which] as Template, call);
    expect(followUp).not.toBeNull();
    const second = await rpc(PERSON, "tools/call", followUp!);
    expect(second.error).toBeUndefined();
    return { followUp: followUp!, forwarded: forwarded.slice(1) };
  }

  for (const name of ["cadre_send_task", "cadre_stop_task"]) {
    const extra = name === "cadre_send_task" ? { text: "Ship it", clientNonce: "n_1" } : {};
    it(`observes ${name} on the agent it targeted`, async () => {
      const { followUp, forwarded: next } = await callThen(
        name,
        { botId: "b_1", ...extra },
        "observe",
      );
      expect(followUp).toEqual({
        name: "cadre_get_thread",
        arguments: { thread: "bot:b_1", spaceId: "space_1" },
      });
      expect(next).toEqual([{ route: "threads/get", body: { json: { botId: "b_1" } } }]);
    });
    it(`observes ${name} on the group it targeted, in the space it ran in`, async () => {
      const { followUp, forwarded: next } = await callThen(
        name,
        { groupId: "g_1", spaceId: "space_2", ...extra },
        "observe",
      );
      expect(followUp).toEqual({
        name: "cadre_get_thread",
        arguments: { thread: "group:g_1", spaceId: "space_2" },
      });
      expect(next).toEqual([{ route: "threads/get", body: { json: { groupId: "g_1" } } }]);
    });
  }

  for (const which of ["compensation", "observe"] as const) {
    it(`runs cadre_boot_computer's ${which} in the space the machine booted in`, async () => {
      const { followUp } = await callThen(
        "cadre_boot_computer",
        { botId: "b_1", spaceId: "space_2" },
        which,
      );
      expect(followUp).toEqual({
        name: which === "compensation" ? "cadre_stop_computer" : "cadre_computer_status",
        arguments: { botId: "b_1", spaceId: "space_2" },
      });
    });
  }

  it("names the default space when a boot names none", async () => {
    const { followUp } = await callThen("cadre_boot_computer", { botId: "b_1" }, "compensation");
    expect(followUp.arguments).toEqual({ botId: "b_1", spaceId: "space_1" });
  });

  it("refuses a thread that is malformed or given beside a target", async () => {
    for (const args of [{ thread: "b_1" }, { thread: "bot:b_1", groupId: "g_1" }]) {
      forwarded.length = 0;
      const reply = await rpc(PERSON, "tools/call", { name: "cadre_get_thread", arguments: args });
      expect(reply.result?.isError ?? reply.error).toBeTruthy();
      expect(forwarded).toEqual([]);
    }
  });

  it("leaves a Cadre token's arguments as given", async () => {
    forwarded.length = 0;
    await rpc(CADRE_TOKEN, "tools/call", {
      name: "cadre_get_agent",
      arguments: { botId: "urn:admetos:cadre:bot:b_1" },
    });
    expect(forwarded).toEqual([
      { route: "bots/get", body: { json: { botId: "urn:admetos:cadre:bot:b_1" } } },
    ]);
  });
});
