import { describe, expect, it, vi } from "vitest";

const { playSound, setVolume } = vi.hoisted(() => ({ playSound: vi.fn(), setVolume: vi.fn() }));
vi.mock("jiggicons", () => ({ playSound, setVolume }));

import type { JiggiconComponent, JiggiconHandle } from "jiggicons-react";
import { playIcon, playIconSound, setIconSounds } from "./icon-play";

describe("icon play", () => {
  it("turns every icon sound on or off", () => {
    setIconSounds(false);
    expect(setVolume).toHaveBeenLastCalledWith(0);
    setIconSounds(true);
    expect(setVolume).toHaveBeenLastCalledWith(1);
  });

  it("plays an icon's sound from its data", () => {
    const icon = { icon: { id: "copy" } } as unknown as JiggiconComponent;
    playIconSound(icon);
    expect(playSound).toHaveBeenCalledWith(icon.icon);
  });

  it("plays a real icon and leaves a keyless placeholder alone", () => {
    const play = vi.fn();
    playIcon({ play } as unknown as JiggiconHandle);
    expect(play).toHaveBeenCalledOnce();
    expect(() => playIcon({} as unknown as JiggiconHandle)).not.toThrow();
    expect(() => playIcon(null)).not.toThrow();
  });
});
