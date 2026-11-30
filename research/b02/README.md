# B02 concurrent model sessions

This opt-in feature uses the normal web and Electron group conversation UI. Cadre owns the project/group, members, history, selections and authorization. Burst owns immutable model runs, provider invocation, durable events, cancellation and accounting through `burst.runtime/0.2`.

## Use locally

Install and start the independent Burst 0.2 package (see `runtime/TEXT_SESSIONS.md` in Burst). On the **Cadre API and worker**, set:

```sh
AGENT_RUNTIME=burst
BURST_RUNNER_URL=http://127.0.0.1:7319
# Set BURST_RUNNER_TOKEN to the private token configured on that local runner.
```

No browser credential is required or exposed. For web, localhost means the API/worker machine, not the browser's machine. A remote or managed runner is not provisioned by B02. Defaults remain the existing Pi runtime unless explicitly opted in.

Create two bots, add them to a group in one workspace, and select a model for each in the group session controls. Address `@Alpha`, `@Beta`, or `@everyone` in the existing composer. Each reply carries provider/model identity; each active card has an independent Stop. Provider failures stay on the affected member. Reloading keeps durable run IDs and history. This reuses the existing group model: context is shared, and bot model overrides apply to that bot in other groups too. Runs pin selections at submission. A project here means the existing workspace/group, not a new project schema.

Only text is supported on the Burst route. It does not provision or exclusively lease a computer. Historical computer/tool execution and the default single-model route are preserved. No migration, deployment, billing, account or production-default changes are included. Existing Cadre credentials are not forwarded to Burst. Any future multi-tenant runner must add explicit entitlement isolation; the local operator grants model access here.

## Reproduce the client contract experiment

Requirements: Python 3.11+, Node supported by the repo, **pinned pnpm 9.15 via Corepack**, Docker (ephemeral Postgres), installed Playwright Chromium and Electron. Start Burst with `--fixtures`. Supply a test-only bearer token in the shell, matching both processes. Then:

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @cadre/db generate
corepack pnpm --filter @cadre/desktop build
B02_DESKTOP=1 corepack pnpm exec tsx packages/testkit/src/cli/harness.ts \
  --e2e --runtime=burst --spec=burst-sessions.spec.ts
```

Ensure nested `pnpm` resolves the same pinned version. In the Linux research host, system Chromium was selected with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium`, and Electron used `B02_HEADLESS_ELECTRON=1` (Ozone headless, renderer sandbox enabled). Screenshots are from real clients; model responses are deterministic fixtures. Electron launches its real main/preload with a fresh test profile and `CADRE_WEB_URL` pointing to the local Cadre web entry. This is not a packaged macOS/Windows installer test. Fake sandbox backend is present in the Cadre test composition, but the text route never calls it to obtain exclusive screen access.

The test creates synthetic accounts and two team-computer members through the existing setup RPC helper, creates their group through the visible product flow, selects models through the visible controls, and sends via the normal composer. It uses real HTTP RPC, an actual ephemeral database, the normal executor and the separate Burst process. It does not intercept network events or paint fabricated frontend responses.

## Evidence and limits

`evidence/` holds screenshots and native traces. Fixture labels are visible in the UI and every native event includes provider/model, run/session ID, sequence and UTC timestamp. `alpha` and `beta` are two deterministic test instruments, **not two live models**. The CLI reported a configured ChatGPT login, but both requested Codex models (`gpt-5.4`, `gpt-5.3-codex`) failed authentication refresh before answer output. Requested IDs are not evidence that the service accepted those models. No OpenRouter, Claude or other heavyweight provider was invoked.

The engineering host was Codex. CLI probe token usage/cost were unavailable. Fixtures incur no model charges; infrastructure and engineering costs are unmeasured. Runner restart does not replay unknown live outcomes. Suspension of provider computation, remote runner hosting, tool approval flows and interrupted partial-message reconciliation remain open.

See Burst's `docs/tracking/iterations/B02.md` for checkpoints, route audit, corrected failures, resource summaries and the linked Research Lab record.
