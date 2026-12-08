import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deleteSupermemoryNamespace,
  MAX_MEMORY_CONTENT_CHARS,
  MAX_RECALLED_MEMORIES,
  MAX_SUPERMEMORY_RESPONSE_BYTES,
  probeSupermemory,
  saveSupermemoryMemory,
  saveSupermemoryMemoryToNamespaces,
  searchSupermemory,
  searchSupermemoryNamespaces,
} from "./supermemory-client.js";

const config = { baseUrl: "http://localhost:6767", apiKey: "sm_test_key" };

afterEach(() => vi.unstubAllGlobals());

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("searchSupermemory", () => {
  it("searches one namespace in the path and never sends a container tag", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        results: [
          {
            id: "mem-1",
            memory: "User prefers British English",
            similarity: 0.9,
            isLatest: true,
            system: { updatedAt: "2026-12-01T00:00:00.000Z" },
          },
        ],
        searchTime: 12,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchSupermemory("spelling preference", "cadre:bot-123", config);

    expect(result).toEqual({
      ok: true,
      results: [
        {
          memory: "User prefers British English",
          similarity: 0.9,
          updatedAt: "2026-12-01T00:00:00.000Z",
        },
      ],
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://localhost:6767/ns/cadre%3Abot-123/search");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer sm_test_key");
    expect(init.redirect).toBe("error");
    expect(JSON.parse(init.body)).toStrictEqual({
      query: "spelling preference",
      searchMode: "memories",
      limit: MAX_RECALLED_MEMORIES,
      threshold: 0.6,
      rewriteQuery: false,
    });
  });

  it("encodes a namespace so it cannot escape its path segment", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ results: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await searchSupermemory("q", "../namespaces?x=1/#", config);

    expect(fetchMock.mock.calls[0]![0]).toBe(
      "http://localhost:6767/ns/..%2Fnamespaces%3Fx%3D1%2F%23/search",
    );
  });

  it("skips superseded memory versions", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          results: [
            { memory: "Uses Postgres 15", similarity: 0.9, isLatest: false },
            { memory: "Uses Postgres 17", similarity: 0.8, isLatest: true },
          ],
        }),
      ),
    );

    const result = await searchSupermemory("database", "cadre:bot-123", config);

    expect(result).toEqual({
      ok: true,
      results: [{ memory: "Uses Postgres 17", similarity: 0.8 }],
    });
  });

  it.each([
    [401, "API key was rejected"],
    [403, "API key was rejected"],
    [402, "no remaining usage"],
    [404, "does not serve the namespace API"],
    [429, "rate limited"],
    [500, "server error"],
    [400, "refused"],
  ])("maps a %i response to an error without echoing the body", async (status, reason) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ error: "upstream secret detail" }, status)),
    );

    const result = await searchSupermemory("anything", "cadre:bot-123", config);

    expect(result.ok).toBe(false);
    const error = result.ok ? "" : result.error;
    expect(error).toContain(String(status));
    expect(error).toContain(reason);
    expect(error).not.toContain("upstream secret detail");
  });

  it("reports an unreachable server instead of throwing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED")));
    const result = await searchSupermemory("anything", "cadre:bot-123", config);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("unreachable") });
  });

  it("reports a timeout distinctly", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new DOMException("The operation timed out.", "TimeoutError")),
    );
    const result = await searchSupermemory("anything", "cadre:bot-123", config);
    expect(result).toEqual({ ok: false, error: "Supermemory did not answer within 15 seconds." });
  });

  it("bounds every request with a timeout and honours the caller's cancellation", async () => {
    const fetchMock = vi.fn().mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    const pending = searchSupermemory("anything", "cadre:bot-123", config, 5, controller.signal);
    const signal = fetchMock.mock.calls[0]![1].signal as AbortSignal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);
    controller.abort(new DOMException("stopped", "AbortError"));

    await expect(pending).resolves.toEqual({
      ok: false,
      error: "Supermemory request was cancelled.",
    });
  });

  it("treats document chunks as memory text when the search result has no memory field", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(jsonResponse({ results: [{ chunk: "Older decision: use Postgres." }] })),
    );

    const result = await searchSupermemory("database", "cadre:bot-123", config);

    expect(result).toEqual({
      ok: true,
      results: [{ memory: "Older decision: use Postgres.", similarity: 0 }],
    });
  });

  it("drops malformed search hits instead of injecting empty memories", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ results: [{}, { memory: "  " }, "nope", { memory: "kept" }] }),
        ),
    );

    const result = await searchSupermemory("anything", "cadre:bot-123", config);

    expect(result).toEqual({ ok: true, results: [{ memory: "kept", similarity: 0 }] });
  });

  it("bounds each recalled memory to the provider content limit", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(jsonResponse({ results: [{ memory: `kept${"x".repeat(20_000)}` }] })),
    );

    const result = await searchSupermemory("anything", "cadre:bot-123", config);

    expect(result.ok && result.results[0]?.memory).toHaveLength(MAX_MEMORY_CONTENT_CHARS);
  });

  it("rejects an oversized search response before buffering it", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        headers: new Headers({
          "content-length": String(MAX_SUPERMEMORY_RESPONSE_BYTES + 1),
        }),
        body: { cancel },
      }),
    );

    const result = await searchSupermemory("anything", "cadre:bot-123", config);

    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining("response is too large"),
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("caps a chunked search response without a content length", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(new Uint8Array(MAX_SUPERMEMORY_RESPONSE_BYTES + 1))),
    );

    const result = await searchSupermemory("anything", "cadre:bot-123", config);

    expect(result).toEqual({ ok: false, error: "Supermemory response is too large." });
  });
});

describe("searchSupermemoryNamespaces", () => {
  it("searches each namespace in its own request, then deduplicates and ranks", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ results: [{ memory: "shared", similarity: 0.7 }] }))
      .mockResolvedValueOnce(
        jsonResponse({
          results: [
            { memory: "private", similarity: 0.9 },
            { memory: "shared", similarity: 0.6 },
          ],
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      searchSupermemoryNamespaces("query", ["cadre:workspace:ws-1", "cadre:bot-1"], config),
    ).resolves.toEqual({
      ok: true,
      results: [
        { memory: "private", similarity: 0.9 },
        { memory: "shared", similarity: 0.7 },
      ],
    });
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "http://localhost:6767/ns/cadre%3Aworkspace%3Aws-1/search",
      "http://localhost:6767/ns/cadre%3Abot-1/search",
    ]);
  });

  it("fails only when every namespace fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 503 })));

    const result = await searchSupermemoryNamespaces("query", ["a", "b"], config);

    expect(result).toEqual({ ok: false, error: expect.stringContaining("503") });
  });
});

describe("saveSupermemoryMemory", () => {
  it("adds a document to the namespace and forms its memory right away", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: "doc-1", status: "queued" }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await saveSupermemoryMemory(
      "User prefers British English",
      "cadre:bot-123",
      config,
    );

    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://localhost:6767/ns/cadre%3Abot-123/document");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer sm_test_key");
    expect(init.redirect).toBe("error");
    expect(JSON.parse(init.body)).toStrictEqual({
      content: "User prefers British English",
      taskType: "memory",
      dreaming: "instant",
    });
  });

  it("caps oversized content at the API limit", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: "doc-1", status: "queued" }));
    vi.stubGlobal("fetch", fetchMock);

    await saveSupermemoryMemory(
      `prefix ${"x".repeat(MAX_MEMORY_CONTENT_CHARS)}`,
      "cadre:bot-123",
      config,
    );

    const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
    expect(body.content).toHaveLength(MAX_MEMORY_CONTENT_CHARS);
  });

  it("skips empty content without calling Supermemory", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await saveSupermemoryMemory("   ", "cadre:bot-123", config);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("empty") });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a rejected key instead of throwing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 401 })));
    const result = await saveSupermemoryMemory("fact", "cadre:bot-123", config);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("401") });
  });
});

describe("saveSupermemoryMemoryToNamespaces", () => {
  it("writes shared memories to both the Space and bot namespaces", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: "doc-1", status: "queued" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      saveSupermemoryMemoryToNamespaces("fact", ["cadre:workspace:ws-1", "cadre:bot-1"], config),
    ).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "http://localhost:6767/ns/cadre%3Aworkspace%3Aws-1/document",
      "http://localhost:6767/ns/cadre%3Abot-1/document",
    ]);
  });

  it("names each namespace that failed", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ id: "doc-1", status: "queued" }))
        .mockResolvedValueOnce(new Response("", { status: 429 })),
    );

    const result = await saveSupermemoryMemoryToNamespaces("fact", ["a", "b"], config);

    expect(result).toEqual({ ok: false, error: expect.stringMatching(/^b: .*429/) });
  });
});

describe("deleteSupermemoryNamespace", () => {
  it("permanently deletes the namespace without moving it", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        status: "deleted",
        namespace: "cadre:bot-123",
        deletedDocumentsCount: 1,
        deletedMemoriesCount: 2,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await deleteSupermemoryNamespace("cadre:bot-123", config);

    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://localhost:6767/ns/cadre%3Abot-123");
    expect(url).not.toContain("moveTo");
    expect(init.method).toBe("DELETE");
    expect(init.body).toBeUndefined();
    expect(init.redirect).toBe("error");
  });

  it("treats a namespace that was never written as already deleted", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 404 })));
    await expect(deleteSupermemoryNamespace("cadre:bot-123", config)).resolves.toEqual({
      ok: true,
    });
  });

  it("reports other failures instead of throwing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 409 })));
    const result = await deleteSupermemoryNamespace("cadre:bot-123", config);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("409") });
  });
});

describe("probeSupermemory", () => {
  it("lists one namespace to check the key", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ namespaces: [], pagination: { page: 1 } }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await probeSupermemory(config);
    expect(result).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://localhost:6767/namespaces?limit=1");
    expect(init.headers.Authorization).toBe("Bearer sm_test_key");
    expect(init.redirect).toBe("error");
  });

  it("fails when the endpoint rejects the key", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 401 })));
    const result = await probeSupermemory(config);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("401") });
  });

  it("explains a server too old for the namespace API", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 404 })));
    const result = await probeSupermemory(config);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("v0.0.9") });
  });

  it("fails when nothing is listening", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED")));
    const result = await probeSupermemory(config);
    expect(result).toEqual({ ok: false, error: expect.stringContaining("unreachable") });
  });
});
