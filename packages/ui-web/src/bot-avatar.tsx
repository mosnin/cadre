import { agentOrbState, orbSwatch } from "@cadre/core";
import { memo, useMemo } from "react";
import { AgentFace } from "./agent-orb/agent-face.js";
import { orbSeed } from "./agent-orb/palette.js";
import "./styles.css";

export interface BotAvatarProps {
  /** The colour the person chose for the agent. */
  color: string;
  size?: number;
  status?: string;
  /** The agent's own id: the seed its face is drawn from. */
  identity?: string;
  /**
   * The agent's Admetos id, when it has one. Such an agent wears its
   * ecosystem colours, so it looks the same in every Admetos product.
   */
  admetosAgentId?: string | null;
  /** Only when the face stands alone, with no name beside it. */
  label?: string;
  className?: string;
}

/**
 * An agent, drawn. There is one way to draw one: its face (Smooth UI's AI Orb
 * Face, `agent-orb/agent-face.tsx`), in the agent's own colour, its state the
 * expression taken from the run. Colour is identity, never status.
 */
export const BotAvatar = memo(function BotAvatar({
  color,
  size = 38,
  status,
  identity,
  admetosAgentId,
  label,
  className,
}: BotAvatarProps) {
  const ecosystem = Boolean(admetosAgentId?.trim());
  const seed = orbSeed({ admetosAgentId, id: identity ?? color });
  const swatch = useMemo(() => (ecosystem ? undefined : orbSwatch(color)), [color, ecosystem]);
  return (
    <AgentFace
      seed={seed}
      swatch={swatch}
      size={size}
      state={agentOrbState(status)}
      label={label}
      className={className}
    />
  );
});
