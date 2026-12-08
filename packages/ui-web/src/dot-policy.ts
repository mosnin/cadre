// POLICY (no dots): the only acceptable dot shows whether a human is online, plus when they were last
// online. Everything else is a word, a count, the agent orb, or nothing. This module is the mechanical
// check (dot-policy.test.ts runs it over the repository). A line that is a genuine control mark (a radio's
// selected mark) or human presence says so with `dot-policy: allow(<reason>)` on the same or the previous line.

const SMALL = "(?:0\\.5|0\\.75|1|1\\.5|1\\.75|2|2\\.5|3)";
const TAILWIND_DOT = new RegExp(
  `(?<![\\w:\\]-])(?:size-${SMALL}|h-${SMALL} w-${SMALL})(?![\\w./])[^"'\`\\n]*\\brounded-full\\b|\\brounded-full\\b[^"'\`\\n]*(?<![\\w:\\]-])size-${SMALL}(?![\\w./])`,
);
const NAMED =
  /\b(?:unread|status|presence|live|recording|priority|severity|risk|bot|led|typing)-?dot\b|\b(?:unread|status|presence|live|recording|priority|severity|risk|bot|led|typing)Dot\b|\b(?:StatusDot|PresenceDot|UnreadDot|LiveDot|RecordingDot)\b|animate-ping|ping-?ring/i;
// A CSS rule or React Native style that draws a small round mark: 12px or less, fully rounded.
const BLOCK =
  /(?:width|height): ?(\d+)(?:px)?,?;?\s*(?:width|height): ?(\d+)(?:px)?,?;?\s*(?:[\w-]+: ?[^;,\n]+[;,]?\s*)?(?:border-?[rR]adius): ?(?:50%|(\d+))/g;
const CSS_ROUND =
  /(?:width|height): ?(?:[1-9]|1[0-2])px;[^}]*border-radius: ?(?:50%|999\d*px)|border-radius: ?(?:50%|999\d*px);[^}]*(?:width|height): ?(?:[1-9]|1[0-2])px/;

const allowed = (lines: string[], index: number) =>
  /dot-policy: allow\(/.test(lines[index] ?? "") ||
  /dot-policy: allow\(/.test(lines[index - 1] ?? "");

export function dotViolations(path: string, source: string): string[] {
  if (!/\.(?:[cm]?[jt]sx?|astro|css)$/.test(path)) return [];
  const lines = source.split("\n");
  const found: string[] = [];
  lines.forEach((line, i) => {
    if (allowed(lines, i)) return;
    if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return;
    if (
      TAILWIND_DOT.test(line) ||
      NAMED.test(line) ||
      (path.endsWith(".css") && CSS_ROUND.test(line))
    ) {
      found.push(
        `${path}:${i + 1}: a dot; use a word, a count or nothing (humans online are the one exception)`,
      );
    }
  });
  for (const m of source.matchAll(BLOCK)) {
    const w = Number(m[1]);
    const h = Number(m[2]);
    const radius = m[3] === undefined ? Number.POSITIVE_INFINITY : Number(m[3]);
    if (w <= 12 && h <= 12 && radius >= Math.min(w, h) / 2) {
      const line = source.slice(0, m.index).split("\n").length;
      if (!allowed(lines, line - 1) && !allowed(lines, line - 2)) {
        found.push(`${path}:${line}: a round mark of ${w}px; use a word, a count or nothing`);
      }
    }
  }
  return found;
}
