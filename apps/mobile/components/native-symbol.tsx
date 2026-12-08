import { SymbolView } from "expo-symbols";
import type { JiggiconData } from "jiggicons";
import type { ColorValue } from "react-native";
import { useMobileTokens } from "../lib/native";
import { Icon } from "./icon";

/** System chrome: an SF Symbol on iOS, the same concept as a Jiggicon elsewhere. */
export function NativeSymbol({
  ios,
  icon,
  solid,
  size = 18,
  color,
}: {
  ios: string;
  icon: JiggiconData;
  solid?: boolean;
  size?: number;
  color?: ColorValue;
}) {
  const tokens = useMobileTokens();
  const tint = color ?? tokens.foreground;
  return (
    <SymbolView
      name={ios as never}
      size={size}
      tintColor={tint}
      weight="medium"
      resizeMode="scaleAspectFit"
      // PlatformColor only exists on iOS, so off iOS the tint is a token string.
      fallback={<Icon icon={icon} size={size} color={String(tint)} solid={solid} />}
    />
  );
}
