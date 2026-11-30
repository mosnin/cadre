# Burst integration contract proof

Owner boundary: Cadre is the user-facing product; Burst is the standalone runtime. This explicit requirement supersedes the historical "Cadre is becoming Burst" direction, which is preserved in the parent branch. This proof changes no production composition root, deployment, model default, UI or user state.

Base: `478c9d4ee529fa444bb9c93197abfd2d6b2a2fa2` (`claude/cadre-becomes-burst`). Also inspected main `059a51460091e5f490d95258f365287eeecd869a` and PR81 `85f24a35f42ebef69d80bb33066cc9a4af397f32`.

The worker currently selects PiAgentRuntime or ScriptedAgentRuntime. `packages/adapter-kit/src/interfaces.ts` defines AgentRuntime; `types.ts` defines AgentRunRequest and AgentRuntimeEvent. Pi runs the model/tool loop; background handlers and subagents persist product Runs and child coordination. Device code tools delegate to Burst as a separate path. A future Burst adapter should replace the reusable execution loop, while Cadre keeps authentication, grants, billing, product events and ID mapping.

`burst-client.mjs` is an opt-in process client for `burst.runtime/0.1`, pinned to runtime 0.1.0. It projects actual child events and computed output to existing Cadre progress/checkpoint/usage/done shapes. It requires explicit platform authorization and sends an independent runtime grant. It is a restricted artifact integration, not a general AgentRuntime replacement: tools, model turns, approval negotiation and in-flight cancellation are not supplied. No duplicate execution engine is implemented here.

Install Burst's `runtime/` package from `mosnin/burst` at `cdba06df` (research package 0.1.0) in a fresh virtual environment. This commit pin supplements the protocol/package version; no floating release is selected in production. Then run:

```sh
BURST_RESEARCH_BINARY=/path/to/venv/bin/burst-runtime node --test research/b01/contract.test.mjs
```

The tests execute the installed process, require actual values `[[32,42,52]]`, observe durable pending/running/completed events, restart under the same execution identity without repeating work, and verify both platform and runtime denials. They require no Cadre database, account, cloud, model or frontend. The three tests passed during B01. Full Cadre typecheck, database lifecycle and UI integration were not run.

The installed runtime owns the execution state directory. Product identities do not cross this boundary. This proof uses fake opaque runtime identities; no account or credential content is sent. Do not use the local JSONL pipe as a remotely authenticated multi-tenant protocol.

Rollback: stop using this optional client and keep the incumbent worker. The full audit, native comparison, contract limitations and exact Burst checkpoints are tracked in Burst's `docs/tracking/INDEX.md`.
