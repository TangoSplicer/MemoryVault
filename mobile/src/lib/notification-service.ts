/**
 * Scheduled system notifications (0.8.0) — the thin native wrapper
 * over expo-notifications. The rules for WHAT gets scheduled live in
 * lib/notifications.ts (pure, tested in Node); this module only
 * talks to the phone: permission, the Android channel, cancelling
 * the old set and scheduling the new plan.
 *
 * Local notifications only — no push token, no server, no network.
 * The expo-notifications config plugin is in app.json with remote
 * notifications disabled, so the build does not ask for push
 * entitlements it never uses.
 */

import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import {
  notificationSyncPlan,
  type NotificationPermissionState,
  type PlannedNotification,
} from "./notifications";

const CHANNEL_ID = "memoryvault-reminders";

/** What the phone currently allows. Never asks — asking is `requestNotificationPermission`. */
export async function notificationPermission(): Promise<NotificationPermissionState> {
  try {
    const settings = await Notifications.getPermissionsAsync();
    if (settings.granted) return "granted";
    return settings.canAskAgain ? "undetermined" : "denied";
  } catch {
    return "denied";
  }
}

/** Ask the phone for notification permission. Returns the resulting state. */
export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  try {
    const settings = await Notifications.requestPermissionsAsync();
    if (settings.granted) return "granted";
    return settings.canAskAgain ? "undetermined" : "denied";
  } catch {
    return "denied";
  }
}

/**
 * Make the phone's scheduled set exactly the plan: cancel every
 * notification this app scheduled before (stable identifiers, see
 * lib/notifications.ts), then schedule the planned ones. Called on
 * launch and after every change — edit, delete, toggle, vault
 * switch/create/delete — so the phone never holds a stale reminder.
 * Returns false when permission is not granted, in which case
 * nothing is scheduled and the caller must say so plainly.
 */
export async function syncScheduledNotifications(
  planned: PlannedNotification[],
): Promise<boolean> {
  const permission = await notificationPermission();
  if (Platform.OS === "android" && permission === "granted") {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: "MemoryVault reminders",
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  const existing = await Notifications.getAllScheduledNotificationsAsync();
  const { toCancel, toSchedule } = notificationSyncPlan(
    existing.map((n) => n.identifier),
    planned,
  );
  // Cancel this app's old set even when permission is now denied:
  // a reminder deleted (or a vault deleted) while permission was
  // granted must not pop up later if permission is granted again.
  for (const identifier of toCancel) {
    await Notifications.cancelScheduledNotificationAsync(identifier);
  }
  if (permission !== "granted") return false;
  for (const item of toSchedule) {
    await Notifications.scheduleNotificationAsync({
      identifier: item.identifier,
      content: { title: item.title, body: item.body },
      trigger:
        item.trigger.type === "yearly"
          ? {
              type: Notifications.SchedulableTriggerInputTypes.YEARLY,
              channelId: CHANNEL_ID,
              day: item.trigger.day,
              month: item.trigger.month,
              hour: item.trigger.hour,
              minute: item.trigger.minute,
            }
          : {
              type: Notifications.SchedulableTriggerInputTypes.DATE,
              channelId: CHANNEL_ID,
              date: item.trigger.date,
            },
    });
  }
  return true;
}
