import {
  type ExternalPrincipal,
  ExternalTokenError,
  type ExternalTokenVerifier,
  externalAccessScope,
} from "@cadre/adapter-kit";
import { looksLikeJwt } from "@cadre/auth";
import { allowsRoute, type createCodexOAuth } from "@cadre/auth/codex-oauth";
import { type Actor, codexMcpTools } from "@cadre/contracts";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { type FailureLimiter, RATE_LIMITED, RATE_LIMITED_RPC_CODE } from "./credential-failures.js";
import { readBoundedBody } from "./http-body.js";

const requestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string(),
  params: z
    .object({
      name: z.string().optional(),
      arguments: z.record(z.string(), z.unknown()).optional(),
    })
    .passthrough()
    .optional(),
});
type PersonPrincipal = Extract<ExternalPrincipal, { kind: "person" }>;
type AgentPrincipal = Extract<ExternalPrincipal, { kind: "agent" }>;

export interface ExternalAgentBotView {
  botId: string;
  spaceId: string;
  threadId: string | null;
  name: string;
}

/**
 * Bearer tokens from an outside identity provider (behind the provider-neutral
 * ExternalTokenVerifier port). A person acts as the member, with the routes
 * their token's access allows, in spaces their token's org reaches. An agent
 * acts as its own bot and nothing else, read-only.
 */
export interface ExternalMcpAccess {
  verify: ExternalTokenVerifier;
  /** The member, in `spaceId` or their default space; null when the token's org does not reach it. */
  person(principal: PersonPrincipal, spaceId?: string): Promise<Actor | null>;
  /**
   * The agent's bot, provisioned on first use. An error `isRefusal` accepts
   * answers 403. `token` is the bearer token the agent presented, for
   * reporting its own changes while the token is valid; it is not kept.
   */
  agent(principal: AgentPrincipal, token: string): Promise<ExternalAgentBotView>;
  agentMessages(bot: ExternalAgentBotView, limit: number): Promise<unknown>;
  agentRuns(bot: ExternalAgentBotView, limit: number): Promise<unknown>;
  /** Whether an error from `agent` is a refusal to show the caller. */
  isRefusal(error: unknown): error is Error;
  /** What an outside principal's tools/list adds to a tool (annotations, `_meta`); absent: listed as Cadre lists it. */
  listing?(tool: { name: string; annotations?: { idempotentHint?: boolean } }): object;
  /** A call's arguments with the provider's names for Cadre's records read back to ids; null when unchanged. */
  callArguments?(tool: string, args: Record<string, unknown>): Record<string, unknown> | null;
}

/** What an in-process request carries in place of a credential. Never reachable from the network. */
export interface ExternalRpcCaller {
  userId: string;
  spaceId: string;
  scope: string;
}
export const EXTERNAL_RPC_ENV = "cadreExternal";

const limitSchema = { type: "integer", minimum: 1, maximum: 100 } as const;

/** `bot:<id>` or `group:<id>`, as a thread tool's result names its thread; null otherwise. */
export function parseThread(value: unknown): { botId: string } | { groupId: string } | null {
  if (typeof value !== "string") return null;
  const m = /^(bot|group):(.{1,200})$/.exec(value);
  if (!m) return null;
  return m[1] === "bot" ? { botId: m[2]! } : { groupId: m[2]! };
}

/** The space a call ran in and, for a thread tool, its thread. */
export function callEcho(input: Record<string, unknown>, spaceId: string) {
  const thread =
    typeof input.botId === "string"
      ? `bot:${input.botId}`
      : typeof input.groupId === "string"
        ? `group:${input.groupId}`
        : undefined;
  return { spaceId, ...(thread ? { thread } : {}) };
}
export const externalAgentTools = [
  {
    name: "cadre_agent_me",
    description: "Read this agent's Cadre profile: its bot, space and conversation.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "cadre_agent_messages",
    description: "Read the latest messages in this agent's own Cadre conversation.",
    inputSchema: {
      type: "object",
      properties: { limit: limitSchema },
      additionalProperties: false,
    },
  },
  {
    name: "cadre_agent_runs",
    description: "Read this agent's latest runs in Cadre and their states.",
    inputSchema: {
      type: "object",
      properties: { limit: limitSchema },
      additionalProperties: false,
    },
  },
] as const;

export function mountCodexMcp(
  app: Hono,
  service: ReturnType<typeof createCodexOAuth> | null,
  apiUrl: string,
  external: ExternalMcpAccess | null = null,
  failures: FailureLimiter | null = null,
) {
  const api = apiUrl.replace(/\/$/, "");
  const metadata = `${api}/.well-known/oauth-protected-resource/rpc/mcp`;
  app.get("/.well-known/oauth-protected-resource/rpc/mcp", (c) =>
    c.json({
      // RFC 9728 requires this to equal the protected resource the client reached.
      resource: `${api}/rpc/mcp`,
      authorization_servers: [`${api}/codex`],
      scopes_supported: ["cadre:read", "cadre:execute"],
      bearer_methods_supported: ["header"],
    }),
  );
  const failure = (id: unknown, code: number, message: string, status = 200) =>
    Response.json(
      { jsonrpc: "2.0", id, error: { code, message } },
      {
        status,
        headers: {
          "Cache-Control": "no-store",
          ...(status === 401
            ? { "WWW-Authenticate": `Bearer resource_metadata="${metadata}"` }
            : {}),
        },
      },
    );
  /**
   * A refused credential: 401, or 429 once its address has failed too often.
   * Only a presented credential counts; a client asking without one is
   * discovering how to sign in.
   */
  const refused = async (c: Context, message: string, status: number) => {
    const presented = Boolean(c.req.header("authorization"));
    const wait = status === 401 && presented ? await failures?.fail(c) : null;
    if (!wait) return failure(null, -32001, message, status);
    return Response.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: RATE_LIMITED_RPC_CODE,
          message: `Too many requests. Retry after ${wait} seconds.`,
          data: { error: RATE_LIMITED, retryAfter: wait },
        },
      },
      { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(wait) } },
    );
  };
  const result = (id: unknown, value: unknown) =>
    Response.json(
      { jsonrpc: "2.0", id, result: value },
      { headers: { "Cache-Control": "no-store" } },
    );
  app.post("/rpc/mcp", async (c) => {
    const authorization = c.req.header("authorization");
    const token = authorization?.match(/^Bearer (cdr_at_[A-Za-z0-9_-]+)$/i)?.[1];
    const jwt = authorization?.match(/^Bearer (\S+)$/i)?.[1];
    let caller:
      | { kind: "cadre"; token: string; scope: string }
      | { kind: "person"; principal: PersonPrincipal; scope: string }
      | { kind: "agent"; bot: ExternalAgentBotView };
    if (!token && external && jwt && looksLikeJwt(jwt)) {
      let principal: ExternalPrincipal;
      try {
        principal = await external.verify(jwt);
      } catch (error) {
        if (error instanceof ExternalTokenError) return refused(c, error.message, error.status);
        throw error;
      }
      if (principal.kind === "agent") {
        try {
          caller = { kind: "agent", bot: await external.agent(principal, jwt) };
        } catch (error) {
          if (external.isRefusal(error)) return failure(null, -32001, error.message, 403);
          throw error;
        }
      } else {
        if (!(await external.person(principal)))
          return failure(null, -32001, "Sign in to Cadre with this organization first.", 403);
        caller = { kind: "person", principal, scope: externalAccessScope(principal.access) };
      }
    } else {
      const grant = token ? await service?.authenticate(token, "/rpc/me") : null;
      if (!grant || !token) return refused(c, "Sign in to Cadre.", 401);
      caller = { kind: "cadre", token, scope: grant.scope };
    }
    const raw = await readBoundedBody(c.req.raw, 65536);
    if (raw === null) return failure(null, -32600, "Request too large", 413);
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw);
    } catch {
      return failure(null, -32700, "Invalid JSON", 400);
    }
    const parsed = requestSchema.safeParse(decoded);
    if (!parsed.success) return failure(null, -32600, "Invalid request", 400);
    const body = parsed.data;
    const id = body.id ?? null;
    if (body.method.startsWith("notifications/")) return new Response(null, { status: 202 });
    if (body.method === "initialize" && caller.kind === "agent")
      return result(id, {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "cadre", version: "1.0.0" },
        instructions:
          "You are signed in to Cadre as your own bot. You can read your profile, your conversation and your runs.",
      });
    if (body.method === "initialize")
      return result(id, {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "cadre", version: "1.0.0" },
        instructions:
          "Discover spaces first. Select an accessible space for each operation. Task acceptance is not task completion; preserve clientNonce when recovering an uncertain send.",
      });
    if (body.method === "ping") return result(id, {});
    if (caller.kind === "agent") return agentCall(id, caller.bot, body);
    const scope = caller.scope;
    const available = codexMcpTools.filter((t) => allowsRoute(scope, `/rpc/${t.route}`));
    if (body.method === "tools/list")
      return result(id, {
        tools: available.map(({ route: _route, method: _method, ...tool }) =>
          caller.kind === "person" && external?.listing
            ? { ...tool, ...external.listing(tool) }
            : tool,
        ),
      });
    if (body.method !== "tools/call") return failure(id, -32601, "Method not found");
    const tool = available.find((t) => t.name === body.params?.name);
    if (!tool) return failure(id, -32602, "Tool unavailable under this grant");
    const given = body.params?.arguments ?? {};
    const args = (caller.kind === "person" && external?.callArguments?.(tool.name, given)) || given;
    if (
      !args ||
      typeof args !== "object" ||
      Array.isArray(args) ||
      Object.keys(args).some((k) => !Object.hasOwn(tool.inputSchema.properties, k))
    )
      return failure(id, -32602, "Invalid arguments");
    const { spaceId, thread, ...input } = args as Record<string, unknown>;
    if (spaceId !== undefined && (typeof spaceId !== "string" || !spaceId || spaceId.length > 200))
      return failure(id, -32602, "Invalid space");
    if (thread !== undefined) {
      const target = parseThread(thread);
      if (!target || input.botId !== undefined || input.groupId !== undefined)
        return failure(id, -32602, "Invalid arguments");
      Object.assign(input, target);
    }
    let env: Record<string, ExternalRpcCaller> | undefined;
    let resolvedSpaceId: string | undefined;
    if (caller.kind === "person") {
      const actor = await external!.person(caller.principal, spaceId || undefined);
      if (!actor) return failure(id, -32602, "Invalid space");
      resolvedSpaceId = actor.spaceId;
      env = {
        [EXTERNAL_RPC_ENV]: { userId: actor.userId, spaceId: actor.spaceId, scope: caller.scope },
      };
    }
    const response = await app.request(
      `${api}/rpc/${tool.route}`,
      {
        method: "POST",
        headers: {
          ...(caller.kind === "cadre" ? { Authorization: `Bearer ${caller.token}` } : {}),
          "Content-Type": "application/json",
          ...(spaceId && caller.kind === "cadre" ? { "x-cadre-space-id": spaceId } : {}),
        },
        body: JSON.stringify({ json: input }),
        signal: c.req.raw.signal,
      },
      env,
    );
    if (response.status === 401) return failure(id, -32001, "Sign in to Cadre.", 401);
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return result(id, {
        content: [
          { type: "text", text: `Cadre returned an unreadable response (${response.status}).` },
        ],
        isError: true,
      });
    }
    const value =
      payload && typeof payload === "object" && "json" in payload ? payload.json : payload;
    return result(id, {
      content: [{ type: "text", text: JSON.stringify(value) }],
      // Where a person's call acted, so the Admetos gateway can observe or
      // take it back in the same place (see admetos-tool-policy.ts).
      ...(response.ok && resolvedSpaceId
        ? { structuredContent: { value, call: callEcho(input, resolvedSpaceId) } }
        : {}),
      ...(!response.ok ? { isError: true } : {}),
    });
  });
  const text = (id: unknown, value: unknown) =>
    result(id, { content: [{ type: "text", text: JSON.stringify(value) }] });
  async function agentCall(
    id: unknown,
    bot: ExternalAgentBotView,
    body: { method: string; params?: { name?: string; arguments?: Record<string, unknown> } },
  ) {
    if (body.method === "tools/list")
      return result(id, {
        tools: externalAgentTools.map((tool) => ({ ...tool, ...external?.listing?.(tool) })),
      });
    if (body.method !== "tools/call") return failure(id, -32601, "Method not found");
    const tool = externalAgentTools.find((t) => t.name === body.params?.name);
    if (!tool) return failure(id, -32602, "Tool unavailable under this grant");
    const args = body.params?.arguments ?? {};
    if (Object.keys(args).some((k) => !Object.hasOwn(tool.inputSchema.properties, k)))
      return failure(id, -32602, "Invalid arguments");
    const limit = args.limit;
    if (
      limit !== undefined &&
      (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100)
    )
      return failure(id, -32602, "Invalid arguments");
    if (tool.name === "cadre_agent_me")
      return text(id, {
        botId: bot.botId,
        name: bot.name,
        spaceId: bot.spaceId,
        conversationId: bot.threadId,
      });
    if (tool.name === "cadre_agent_messages")
      return text(id, await external!.agentMessages(bot, (limit as number | undefined) ?? 30));
    return text(id, await external!.agentRuns(bot, (limit as number | undefined) ?? 20));
  }
  app.get("/rpc/mcp", () => new Response(null, { status: 405 }));
  app.delete("/rpc/mcp", () => new Response(null, { status: 204 }));
}
