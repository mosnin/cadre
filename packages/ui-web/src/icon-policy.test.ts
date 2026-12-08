import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { manifestViolations, sourceViolations } from "./icon-policy";

const root = join(import.meta.dirname, "../../..");
// The guard and its fixtures name the banned imports on purpose.
const GUARD_FILES = new Set([
  "packages/ui-web/src/icon-policy.ts",
  "packages/ui-web/src/icon-policy.test.ts",
]);
const tracked = (...patterns: string[]) =>
  execFileSync("git", ["ls-files", "--", ...patterns], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter(Boolean);

describe("icon policy", () => {
  it("holds across the repository", () => {
    const sources = tracked("apps", "packages").filter(
      (path) => /\.(?:[cm]?[jt]sx?|astro)$/.test(path) && !GUARD_FILES.has(path),
    );
    const problems = sources.flatMap((path) =>
      sourceViolations(path, readFileSync(join(root, path), "utf8")),
    );
    for (const path of tracked("*jiggicons.icons.json")) {
      problems.push(
        ...manifestViolations(path, JSON.parse(readFileSync(join(root, path), "utf8"))),
      );
    }
    expect(problems).toEqual([]);
  });

  it("fails on another icon library", () => {
    expect(
      sourceViolations("apps/web/src/x.tsx", 'import { Search } from "lucide-react";'),
    ).toEqual(["apps/web/src/x.tsx: imports lucide-react; use Jiggicons"]);
    expect(
      sourceViolations(
        "apps/mobile/app/x.tsx",
        'import Ionicons from "@react-native-vector-icons/ionicons";',
      ),
    ).toHaveLength(1);
    expect(
      sourceViolations("apps/www/src/x.tsx", 'import { SiSlack } from "react-icons/si";'),
    ).toHaveLength(1);
  });

  it("fails on a sparkle or lightning icon", () => {
    expect(
      sourceViolations(
        "apps/web/src/x.tsx",
        'import { Search, Sparkles } from "@cadre/ui-web/jiggicons";',
      ),
    ).toEqual(["apps/web/src/x.tsx: imports banned icon Sparkles"]);
    expect(
      sourceViolations("apps/mobile/app/x.tsx", 'import { zap } from "../components/jiggicons";'),
    ).toHaveLength(1);
    expect(manifestViolations("jiggicons.icons.json", { icons: ["search", "sparkle"] })).toEqual([
      "jiggicons.icons.json: lists banned icon sparkle",
    ]);
  });

  it("fails on a sparkle emoji in a string", () => {
    expect(sourceViolations("apps/web/src/x.tsx", 'const title = "New ✨";')).toEqual([
      "apps/web/src/x.tsx: uses a banned sparkle or lightning emoji",
    ]);
  });

  it("lets Jiggicons and the brand logo file through", () => {
    expect(
      sourceViolations("apps/web/src/x.tsx", 'import { Search } from "@cadre/ui-web/jiggicons";'),
    ).toEqual([]);
    expect(
      sourceViolations("apps/www/src/components/brand-logo.tsx", 'import x from "react-icons/si";'),
    ).toEqual([]);
  });
});
