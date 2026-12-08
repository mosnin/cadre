import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DesktopUpdateController, type ElectronAutoUpdater } from "./auto-update.js";
import {
  DESKTOP_UPDATE_CHANNEL,
  desktopFeedUrl,
  normalizeDownloadBase,
  resolveUpdateFeed,
  UPDATE_BASE_URL_ENV,
} from "./update-feed.js";

const packageJson = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../package.json"), "utf8"),
) as { build?: { publish?: unknown } };

describe("desktop update feed URL", () => {
  it("appends the desktop path to a plain https base", () => {
    expect(desktopFeedUrl("https://downloads.cadre.example")).toBe(
      "https://downloads.cadre.example/desktop",
    );
    expect(desktopFeedUrl("https://downloads.cadre.example/")).toBe(
      "https://downloads.cadre.example/desktop",
    );
    expect(desktopFeedUrl("  https://cdn.cadre.example/releases//  ")).toBe(
      "https://cdn.cadre.example/releases/desktop",
    );
  });

  it("refuses anything that is not a plain https origin and path", () => {
    for (const base of [
      undefined,
      "",
      "   ",
      "not a url",
      "http://downloads.cadre.example",
      "file:///tmp/feed",
      "https://user:pass@downloads.cadre.example",
      "https://token@downloads.cadre.example",
      "https://downloads.cadre.example/?token=abc",
      "https://downloads.cadre.example/#latest",
    ]) {
      expect(normalizeDownloadBase(base), String(base)).toBeNull();
      expect(desktopFeedUrl(base), String(base)).toBeNull();
    }
  });
});

describe("resolveUpdateFeed", () => {
  it("uses the stable channel on a generic HTTPS feed", () => {
    expect(resolveUpdateFeed({ [UPDATE_BASE_URL_ENV]: "https://mirror.cadre.example" })).toEqual({
      provider: "generic",
      url: "https://mirror.cadre.example/desktop",
      channel: "latest",
    });
    expect(DESKTOP_UPDATE_CHANNEL).toBe("latest");
  });

  it("falls back to the packaged feed when no override, or an unusable one, is set", () => {
    expect(resolveUpdateFeed({})).toBeNull();
    expect(resolveUpdateFeed({ [UPDATE_BASE_URL_ENV]: "" })).toBeNull();
    expect(resolveUpdateFeed({ [UPDATE_BASE_URL_ENV]: "http://mirror.cadre.example" })).toBeNull();
  });
});

describe("packaged update feed", () => {
  it("is a generic HTTPS feed, never GitHub releases", () => {
    // CI replaces the placeholder host with the real download host at package time.
    expect(packageJson.build?.publish).toEqual({
      provider: "generic",
      url: "https://downloads.cadre.example/desktop",
    });
    expect(JSON.stringify(packageJson.build?.publish)).not.toMatch(/github|token/i);
  });
});

describe("DesktopUpdateController feed", () => {
  function fakeUpdater() {
    const updater: ElectronAutoUpdater = {
      autoDownload: true,
      autoInstallOnAppQuit: false,
      allowDowngrade: true,
      allowPrerelease: true,
      disableWebInstaller: false,
      on: vi.fn(() => updater),
      checkForUpdates: vi.fn(async () => undefined),
      downloadUpdate: vi.fn(async () => undefined),
      quitAndInstall: vi.fn(),
      setFeedURL: vi.fn(),
    };
    return updater;
  }
  const clock = { now: () => 1_000, iso: () => "2026-12-07T00:00:00.000Z" };

  it("points the updater at the override before the first check, keeping upgrade-only rules", async () => {
    const updater = fakeUpdater();
    const feed = resolveUpdateFeed({ [UPDATE_BASE_URL_ENV]: "https://mirror.cadre.example" });
    const controller = new DesktopUpdateController(
      { packaged: true, version: "0.1.1", feed },
      async () => updater,
      clock,
    );
    await controller.check(true);
    expect(updater.setFeedURL).toHaveBeenCalledWith({
      provider: "generic",
      url: "https://mirror.cadre.example/desktop",
      channel: "latest",
    });
    expect(updater.allowPrerelease).toBe(false);
    expect(updater.allowDowngrade).toBe(false);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it("leaves the packaged feed alone without an override", async () => {
    const updater = fakeUpdater();
    const controller = new DesktopUpdateController(
      { packaged: true, version: "0.1.1", feed: null },
      async () => updater,
      clock,
    );
    await controller.check(true);
    expect(updater.setFeedURL).not.toHaveBeenCalled();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });
});
