import { readFileSync } from "node:fs";
import { FACE_EXPRESSIONS, FACE_SPIRAL } from "@cadre/core";
import { describe, expect, it } from "vitest";
import { EXPRESSIONS } from "./ai-orb-face.js";

// The Expo app paints the face from @cadre/core's copy of these shapes; if the
// web face changes one, the phone must change with it.
describe("agent face parity", () => {
  it("shares every expression with the native face", () => {
    expect(FACE_EXPRESSIONS).toEqual(EXPRESSIONS);
  });

  it("draws the same swirls for a broken face", () => {
    const web = readFileSync(new URL("./ai-orb-face.tsx", import.meta.url), "utf8");
    expect(web).toContain(`const SPIRAL = "${FACE_SPIRAL}";`);
  });
});
