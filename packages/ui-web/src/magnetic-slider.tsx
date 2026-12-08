import { useEffect, useId, useRef } from "react";
import { LiveNumber } from "./number-flow/LiveNumber";
import { magneticSlider } from "./transitions/transitions";
import "./transitions/transitions.css";

/**
 * Choosing one of a few named stops (Transitions.dev magnetic slider): held,
 * the thumb follows the pointer; released, it lands on the nearest stop.
 * Arrows, Home, End and Page keys work too.
 */
export function MagneticSlider({
  stops,
  index,
  label,
  onChange,
}: {
  stops: readonly string[];
  index: number;
  label: string;
  onChange?: (index: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const change = useRef(onChange);
  change.current = onChange;
  const control = useRef<ReturnType<typeof magneticSlider> | null>(null);
  const stopKey = stops.join("\u0000");

  // biome-ignore lint/correctness/useExhaustiveDependencies: rebuilt only when the stops change; the index follows below.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    control.current = magneticSlider(el, {
      stops: [...stops],
      index,
      onChange: (next) => change.current?.(next),
    });
    return () => {
      control.current?.destroy();
      control.current = null;
    };
  }, [stopKey]);

  useEffect(() => {
    const el = ref.current;
    if (el && el.getAttribute("aria-valuenow") !== String(index + 1)) control.current?.set(index);
  }, [index]);

  return (
    <div className="grid w-full max-w-[400px] gap-3" data-testid="magnetic-slider">
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span id={labelId}>{label}</span>
        <LiveNumber value={index + 1} className="text-muted-foreground" />
      </div>
      <div
        ref={ref}
        className="t-mslider"
        role="slider"
        tabIndex={0}
        aria-labelledby={labelId}
        aria-valuemin={1}
        aria-valuemax={stops.length}
        aria-valuenow={index + 1}
        aria-valuetext={stops[index]}
      >
        <div className="t-mslider-track">
          <span className="t-mslider-dots" />
          <span className="t-mslider-fill" />
          <span className="t-mslider-dots t-mslider-dots--on" />
        </div>
        <span className="t-mslider-thumb" />
      </div>
    </div>
  );
}
