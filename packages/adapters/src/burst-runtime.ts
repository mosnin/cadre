import { createHash } from "node:crypto";
import type {
  AdapterContext,
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
} from "@cadre/adapter-kit";
import { z } from "zod";

export const BURST_PROTOCOL = "burst.runtime/0.2";
const modelSchema = z.object({
  provider: z.string(),
  id: z.string(),
  label: z.string(),
  evidence: z.enum(["live", "fixture"]),
  readiness: z.string(),
});
const helloSchema = z.object({
  protocol: z.literal(BURST_PROTOCOL),
  version: z.literal("0.2.0"),
  runner: z.string(),
  models: z.array(modelSchema),
});
const eventSchema = z.object({
  protocol: z.literal(BURST_PROTOCOL),
  run_id: z.string(),
  session_id: z.string(),
  seq: z.number().int(),
  timestamp: z.string(),
  provider: z.string(),
  model: z.string(),
  type: z.string(),
  status: z.string().optional(),
  text: z.string().optional(),
  error: z.string().optional(),
  input_tokens: z.number().nullable().optional(),
  output_tokens: z.number().nullable().optional(),
});

/** Server-side integration only. Credentials and provider transport stay in Burst. */
export class BurstAgentRuntime implements AgentRuntime {
  private base: string;
  private token: string;
  constructor(env: NodeJS.ProcessEnv = process.env) {
    const url = new URL(env.BURST_RUNNER_URL ?? "http://127.0.0.1:7319");
    if (
      url.protocol !== "http:" ||
      url.hostname !== "127.0.0.1" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      throw new Error("Burst requires an explicitly configured loopback runner");
    this.base = url.origin;
    this.token = env.BURST_RUNNER_TOKEN ?? "";
    if (this.token.length < 24) throw new Error("Configure the server-side Burst runner token");
  }
  describe() {
    return {
      id: "burst",
      contractVersion: BURST_PROTOCOL,
      adapterVersion: "0.2.0",
      capabilities: { streaming: true, compaction: false, tools: false, scripted: false },
    };
  }
  private async request(path: string, body?: unknown) {
    const response = await fetch(this.base + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? `Burst runner returned ${response.status}`);
    }
    return response;
  }
  async hello() {
    return helloSchema.parse(await (await this.request("/v1/hello")).json());
  }
  async abort(runId: string) {
    await this.request(`/v1/runs/${encodeURIComponent(runId)}/cancel`, {
      protocol: BURST_PROTOCOL,
    });
  }
  async *run(
    request: AgentRunRequest,
    context?: Partial<AdapterContext>,
  ): AsyncIterable<AgentRuntimeEvent> {
    if (request.currentTurnImages?.length)
      throw new Error("This Burst runner supports text sessions only");
    const hello = await this.hello();
    if (
      !hello.models.some((m) => m.provider === request.model.provider && m.id === request.model.id)
    )
      throw new Error("Selected model is unavailable on this Burst runner; no fallback");
    const sessionId = createHash("sha256")
      .update(
        JSON.stringify([
          context?.spaceId,
          request.threadId,
          request.botId,
          request.model.provider,
          request.model.id,
        ]),
      )
      .digest("hex");
    const path = `/v1/runs/${encodeURIComponent(request.runId)}`;
    // Reattach first: worker recovery must not rebind a run or pay for a second turn.
    const existing = await this.request(path)
      .then((r) => r.json() as Promise<{ provider: string; model: string; session_id: string }>)
      .catch((error: Error) => {
        if (error.message === "Run or route not found") return null;
        throw error;
      });
    if (
      existing &&
      (existing.provider !== request.model.provider ||
        existing.model !== request.model.id ||
        existing.session_id !== sessionId)
    )
      throw new Error("Burst run identity mismatch");
    if (!existing)
      await this.request(path, {
        protocol: BURST_PROTOCOL,
        spec: {
          session_id: sessionId,
          provider: request.model.provider,
          model: request.model.id,
          messages: [
            {
              role: "system",
              content: "Text-only conversation. Tools are unavailable. " + request.instructions,
            },
            ...request.history.map(({ role, content }) => ({ role, content })),
            { role: "user", content: request.prompt },
          ],
          grant: { seconds: 120, output_chars: 65536, tools: [] },
        },
      });
    const abort = () => {
      void this.abort(request.runId).catch(() => undefined);
    };
    context?.signal?.addEventListener("abort", abort, { once: true });
    if (context?.signal?.aborted) abort();
    let cursor = 0;
    let failures = 0;
    try {
      while (true) {
        // A finite stream is re-opened at its durable sequence after disconnect.
        let response: Response;
        try {
          response = await fetch(`${this.base}${path}/events?after=${cursor}`, {
            headers: { Authorization: `Bearer ${this.token}` },
            signal: AbortSignal.timeout(20_000),
          });
          if (!response.ok || !response.body) throw new Error("Burst event stream unavailable");
        } catch (error) {
          if (++failures > 2) throw error;
          continue;
        }
        let buffer = "";
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        try {
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            buffer += decoder.decode(chunk.value, { stream: true });
            if (buffer.length > 1_000_000) throw new Error("Burst event exceeds size limit");
            while (buffer.includes("\n")) {
              const newline = buffer.indexOf("\n");
              const line = buffer.slice(0, newline);
              buffer = buffer.slice(newline + 1);
              const event = eventSchema.parse(JSON.parse(line));
              if (
                event.run_id !== request.runId ||
                event.session_id !== sessionId ||
                event.provider !== request.model.provider ||
                event.model !== request.model.id ||
                event.seq !== cursor + 1
              )
                throw new Error("Burst event identity or sequence mismatch");
              cursor = event.seq;
              failures = 0;
              if (event.type === "text") yield { type: "text", text: event.text ?? "" };
              if (
                event.type === "usage" &&
                event.input_tokens != null &&
                event.output_tokens != null
              )
                yield {
                  type: "usage",
                  inputTokens: event.input_tokens,
                  outputTokens: event.output_tokens,
                  provider: event.provider,
                  model: event.model,
                };
              if (event.status === "completed") {
                yield { type: "done" };
                return;
              }
              if (event.status === "cancelled") throw new Error("Burst run cancelled");
              if (event.status === "failed" || event.status === "interrupted")
                throw new Error(event.error ?? "Burst run failed");
            }
          }
        } finally {
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
      }
    } finally {
      context?.signal?.removeEventListener("abort", abort);
    }
  }
}

export async function burstRunnerStatus() {
  if (process.env.AGENT_RUNTIME !== "burst")
    return {
      available: false,
      runner: "Default Cadre runner",
      protocol: null,
      models: [],
      error: null,
    };
  try {
    const hello = await new BurstAgentRuntime().hello();
    return {
      available: true,
      runner: process.env.BURST_RUNNER_LABEL || "Local Burst runner",
      protocol: hello.protocol,
      models: hello.models,
      error: null,
    };
  } catch {
    return {
      available: false,
      runner: "Burst runner",
      protocol: BURST_PROTOCOL,
      models: [],
      error: "Burst runner unavailable. Check its server connection.",
    };
  }
}
