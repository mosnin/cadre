import { describe, expect, it } from "vitest";
import {
  FACE_EXPRESSIONS,
  faceExpression,
  faceEyes,
  faceIsResting,
  restingColor,
} from "./agent-face.js";

describe("agent face geometry", () => {
  it("lays out the resting eyes where the web face draws them", () => {
    const [left, right] = faceEyes(FACE_EXPRESSIONS.neutral);
    expect(left).toMatchObject({ x: 28.5, y: 44, width: 11, height: 26, rx: 5.5, rotate: 0 });
    expect(right).toMatchObject({ x: 60.5, y: 44, width: 11, height: 26 });
  });

  it("keeps a squint centred on the eye line", () => {
    const [left] = faceEyes(FACE_EXPRESSIONS.focused);
    expect(left.cy).toBeCloseTo(57);
    expect(left.rx).toBeLessThanOrEqual(left.height / 2);
  });

  it("maps states to the web face's expressions", () => {
    expect(faceExpression("idle")).toBe(FACE_EXPRESSIONS.neutral);
    expect(faceExpression("working")).toBe(FACE_EXPRESSIONS.focused);
    expect(faceExpression("thinking")).toBe(FACE_EXPRESSIONS.doubtful);
    expect(faceExpression("paused")).toBe(FACE_EXPRESSIONS.content);
    expect(faceExpression("offline")).toBe(FACE_EXPRESSIONS.content);
    expect(faceExpression("error")).toBe(FACE_EXPRESSIONS.cross);
  });

  it("rests only paused and offline faces", () => {
    expect(faceIsResting("paused")).toBe(true);
    expect(faceIsResting("offline")).toBe(true);
    expect(faceIsResting("working")).toBe(false);
    expect(faceIsResting("idle")).toBe(false);
  });

  it("greys a resting colour toward its own luminance", () => {
    expect(restingColor("#808080")).toBe("#808080");
    const grey = restingColor("#ff0000", 1);
    expect(grey.slice(1, 3)).toBe(grey.slice(3, 5));
    expect(restingColor("#f00", 0)).toBe("#ff0000");
  });
});
