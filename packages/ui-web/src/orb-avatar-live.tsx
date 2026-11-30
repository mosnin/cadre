import { orbColors, orbSeed } from "@cadre/core";
import { useEffect, useRef, useState } from "react";
import type { AgentState } from "./components/ui/orb.js";
import { Orb } from "./components/ui/orb.js";
import type { OrbState } from "./orb-avatar.js";

const LIVE_ORB_BUDGET = 16;

let liveOrbs = 0;
const budgetListeners = new Set<() => void>();
function claimOrb(): boolean {
  if (liveOrbs >= LIVE_ORB_BUDGET) return false;
  liveOrbs += 1;
  return true;
}
function releaseOrb(): void {
  liveOrbs = Math.max(0, liveOrbs - 1);
  for (const listener of budgetListeners) listener();
}

// The decorative animation must not prevent a conversation from mounting on a
// device without WebGL2 (including headless Electron). Keep the existing gradient.
let webGLAvailable: boolean | undefined;
function canRenderOrb() {
  if (webGLAvailable !== undefined) return webGLAvailable;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    webGLAvailable = Boolean(gl);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webGLAvailable = false;
  }
  return webGLAvailable;
}

function agentStateFor(state: OrbState): AgentState {
  if (state === "listening") return "listening";
  if (state === "speaking") return "talking";
  if (state === "connecting") return "thinking";
  return null;
}

export function LiveOrb({
  color,
  state,
  volume,
}: {
  color: string;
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
    if (!onScreen || !canRenderOrb()) {
      setHasBudget(false);
      return;
    }
    let claimed = false;
    const acquire = () => {
      if (!claimed && claimOrb()) {
        claimed = true;
        setHasBudget(true);
      }
    };
    budgetListeners.add(acquire);
    acquire();
    return () => {
      // Remove before release: a notification must not reacquire this instance
      // or make existing holders release and reacquire in a feedback loop.
      budgetListeners.delete(acquire);
      if (claimed) releaseOrb();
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
          seed={orbSeed(color)}
          agentState={agentStateFor(state)}
          volumeMode="manual"
          getInputVolume={() => (state === "listening" ? volumeRef.current : 0)}
          getOutputVolume={() => volumeRef.current}
        />
      ) : null}
    </div>
  );
}
