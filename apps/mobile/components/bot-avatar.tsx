import { agentOrbState, orbSwatch } from "@cadre/core";
import { memo, useMemo } from "react";
import { View } from "react-native";
import { useI18n } from "../lib/i18n";
import { AgentOrb, type OrbSize, orbSeed } from "./agent-orb/AgentOrb";
import { Icon } from "./icon";
import * as icons from "./jiggicons";

/**
 * An agent, drawn: the shared Admetos orb, in the colour the person chose
 * (an agent from Admetos wears its ecosystem colours instead), so it reads
 * the same here as on the web.
 */
export const BotAvatar = memo(function BotAvatar({
  color,
  size = 54,
  status,
  identity,
  admetosAgentId,
  muted = false,
}: {
  color: string;
  size?: number;
  status?: string;
  /** The agent's own id: it sets the orb's drift, angle and blink. */
  identity?: string;
  admetosAgentId?: string | null;
  muted?: boolean;
}) {
  const { t } = useI18n();
  const ecosystem = Boolean(admetosAgentId?.trim());
  const swatch = useMemo(() => (ecosystem ? undefined : orbSwatch(color)), [ecosystem, color]);
  return (
    <View style={{ width: size, height: size }}>
      <AgentOrb
        seed={orbSeed({ admetosAgentId, id: identity ?? color })}
        // The native orb scales to any box; its fixed sizes only matter on the web.
        size={size as OrbSize}
        state={agentOrbState(status)}
        swatch={swatch}
      />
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
          <Icon
            icon={icons.alertOff}
            size={Math.max(8, Math.round(size * 0.17))}
            color="#ECECEE"
            solid
          />
        </View>
      ) : null}
    </View>
  );
});
