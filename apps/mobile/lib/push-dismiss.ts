import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { dismissPushTarget, dismissThreadNotifications } from "./live-notifications";

export const PUSH_DISMISS_TASK = "cadre-push-dismiss";

/**
 * Clears a thread's notifications when the server says it was read or answered on another
 * device. Runs while the app is backgrounded or closed, so it must be set up at startup.
 */
export function registerPushDismissal(): void {
  if (!TaskManager.isTaskDefined(PUSH_DISMISS_TASK)) {
    TaskManager.defineTask<Notifications.NotificationTaskPayload>(
      PUSH_DISMISS_TASK,
      async ({ data }) => {
        const target = data && !("actionIdentifier" in data) ? dismissPushTarget(data) : null;
        if (target) await dismissThreadNotifications(target).catch(() => undefined);
        return Notifications.BackgroundNotificationTaskResult.NoData;
      },
    );
  }
  void Notifications.registerTaskAsync(PUSH_DISMISS_TASK).catch(() => undefined);
}
