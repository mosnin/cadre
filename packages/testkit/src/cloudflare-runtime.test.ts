import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dir = path.resolve(import.meta.dirname, "../../../infra/cloudflare/runtime");
const read = (name: string) => readFileSync(path.join(dir, name), "utf8");

describe("Cloudflare runtime", () => {
  it("builds Prisma, migrates before startup and limits idle compute", () => {
    expect(read("Dockerfile")).toContain("@cadre/db generate");
    expect(read("start.mjs")).toContain('"@cadre/db", "migrate"');
    expect(read("entry.mjs")).toContain('sleepAfter = "3m"');
    expect(JSON.parse(read("wrangler.jsonc")).containers[0].max_instances).toBe(1);
  });
});
