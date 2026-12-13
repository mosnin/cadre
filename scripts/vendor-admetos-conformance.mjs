#!/usr/bin/env node
// Builds the vendored copy of the Admetos conformance kit
// (apps/api/src/test-support/admetos-conformance/index.js) from an Admetos
// checkout, or checks that the vendored copy is exactly what that checkout
// builds. Adapted from Operate's scripts/vendor-admetos-conformance.mjs.
//
//   node scripts/vendor-admetos-conformance.mjs <admetos-repo> <commit>          write
//   node scripts/vendor-admetos-conformance.mjs <admetos-repo> <commit> --check  compare
//
// The kit is platform/packages/conformance; it imports @admetos/contracts,
// @admetos/sdk and jose, which are bundled in (Cadre's API does not depend on
// jose). zod stays an import: the API already depends on it. The sources come
// from `git archive <commit>`, so uncommitted work in the checkout never leaks
// in, and the build uses the checkout's own esbuild and jose (their versions go
// in the header), so the output is byte for byte reproducible. The test
// (apps/api/src/admetos-tool-policy.test.ts) checks the header's content hash.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "apps/api/src/test-support/admetos-conformance/index.js");

const args = process.argv.slice(2);
const check = args.includes("--check");
const [repoArg, commitArg] = args.filter((a) => !a.startsWith("--"));
if (!repoArg || !commitArg) {
  console.error(
    "usage: node scripts/vendor-admetos-conformance.mjs <admetos-repo> <commit> [--check]",
  );
  process.exit(2);
}
const repo = resolve(repoArg);
const commit = execFileSync("git", ["-C", repo, "rev-parse", "--verify", `${commitArg}^{commit}`])
  .toString()
  .trim();
const esbuild = join(repo, "platform/node_modules/.bin/esbuild");
const modules = join(repo, "platform/packages/conformance/node_modules");
if (!existsSync(esbuild) || !existsSync(join(modules, "jose"))) {
  console.error("no esbuild or jose in the Admetos checkout: run pnpm install there first");
  process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), "admetos-conformance-"));
try {
  const tar = join(work, "src.tar");
  const pkgs = ["conformance", "contracts", "sdk"].map((p) => `platform/packages/${p}/src`);
  execFileSync("git", ["-C", repo, "archive", "--output", tar, commit, ...pkgs]);
  execFileSync("tar", ["-xf", tar, "-C", work]);
  const version = execFileSync(esbuild, ["--version"]).toString().trim();
  const jose = JSON.parse(readFileSync(join(modules, "jose/package.json"), "utf8")).version;
  const body = execFileSync(
    esbuild,
    [
      "platform/packages/conformance/src/index.ts",
      "--bundle",
      "--format=esm",
      "--platform=node",
      "--target=node22",
      "--external:zod",
      "--alias:@admetos/contracts=./platform/packages/contracts/src/index.ts",
      "--alias:@admetos/sdk/ratelimit=./platform/packages/sdk/src/ratelimit.ts",
      "--alias:@admetos/sdk=./platform/packages/sdk/src/index.ts",
      "--legal-comments=none",
      "--log-level=warning",
    ],
    { cwd: work, maxBuffer: 1 << 26, env: { ...process.env, NODE_PATH: modules } },
  ).toString("utf8");
  if (/[–—]/.test(body)) throw new Error("the build contains an en or em dash");
  const hash = createHash("sha256").update(body).digest("hex");
  const header = [
    "// Vendored from the Admetos repository (https://github.com/mosnin/Admetos), Apache-2.0:",
    "// platform/packages/conformance/src, with the parts of platform/packages/contracts/src and",
    `// platform/packages/sdk/src it uses, and jose ${jose} (MIT), bundled in.`,
    `// commit: ${commit}`,
    `// built with esbuild ${version} by scripts/vendor-admetos-conformance.mjs. Do not edit by hand.`,
    `// content-sha256: ${hash}`,
    "",
  ].join("\n");
  const text = header + body;
  if (check) {
    const current = existsSync(out) ? readFileSync(out, "utf8") : "";
    if (current !== text) {
      console.error(`${out} is not what ${commit} builds; run without --check to rebuild it`);
      process.exit(1);
    }
    console.log(`ok  vendored conformance kit matches ${commit}`);
  } else {
    writeFileSync(out, text);
    console.log(`wrote ${out} from ${commit}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
