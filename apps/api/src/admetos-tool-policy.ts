import { ADMETOS_READ_SCOPE, ADMETOS_WRITE_SCOPE } from "@cadre/auth";
import { codexMcpTools } from "@cadre/contracts";
import {
  ADMETOS_OBJECTS_APP_ID,
  type CadreObjectKind,
  isCadreObjectKind,
  OBJECT_URN_PATTERN,
} from "@cadre/db";
import { externalAgentTools } from "./codex-mcp-http.js";

// What each tool at /rpc/mcp does, for the Admetos policy plane (Admetos ADR
// 0025, 0026, 0031, 0032). Adapted from Operate's src/lib/admetos/tool-policy.ts.
// The manifest's `mcp.tools` is built from this table, and the gateway trusts
// only the manifest: a tool left out is treated as destructive and
// irreversible, so every agent call to it waits for approval. The table is
// keyed by the names of the tools the endpoint really registers
// (`codexMcpTools` for a person, `externalAgentTools` for an agent), so a new
// tool without a declaration does not typecheck, and admetos-tool-policy.test.ts
// compares the manifest with tools/list from the real route.

export type ToolEffect = "read" | "write" | "destructive" | "external";

/** Another tool of Cadre's, called with arguments pointed at the original call (`/arguments/...`, `/result/...`). */
export type ToolCallTemplate = { tool: McpToolName; arguments: Record<string, string> };

export type ToolDeclaration = {
  name: McpToolName;
  effect: ToolEffect;
  irreversible?: boolean;
  areas?: ("auth" | "billing" | "secrets")[];
  /** The argument that names the one record the call acts on. It takes the record's URN as well as its id. */
  target?: { argument: keyof typeof TARGET_KINDS };
  /** How a call is taken back: an inverse tool, `manual`, or `none`. */
  compensation?: "none" | "manual" | ToolCallTemplate;
  /** A read tool that shows the record's state after the call. */
  observe?: ToolCallTemplate;
};

export type McpToolName =
  | (typeof codexMcpTools)[number]["name"]
  | (typeof externalAgentTools)[number]["name"];

/** Which kind of record each declared `target` argument names. */
export const TARGET_KINDS = { botId: "bot" } as const satisfies Record<string, CadreObjectKind>;

const bot = { argument: "botId" } as const;
// A person's call answers with where it acted (`call` in its structured
// result): the space it resolved to, and for a thread tool the thread, as
// bot:<id> or group:<id>. Reading those back keeps whichever target the call
// used and the space it ran in, default or not.
const sameThread = { thread: "/result/call/thread", spaceId: "/result/call/spaceId" };
const sameComputer = { botId: "/arguments/botId", spaceId: "/result/call/spaceId" };

const POLICY = {
  cadre_me: { effect: "read" },
  cadre_list_spaces: { effect: "read" },
  cadre_list_agents: { effect: "read" },
  cadre_get_agent: { effect: "read", target: bot },
  cadre_list_groups: { effect: "read" },
  cadre_get_thread: { effect: "read", target: bot },
  cadre_read_messages: { effect: "read", target: bot },
  cadre_computer_status: { effect: "read", target: bot },
  cadre_list_runs: { effect: "read" },
  cadre_search: { effect: "read" },
  cadre_list_models: { effect: "read" },
  // Starts an agent's run: it spends provider credits and may act outside the
  // org. The instructions stay in the thread and what the run did stays done,
  // so there is nothing to take back; stopping the run is a separate call.
  cadre_send_task: {
    effect: "external",
    areas: ["billing"],
    target: bot,
    compensation: "none",
    observe: { tool: "cadre_get_thread", arguments: sameThread },
  },
  cadre_stop_task: {
    effect: "destructive",
    target: bot,
    compensation: "none",
    observe: { tool: "cadre_get_thread", arguments: sameThread },
  },
  // Allocates a paid machine; stopping it is the inverse.
  cadre_boot_computer: {
    effect: "external",
    areas: ["billing"],
    target: bot,
    compensation: { tool: "cadre_stop_computer", arguments: sameComputer },
    observe: { tool: "cadre_computer_status", arguments: sameComputer },
  },
  cadre_stop_computer: {
    effect: "destructive",
    target: bot,
    compensation: "none",
    observe: { tool: "cadre_computer_status", arguments: sameComputer },
  },
  cadre_agent_me: { effect: "read" },
  cadre_agent_messages: { effect: "read" },
  cadre_agent_runs: { effect: "read" },
} as const satisfies Record<McpToolName, Omit<ToolDeclaration, "name">>;

/** Every tool the endpoint serves, in the order it lists them: the manifest's `mcp.tools`. */
export const ADMETOS_TOOL_DECLARATIONS: ToolDeclaration[] = [
  ...codexMcpTools,
  ...externalAgentTools,
].map(({ name }) => ({ name, ...POLICY[name] }) as ToolDeclaration);

/** The tools whose calls spend money. Each is declared external, with the billing area. */
export const ADMETOS_SPENDING_TOOLS = ADMETOS_TOOL_DECLARATIONS.filter((d) =>
  d.areas?.includes("billing"),
).map((d) => d.name);

/** The gateway's assumption for a tool the manifest does not name. */
export function toolDeclaration(name: string): ToolDeclaration {
  return (
    ADMETOS_TOOL_DECLARATIONS.find((d) => d.name === name) ?? {
      name: name as McpToolName,
      effect: "destructive",
      irreversible: true,
    }
  );
}

/** Destructive and external effects always are; a write only when marked. */
export function isIrreversible(d: ToolDeclaration): boolean {
  return d.effect === "destructive" || d.effect === "external" || d.irreversible === true;
}

/** `_meta["com.admetos/scopes"]`: the gateway lists a tool only when the exchanged token carries every scope named. */
export const ADMETOS_SCOPES_META = "com.admetos/scopes";

export function admetosScopesFor(effect: ToolEffect): string[] {
  return effect === "read" ? [ADMETOS_READ_SCOPE] : [ADMETOS_WRITE_SCOPE];
}

/**
 * How a tool is listed to an Admetos principal: the annotations say what the
 * gateway was told (read only for a read, destructive where the effect cannot
 * be taken back in Cadre, open-world where it leaves the org), and `_meta`
 * names the scope a call needs. `idempotentHint` keeps the tool's own.
 */
export function admetosToolListing(name: string, idempotentHint?: boolean) {
  const d = toolDeclaration(name);
  return {
    annotations: {
      readOnlyHint: d.effect === "read",
      destructiveHint: isIrreversible(d),
      ...(idempotentHint === undefined ? {} : { idempotentHint }),
      openWorldHint: d.effect === "external",
    },
    _meta: { [ADMETOS_SCOPES_META]: admetosScopesFor(d.effect) },
  };
}

/**
 * A call's arguments with its target given as a URN read back to Cadre's id,
 * or null when there is nothing to change. Only a URN of Cadre's, of the kind
 * the argument names: anything else is left for the tool to refuse, exactly
 * as it would refuse a wrong id.
 */
export function targetArguments(
  tool: string,
  args: Record<string, unknown>,
): Record<string, unknown> | null {
  const argument = toolDeclaration(tool).target?.argument;
  const value = argument ? args[argument] : undefined;
  if (!argument || typeof value !== "string") return null;
  const m = OBJECT_URN_PATTERN.exec(value);
  if (!m || m[1] !== ADMETOS_OBJECTS_APP_ID || !isCadreObjectKind(m[2] ?? "")) return null;
  if (m[2] !== TARGET_KINDS[argument]) return null;
  return { ...args, [argument]: m[3] };
}
