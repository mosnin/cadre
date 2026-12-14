import {
  EnvironmentService,
  FakeEnvironmentSandbox,
  MemoryEnvironmentStore,
} from "@cadre/adapters";
import type { Actor } from "@cadre/contracts";
import { RPCHandler } from "@orpc/server/fetch";
import { describe, expect, it, vi } from "vitest";
import { createRouter, type RouterDeps } from "./router.js";

const actor: Actor = {
  spaceId: "space-test",
  userId: "user-test",
  email: "user@example.test",
  isDeploymentOwner: true,
};
const SPEC = {
  repository: { url: "https://github.com/acme/app", commit: "a".repeat(40) },
  image: { ref: "toolchain", digest: `sha256:${"b".repeat(64)}` },
  network: "egress",
};

function handler(environments: EnvironmentService | undefined) {
  const prisma = {
    bot: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; spaceId: string } }) =>
        where.id === "bot-test" && where.spaceId === actor.spaceId
          ? { id: "bot-test", name: "Test", computer: null, thread: null }
          : null,
      ),
    },
  };
  const deps = {
    prisma,
    environments,
    env: { defaultProvider: "fake", defaultModel: "fake-model" },
  } as unknown as RouterDeps;
  const rpc = new RPCHandler(createRouter(deps));
  return async (route: string, input: unknown) => {
    const { response } = await rpc.handle(
      new Request(`http://localhost/rpc/environments/${route}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: input }),
      }),
      { prefix: "/rpc", context: { actor } },
    );
    const body = (await response!.json()) as { json: unknown };
    return { status: response!.status, body: body.json as Record<string, unknown> };
  };
}

describe("/rpc/environments", () => {
  it("answers 501 when no provider is configured, and 404 for another agent's bot first", async () => {
    const call = handler(undefined);
    expect((await call("capabilities", { botId: "bot-test" })).status).toBe(501);
    expect((await call("capabilities", { botId: "bot-other" })).status).toBe(404);
  });

  it("creates, runs and reads an environment, with the service's statuses on refusal", async () => {
    const call = handler(
      new EnvironmentService({
        provider: new FakeEnvironmentSandbox(),
        store: new MemoryEnvironmentStore(),
      }),
    );
    const created = await call("create", { botId: "bot-test", spec: SPEC, idempotencyKey: "c" });
    expect(created.status).toBe(200);
    const id = (created.body.environment as { id: string }).id;
    const ran = await call("exec", {
      botId: "bot-test",
      environmentId: id,
      argv: ["echo", "hi"],
      timeoutMs: 5_000,
    });
    expect(ran.body.events).toEqual([
      { type: "stdout", data: "hi\n" },
      expect.objectContaining({ type: "exit", code: 0 }),
    ]);
    const refused = await call("create", {
      botId: "bot-test",
      spec: { ...SPEC, image: { ref: "x" } },
      idempotencyKey: "u",
    });
    expect(refused.status).toBe(400);
    expect(String((refused.body as { message?: string }).message)).toMatch(/digest/);
    expect(
      (await call("readFile", { botId: "bot-test", environmentId: "cenv_missing", path: "a" }))
        .status,
    ).toBe(404);
    expect(
      (
        await call("fork", {
          botId: "bot-test",
          snapshotId: "csnap_x",
          count: 1,
          idempotencyKey: "",
        })
      ).status,
    ).toBe(400);
  });
});
