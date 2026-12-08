/**
 * <AgentOrb> for Expo / React Native: react-native-svg + Reanimated (v3 or v4).
 * Same palette, same seed, same states as the web orb (palette.ts is shared
 * verbatim), so an agent looks the same on the phone as in the browser.
 *
 *   <Pressable onPress={open}>
 *     {({ hovered, pressed }) => (
 *       <AgentOrb seed={orbSeed(agent)} size={40} state="working" blink={hovered || pressed} />
 *     )}
 *   </Pressable>
 *
 * Native has no hover on phones, so the blink is driven by `blink`: it blinks
 * once each time `blink` turns true (pointer hover on iPad and web, press on
 * phones, focus on TV). All motion runs on the UI thread. Reduced motion
 * (system setting, via Reanimated's useReducedMotion) holds everything still
 * and turns the blink into a brief fade of the eyes.
 *
 * Paused and offline are desaturated by computing the colours, because RN
 * has no reliable CSS filter on every platform.
 */

import { useEffect, useId, useMemo, useRef } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { orbHasEyes, orbIdentity, type OrbSize, type OrbState, type OrbSwatch } from "./palette";

export type AgentOrbNativeProps = {
  seed: string;
  size?: OrbSize;
  state?: OrbState;
  /** Only when the orb stands alone: becomes the accessibility label. */
  label?: string;
  /** Blinks once each time this turns true. */
  blink?: boolean;
  /** An occasional blink every 6 to 12 s while idle or working. Off by default. */
  idleBlink?: boolean;
  /**
   * Set false for orbs that are not on screen (FlatList onViewableItemsChanged),
   * so long lists do not keep animating rows nobody can see.
   */
  animate?: boolean;
  style?: StyleProp<ViewStyle>;
  /**
   * KIT CHANGE (Cadre): the agent's own colours. Cadre agents carry a colour
   * the person chose (docs/design.md, Avatars); the seed still sets the
   * phase, angle and blink. ORB_PALETTE is unchanged.
   */
  swatch?: Pick<OrbSwatch, "a" | "b" | "c">;
};

const IDLE_DRIFT_MS = 16_000;

/* ------------------------------------------------------------ colour */

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  return "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}

/** Mix toward the colour's own luminance: amount 0 keeps it, 1 is grey. */
function desaturate(hex: string, amount: number, lift = 0): string {
  const [r, g, b] = hexToRgb(hex);
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const mix = (v: number) => Math.min(255, v + (y - v) * amount + lift);
  return rgbToHex([mix(r), mix(g), mix(b)]);
}

/* ------------------------------------------------------------ component */

export function AgentOrb({
  seed,
  size = 32,
  state = "idle",
  label,
  blink = false,
  idleBlink = false,
  animate = true,
  style,
  swatch,
}: AgentOrbNativeProps) {
  const id = orbIdentity(seed);
  const reduced = useReducedMotion();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const eyes = orbHasEyes(size);
  const still = state === "paused" || state === "offline";
  const moving = animate && !reduced && !still;

  const own = swatch ?? id.swatch;
  const colours = useMemo(() => {
    const { a, b, c } = own;
    if (state === "paused") return { a: desaturate(a, 0.65), b: desaturate(b, 0.65), c: desaturate(c, 0.65) };
    if (state === "offline") return { a: desaturate(a, 1, 12), b: desaturate(b, 1, 12), c: desaturate(c, 1, 12) };
    return own;
  }, [own, state]);

  /* drift: two layers turning at different speeds and directions */
  const spin = useSharedValue(0); // 0..1, one idle cycle
  const breathe = useSharedValue(0);
  const halo = useSharedValue(0);
  const flow = useSharedValue(0);
  const lid = useSharedValue(1); // eye scaleY from blinks
  const fade = useSharedValue(1); // eye opacity for the reduced-motion blink

  useEffect(() => {
    if (!moving) {
      cancelAnimation(spin);
      cancelAnimation(breathe);
      cancelAnimation(halo);
      cancelAnimation(flow);
      breathe.value = withTiming(0, { duration: 300 });
      halo.value = withTiming(0, { duration: 300 });
      return;
    }
    const drift = IDLE_DRIFT_MS;
    spin.value = id.phase;
    spin.value = withRepeat(withTiming(id.phase + 1, { duration: drift, easing: Easing.linear }), -1, false);
    if (state === "working") {
      breathe.value = 0;
      breathe.value = withRepeat(
        withSequence(
          withTiming(1, { duration: 1080, easing: Easing.inOut(Easing.ease) }),
          withTiming(0, { duration: 1320, easing: Easing.inOut(Easing.ease) }),
        ),
        -1,
      );
      halo.value = withRepeat(
        withSequence(
          withTiming(1, { duration: 1080, easing: Easing.inOut(Easing.ease) }),
          withTiming(0, { duration: 1320, easing: Easing.inOut(Easing.ease) }),
        ),
        -1,
      );
      flow.value = 0;
      flow.value = withRepeat(withTiming(1, { duration: 4500, easing: Easing.linear }), -1, false);
    } else {
      halo.value = withTiming(0, { duration: 400 });
      cancelAnimation(flow);
      breathe.value = withRepeat(
        withTiming(1, { duration: 3000, easing: Easing.inOut(Easing.ease) }),
        -1,
        true,
      );
    }
    return () => {
      cancelAnimation(spin);
      cancelAnimation(breathe);
      cancelAnimation(halo);
      cancelAnimation(flow);
    };
  }, [moving, state, id.phase, spin, breathe, halo, flow]);

  /* one blink: close fast, hold, open a little slower (~160 ms) */
  const blinkOnce = () => {
    if (reduced) {
      fade.value = withSequence(withTiming(0.15, { duration: 90 }), withTiming(1, { duration: 110 }));
      return;
    }
    lid.value = withSequence(
      withTiming(0.08, { duration: 60, easing: Easing.in(Easing.quad) }),
      withDelay(22, withTiming(1, { duration: 78, easing: Easing.out(Easing.quad) })),
    );
  };

  const wasBlink = useRef(blink);
  useEffect(() => {
    if (blink && !wasBlink.current && eyes) blinkOnce();
    wasBlink.current = blink;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blink]);

  useEffect(() => {
    if (!idleBlink || !eyes || still || !animate || reduced) return;
    const t = setInterval(blinkOnce, id.blinkEvery * 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idleBlink, eyes, still, animate, reduced, id.blinkEvery]);

  const base = id.angle;
  const swirl1 = useAnimatedStyle(() => ({ transform: [{ rotate: `${base + spin.value * 360}deg` }] }));
  const swirl2 = useAnimatedStyle(() => ({ transform: [{ rotate: `${base + 180 - spin.value * 225}deg` }] }));
  const flowStyle = useAnimatedStyle(() => ({
    opacity: state === "working" ? 0.55 : 0,
    transform: [{ rotate: `${base + flow.value * 360}deg` }],
  }));
  const bodyStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + breathe.value * (state === "working" ? 0.04 : 0.028) }],
  }));
  const haloStyle = useAnimatedStyle(() => ({
    opacity: halo.value * 0.6,
    transform: [{ scale: 0.85 + halo.value * 0.21 }],
  }));
  const eyeStyle = useAnimatedStyle(() => ({
    opacity: fade.value,
    transform: [{ scaleY: lid.value }],
  }));

  const s = size;
  const layer = s * 1.5;
  const eyeW = Math.max(2, s * 0.072);
  const eyeH = Math.max(4, s * 0.15);
  const eyesW = Math.max(8, s * 0.28);
  const lidOpen = still ? 0.48 : 1; // half closed: only the lower part of each eye shows

  return (
    <View
      style={[{ width: s, height: s }, style]}
      accessible={!!label}
      accessibilityRole={label ? "image" : undefined}
      accessibilityLabel={label}
      importantForAccessibility={label ? "yes" : "no-hide-descendants"}
      accessibilityElementsHidden={!label}
    >
      {/* working halo */}
      <Animated.View pointerEvents="none" style={[styles.halo, { margin: -s * 0.12, borderRadius: s }, haloStyle]}>
        <Svg width="100%" height="100%">
          <Defs>
            <RadialGradient id={`h${uid}`} cx="50%" cy="50%" r="50%">
              <Stop offset="0.55" stopColor={colours.a} stopOpacity={0.55} />
              <Stop offset="1" stopColor={colours.a} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect width="100%" height="100%" fill={`url(#h${uid})`} />
        </Svg>
      </Animated.View>

      <Animated.View style={[styles.body, { width: s, height: s, borderRadius: s / 2, opacity: state === "offline" ? 0.72 : 1 }, bodyStyle]}>
        <Svg width={s} height={s} style={StyleSheet.absoluteFill}>
          <Defs>
            <RadialGradient id={`b${uid}`} cx="50%" cy="45%" r="75%">
              <Stop offset="0" stopColor={colours.b} />
              <Stop offset="1" stopColor={colours.a} />
            </RadialGradient>
          </Defs>
          <Circle cx={s / 2} cy={s / 2} r={s / 2} fill={`url(#b${uid})`} />
        </Svg>

        <Animated.View style={[styles.layer, { width: layer, height: layer, left: -s * 0.25, top: -s * 0.25 }, swirl1]}>
          <Svg width={layer} height={layer}>
            <Defs>
              <RadialGradient id={`s1a${uid}`} cx="30%" cy="30%" r="36%">
                <Stop offset="0" stopColor={colours.c} />
                <Stop offset="1" stopColor={colours.c} stopOpacity={0} />
              </RadialGradient>
              <RadialGradient id={`s1b${uid}`} cx="72%" cy="70%" r="46%">
                <Stop offset="0" stopColor={colours.b} />
                <Stop offset="1" stopColor={colours.b} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect width={layer} height={layer} fill={`url(#s1b${uid})`} />
            <Rect width={layer} height={layer} fill={`url(#s1a${uid})`} />
          </Svg>
        </Animated.View>

        <Animated.View style={[styles.layer, { width: layer, height: layer, left: -s * 0.25, top: -s * 0.25 }, swirl2]}>
          <Svg width={layer} height={layer}>
            <Defs>
              <RadialGradient id={`s2a${uid}`} cx="70%" cy="28%" r="42%">
                <Stop offset="0" stopColor={colours.a} />
                <Stop offset="1" stopColor={colours.a} stopOpacity={0} />
              </RadialGradient>
              <RadialGradient id={`s2b${uid}`} cx="28%" cy="74%" r="40%">
                <Stop offset="0" stopColor={colours.c} stopOpacity={0.8} />
                <Stop offset="1" stopColor={colours.b} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect width={layer} height={layer} fill={`url(#s2a${uid})`} />
            <Rect width={layer} height={layer} fill={`url(#s2b${uid})`} />
          </Svg>
        </Animated.View>

        {/* working sheen (a linear band stands in for the web's conic sweep) */}
        <Animated.View style={[styles.layer, { width: s * 1.2, height: s * 1.2, left: -s * 0.1, top: -s * 0.1 }, flowStyle]}>
          <Svg width={s * 1.2} height={s * 1.2}>
            <Defs>
              <LinearGradient id={`f${uid}`} x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0.2" stopColor={colours.c} stopOpacity={0} />
                <Stop offset="0.42" stopColor={colours.c} stopOpacity={0.8} />
                <Stop offset="0.6" stopColor={colours.b} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#f${uid})`} />
          </Svg>
        </Animated.View>

        {/* the soft inner light and sphere shading */}
        <Svg width={s} height={s} style={StyleSheet.absoluteFill}>
          <Defs>
            <RadialGradient id={`l1${uid}`} cx="36%" cy="28%" r="34%">
              <Stop offset="0" stopColor="#ffffff" stopOpacity={0.62} />
              <Stop offset="1" stopColor="#ffffff" stopOpacity={0} />
            </RadialGradient>
            <RadialGradient id={`l2${uid}`} cx="50%" cy="118%" r="68%">
              <Stop offset="0.76" stopColor="#000000" stopOpacity={0} />
              <Stop offset="1" stopColor="#000000" stopOpacity={0.2} />
            </RadialGradient>
          </Defs>
          <Circle cx={s / 2} cy={s / 2} r={s / 2} fill={`url(#l1${uid})`} />
          <Circle cx={s / 2} cy={s / 2} r={s / 2} fill={`url(#l2${uid})`} />
        </Svg>
      </Animated.View>

      {eyes ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: (s - eyesW) / 2,
            top: s * 0.42 + eyeH * (1 - lidOpen),
            width: eyesW,
            height: eyeH * lidOpen,
            overflow: "hidden",
          }}
        >
          <Animated.View
            style={[
              { flexDirection: "row", justifyContent: "space-between", width: eyesW, height: eyeH, marginTop: -eyeH * (1 - lidOpen) },
              eyeStyle,
            ]}
          >
            <View style={[styles.eye, { width: eyeW, height: eyeH, borderRadius: eyeW }]} />
            <View style={[styles.eye, { width: eyeW, height: eyeH, borderRadius: eyeW }]} />
          </Animated.View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  halo: { ...StyleSheet.absoluteFill },
  body: { position: "absolute", left: 0, top: 0, overflow: "hidden" },
  layer: { position: "absolute" },
  eye: {
    backgroundColor: "rgba(255,255,255,0.97)",
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 1,
    shadowOffset: { width: 0, height: 0.5 },
  },
});

export { orbSeed, orbIdentity, ORB_PALETTE, ORB_SIZES } from "./palette";
export type { OrbSize, OrbState } from "./palette";
