import type { ReactNode } from "react";
import { cn } from "./lib/utils";
import "./transitions/transitions.css";

/**
 * One control whose state flipped: copy to copied, dictate to dictating.
 * The icon for the state it is in crosses into the other (Transitions.dev
 * icon swap). The wrapper scales, never the Jiggicon, so its own motion is
 * untouched; the control carries the accessible name, so both are hidden.
 */
export function IconSwap({
  state,
  a,
  b,
  className,
}: {
  state: "a" | "b";
  a: ReactNode;
  b: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("t-icon-swap", className)} data-state={state}>
      <span className="t-icon" data-icon="a" aria-hidden="true">
        {a}
      </span>
      <span className="t-icon" data-icon="b" aria-hidden="true">
        {b}
      </span>
    </span>
  );
}
