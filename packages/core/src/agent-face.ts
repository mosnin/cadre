/**
 * The agent face's geometry, for surfaces that draw it without the web
 * component: the Expo app paints it with react-native-svg, no WebGL.
 *
 * The eye shapes and the state-to-expression map are the web face's
 * (`packages/ui-web/src/agent-orb/ai-orb-face.tsx`, `agent-face.tsx`), copied
 * value for value; `packages/ui-web/src/agent-orb/agent-face-parity.test.ts`
 * fails if the two drift. Colour comes from the shared orb palette and is
 * identity, never status: state changes only the expression, and a resting
 * agent (paused, offline) is greyed.
 */

/** The face is drawn in a 100 by 100 box; the body is the r=48 circle at its centre. */
export const FACE_VIEWBOX = 100;
export const FACE_BODY_RADIUS = 48;

const CENTER = FACE_VIEWBOX / 2;
const EYE_OFFSET = 16;
const EYE_Y = 44;
const EYE_WIDTH = 11;
const EYE_HEIGHT = 26;
const EYE_RADIUS = 5.5;

/** Eye ink: dark on every palette entry, in both themes (the web's oklch(24% 0.03 280)). */
export const FACE_FEATURE = "#1c1e2d";

/** Where the eyes' lids meet, as a fraction of the box: blinks scale around it. */
export const FACE_EYE_LINE = (EYE_Y + EYE_HEIGHT / 2) / FACE_VIEWBOX;

export interface EyeShape {
  /** Vertical offset in viewBox units. Negative sits the eye higher. */
  dy?: number;
  /** Multiplier on the resting height. */
  h: number;
  /** Degrees. Positive tilts the inner corner down. */
  rotate?: number;
  /** Multiplier on the resting width. */
  w: number;
}

export interface Expression {
  left: EyeShape;
  right: EyeShape;
}

const EYE = (h: number, w = 1, rotate = 0, dy = 0): EyeShape => ({ dy, h, rotate, w });

const symmetric = (h: number, w = 1, rotate = 0, dy = 0): Expression => ({
  left: EYE(h, w, rotate, dy),
  right: EYE(h, w, -rotate, dy),
});

export const FACE_EXPRESSIONS = {
  alert: symmetric(1.2, 1.05, 0, -1),
  content: symmetric(0.16, 1.25, 0, 2),
  cross: symmetric(0.85, 1, 18),
  deadpan: symmetric(0.14, 1.35),
  doubtful: { left: EYE(1, 1), right: EYE(0.45, 1.1, -14) },
  focused: symmetric(0.55, 1.05),
  neutral: symmetric(1),
  surprised: symmetric(0.5, 0.55, 0, -3),
  wink: { left: EYE(1, 1), right: EYE(0.12, 1.2, 0, 2) },
} satisfies Record<string, Expression>;

export type FaceExpressionName = keyof typeof FACE_EXPRESSIONS;

/** The face's states (the web's AIState) plus the presence words agents use. */
export type AgentFaceState =
  | "idle"
  | "listening"
  | "thinking"
  | "streaming"
  | "done"
  | "error"
  | "working"
  | "paused"
  | "offline";

const STATE_EXPRESSION: Record<AgentFaceState, FaceExpressionName> = {
  done: "content",
  error: "cross",
  idle: "neutral",
  listening: "alert",
  streaming: "focused",
  thinking: "doubtful",
  // The web face maps working to streaming, and rests paused and offline.
  working: "focused",
  paused: "content",
  offline: "content",
};

/**
 * A broken face swaps its eyes for two swirls (the web's dizzy eyes): this
 * path, drawn at each eye's centre, scaled 1.5, stroked 3 in FACE_FEATURE.
 */
export const FACE_SPIRAL = "M0 0C-0.6 -4 5 -5 6 -0.6C7 4.5 1 8 -4 6C-9 4.5 -9.5 -2 -6 -6";

/** The centres the swirls sit on, left then right. */
export const FACE_SPIRAL_CENTRES = [
  { x: CENTER - EYE_OFFSET, y: EYE_Y + EYE_HEIGHT / 2 },
  { x: CENTER + EYE_OFFSET, y: EYE_Y + EYE_HEIGHT / 2 },
] as const;

/** True for the states that rest the face: eyes closed, greyed, no motion. */
export function faceIsResting(state: AgentFaceState): boolean {
  return state === "paused" || state === "offline";
}

export function faceExpression(state: AgentFaceState): Expression {
  return FACE_EXPRESSIONS[STATE_EXPRESSION[state] ?? "neutral"];
}

/** One eye as a rounded rectangle in viewBox units, rotated about its centre. */
export interface EyeRect {
  x: number;
  y: number;
  width: number;
  height: number;
  rx: number;
  rotate: number;
  cx: number;
  cy: number;
}

/** The two eyes of an expression, left then right, exactly as the web face lays them out. */
export function faceEyes(expression: Expression): [EyeRect, EyeRect] {
  const eye = (side: -1 | 1): EyeRect => {
    const shape = side === -1 ? expression.left : expression.right;
    const width = EYE_WIDTH * shape.w;
    const height = Math.max(EYE_HEIGHT * shape.h, 0.5);
    const x = CENTER + side * EYE_OFFSET - width / 2;
    const y = EYE_Y + (EYE_HEIGHT - EYE_HEIGHT * shape.h) / 2 + (shape.dy ?? 0);
    return {
      x,
      y,
      width,
      height,
      rx: Math.min(EYE_RADIUS * shape.w, height / 2),
      rotate: shape.rotate ?? 0,
      cx: x + width / 2,
      cy: y + height / 2,
    };
  };
  return [eye(-1), eye(1)];
}

/**
 * Grey a colour the way the web face's `grayscale(0.85)` does, for resting
 * faces on platforms without CSS filters. Accepts #rgb or #rrggbb.
 */
export function restingColor(hex: string, amount = 0.85): string {
  const h = hex.replace("#", "");
  const n = Number.parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const;
  const y = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return `#${rgb
    .map((v) =>
      Math.round(v + (y - v) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** The web face's resting opacity. */
export const FACE_RESTING_OPACITY = 0.75;
