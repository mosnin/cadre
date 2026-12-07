import { orbColors, orbSeed } from "@cadre/core";
import { useEffect, useRef, useState } from "react";
import type { AgentState } from "./components/ui/orb.js";
import { Orb } from "./components/ui/orb.js";
import { createLiveOrbBudget } from "./live-orb-budget.js";
import type { OrbState } from "./orb-avatar.js";

const liveOrbBudget = createLiveOrbBudget(16);

function agentStateFor(state: OrbState): AgentState {
  if (state === "listening") return "listening";
  if (state === "speaking") return "talking";
  if (state === "connecting") return "thinking";
  return null;
}

export function LiveOrb({
  color,
  seedFrom,
  state,
  volume,
}: {
  color: string;
  /** Seeds the motion; defaults to the colour. */
  seedFrom?: string;
  state: OrbState;
  volume: number;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const [onScreen, setOnScreen] = useState(true);
  const [hasBudget, setHasBudget] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof IntersectionObserver === "undefined") {
      setOnScreen(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setOnScreen(Boolean(entry?.isIntersecting)),
      { rootMargin: "64px" },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!onScreen) return;
    const release = liveOrbBudget.request(() => setHasBudget(true));
    return () => {
      release();
      setHasBudget(false);
    };
  }, [onScreen]);

  return (
    <div
      ref={hostRef}
      className="pointer-events-none absolute inset-0 h-full w-full overflow-hidden"
    >
      {hasBudget ? (
        <Orb
          className="pointer-events-none h-full w-full"
          colors={orbColors(color)}
          seed={orbSeed(seedFrom ?? color)}
          agentState={agentStateFor(state)}
          volumeMode="manual"
          getInputVolume={() => (state === "listening" ? volumeRef.current : 0)}
          getOutputVolume={() => volumeRef.current}
        />
      ) : null}
    </div>
  );
}
