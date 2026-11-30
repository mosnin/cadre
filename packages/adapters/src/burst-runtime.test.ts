import type { AgentRunRequest } from "@cadre/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BurstAgentRuntime, BURST_PROTOCOL } from "./burst-runtime.js";

const env = {
  BURST_RUNNER_URL: "http://127.0.0.1:7319",
  BURST_RUNNER_TOKEN: "fixture-server-token-not-a-secret",
};
const request = {
  runId: "run-a",
  threadId: "thread-a",
  botId: "bot-a",
  model: { provider: "fixture", id: "alpha" },
  instructions: "Text",
  history: [],
  prompt: "hello",
  tools: [],
} as AgentRunRequest;
const hello = {
  protocol: BURST_PROTOCOL,
  version: "0.2.0",
  runner: "test",
  models: [
    {
      provider: "fixture",
      id: "alpha",
      label: "Fixture",
      evidence: "fixture",
      readiness: "fixture",
    },
  ],
};
async function consume(runtime: BurstAgentRuntime) {
  const events = [];
  for await (const event of runtime.run(request, { spaceId: "space-a" })) events.push(event);
  return events;
}
afterEach(() => vi.unstubAllGlobals());
describe("Burst model boundary", () => {
  it("rejects remote endpoints and missing server credentials", () => {
    expect(
      () => new BurstAgentRuntime({ ...env, BURST_RUNNER_URL: "https://example.com" }),
    ).toThrow("loopback");
    expect(() => new BurstAgentRuntime({ ...env, BURST_RUNNER_TOKEN: "" })).toThrow("server-side");
  });
  it("fails closed on protocol mismatch and never dispatches", async () => {
    const fetcher = vi.fn(async () => Response.json({ ...hello, protocol: "burst.runtime/99" }));
    vi.stubGlobal("fetch", fetcher);
    await expect(consume(new BurstAgentRuntime(env))).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("reattaches an existing model turn without resubmission or duplicate output", async () => {
    let bound: any;
    let submissions = 0;
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/hello")) return Response.json(hello);
      if (init.method === "POST") {
        submissions++;
        bound = JSON.parse(init.body as string).spec;
        return Response.json({});
      }
      if (!url.includes("/events"))
        return bound
          ? Response.json(bound)
          : Response.json({ error: "Run or route not found" }, { status: 404 });
      return new Response(
        [
          { type: "text", text: "correct answer" },
          { type: "state", status: "completed" },
        ]
          .map((event, i) =>
            JSON.stringify({
              protocol: BURST_PROTOCOL,
              run_id: request.runId,
              session_id: bound.session_id,
              seq: i + 1,
              timestamp: "2026-11-30T00:00:00Z",
              provider: "fixture",
              model: "alpha",
              ...event,
            }),
          )
          .join("\n") + "\n",
      );
    });
    vi.stubGlobal("fetch", fetcher);
    const runtime = new BurstAgentRuntime(env);
    const output = [{ type: "text", text: "correct answer" }, { type: "done" }];
    expect(await consume(runtime)).toEqual(output);
    expect(await consume(runtime)).toEqual(output);
    expect(submissions).toBe(1);
    bound.model = "someone-else";
    await expect(consume(runtime)).rejects.toThrow("identity mismatch");
    expect(submissions).toBe(1);
  });
});
