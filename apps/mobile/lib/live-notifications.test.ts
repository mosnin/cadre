import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-modules-core", () => ({ requireNativeModule: vi.fn() }));
vi.mock("expo-notifications", () => ({
  setNotificationHandler: vi.fn(),
  getPresentedNotificationsAsync: vi.fn(async () => []),
  dismissNotificationAsync: vi.fn(async () => undefined),
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
const secureStore = vi.hoisted(() => new Map<string, string>());
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async (key: string) => secureStore.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => void secureStore.set(key, value)),
  deleteItemAsync: vi.fn(async (key: string) => void secureStore.delete(key)),
}));

import * as Notifications from "expo-notifications";
import {
  configureForegroundNotifications,
  DEFAULT_LIVE_NOTIFICATION_SETTINGS,
  dismissPushTarget,
  getLiveNotificationSettings,
  notificationTargetsThread,
  setLiveNotificationSettings,
  setOpenNotificationThread,
} from "./live-notifications";

beforeEach(() => {
  vi.clearAllMocks();
  secureStore.clear();
});

describe("notification thread targeting", () => {
  it("matches Expo and native notification keys for the open agent", () => {
    expect(notificationTargetsThread({ botId: "bot-1" }, { botId: "bot-1" })).toBe(true);
    expect(
      notificationTargetsThread(
        { "cadre.threadId": "thread-1" },
        { botId: "bot-1", threadId: "thread-1" },
      ),
    ).toBe(true);
  });

  it("keeps other agents visible", () => {
    expect(notificationTargetsThread({ botId: "bot-2" }, { botId: "bot-1" })).toBe(false);
    expect(notificationTargetsThread({ botId: "bot-1" }, null)).toBe(false);
  });

  it("does not confuse an open DM with a group notification from the same agent", () => {
    expect(
      notificationTargetsThread(
        { botId: "bot-1", threadId: "group-thread" },
        { botId: "bot-1", threadId: "dm-thread" },
      ),
    ).toBe(false);
  });

  it("hides only foreground notifications for the open agent", async () => {
    configureForegroundNotifications();
    await setOpenNotificationThread({ botId: "bot-1" });
    const handler = vi.mocked(Notifications.setNotificationHandler).mock.calls[0]?.[0];
    expect(handler).toBeTruthy();

    await expect(
      handler?.handleNotification({ request: { content: { data: { botId: "bot-1" } } } } as never),
    ).resolves.toMatchObject({ shouldShowBanner: false, shouldShowList: false });
    await expect(
      handler?.handleNotification({ request: { content: { data: { botId: "bot-2" } } } } as never),
    ).resolves.toMatchObject({ shouldShowBanner: true, shouldShowList: true });

    vi.mocked(Notifications.getPresentedNotificationsAsync).mockResolvedValueOnce([
      { request: { identifier: "seen", content: { data: { threadId: "thread-9" } } } },
      { request: { identifier: "other", content: { data: { threadId: "thread-2" } } } },
    ] as never);
    await expect(
      handler?.handleNotification({
        request: { content: { data: { kind: "dismiss", threadId: "thread-9" } } },
      } as never),
    ).resolves.toMatchObject({ shouldShowBanner: false, shouldShowList: false });
    await vi.waitFor(() =>
      expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith("seen"),
    );
    expect(Notifications.dismissNotificationAsync).not.toHaveBeenCalledWith("other");
  });
});

describe("dismissal pushes", () => {
  it("reads the dismissal from every shape Expo delivers", () => {
    const target = { threadId: "thread-1", botId: "bot-1" };
    const data = { kind: "dismiss", threadId: "thread-1", botId: "bot-1" };
    expect(dismissPushTarget(data)).toEqual(target);
    expect(dismissPushTarget({ data: { dataString: JSON.stringify(data) } })).toEqual(target);
    expect(dismissPushTarget({ data: { body: data }, aps: {} })).toEqual(target);
    expect(dismissPushTarget({ notification: { request: { content: { data } } } })).toEqual(target);
    expect(dismissPushTarget({ kind: "dismiss", threadId: "thread-1" })).toEqual({
      threadId: "thread-1",
    });
  });

  it("ignores ordinary pushes and malformed dismissals", () => {
    expect(dismissPushTarget({ kind: "help", threadId: "thread-1" })).toBeNull();
    expect(dismissPushTarget({ kind: "dismiss" })).toBeNull();
    expect(dismissPushTarget({ data: { dataString: "{not json" } })).toBeNull();
    expect(dismissPushTarget(null)).toBeNull();
  });
});

describe("hidden notification content", () => {
  it("is off until chosen and stays chosen on this device", async () => {
    await expect(getLiveNotificationSettings()).resolves.toEqual(
      DEFAULT_LIVE_NOTIFICATION_SETTINGS,
    );

    await setLiveNotificationSettings(
      { ...DEFAULT_LIVE_NOTIFICATION_SETTINGS, hideContent: true },
      "https://cadre.example",
      "session",
      "space",
    );

    await expect(getLiveNotificationSettings()).resolves.toMatchObject({ hideContent: true });
  });
});
