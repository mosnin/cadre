// Types for index.js, the vendored Admetos conformance kit (see the header of
// index.js for its source and commit), for the part of it Cadre runs: the
// manifest, policy and client tool rules (admetos-tool-policy.test.ts).
// Written by hand from the kit's src/index.ts, after Operate's copy; manifests
// are `unknown` here because the kit's zod contracts are bundled into index.js
// rather than exported.

export interface AppUnderTest {
  manifest: unknown;
  /** The app's MCP `tools/list` result (or its `tools` array), as its endpoint answers it. */
  mcpTools?: () => Promise<unknown>;
  /** Names of tools that spend money. Each must be declared external, with the billing area. */
  spendingTools?: string[];
  notApplicable?: Record<string, string>;
}

export interface CheckResult {
  id: string;
  ok: boolean;
  detail?: string;
  notApplicable?: string;
}

export declare const RULE_IDS: readonly string[];
export declare const POLICY_RULES: readonly string[];
export declare const CLIENT_TOOL_RULES: readonly string[];

export declare function runConformance(
  app: AppUnderTest,
  opts?: { issuer?: unknown },
): Promise<{ ok: boolean; results: CheckResult[] }>;

export declare function formatResults(results: readonly CheckResult[]): string;
