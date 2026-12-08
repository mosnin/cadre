import { describe, expect, it } from "vitest";
import {
  agentOrbState,
  DEFAULT_ORB_COLOR,
  nearestOrbSize,
  ORB_PRESETS,
  orbColors,
  orbGradientStops,
  orbPresetForSeed,
  orbSeed,
  orbStops,
  orbSwatch,
  parseHex,
} from "./orb-palette.js";

describe("orb palette", () => {
  it("reads both hex forms", () => {
    expect(parseHex("#ffffff")).toEqual([1, 1, 1]);
    expect(parseHex("#fff")).toEqual([1, 1, 1]);
    expect(parseHex("000000")).toEqual([0, 0, 0]);
  });

  it("falls back rather than handing the shader NaN", () => {
    expect(parseHex("not a colour")).toEqual(parseHex(DEFAULT_ORB_COLOR));
    expect(parseHex("")).toEqual(parseHex(DEFAULT_ORB_COLOR));
  });

  it("puts the pastel stop brighter than the colour and the shade darker", () => {
    const luma = ([r, g, b]: readonly [number, number, number]) =>
      0.2126 * r + 0.7152 * g + 0.0722 * b;
    const [mid, light, dark] = orbStops("#3380FF");
    expect(luma(light)).toBeGreaterThan(luma(mid));
    expect(luma(dark)).toBeLessThan(luma(mid));
  });

  it("stays inside the shader's 0..1 range at both ends", () => {
    for (const color of ["#ffffff", "#000000"]) {
      for (const stop of orbStops(color)) {
        for (const channel of stop) {
          expect(channel).toBeGreaterThanOrEqual(0);
          expect(channel).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("gives the same agent the same preset every time", () => {
    expect(orbPresetForSeed("alfred")).toEqual(orbPresetForSeed("alfred"));
    expect(ORB_PRESETS).toContainEqual(orbPresetForSeed("whoever"));
  });

  it("writes CSS the still orb and React Native can both take", () => {
    expect(orbGradientStops("#000000")).toEqual([
      "rgb(96, 96, 96)",
      "rgb(0, 0, 0)",
      "rgb(18, 18, 18)",
    ]);
  });

  it("hands the ElevenLabs Orb a dark/light pair from the agent's colour", () => {
    expect(orbColors("#3380FF")).toEqual(["#1c468c", "#7eadf9"]);
    expect(orbSeed("#3380FF")).toBe(orbSeed("#3380FF"));
    expect(orbSeed("#3380FF")).not.toBe(orbSeed("#26BF8C"));
  });

  it("keeps the shader pair in the hue and apart so the swirl is a gradient", () => {
    const luma = ([r, g, b]: readonly [number, number, number]) =>
      0.2126 * r + 0.7152 * g + 0.0722 * b;
    const [darkHex, lightHex] = orbColors("#26BF8C");
    const dark = parseHex(darkHex ?? "");
    const light = parseHex(lightHex ?? "");
    expect(luma(light) - luma(dark)).toBeGreaterThan(0.2);
    expect(luma(dark)).toBeGreaterThan(0.15);
    expect(luma(light)).toBeLessThan(0.9);
    expect(dark[1]).toBeGreaterThan(dark[0]);
    expect(light[1]).toBeGreaterThan(light[0]);
  });
});

describe("agent orb", () => {
  it("draws a chosen colour as hex stops, dominant, deep and light", () => {
    const swatch = orbSwatch("#3380FF");
    for (const stop of [swatch.a, swatch.b, swatch.c]) expect(stop).toMatch(/^#[0-9a-f]{6}$/);
    const luminance = (hex: string) =>
      [1, 3, 5].reduce((sum, at) => sum + Number.parseInt(hex.slice(at, at + 2), 16), 0);
    expect(luminance(swatch.b)).toBeLessThan(luminance(swatch.a));
    expect(luminance(swatch.c)).toBeGreaterThan(luminance(swatch.a));
  });

  it("takes its state from the bot's listed status", () => {
    expect(agentOrbState("running")).toBe("working");
    expect(agentOrbState("queued")).toBe("working");
    expect(agentOrbState("waiting_takeover")).toBe("working");
    expect(agentOrbState("waiting_input")).toBe("idle");
    expect(agentOrbState("paused")).toBe("paused");
    expect(agentOrbState("completed")).toBe("idle");
    expect(agentOrbState(undefined)).toBe("idle");
  });

  it("snaps a box to the nearest orb size", () => {
    expect(nearestOrbSize(16)).toBe(16);
    expect(nearestOrbSize(22)).toBe(20);
    expect(nearestOrbSize(28)).toBe(24);
    expect(nearestOrbSize(38)).toBe(40);
    expect(nearestOrbSize(120)).toBe(96);
  });
});
