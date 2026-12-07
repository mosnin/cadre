/*
 * Adapted from Burst's honey project avatar (a fork of T3 Code, MIT License,
 * Copyright (c) 2026 T3 Tools Inc.), itself adapted from Arc's Avatar
 * (https://uiarc.dev/components/avatar), MIT License, Copyright (c) 2026
 * Elia Kuratli. Permission notice: https://opensource.org/license/mit
 */
import {
  HONEY_CELL_POINTS,
  HONEY_CELL_STROKE_WIDTH,
  HONEY_CELL_TEXT,
  HONEY_CELL_VIEW_BOX,
  honeyCellTextLength,
  honeyInitials,
} from "@cadre/core";
import { memo, type ReactNode, useId } from "react";
import { cn } from "./lib/utils.js";
import "./styles.css";

export interface HoneyCellProps {
  /** Who or what the cell stands for; its initials are drawn from it. */
  name: string;
  /** Drawn instead of the initials derived from `name`. */
  initials?: string;
  size?: number;
  /** `muted` is the same cell without its colour, for a paused agent or an overflow count. */
  tone?: "honey" | "muted";
  /** Drawn over the fill and under the initials, clipped to the cell. */
  children?: ReactNode;
  className?: string;
}

/**
 * A honeycomb cell: Cadre's identity colour in the shape of a hexagon, with
 * initials. Fixed geometry keeps the initials optically centred at any size.
 */
export const HoneyCell = memo(function HoneyCell({
  name,
  initials,
  size = 38,
  tone = "honey",
  children,
  className,
}: HoneyCellProps) {
  const id = useId();
  const fill = `${id}-fill`;
  const sheen = `${id}-sheen`;
  const text = initials ?? honeyInitials(name);
  const honey = tone === "honey";
  return (
    <span
      aria-hidden="true"
      data-honey-tone={tone}
      className={cn("cadre-honey relative isolate inline-block shrink-0 select-none", className)}
      style={{ width: size, height: size }}
    >
      <svg
        viewBox={HONEY_CELL_VIEW_BOX}
        className="absolute inset-0 size-full overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: honey ? "var(--honey-from)" : "var(--border)" }} />
            <stop offset="1" style={{ stopColor: honey ? "var(--honey-to)" : "var(--input)" }} />
          </linearGradient>
          <radialGradient id={sheen} cx="0.35" cy="0.15" r="0.7">
            <stop offset="0" style={{ stopColor: "var(--honey-sheen)" }} stopOpacity="0.45" />
            <stop offset="1" style={{ stopColor: "var(--honey-sheen)" }} stopOpacity="0" />
          </radialGradient>
        </defs>
        <polygon
          points={HONEY_CELL_POINTS}
          fill={`url(#${fill})`}
          stroke={`url(#${fill})`}
          strokeWidth={HONEY_CELL_STROKE_WIDTH}
          strokeLinejoin="round"
        />
        {honey ? <polygon points={HONEY_CELL_POINTS} fill={`url(#${sheen})`} /> : null}
      </svg>
      {children}
      {text ? (
        <svg
          viewBox={HONEY_CELL_VIEW_BOX}
          className="absolute inset-0 size-full overflow-visible"
          aria-hidden="true"
        >
          <text
            x={HONEY_CELL_TEXT.x}
            y={HONEY_CELL_TEXT.y}
            textAnchor="middle"
            className={cn("font-mono", honey ? "fill-honey-ink" : "fill-muted-foreground")}
            fontSize={HONEY_CELL_TEXT.fontSize}
            fontWeight="700"
            textLength={honeyCellTextLength(text)}
            lengthAdjust="spacingAndGlyphs"
            textRendering="geometricPrecision"
          >
            {text}
          </text>
        </svg>
      ) : null}
    </span>
  );
});
