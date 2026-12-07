import { describe, expect, it } from "vitest";
import {
  HONEY_CELL_POINTS,
  HONEY_CELL_TEXT,
  honeyCellMaskImage,
  honeyCellTextLength,
  honeyInitials,
} from "./honey-cell.js";

describe("honeyInitials", () => {
  it.each([
    ["Maya", "M"],
    ["maya chen", "MC"],
    ["  Ops   Desk  Three ", "OD"],
    ["", ""],
  ])("takes one initial from each of the first two words of %j", (name, initials) => {
    expect(honeyInitials(name)).toBe(initials);
  });

  it("keeps a character that spans more than one code unit whole", () => {
    expect(honeyInitials("🐝 Bee")).toBe("🐝B");
    expect(honeyInitials("👩🏽‍💻 Dev")).toBe("👩🏽‍💻D");
    expect(honeyInitials("Émile Zola")).toBe("ÉZ");
  });
});

describe("honey cell geometry", () => {
  it("stretches one initial and two initials to their own fixed widths", () => {
    expect(honeyCellTextLength("M")).toBe(4.6);
    expect(honeyCellTextLength("🐝")).toBe(4.6);
    expect(honeyCellTextLength("MC")).toBe(8.4);
  });

  it("centres the initials on the cell", () => {
    const points = HONEY_CELL_POINTS.split(" ").map((pair) => pair.split(",").map(Number));
    const xs = points.map(([x]) => x ?? 0);
    const ys = points.map(([, y]) => y ?? 0);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(HONEY_CELL_TEXT.x, 5);
    // Capitals are about 0.72em tall, so a baseline this far below the centre
    // puts their middle on the cell's middle.
    const middle = (Math.min(...ys) + Math.max(...ys)) / 2;
    expect(HONEY_CELL_TEXT.y - HONEY_CELL_TEXT.fontSize * 0.36).toBeCloseTo(middle, 0);
  });

  it("masks with the same outline it draws", () => {
    const mask = honeyCellMaskImage();
    expect(mask.startsWith('url("data:image/svg+xml,')).toBe(true);
    expect(decodeURIComponent(mask)).toContain(HONEY_CELL_POINTS);
  });
});
