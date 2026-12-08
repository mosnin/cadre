import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dotViolations } from "./dot-policy";

const root = join(import.meta.dirname, "../../..");
const tracked = (...patterns: string[]) =>
  execFileSync("git", ["ls-files", "--", ...patterns], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter(Boolean);

// The loader kit's own animation frames and the guard's fixtures are not product UI.
const SKIP = [
  /dot-policy\.(?:ts|test\.ts)$/,
  /\.test\.[jt]sx?$/,
  /(?:^|\/)e2e\//,
  /\/orb\.tsx$/,
  /\/loader\.tsx$/,
  /\/forgeui\//,
];

describe("dot policy", () => {
  it("holds across the repository", () => {
    const problems = tracked("apps", "packages")
      .filter((path) => !SKIP.some((re) => re.test(path)) && !path.includes("node_modules"))
      .flatMap((path) => dotViolations(path, readFileSync(join(root, path), "utf8")));
    expect(problems).toEqual([]);
  });

  it("fails on a status dot, a ping and a small round style", () => {
    expect(
      dotViolations("apps/web/src/x.tsx", '<span className="size-2 rounded-full bg-success" />'),
    ).toHaveLength(1);
    expect(dotViolations("apps/web/src/x.tsx", '<span className="animate-ping" />')).toHaveLength(
      1,
    );
    expect(
      dotViolations(
        "apps/mobile/app/x.tsx",
        "dot: {\n  width: 8,\n  height: 8,\n  borderRadius: 4,\n}",
      ),
    ).toHaveLength(1);
    expect(
      dotViolations("apps/www/src/x.css", ".a { width: 6px; height: 6px; border-radius: 999px; }")
        .length,
    ).toBeGreaterThan(0);
  });

  it("allows an avatar and an explicitly allowed presence mark", () => {
    expect(dotViolations("apps/web/src/x.tsx", '<span className="size-8 rounded-full" />')).toEqual(
      [],
    );
    expect(
      dotViolations(
        "apps/web/src/x.tsx",
        '{/* dot-policy: allow(human presence) */}\n<span className="size-2 rounded-full" />',
      ),
    ).toEqual([]);
  });
});
