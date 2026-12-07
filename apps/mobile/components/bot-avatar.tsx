import {
  ACTIVE_RUN_STATUSES,
  HONEY_CELL_POINTS,
  HONEY_CELL_STROKE_WIDTH,
  HONEY_CELL_TEXT,
  HONEY_CELL_VIEW_BOX,
  honeyCellTextLength,
  honeyInitials,
  PAUSED_BOT_STATUS,
} from "@cadre/core";
import { memo, useId } from "react";
import { Platform, View } from "react-native";
import Svg, {
  Defs,
  LinearGradient,
  Polygon,
  RadialGradient,
  Stop,
  Text as SvgText,
} from "react-native-svg";
import { useI18n } from "../lib/i18n";
import { useMobileTokens } from "../lib/native";
import { NativeSymbol } from "./native-symbol";

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

/**
 * An agent, drawn: the same honeycomb cell as the web, in Cadre's honey with
 * the agent's initials, from the same geometry. There is no shader here, so a
 * run in flight is the small dot in the corner, and a paused agent keeps its
 * cell and loses its colour.
 */
export const BotAvatar = memo(function BotAvatar({
  name,
  size = 54,
  status,
  muted = false,
}: {
  /** The agent's name; the cell carries its initials. */
  name: string;
  size?: number;
  status?: string;
  /** Accepted for parity with the web; the cell is drawn from the name. */
  identity?: string;
  muted?: boolean;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const id = useId().replace(/[^0-9a-zA-Z]/g, "");
  const isWorking = ACTIVE_RUN_STATUSES.some((activeStatus) => activeStatus === status);
  const honey = status !== PAUSED_BOT_STATUS;
  const initials = honeyInitials(name);
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox={HONEY_CELL_VIEW_BOX}>
        <Defs>
          <LinearGradient id={`${id}fill`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={honey ? tokens.honeyFrom : tokens.border} />
            <Stop offset="1" stopColor={honey ? tokens.honeyTo : tokens.input} />
          </LinearGradient>
          <RadialGradient id={`${id}sheen`} cx="0.35" cy="0.15" r="0.7">
            <Stop offset="0" stopColor={tokens.honeySheen} stopOpacity={0.45} />
            <Stop offset="1" stopColor={tokens.honeySheen} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Polygon
          points={HONEY_CELL_POINTS}
          fill={`url(#${id}fill)`}
          stroke={`url(#${id}fill)`}
          strokeWidth={HONEY_CELL_STROKE_WIDTH}
          strokeLinejoin="round"
        />
        {honey ? <Polygon points={HONEY_CELL_POINTS} fill={`url(#${id}sheen)`} /> : null}
        {initials ? (
          <SvgText
            x={HONEY_CELL_TEXT.x}
            y={HONEY_CELL_TEXT.y}
            textAnchor="middle"
            fill={honey ? tokens.honeyInk : tokens.mutedForeground}
            fontSize={HONEY_CELL_TEXT.fontSize}
            fontWeight="700"
            fontFamily={MONO}
            textLength={honeyCellTextLength(initials)}
            lengthAdjust="spacingAndGlyphs"
          >
            {initials}
          </SvgText>
        ) : null}
      </Svg>
      {isWorking ? (
        <View
          accessibilityLabel={t("Working")}
          style={{
            position: "absolute",
            right: muted ? undefined : 0,
            left: muted ? 0 : undefined,
            bottom: 0,
            width: Math.max(6, Math.round(size * 0.18)),
            height: Math.max(6, Math.round(size * 0.18)),
            borderRadius: size,
            borderWidth: 1.5,
            borderColor: tokens.background,
            backgroundColor: tokens.honeyTo,
          }}
        />
      ) : null}
      {muted ? (
        <View
          accessible
          accessibilityLabel={t("Notifications silenced")}
          style={{
            position: "absolute",
            right: -2,
            bottom: -2,
            width: Math.max(14, Math.round(size * 0.34)),
            height: Math.max(14, Math.round(size * 0.34)),
            borderRadius: size,
            borderWidth: 2,
            borderColor: "#000",
            backgroundColor: "#242428",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <NativeSymbol
            ios="bell.slash.fill"
            android="notifications-off"
            size={Math.max(8, Math.round(size * 0.17))}
            color="#ECECEE"
          />
        </View>
      ) : null}
    </View>
  );
});
