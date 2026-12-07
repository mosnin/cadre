/*
 * The honeycomb cell that draws an agent, a group or a workspace. Geometry
 * adapted from Burst's honey project avatar (a fork of T3 Code, MIT License,
 * Copyright (c) 2026 T3 Tools Inc.), itself adapted from Arc's Avatar
 * (https://uiarc.dev/components/avatar), MIT License, Copyright (c) 2026
 * Elia Kuratli. Permission notice: https://opensource.org/license/mit
 *
 * Web and mobile render the same numbers, so a cell is the same shape and
 * its initials sit in the same place on every surface.
 */

export const HONEY_CELL_VIEW_BOX = "0 0 16 16";

/** A pointy-top hexagon; the round-joined stroke rounds its corners. */
export const HONEY_CELL_POINTS = "8,1.7 13.46,4.85 13.46,11.15 8,14.3 2.54,11.15 2.54,4.85";

export const HONEY_CELL_STROKE_WIDTH = 1.8;

/**
 * Where the initials sit. The baseline is set for cap height, not the box,
 * which is what centres capitals optically rather than numerically.
 */
export const HONEY_CELL_TEXT = { x: 8, y: 10.35, fontSize: 6.6 } as const;

/**
 * One letter and two letters are stretched to fixed widths, so a cell's
 * initials never crowd its edges and never look lost in it.
 */
export function honeyCellTextLength(text: string): number {
  return graphemesOf(text).length === 1 ? 4.6 : 8.4;
}

/** Up to two initials, one per word, whole characters only. */
export function honeyInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => graphemesOf(word)[0]?.toUpperCase() ?? "")
    .join("");
}

/**
 * The cell as a CSS mask, for clipping something that is not the cell's own
 * SVG (a live canvas, a cut-out) to exactly its outline.
 */
export function honeyCellMaskImage(): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='${HONEY_CELL_VIEW_BOX}'><polygon points='${HONEY_CELL_POINTS}' fill='black' stroke='black' stroke-width='${HONEY_CELL_STROKE_WIDTH}' stroke-linejoin='round'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

function graphemesOf(text: string): string[] {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Segmenter) {
    return Array.from(
      new Segmenter(undefined, { granularity: "grapheme" }).segment(text),
      (part) => part.segment,
    );
  }
  // Hermes has no Segmenter yet; code points at least keep an emoji whole.
  return Array.from(text);
}
