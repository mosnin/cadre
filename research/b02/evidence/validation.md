# B02 validation on committed source

Tested Burst `9d154a7cfb6f434a7c110efdce7eee21e8469dcf` and Cadre `c33d91ad54f16be06c587bd74474b5bda02609a9` on 2026-11-30 UTC. Evidence-only commits do not change this tested source.

| Check | Result |
|---|---|
| Real web and Electron client protocol | 2 passed, 52.6 seconds; web 26.8s, desktop 22.8s; no renderer page errors |
| Focused Cadre regression suite | 123 passed in eight files; 5.13s |
| Standalone Burst unittest discovery | 11 passed; 2.273s |
| API, web, worker, adapters, UI typechecks | All passed |
| Desktop main/preload build | Passed |
| Web production build on committed source | Passed, 15.89s; existing large-chunk warnings |
| Fresh installed Burst wheel CLI | Completed a fixture HTTP turn without Cadre |
| Two requested Codex live turns | Both failed authentication before output; zero completed live turns |

## Commands

Use repository-pinned pnpm 9.15 (Corepack), Node v24.22.3, Python 3.12.14. The research environment's nested pnpm was pinned with a task-local wrapper. System Chromium: 156.0.8078.79, Debian 13. Electron versions/isolation are in desktop-runtime.json. Docker Postgres is ephemeral; no production database is used.

Start Burst with the same test-only token and --fixtures, then run from Cadre:

```sh
B02_DESKTOP=1 B02_HEADLESS_ELECTRON=1 BURST_RUNNER_TOKEN=deterministic-b02-server-token-only BURST_RUNNER_URL=http://127.0.0.1:7319 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium API_PORT=3113 WEB_PORT=5183 corepack pnpm exec tsx packages/testkit/src/cli/harness.ts --e2e --runtime=burst --spec=burst-sessions.spec.ts

corepack pnpm exec vitest run packages/adapters/src/executor.test.ts packages/adapters/src/pi-runtime.test.ts packages/adapters/src/scripted-runtime.test.ts packages/adapters/src/burst-runtime.test.ts packages/core/src/group-mentions.test.ts apps/api/src/thread-target.test.ts apps/api/src/thread-message-pages.test.ts apps/api/src/router.test.ts

corepack pnpm --filter @cadre/db generate
corepack pnpm --filter @cadre/api check
corepack pnpm --filter @cadre/web check
corepack pnpm --filter @cadre/worker check
corepack pnpm --filter @cadre/adapters check
corepack pnpm --filter @cadre/ui-web check
corepack pnpm --filter @cadre/desktop build
corepack pnpm --filter @cadre/web build
```

Burst: `PYTHONPATH=runtime python3 -m unittest discover -s runtime/tests -v`. See Burst runtime/TEXT_SESSIONS.md for installation and serving commands. A fresh venv installed the wheel and ran burst-sessions; its HTTP trace and installed CLI help are retained in Burst's B02 experiment directory.

The token above is a deliberately synthetic public test value, never a real account credential. Fixtures alpha/beta/unavailable are explicitly labeled and incur no model charges. Runner totals in summary.json are sums of per-run observed wall time, not a throughput benchmark or end-to-end elapsed time. Provider token and dollar accounting remain null, rather than invented estimates.

Client tests assert distinct targeted prompts, actual native overlap, per-run cancellation, same run IDs after active and terminal reloads, one running event per original run, provider/model response attribution, and isolated failure under @everyone. They use shared group context. Cancelled partial output persists in Burst's journal; durable partial conversation bubbles and crash recovery of those bubbles remain unproved.

No full repository test sweep, packaged macOS/Windows app, live-model answer, tool approval flow, production tenant entitlement or deployment is claimed. The full native failure/correction history is in Burst docs/tracking/experiments/B02/failures.md. Final checks follow those corrections; this is an iterative implementation experiment, not a preregistered scored comparison.
