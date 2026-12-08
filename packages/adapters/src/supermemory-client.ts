import { readBodyCapped } from "./web-ssrf.js";

/*
 * Supermemory's namespace API. The legacy `/v3` and `/v4` routes and
 * `containerTag` shut down on 2026-12-31; every call here names exactly one
 * namespace in the path and never sends one in a body.
 *
 * Namespaces keep the values Cadre used as container tags, so stored memories
 * stay where they are and no data has to move. A local Supermemory server must
 * run v0.0.9 or later to serve these routes; older ones answer 404, which the
 * connection probe reports.
 */

const SUPERMEMORY_TIMEOUT_MS = 15_000;

/** Search responses contain at most five bounded memories plus small metadata. */
export const MAX_SUPERMEMORY_RESPONSE_BYTES = 1024 * 1024;

/** How many recalled memories a search asks for, and the most that are ever injected into a run. */
export const MAX_RECALLED_MEMORIES = 5;

/** Supermemory rejects memory content longer than this. */
export const MAX_MEMORY_CONTENT_CHARS = 10_000;

/** The legacy memory search's relevance floor; the namespace API defaults lower. */
const SEARCH_THRESHOLD = 0.6;

const RESPONSE_TOO_LARGE = "Supermemory response is too large.";

export interface SupermemoryResult {
  memory: string;
  similarity: number;
  updatedAt?: string;
}

export type SupermemorySearchResponse =
  | { ok: true; results: SupermemoryResult[] }
  | { ok: false; error: string };

export type SupermemorySaveResponse = { ok: true } | { ok: false; error: string };
export type SupermemoryProbeResponse = { ok: true } | { ok: false; error: string };

export interface SupermemoryConnectionConfig {
  baseUrl: string;
  apiKey: string;
}

function requestSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(SUPERMEMORY_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function boundedRecallLimit(limit: number): number {
  return Math.min(Math.max(1, Math.floor(limit)), MAX_RECALLED_MEMORIES);
}

function namespaceUrl(config: SupermemoryConnectionConfig, namespace: string, path = ""): string {
  return `${config.baseUrl}/ns/${encodeURIComponent(namespace)}${path}`;
}

function failedRequestError(error: unknown): string {
  if (error instanceof Error && error.name === "TimeoutError") {
    return `Supermemory did not answer within ${SUPERMEMORY_TIMEOUT_MS / 1000} seconds.`;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return "Supermemory request was cancelled.";
  }
  return `Supermemory is unreachable: ${error instanceof Error ? error.message : String(error)}`;
}

/** Names the status without echoing the upstream body, which may carry request data. */
function statusError(action: string, status: number): string {
  const reason =
    status === 401 || status === 403
      ? "the API key was rejected"
      : status === 402
        ? "the Supermemory plan has no remaining usage"
        : status === 404
          ? "this address does not serve the namespace API"
          : status === 429
            ? "rate limited"
            : status >= 500
              ? "Supermemory had a server error"
              : "the request was refused";
  return `Supermemory ${action} failed: ${status} (${reason})`;
}

function authHeaders(config: SupermemoryConnectionConfig): Record<string, string> {
  return { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" };
}

function parseSearchResults(data: unknown): SupermemoryResult[] {
  if (!data || typeof data !== "object") return [];
  const results = (data as { results?: unknown }).results;
  if (!Array.isArray(results)) return [];
  const parsed: SupermemoryResult[] = [];
  for (const item of results) {
    if (!item || typeof item !== "object") continue;
    const row = item as {
      memory?: unknown;
      chunk?: unknown;
      similarity?: unknown;
      isLatest?: unknown;
      system?: unknown;
    };
    // A superseded version of a memory is history, not something to act on.
    if (row.isLatest === false) continue;
    const text =
      typeof row.memory === "string" ? row.memory : typeof row.chunk === "string" ? row.chunk : "";
    const memory = text.trim().slice(0, MAX_MEMORY_CONTENT_CHARS);
    if (!memory) continue;
    const updatedAt =
      row.system && typeof row.system === "object"
        ? (row.system as { updatedAt?: unknown }).updatedAt
        : undefined;
    parsed.push({
      memory,
      similarity: typeof row.similarity === "number" ? row.similarity : 0,
      ...(typeof updatedAt === "string" ? { updatedAt } : {}),
    });
  }
  return parsed;
}

export async function searchSupermemory(
  query: string,
  namespace: string,
  config: SupermemoryConnectionConfig,
  limit = MAX_RECALLED_MEMORIES,
  signal?: AbortSignal,
): Promise<SupermemorySearchResponse> {
  try {
    const requestAbort = requestSignal(signal);
    const response = await fetch(namespaceUrl(config, namespace, "/search"), {
      method: "POST",
      headers: authHeaders(config),
      body: JSON.stringify({
        query,
        searchMode: "memories",
        limit: boundedRecallLimit(limit),
        threshold: SEARCH_THRESHOLD,
        rewriteQuery: false,
      }),
      redirect: "error",
      signal: requestAbort,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, error: statusError("search", response.status) };
    }
    return {
      ok: true,
      results: parseSearchResults(await readSupermemoryJson(response, requestAbort)),
    };
  } catch (error) {
    if (error instanceof Error && error.message === RESPONSE_TOO_LARGE) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: failedRequestError(error) };
  }
}

async function readSupermemoryJson(response: Response, signal?: AbortSignal): Promise<unknown> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_SUPERMEMORY_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(RESPONSE_TOO_LARGE);
  }
  let bytes: Uint8Array;
  try {
    bytes = await readBodyCapped(response, MAX_SUPERMEMORY_RESPONSE_BYTES, signal);
  } catch (error) {
    if (error instanceof Error && error.message === "Response is too large") {
      throw new Error(RESPONSE_TOO_LARGE);
    }
    throw error;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** Searches each namespace separately: one request never spans two namespaces. */
export async function searchSupermemoryNamespaces(
  query: string,
  namespaces: string[],
  config: SupermemoryConnectionConfig,
  limit = MAX_RECALLED_MEMORIES,
  signal?: AbortSignal,
): Promise<SupermemorySearchResponse> {
  const boundedLimit = boundedRecallLimit(limit);
  const responses = await Promise.all(
    namespaces.map((namespace) =>
      searchSupermemory(query, namespace, config, boundedLimit, signal),
    ),
  );
  const successful = responses.filter(
    (response): response is Extract<SupermemorySearchResponse, { ok: true }> => response.ok,
  );
  if (successful.length === 0) {
    return {
      ok: false,
      error: responses
        .filter(
          (response): response is Extract<SupermemorySearchResponse, { ok: false }> => !response.ok,
        )
        .map((response) => response.error)
        .join("; "),
    };
  }
  const byMemory = new Map<string, SupermemoryResult>();
  for (const result of successful.flatMap((response) => response.results)) {
    const existing = byMemory.get(result.memory);
    if (!existing || result.similarity > existing.similarity) byMemory.set(result.memory, result);
  }
  return {
    ok: true,
    results: [...byMemory.values()]
      .sort((left, right) => right.similarity - left.similarity)
      .slice(0, boundedLimit),
  };
}

/** Deletes a namespace and everything in it, e.g. after the conversation it summarizes is cleared. */
export async function deleteSupermemoryNamespace(
  namespace: string,
  config: SupermemoryConnectionConfig,
  signal?: AbortSignal,
): Promise<SupermemorySaveResponse> {
  try {
    // No `moveTo`: that would queue a move instead of deleting.
    const response = await fetch(namespaceUrl(config, namespace), {
      method: "DELETE",
      headers: { Authorization: `Bearer ${config.apiKey}` },
      redirect: "error",
      signal: requestSignal(signal),
    });
    await response.body?.cancel().catch(() => undefined);
    // A namespace that was never written has nothing left to delete.
    if (response.ok || response.status === 404) return { ok: true };
    return { ok: false, error: statusError("namespace delete", response.status) };
  } catch (error) {
    return { ok: false, error: failedRequestError(error) };
  }
}

export async function saveSupermemoryMemory(
  content: string,
  namespace: string,
  config: SupermemoryConnectionConfig,
  signal?: AbortSignal,
): Promise<SupermemorySaveResponse> {
  const memory = content.trim().slice(0, MAX_MEMORY_CONTENT_CHARS);
  if (!memory) {
    return { ok: false, error: "Supermemory save skipped: memory content is empty." };
  }
  try {
    const response = await fetch(namespaceUrl(config, namespace, "/document"), {
      method: "POST",
      headers: authHeaders(config),
      // The namespace API has no direct memory write. "instant" forms the memory
      // right away, as the legacy write did, instead of batching it for minutes.
      body: JSON.stringify({ content: memory, taskType: "memory", dreaming: "instant" }),
      redirect: "error",
      signal: requestSignal(signal),
    });
    await response.body?.cancel().catch(() => undefined);
    if (!response.ok) {
      return { ok: false, error: statusError("save", response.status) };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: failedRequestError(error) };
  }
}

export async function saveSupermemoryMemoryToNamespaces(
  content: string,
  namespaces: string[],
  config: SupermemoryConnectionConfig,
  signal?: AbortSignal,
): Promise<SupermemorySaveResponse> {
  const results = await Promise.all(
    namespaces.map(async (namespace) => ({
      namespace,
      result: await saveSupermemoryMemory(content, namespace, config, signal),
    })),
  );
  const failures = results.filter(
    (entry): entry is { namespace: string; result: { ok: false; error: string } } =>
      !entry.result.ok,
  );
  return failures.length === 0
    ? { ok: true }
    : {
        ok: false,
        error: failures.map(({ namespace, result }) => `${namespace}: ${result.error}`).join("; "),
      };
}

export async function probeSupermemory(
  config: SupermemoryConnectionConfig,
): Promise<SupermemoryProbeResponse> {
  try {
    const response = await fetch(`${config.baseUrl}/namespaces?limit=1`, {
      method: "GET",
      headers: authHeaders(config),
      redirect: "error",
      signal: AbortSignal.timeout(SUPERMEMORY_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 404) {
      return {
        ok: false,
        error:
          "Supermemory does not serve the namespace API at this address. Local servers need v0.0.9 or later.",
      };
    }
    if (!response.ok) {
      return { ok: false, error: statusError("connection check", response.status) };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: failedRequestError(error) };
  }
}
