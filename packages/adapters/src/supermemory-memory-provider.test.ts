import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { AdapterContext } from "@cadre/adapter-kit";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SupermemoryMemoryProvider } from "./supermemory-memory-provider.js";

const API_KEY = "sm_test_key";

/**
 * An offline stand-in for Supermemory's namespace API: documents live per
 * namespace, search returns that namespace's documents, delete drops it.
 */
class FakeSupermemory {
  readonly namespaces = new Map<string, string[]>();
  readonly requests: { method: string; path: string; body: unknown }[] = [];
  private server: Server | undefined;
  baseUrl = "";

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        const url = new URL(req.url ?? "/", "http://fake");
        const body = raw ? JSON.parse(raw) : undefined;
        this.requests.push({ method: req.method ?? "", path: url.pathname, body });
        const send = (status: number, payload?: unknown) => {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(payload === undefined ? "" : JSON.stringify(payload));
        };
        if (req.headers.authorization !== `Bearer ${API_KEY}`) return send(401, { error: "no" });
        const match = /^\/ns\/([^/]+)(\/document|\/search)?$/.exec(url.pathname);
        if (!match) return send(404, { error: "not found" });
        const namespace = decodeURIComponent(match[1]!);
        const docs = this.namespaces.get(namespace);
        if (req.method === "POST" && match[2] === "/document") {
          this.namespaces.set(namespace, [...(docs ?? []), body.content]);
          return send(200, { id: `doc-${this.requests.length}`, status: "queued" });
        }
        if (req.method === "POST" && match[2] === "/search") {
          return send(200, {
            results: (docs ?? []).map((memory, index) => ({
              id: `${namespace}-${index}`,
              memory,
              similarity: 0.9,
              isLatest: true,
              system: { updatedAt: "2026-12-01T00:00:00.000Z" },
            })),
            searchTime: 1,
          });
        }
        if (req.method === "DELETE" && !match[2]) {
          if (!docs) return send(404, { error: "not found" });
          this.namespaces.delete(namespace);
          return send(200, {
            status: "deleted",
            namespace,
            deletedDocumentsCount: docs.length,
            deletedMemoriesCount: docs.length,
          });
        }
        return send(400, { error: "unsupported" });
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    this.baseUrl = `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  reset(): void {
    this.namespaces.clear();
    this.requests.length = 0;
  }
}

const fake = new FakeSupermemory();

beforeAll(() => fake.start());
afterAll(() => fake.stop());
beforeEach(() => fake.reset());
afterEach(() => vi.unstubAllGlobals());

function contextFor(spaceId: string, botId: string, userId = "user-1"): AdapterContext {
  return {
    operationId: "op-1",
    traceId: "trace-1",
    spaceId,
    userId,
    botId,
    signal: new AbortController().signal,
  };
}

function provider(apiKey = API_KEY) {
  return new SupermemoryMemoryProvider({ baseUrl: fake.baseUrl, apiKey });
}

async function recallText(
  spaceId: string,
  botId: string,
  scope: "shared" | "isolated",
  historyGeneration?: number,
): Promise<string[]> {
  const result = await provider().recall(
    {
      query: "anything",
      scope,
      botId,
      limit: 5,
      ...(historyGeneration === undefined ? {} : { historyGeneration }),
    },
    contextFor(spaceId, botId),
  );
  if (!result.ok) throw new Error(result.error);
  return result.value.map((item) => item.memory).sort();
}

async function save(
  spaceId: string,
  botId: string,
  scope: "shared" | "isolated",
  content: string,
  source: { kind: "durable" } | { kind: "history"; generation: number } = { kind: "durable" },
) {
  const result = await provider().save(
    { content, scope, botId, source },
    contextFor(spaceId, botId),
  );
  expect(result).toEqual({ ok: true, value: undefined });
}

describe("SupermemoryMemoryProvider", () => {
  it("searches the Space and bot namespaces and omits empty history", async () => {
    await recallText("space-1", "bot-1", "shared");

    expect(fake.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "POST /ns/cadre%3Aworkspace%3Aspace-1/search",
      "POST /ns/cadre%3Abot-1/search",
    ]);
    for (const request of fake.requests) {
      expect(request.body).not.toHaveProperty("containerTag");
      expect(request.body).not.toHaveProperty("containerTags");
    }
  });

  it("adds the current history generation only after compaction", async () => {
    await recallText("space-1", "bot-1", "isolated", 3);

    expect(fake.requests.map((request) => request.path)).toEqual([
      "/ns/cadre%3Abot-1/search",
      "/ns/cadre%3Abot-1%3Ahistory%3A3/search",
    ]);
  });

  it("mirrors shared durable saves so a later scope change retains bot memory", async () => {
    await save("space-1", "bot-1", "shared", "Use metric units.");

    expect(fake.requests.map((request) => request.path)).toEqual([
      "/ns/cadre%3Aworkspace%3Aspace-1/document",
      "/ns/cadre%3Abot-1/document",
    ]);
    expect(fake.requests[0]!.body).toStrictEqual({
      content: "Use metric units.",
      taskType: "memory",
      dreaming: "instant",
    });
  });

  it("never lets one Space read another Space's memory", async () => {
    await save("space-a", "bot-a", "shared", "Space A launches on Friday.");
    await save("space-b", "bot-b", "shared", "Space B uses Postgres.");

    expect(await recallText("space-a", "bot-a", "shared")).toEqual(["Space A launches on Friday."]);
    expect(await recallText("space-b", "bot-b", "shared")).toEqual(["Space B uses Postgres."]);
    // A new bot in Space B sees Space B's shared memory and nothing of Space A's.
    expect(await recallText("space-b", "bot-c", "shared")).toEqual(["Space B uses Postgres."]);
  });

  it("keeps a bot's isolated memory from other bots and from the Space", async () => {
    await save("space-1", "bot-1", "isolated", "Private to bot 1.");
    await save("space-1", "bot-2", "shared", "Everyone in the Space knows this.");

    expect(await recallText("space-1", "bot-1", "isolated")).toEqual(["Private to bot 1."]);
    expect(await recallText("space-1", "bot-2", "isolated")).toEqual([
      "Everyone in the Space knows this.",
    ]);
    expect(await recallText("space-1", "bot-3", "shared")).toEqual([
      "Everyone in the Space knows this.",
    ]);
    expect(await recallText("space-1", "bot-3", "isolated")).toEqual([]);
  });

  it("scopes by Space and bot, never by the person running the bot", async () => {
    await save("space-1", "bot-1", "isolated", "Bot 1 fact.");

    const result = await provider().recall(
      { query: "anything", scope: "isolated", botId: "bot-1", limit: 5 },
      contextFor("space-1", "bot-1", "another-person"),
    );

    expect(result).toEqual({
      ok: true,
      value: [{ memory: "Bot 1 fact.", score: 0.9, updatedAt: "2026-12-01T00:00:00.000Z" }],
    });
    expect(fake.requests.at(-1)!.path).toBe("/ns/cadre%3Abot-1/search");
  });

  it("purges only requested history generations and tolerates ones never written", async () => {
    await save("space-1", "bot-1", "isolated", "Gen 2 summary.", {
      kind: "history",
      generation: 2,
    });
    await save("space-1", "bot-1", "isolated", "Gen 4 summary.", {
      kind: "history",
      generation: 4,
    });
    fake.requests.length = 0;

    const result = await provider().purgeHistory(
      { botId: "bot-1", generations: [2, 3, 3] },
      contextFor("space-1", "bot-1"),
    );

    expect(result).toEqual({ ok: true, value: undefined });
    expect(fake.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      "DELETE /ns/cadre%3Abot-1%3Ahistory%3A2",
      "DELETE /ns/cadre%3Abot-1%3Ahistory%3A3",
    ]);
    expect([...fake.namespaces.keys()]).toEqual(["cadre:bot-1:history:4"]);
  });

  it("reports a rejected key from every call without throwing", async () => {
    const rejected = provider("sm_wrong_key");
    const context = contextFor("space-1", "bot-1");

    const recall = await rejected.recall(
      { query: "q", scope: "isolated", botId: "bot-1", limit: 5 },
      context,
    );
    const saved = await rejected.save(
      { content: "x", scope: "isolated", botId: "bot-1", source: { kind: "durable" } },
      context,
    );
    const purged = await rejected.purgeHistory({ botId: "bot-1", generations: [1] }, context);

    for (const result of [recall, saved, purged]) {
      expect(result).toEqual({ ok: false, error: expect.stringContaining("API key was rejected") });
    }
  });

  it("passes recall limits and cancellation through to the provider client", async () => {
    const controller = new AbortController();
    controller.abort(new Error("cancelled"));
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await provider().recall(
      { query: "project", scope: "isolated", botId: "bot-1", limit: 2 },
      { ...contextFor("space-1", "bot-1"), signal: controller.signal },
    );

    const init = fetchMock.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body)).limit).toBe(2);
    expect(init?.signal.aborted).toBe(true);
  });
});
