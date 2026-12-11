/**
 * <AgentFace> for Expo: an AI agent's face, painted with react-native-svg.
 *
 *   <AgentFace seed={orbSeed(agent)} swatch={orbSwatch(agent.color)} size={40} state="working" />
 *
 * The same face the web draws (packages/ui-web/src/agent-orb/agent-face.tsx):
 * the same palette and seed (`./palette`, shared from @cadre/core), the same
 * eyes and the same state-to-expression map (@cadre/core `agent-face`). The
 * web's large faces add a WebGL body; the phone never does, so every face here
 * is the painted body the web draws for small faces and long lists.
 *
 * Colour is identity, never status. State is the expression only; paused and
 * offline rest the eyes and grey the face. Large faces (64 and up) blink now
 * and then while awake, on the UI thread; reduced motion holds them still.
 */

import {
  type AgentFaceState,
  FACE_BODY_RADIUS,
  FACE_EYE_LINE,
  FACE_FEATURE,
  FACE_RESTING_OPACITY,
  FACE_SPIRAL,
  FACE_SPIRAL_CENTRES,
  FACE_VIEWBOX,
  faceExpression,
  faceEyes,
  faceIsResting,
  restingColor,
} from "@cadre/core";
import { memo, useEffect, useId, useMemo } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Defs, G, Path, RadialGradient, Rect, Stop } from "react-native-svg";
import { type OrbSwatch, orbIdentity } from "./palette";

/** Faces this wide or wider blink now and then while awake. */
export const BLINK_MIN_SIZE = 64;

export type AgentFaceProps = {
  /** `admetosAgentId` when present, else the local id. Use `orbSeed(agent)`. */
  seed: string;
  /** The agent's own colours (a person's choice); otherwise the seed's palette entry. */
  swatch?: Pick<OrbSwatch, "a" | "c">;
  /** Points. Any size: the face is drawn in a 100 by 100 box and scales. */
  size?: number;
  state?: AgentFaceState;
  /** The agent's name, only when the face stands alone. */
  label?: string;
  /**
   * Set false for faces that are not on screen (FlatList viewability), so a
   * long list does not keep timers running for rows nobody can see.
   */
  animate?: boolean;
  style?: StyleProp<ViewStyle>;
};

export const AgentFace = memo(function AgentFace({
  seed,
  swatch: own,
  size = 32,
  state = "idle",
  label,
  animate = true,
  style,
}: AgentFaceProps) {
  const identity = orbIdentity(seed);
  const reduced = useReducedMotion();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const resting = faceIsResting(state);
  const blinks = animate && !reduced && !resting && size >= BLINK_MIN_SIZE;

  const swatch = own ?? identity.swatch;
  const body = useMemo(
    () =>
      resting
        ? { a: restingColor(swatch.a), c: restingColor(swatch.c) }
        : { a: swatch.a, c: swatch.c },
    [resting, swatch.a, swatch.c],
  );
  const eyes = useMemo(() => faceEyes(faceExpression(state)), [state]);

  // Snap shut, ease back open: an even-timed blink reads as a machine.
  const lid = useSharedValue(1);
  useEffect(() => {
    if (!blinks) {
      cancelAnimation(lid);
      lid.value = 1;
      return;
    }
    const blinkOnce = () => {
      lid.value = withSequence(
        withTiming(0.08, { duration: 70, easing: Easing.in(Easing.quad) }),
        withDelay(20, withTiming(1, { duration: 160, easing: Easing.out(Easing.cubic) })),
      );
    };
    const timer = setInterval(blinkOnce, identity.blinkEvery * 1000);
    return () => {
      clearInterval(timer);
      cancelAnimation(lid);
    };
  }, [blinks, identity.blinkEvery, lid]);
  const lidStyle = useAnimatedStyle(() => ({ transform: [{ scaleY: lid.value }] }));

  const centre = FACE_VIEWBOX / 2;
  return (
    <View
      style={[{ width: size, height: size, opacity: resting ? FACE_RESTING_OPACITY : 1 }, style]}
      accessible={!!label}
      accessibilityRole={label ? "image" : undefined}
      accessibilityLabel={label}
      importantForAccessibility={label ? "yes" : "no-hide-descendants"}
      accessibilityElementsHidden={!label}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${FACE_VIEWBOX} ${FACE_VIEWBOX}`}>
        <Defs>
          {/* The web body's radial-gradient(circle at 34% 30%, edge, body 72%). */}
          <RadialGradient id={`b${uid}`} cx="34%" cy="30%" r="96%" fx="34%" fy="30%">
            <Stop offset="0" stopColor={body.c} />
            <Stop offset="0.72" stopColor={body.a} />
          </RadialGradient>
        </Defs>
        <Circle cx={centre} cy={centre} r={FACE_BODY_RADIUS} fill={`url(#b${uid})`} />
      </Svg>
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { transformOrigin: `50% ${FACE_EYE_LINE * 100}%` },
          lidStyle,
        ]}
      >
        <Svg width={size} height={size} viewBox={`0 0 ${FACE_VIEWBOX} ${FACE_VIEWBOX}`}>
          {state === "error"
            ? FACE_SPIRAL_CENTRES.map((c) => (
                <G key={c.x} transform={`translate(${c.x} ${c.y}) scale(1.5)`}>
                  <Path
                    d={FACE_SPIRAL}
                    fill="none"
                    stroke={FACE_FEATURE}
                    strokeLinecap="round"
                    strokeWidth={3}
                  />
                </G>
              ))
            : eyes.map((eye) => (
                <Rect
                  key={eye.x}
                  x={eye.x}
                  y={eye.y}
                  width={eye.width}
                  height={eye.height}
                  rx={eye.rx}
                  ry={eye.rx}
                  fill={FACE_FEATURE}
                  transform={eye.rotate ? `rotate(${eye.rotate} ${eye.cx} ${eye.cy})` : undefined}
                />
              ))}
        </Svg>
      </Animated.View>
    </View>
  );
});

export type { AgentFaceState } from "@cadre/core";
export { ORB_PALETTE, orbIdentity, orbSeed } from "./palette";
