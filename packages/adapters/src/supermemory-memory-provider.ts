import type {
  AdapterContext,
  DurableMemoryScope,
  SemanticMemoryProvider,
  SemanticMemoryRecallRequest,
  SemanticMemoryResponse,
  SemanticMemoryResult,
  SemanticMemorySaveRequest,
} from "@cadre/adapter-kit";
import {
  deleteSupermemoryNamespace,
  probeSupermemory,
  type SupermemoryConnectionConfig,
  saveSupermemoryMemoryToNamespaces,
  searchSupermemoryNamespaces,
} from "./supermemory-client.js";

export const SUPERMEMORY_PROVIDER_ID = "supermemory";
export const SUPERMEMORY_CLOUD_BASE_URL = "https://api.supermemory.ai";

function isLoopbackBaseUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

function requiredValue(values: Record<string, string>, key: string): string {
  const value = values[key]?.trim();
  if (!value) throw new Error(`${key} is required`);
  return value;
}

function parseSupermemoryConnection(
  settings: Record<string, string>,
  credentials: Record<string, string>,
): SupermemoryConnectionConfig & { mode: "cloud" | "local" } {
  if (settings.mode !== "cloud" && settings.mode !== "local") {
    throw new Error("mode must be cloud or local");
  }
  const mode = settings.mode;
  const apiKey = requiredValue(credentials, "apiKey");
  if (apiKey.length < 8) throw new Error("apiKey must contain at least 8 characters");
  const baseUrl =
    mode === "cloud" ? SUPERMEMORY_CLOUD_BASE_URL : requiredValue(settings, "baseUrl");
  if (mode === "local" && !isLoopbackBaseUrl(baseUrl)) {
    throw new Error("Local mode requires a loopback address (localhost, 127.0.0.1, or ::1).");
  }
  return { mode, baseUrl, apiKey };
}

export async function prepareSupermemoryConnection(
  settings: Record<string, string>,
  credentials: Record<string, string>,
): Promise<{ settings: Record<string, string>; credentials: Record<string, string> }> {
  const { mode, baseUrl, apiKey } = parseSupermemoryConnection(settings, credentials);
  const probe = await probeSupermemory({ baseUrl, apiKey });
  if (!probe.ok) throw new Error(probe.error);
  return { settings: { mode, baseUrl }, credentials: { apiKey } };
}

export function createSupermemoryProvider(
  settings: Record<string, string>,
  credentials: Record<string, string>,
): SemanticMemoryProvider {
  const { baseUrl, apiKey } = parseSupermemoryConnection(settings, credentials);
  return new SupermemoryMemoryProvider({ baseUrl, apiKey });
}

export function decodeLegacySupermemoryCredentials(
  plaintext: string,
): Record<string, string> | null {
  return plaintext.trim() ? { apiKey: plaintext } : null;
}

/*
 * Namespaces are the values Cadre used as Supermemory container tags, so
 * memories saved before the namespace API stay recallable without a move.
 * A Space's shared memory has its own namespace; a bot's private memory and
 * each compacted history generation have theirs. Bot IDs are globally unique
 * and belong to one Space, so no namespace is shared across Spaces even when
 * two Spaces connect the same Supermemory account.
 */
function durableNamespaces(scope: DurableMemoryScope, botId: string, spaceId: string): string[] {
  const isolated = `cadre:${botId}`;
  // This name predates the Space rename. Keep it stable so existing durable
  // memories remain recallable; the identifier is a Space ID.
  return scope === "shared" ? [`cadre:workspace:${spaceId}`, isolated] : [isolated];
}

function historyNamespace(botId: string, generation: number): string {
  return `cadre:${botId}:history:${generation}`;
}

function recallNamespaces(request: SemanticMemoryRecallRequest, spaceId: string): string[] {
  const namespaces = durableNamespaces(request.scope, request.botId, spaceId);
  return request.historyGeneration === undefined
    ? namespaces
    : [...namespaces, historyNamespace(request.botId, request.historyGeneration)];
}

export class SupermemoryMemoryProvider implements SemanticMemoryProvider {
  constructor(private readonly connection: SupermemoryConnectionConfig) {}

  describe() {
    return {
      id: SUPERMEMORY_PROVIDER_ID,
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: {
        recall: true,
        save: true,
        purgeHistory: true,
        sharedScope: true,
      } as const,
    };
  }

  async recall(
    request: SemanticMemoryRecallRequest,
    context: AdapterContext,
  ): Promise<SemanticMemoryResponse<SemanticMemoryResult[]>> {
    const result = await searchSupermemoryNamespaces(
      request.query,
      recallNamespaces(request, context.spaceId),
      this.connection,
      request.limit,
      context.signal,
    );
    return result.ok
      ? {
          ok: true,
          value: result.results.slice(0, request.limit).map((item) => ({
            memory: item.memory,
            score: item.similarity,
            ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
          })),
        }
      : result;
  }

  async save(
    request: SemanticMemorySaveRequest,
    context: AdapterContext,
  ): Promise<SemanticMemoryResponse> {
    const namespaces =
      request.source.kind === "history"
        ? [historyNamespace(request.botId, request.source.generation)]
        : durableNamespaces(request.scope, request.botId, context.spaceId);
    const result = await saveSupermemoryMemoryToNamespaces(
      request.content,
      namespaces,
      this.connection,
      context.signal,
    );
    return result.ok ? { ok: true, value: undefined } : result;
  }

  async purgeHistory(
    request: { botId: string; generations: number[] },
    context: AdapterContext,
  ): Promise<SemanticMemoryResponse> {
    const results = await Promise.all(
      [...new Set(request.generations)].map((generation) =>
        deleteSupermemoryNamespace(
          historyNamespace(request.botId, generation),
          this.connection,
          context.signal,
        ),
      ),
    );
    const errors = results.filter((result) => !result.ok).map((result) => result.error);
    return errors.length > 0
      ? { ok: false, error: errors.join("; ") }
      : { ok: true, value: undefined };
  }

  static async probe(connection: SupermemoryConnectionConfig) {
    return probeSupermemory(connection);
  }
}
