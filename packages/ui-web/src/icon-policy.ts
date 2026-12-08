// The icon rules, checked: Jiggicons are the only icon set, and sparkle and lightning
// glyphs are banned in every form. `icon-policy.test.ts` runs these over the repository.

const OTHER_ICON_LIBRARIES =
  /^(?:lucide-react|lucide|react-icons|@radix-ui\/react-icons|@expo\/vector-icons|@react-native-vector-icons|@tabler|@phosphor-icons|@heroicons|@hugeicons|@keyline-icons|@remixicon)(?:\/|$)/;
const JIGGICON_MODULES =
  /(?:^jiggicons(?:-react|-react-native)?$|\/jiggicons$|\/components\/jiggicons(?:\/|$))/;
const BANNED_NAME = /sparkle|magic|wand|lightning|zap|flash|thunder|bolt/i;
const BANNED_EMOJI = /✨|⚡|🪄|🌟|💫/u;

/** The one file allowed to draw third-party marks: brands no icon set draws. */
export const BRAND_LOGO_FILE = "apps/www/src/components/brand-logo.tsx";

const SPECIFIERS =
  /(?:import|export)\s+(?:type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["']|(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']/g;

/** Problems in one source file. `path` is relative to the repository root. */
export function sourceViolations(path: string, source: string): string[] {
  const problems: string[] = [];
  for (const match of source.matchAll(SPECIFIERS)) {
    const names = match[1] ?? "";
    const module = match[2] ?? match[3] ?? match[4] ?? "";
    if (OTHER_ICON_LIBRARIES.test(module) && path !== BRAND_LOGO_FILE) {
      problems.push(`${path}: imports ${module}; use Jiggicons`);
    }
    if (JIGGICON_MODULES.test(module)) {
      for (const name of names.match(/[A-Za-z_$][\w$]*/g) ?? []) {
        if (BANNED_NAME.test(name)) problems.push(`${path}: imports banned icon ${name}`);
      }
    }
  }
  if (BANNED_EMOJI.test(source)) problems.push(`${path}: uses a banned sparkle or lightning emoji`);
  return problems;
}

/** Problems in a `jiggicons.icons.json` manifest. */
export function manifestViolations(path: string, manifest: { icons?: unknown }): string[] {
  const ids = Array.isArray(manifest.icons) ? manifest.icons : [];
  return ids
    .filter((id): id is string => typeof id === "string" && BANNED_NAME.test(id))
    .map((id) => `${path}: lists banned icon ${id}`);
}
