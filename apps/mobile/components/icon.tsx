import type { JiggiconData } from "jiggicons";
import { JiggIcon, type JiggIconHandle } from "jiggicons-react-native";
import { forwardRef } from "react";
import { useMobileTokens } from "../lib/native";

/**
 * A Jiggicon on a custom surface (thread, composer, avatars, cards). System
 * chrome keeps SF Symbols through NativeSymbol. The icon never takes the press
 * itself, so the control around it keeps its own; motion plays from a ref.
 */
export const Icon = forwardRef<
  JiggIconHandle,
  { icon: JiggiconData; size?: number; color?: string; solid?: boolean }
>(function Icon({ icon, size = 18, color, solid }, ref) {
  const tokens = useMobileTokens();
  return (
    <JiggIcon
      ref={ref}
      icon={icon}
      size={size}
      color={color ?? tokens.foreground}
      variant={solid ? "solid" : "outline"}
      trigger="none"
    />
  );
});
