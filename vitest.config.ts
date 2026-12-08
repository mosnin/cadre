import { execFileSync } from "node:child_process";
import { defineConfig } from "vitest/config";

// The icon components are built, not committed (see scripts/sync-jiggicons.mjs).
execFileSync(process.execPath, ["../../scripts/sync-jiggicons.mjs"], {
  cwd: new URL("./packages/ui-web/", import.meta.url),
  stdio: "inherit",
});

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./packages/testkit/src/pin-test-env.ts"],
    include: [
      "packages/*/src/**/*.test.{ts,tsx}",
      "infra/sandboxes/supervisor/src/**/*.test.ts",
      "infra/updater/src/**/*.test.ts",
      "apps/desktop/src/**/*.test.ts",
      "apps/web/src/**/*.test.{ts,tsx}",
      "apps/mobile/lib/**/*.test.ts",
      "apps/api/src/**/*.test.ts",
      "apps/worker/src/**/*.test.ts",
      "apps/www/src/**/*.test.ts",
    ],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
