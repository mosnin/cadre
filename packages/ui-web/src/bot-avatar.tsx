import { honeyCellMaskImage, LIVE_ORB_MIN_SIZE, PAUSED_BOT_STATUS } from "@cadre/core";
import { lightTokens } from "@cadre/ui-tokens";
import { lazy, memo, Suspense, useEffect, useState } from "react";
import { HoneyCell } from "./honey-cell.js";
import { cn } from "./lib/utils.js";
import type { OrbState } from "./orb-avatar.js";
import { useReducedMotion } from "./reduced-motion.js";
import "./styles.css";

const LiveOrb = lazy(async () => {
  const module = await import("./orb-avatar-live.js");
  return { default: module.LiveOrb };
});

/**
 * The canvas cannot read a CSS variable, so the live orb is painted in the
 * light theme's honey, which reads on both themes.
 */
const HONEY_ORB_COLOR = lightTokens.honeyTo;

export interface BotAvatarProps {
  /** The agent's name; the cell carries its initials. */
  name: string;
  size?: number;
  status?: string;
  /** Seeds the live fill, so two working agents do not swirl in step. */
  identity?: string;
  className?: string;
}

/**
 * An agent, drawn: a honeycomb cell in Cadre's honey with the agent's
 * initials. At rest the cell is still. While a run is in flight the orb
 * plays inside it, clipped to the cell and blended into the honey so the
 * initials still read; with reduced
 * motion, or too small for the orb, the cell breathes instead. A paused
 * agent keeps its cell and loses its colour.
 */
export const BotAvatar = memo(function BotAvatar({
  name,
  size = 38,
  status,
  identity,
  className,
}: BotAvatarProps) {
  const state = avatarStateForStatus(status);
  const reducedMotion = useReducedMotion();
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    setHydrated(true);
  }, []);
  const working = state === "speaking" || state === "listening" || state === "connecting";
  const live = working && hydrated && size >= LIVE_ORB_MIN_SIZE && !reducedMotion;

  return (
    <span
      data-avatar-state={state}
      data-working={state === "speaking" ? "true" : "false"}
      data-halo={working && !live ? "true" : undefined}
      className={cn("cadre-bot-cell pointer-events-none inline-flex shrink-0", className)}
    >
      <HoneyCell name={name} size={size} tone={state === "muted" ? "muted" : "honey"}>
        {live ? (
          <span
            className="absolute inset-0 opacity-80 mix-blend-soft-light"
            style={{
              maskImage: honeyCellMaskImage(),
              maskSize: "100% 100%",
              WebkitMaskImage: honeyCellMaskImage(),
              WebkitMaskSize: "100% 100%",
            }}
          >
            <Suspense fallback={null}>
              <LiveOrb color={HONEY_ORB_COLOR} seedFrom={identity} state={state} volume={0} />
            </Suspense>
          </span>
        ) : null}
      </HoneyCell>
    </span>
  );
});

/**
 * A run in flight is the agent speaking, one waiting on an answer is it
 * listening, one starting up is it connecting, a paused agent is muted, and
 * anything else is at rest.
 */
function avatarStateForStatus(status: string | undefined): OrbState {
  if (status === PAUSED_BOT_STATUS) return "muted";
  if (status === "waiting_input") return "listening";
  if (status === "queued" || status === "leased") return "connecting";
  if (status === "running" || status === "waiting_takeover") return "speaking";
  return "idle";
}
