#!/usr/bin/env node
// Builds the Jiggicons components this app uses from jiggicons.icons.json.
//
// Public repositories may not hold the paid Jiggicons drawings (they are licensed
// to the key holder), so the output folder is gitignored and rebuilt here:
//   - with JIGGICONS_LICENSE_KEY set (hosts, CI with the secret, a maintainer's
//     machine after `npx jiggicons login`), every icon is fetched with the CLI;
//   - without a key (a fork, a contributor, offline CI), free icons come from the
//     runtime package and paid ones become a neutral placeholder of the same size,
//     so the app still builds, types and tests the same way.
// Runs before dev, build, typecheck and test. Never prints the key.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const root = process.cwd();
const manifest = JSON.parse(readFileSync(join(root, "jiggicons.icons.json"), "utf8"));
const dir = resolve(root, manifest.dir ?? "src/components/jiggicons");
const runtime = manifest.runtime ?? "jiggicons-react";
const variants = manifest.variants ?? ["outline", "solid"];
const ids = [...new Set(manifest.icons)].sort();
const pascal = (id) => id.split("-").map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("");
const ext = manifest.typescript === false ? "js" : "tsx";

const require = createRequire(join(root, "package.json"));
const free = new Set();
try {
  const listed = require("jiggicons/icons.json");
  for (const icon of listed.icons ?? listed) free.add(icon.id);
} catch {
  // The runtime is not installed yet: every icon is treated as paid.
}

const storedKey = () => {
  const path = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "jiggicons", "config.json");
  try {
    return Boolean(JSON.parse(readFileSync(path, "utf8")).key);
  } catch {
    return false;
  }
};
const licensed = Boolean(process.env.JIGGICONS_LICENSE_KEY?.trim()) || storedKey();
const stamp = join(dir, ".jiggicons-stamp");
const wanted = JSON.stringify({ ids, variants, runtime, licensed });
if (existsSync(stamp) && readFileSync(stamp, "utf8") === wanted) process.exit(0);

rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

if (licensed) {
  const bin = join(dirname(require.resolve("jiggicons/package.json")), "bin", "jiggicons.js");
  execFileSync(
    process.execPath,
    [bin, "add", ...ids, "--dir", dir, "--variants", variants.join(","), "--overwrite", "--format", manifest.format ?? "react"],
    { stdio: ["ignore", "ignore", "inherit"], env: { NODE_USE_ENV_PROXY: "1", ...process.env } },
  );
} else if (runtime === "jiggicons-react-native") {
  // React Native takes icon data, not components: the CLI writes it with `--format ts`
  // (named like `chevronRight`), so the placeholders are data of the same names. The
  // helpers are upper case so no icon name (always camelCase) can collide with them.
  const camel = (id) => pascal(id).charAt(0).toLowerCase() + pascal(id).slice(1);
  const lines = [
    "// Placeholders: no Jiggicons licence key here. Free icons are real; paid ones are a neutral square.",
    "/* eslint-disable */",
    `import { FREE_ICONS } from "${runtime}";`,
    `import type { JiggiconData } from "jiggicons";`,
    "",
    "const PLACEHOLDER = '<rect x=\"4.75\" y=\"4.75\" width=\"14.5\" height=\"14.5\" rx=\"3.25\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" opacity=\"0.35\"/>';",
    "const PLACE = (id: string) =>",
    '  ({ v: 1, id, name: id, category: "Placeholder", svg: { outline: { markup: PLACEHOLDER, mass: [] } } }) as unknown as JiggiconData;',
    "const FREE = FREE_ICONS as unknown as Record<string, JiggiconData | undefined>;",
    "",
  ];
  for (const id of ids) {
    const name = camel(id);
    lines.push(`export const ${name}: JiggiconData = FREE["${id}"] ?? PLACE("${id}");`);
  }
  writeFileSync(join(dir, `index.${ext}`), lines.join("\n") + "\n");
} else {
  const lines = [
    "// Placeholders: no Jiggicons licence key here. Free icons are real; paid ones are a neutral square.",
    "/* eslint-disable */",
    `import * as Free from "${runtime}";`,
    `import { forwardRef } from "react";`,
    `import type { JiggiconComponent } from "${runtime}";`,
    "",
    "const Shape = forwardRef<SVGSVGElement, { size?: number | string; className?: string; title?: string }>(",
    "  function Placeholder({ size = 24, className, title }, ref) {",
    "    return (",
    '      <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden={title ? undefined : true} role={title ? "img" : undefined}>',
    "        {title ? <title>{title}</title> : null}",
    '        <rect x="4.75" y="4.75" width="14.5" height="14.5" rx="3.25" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.35" />',
    "      </svg>",
    "    );",
    "  },",
    ");",
    "const Placeholder = Shape as unknown as JiggiconComponent;",
    "",
  ];
  for (const id of ids) {
    const name = pascal(id);
    lines.push(free.has(id) ? `export const ${name} = (Free as unknown as Record<string, JiggiconComponent | undefined>).${name} ?? Placeholder;` : `export const ${name}: JiggiconComponent = Placeholder;`);
  }
  writeFileSync(join(dir, `index.${ext}`), lines.join("\n") + "\n");
}
writeFileSync(stamp, wanted);
console.log(`jiggicons: ${ids.length} icons (${licensed ? "licensed" : "placeholders for paid icons"})`);
