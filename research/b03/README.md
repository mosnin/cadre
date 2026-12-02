# B03 text execution without an assigned computer

B03 continues from Cadre B02 `27eb5ef5de1eadf4f151576020e2f21d0942d709`, including feature `c33d91ad54f16be06c587bd74474b5bda02609a9`. Burst's executed runtime remains `9d154a7cfb6f434a7c110efdce7eee21e8469dcf`, protocol `burst.runtime/0.2`; its B02 report head is `218adbdc88a8ba5565852bc4243e99cf9d50ebc3`. Both repositories use `codex/b03-live-model-readiness`. B02 source, fixture protocol and native artifacts remain unchanged.

## Result and boundary

The normal creation flow still assigns a team or dedicated computer. There is no product control for creating an unassigned bot. The database explicitly permits `computerId = null` (including `onDelete: SetNull`). B03 uses a controlled mutation of synthetic test bots to reach that supported state, then drives the normal group UI, authenticated RPC, executor and standalone Burst HTTP runner. It does not claim the UI can create a computer-free bot.

On B02, an authorized text prompt in that state never reached Burst: an unconditional executor check threw `Bot has no computer`, while the observed run row remained running. B03 bypasses that requirement only when the runtime identifies as Burst **and** declares `tools: false`. It also removes tool callbacks from text requests and rejects computer checkpoints or takeover on that route. The shared executor still constructs an inert typed ComputerRef for legacy helper signatures; it is never provisioned or sent to a computer provider. This is a narrow correction, not complete extraction of Cadre's executor into Burst.

Computer-capable runtimes retain their computer requirement, fencing leases, takeover ownership and switching behavior. Production defaults and deployments are unchanged. No migration or user data was modified; tests use synthetic accounts and ephemeral Postgres.

## Client protocol and model selection scope

Both clients execute a pair to completion, then a second pair in which Alpha is cancelled after both emit output while Beta finishes. Each pair reloads while active, checks the same run IDs, and checks attributed output and one native running event per original run. The test then opens a second **distinct** group with the same bots, changes Alpha's model there, returns to the first group and executes with the new choice. Earlier completed responses retain the original model.

The selected provider/model currently lives on `Bot.modelProvider` and `Bot.modelId`, not group membership or a private execution session. Changing that scope is a separate product decision. B03 records the behavior and does not change it.

`evidence/fixture/` contains the final real web/Electron screenshots and native fixture traces. `evidence/baseline/` contains the B02 dependency counterexample. `evidence/initial/` preserves earlier traces: the first desktop scope check sampled the old group ID, so it does **not** prove the two-group requirement. The final test waits for the new composer and asserts distinct group IDs. See `failures.md` for subsequent renderer failure and correction.

All successful client turns here are explicit `fixture/alpha` or `fixture/beta` instruments, not authenticated models. The desktop is real Electron on Linux with Ozone headless, sandbox and context isolation enabled, using its normal main/preload and the local web entry. It is **unpackaged**, not a macOS or Windows distribution test.

## Reproduce

Use B02's documented standalone installation and opt-in configuration. Start Burst with `--fixtures` on a free loopback port. Set the same server-only test token for Burst and the Cadre harness; never use an account credential as a fixture token. Use the repository-pinned pnpm 9.15 through Corepack, including nested calls.

```sh
B03_DESKTOP=1 B03_HEADLESS_ELECTRON=1 \
BURST_RUNNER_URL=http://127.0.0.1:7320 \
BURST_RUNNER_TOKEN=deterministic-b03-server-token-only \
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium \
API_PORT=3114 WEB_PORT=5184 \
corepack pnpm exec tsx packages/testkit/src/cli/harness.ts \
  --e2e --runtime=burst --spec=burst-independence.spec.ts
```

The token above is deliberately synthetic. Desktop main/preload must already be built (`corepack pnpm --filter @cadre/desktop build`). Database setup and API lifecycle are handled by the harness. `B03_BASELINE=1` selects the dependency counterexample; run that mode against preserved B02 implementation source with the B03 test copied into the isolated checkout. It intentionally expects no Burst submission after the controlled null assignment and is not a passing expectation for the corrected executor.

## Live authentication and cancellation limits

Supported Codex CLI probes failed authentication before a completed answer. A separate sanitized diagnostic observed HTTP 401; it did not establish an expired or reused refresh token. Official `codex login --device-auth` timed out after 15 minutes without completion. The owner must run that command again on the runner, visit `https://auth.openai.com/codex/device` and enter the newly issued code. The expired code is not retained in artifacts. No credential file was read or copied, and no alternative heavyweight model or OpenRouter route was substituted. See the linked Burst report for final sign-in status and per-model counts.

Cadre cancellation and Burst terminal state are observed in the client fixture traces. Those fixtures run as local threads; they are not remote provider requests. A separate Burst experiment uses deterministic CLI doubles in real child processes and observes SIGTERM on the cancelled child, with the other exiting successfully. Neither result proves remote provider cancellation or billing cessation. Live provider tokens, accepted model identities and dollar costs are unavailable. Fixture model charges are zero by construction; infrastructure and engineering consumption were not metered.

The session cards poll every 1.5 seconds. Some overlap screenshots therefore show prior/queued card states while both attributed replies have started streaming. Native event timestamps establish overlap; the protocol also reloads while active and verifies the independent Stop control. Instantaneous card-state synchronization is not established.
