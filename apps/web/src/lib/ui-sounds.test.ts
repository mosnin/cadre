import { beforeEach, describe, expect, it, vi } from "vitest";

const setIconSounds = vi.hoisted(() => vi.fn());
vi.mock("@cadre/ui-web/icon-play", () => ({ setIconSounds }));

import { applyUiSounds, readUiSounds, setUiSounds } from "./ui-sounds";

describe("ui sounds", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
        removeItem: (key: string) => store.delete(key),
      },
    });
    setIconSounds.mockClear();
  });

  it("is on until the person turns it off", () => {
    expect(readUiSounds()).toBe(true);
    applyUiSounds();
    expect(setIconSounds).toHaveBeenLastCalledWith(true);
  });

  it("remembers off and mutes every icon", () => {
    setUiSounds(false);
    expect(readUiSounds()).toBe(false);
    expect(setIconSounds).toHaveBeenLastCalledWith(false);
    setUiSounds(true);
    expect(readUiSounds()).toBe(true);
    expect(setIconSounds).toHaveBeenLastCalledWith(true);
  });

  it("stays on when storage is unavailable", () => {
    vi.stubGlobal("window", {});
    expect(readUiSounds()).toBe(true);
    setUiSounds(false);
    expect(setIconSounds).toHaveBeenLastCalledWith(false);
  });
});
