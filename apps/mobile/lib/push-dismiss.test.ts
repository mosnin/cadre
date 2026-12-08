import { beforeEach, describe, expect, it, vi } from "vitest";

const tasks = vi.hoisted(() => new Map<string, (body: { data: unknown }) => Promise<unknown>>());
vi.mock("expo-task-manager", () => ({
  isTaskDefined: vi.fn((name: string) => tasks.has(name)),
  defineTask: vi.fn((name: string, task: (body: { data: unknown }) => Promise<unknown>) =>
    tasks.set(name, task),
  ),
}));
vi.mock("expo-notifications", () => ({
  registerTaskAsync: vi.fn(async () => null),
  getPresentedNotificationsAsync: vi.fn(async () => [
    { request: { identifier: "seen", content: { data: { threadId: "thread-1" } } } },
    { request: { identifier: "other", content: { data: { threadId: "thread-2" } } } },
  ]),
  dismissNotificationAsync: vi.fn(async () => undefined),
  setNotificationHandler: vi.fn(),
  BackgroundNotificationTaskResult: { NewData: 0, NoData: 1, Failed: 2 },
}));
vi.mock("expo-modules-core", () => ({ requireNativeModule: vi.fn() }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
}));

import * as Notifications from "expo-notifications";
import { PUSH_DISMISS_TASK, registerPushDismissal } from "./push-dismiss";

beforeEach(() => vi.clearAllMocks());

describe("background dismissal", () => {
  it("clears a thread read on another device while the app is closed", async () => {
    registerPushDismissal();
    registerPushDismissal();
    expect(tasks.size).toBe(1);
    expect(Notifications.registerTaskAsync).toHaveBeenCalledWith(PUSH_DISMISS_TASK);

    const task = tasks.get(PUSH_DISMISS_TASK);
    await task?.({
      data: {
        notification: null,
        data: { dataString: JSON.stringify({ kind: "dismiss", threadId: "thread-1" }) },
      },
    });

    expect(Notifications.dismissNotificationAsync).toHaveBeenCalledWith("seen");
    expect(Notifications.dismissNotificationAsync).not.toHaveBeenCalledWith("other");
  });

  it("leaves notification taps and ordinary pushes alone", async () => {
    registerPushDismissal();
    const task = tasks.get(PUSH_DISMISS_TASK);
    await task?.({ data: { actionIdentifier: "default", notification: {} } });
    await task?.({ data: { data: { kind: "help", threadId: "thread-1" } } });
    expect(Notifications.dismissNotificationAsync).not.toHaveBeenCalled();
  });
});
