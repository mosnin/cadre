import { playSound, setVolume } from "jiggicons";
import type { JiggiconComponent, JiggiconHandle } from "jiggicons-react";
import { useEffect, useRef } from "react";

/** The person's Sounds setting: off silences every icon sound. */
export function setIconSounds(enabled: boolean): void {
  setVolume(enabled ? 1 : 0);
}

/**
 * Plays an icon's sound for an action the person just took (send, approve,
 * copy, confirm a delete). Icons never sound on hover; call this from the
 * action itself so the keyboard path sounds too.
 */
export function playIconSound(icon: JiggiconComponent): void {
  void playSound(icon.icon);
}

/**
 * Plays an icon's motion once, for a state change the person caused or was
 * waiting for. Keyless builds draw placeholders that have no motion, so the
 * handle is checked rather than trusted.
 */
export function playIcon(handle: JiggiconHandle | null | undefined): void {
  if (typeof handle?.play === "function") handle.play();
}

/**
 * A ref for an icon that plays once each time `active` turns true: a copy
 * that landed, an approval that came back, an upload that finished.
 */
export function usePlayWhen(active: boolean) {
  const ref = useRef<JiggiconHandle>(null);
  useEffect(() => {
    if (active) playIcon(ref.current);
  }, [active]);
  return ref;
}
