import { agentOrbState, nearestOrbSize, orbSwatch } from "@cadre/core";
import { type CSSProperties, memo, useMemo } from "react";
import { AgentOrb, orbSeed } from "./agent-orb/AgentOrb.js";
import "./agent-orb/agent-orb.css";
import "./styles.css";

export interface BotAvatarProps {
  /** The colour the person chose for the agent. */
  color: string;
  size?: number;
  status?: string;
  /** The agent's own id: it sets the orb's drift, angle and blink. */
  identity?: string;
  /**
   * The agent's Admetos id, when it has one. Such an agent wears its
   * ecosystem colours, so it looks the same in every Admetos product.
   */
  admetosAgentId?: string | null;
  /** Only when the orb stands alone, with no name beside it. */
  label?: string;
  className?: string;
}

/**
 * An agent, drawn. There is one way to draw one: the shared Admetos orb, in
 * the agent's own colour, its state taken from the run.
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
  const seed = orbSeed({ admetosAgentId, id: identity ?? color });
  const style = useMemo(
    () => orbStyle(color, size, Boolean(admetosAgentId?.trim())),
    [color, size, admetosAgentId],
  );
  return (
    <AgentOrb
      seed={seed}
      size={nearestOrbSize(size)}
      state={agentOrbState(status)}
      label={label}
      className={className}
      style={style}
    />
  );
});

type OrbStyle = CSSProperties & Record<`--ao-${string}`, string>;

/** The orb's own sizes carry its eye geometry; the box takes the exact size asked for. */
function orbStyle(color: string, size: number, ecosystem: boolean): OrbStyle {
  if (ecosystem) return { "--ao-size": `${size}px` };
  const { a, b, c } = orbSwatch(color);
  return { "--ao-size": `${size}px`, "--ao-a": a, "--ao-b": b, "--ao-c": c };
}
