/**
 * Real scheduled notifications (0.8.0) — the pure scheduling rules.
 *
 * Until now the "Notify me on this date" toggle was in-app only: an
 * item showed in "Due today" when the app was opened, and nothing
 * popped up while the app was closed. Now the toggle also schedules
 * a system notification through expo-notifications (the native side
 * is lib/notification-service.ts; this module is the testable rule
 * book and imports nothing native).
 *
 * The rules, stated plainly:
 * - Only events and things to remember with notify switched ON and a
 *   date get a system notification. Memories never do.
 * - It fires at 9:00am local time on the date. There is no time
 *   picker in the app, so 9am is the one stated time — the screens
 *   say "at 9am" so it is never a surprise.
 * - A one-off item whose 9am has already passed gets NO system
 *   notification (it would only fire late or not at all). It still
 *   shows in "Due today" in the app. Setting a notification after
 *   9am on the day itself therefore means in-app only that day.
 * - A yearly recurring event gets a yearly trigger (same day/month,
 *   9am, every year) — except 29 February, which gets a one-off
 *   trigger for the next leap year, because a yearly 29/02 trigger
 *   is not reliable in non-leap years. Re-planning happens on every
 *   app open and every change, so the next leap year is picked up.
 * - Every vault is scheduled, not just the open one — a reminder in
 *   a research vault should still fire while the personal vault is
 *   open. Identifiers are stable (`memoryvault.<vaultId>.<nodeId>`),
 *   so re-planning cancels exactly the old set and schedules the new
 *   one: edits, deletes, toggle changes and vault switches all just
 *   re-run the plan. Nothing is ever scheduled twice.
 * - Permission denied means NO system notification, and the app says
 *   so plainly (see `notificationPermissionMessage`). "Due today"
 *   in the app keeps working either way — it is the fallback, and
 *   the app never pretends a notification was scheduled when the
 *   phone refused permission.
 */

import type { VaultNode, VaultSnapshot } from "./types";

/** The one stated time a notification fires: 9:00am local on the date. */
export const NOTIFY_HOUR = 9;
export const NOTIFY_MINUTE = 0;

/** Every identifier this app schedules starts with this, so sync can cancel exactly its own. */
export const NOTIFICATION_ID_PREFIX = "memoryvault.";

export type PlannedTrigger =
  | { type: "date"; /** Epoch milliseconds of the 9am fire time. */ date: number }
  | {
      type: "yearly";
      /** Day of month, 1–31. */
      day: number;
      /** Month, 0–11 (JavaScript/expo convention: January is 0). */
      month: number;
      hour: number;
      minute: number;
    };

export interface PlannedNotification {
  /** Stable identifier: memoryvault.<vaultId>.<nodeId> — cancellable and never duplicated. */
  identifier: string;
  vaultId: string;
  nodeId: string;
  title: string;
  body: string;
  trigger: PlannedTrigger;
  /** Next time this will fire, ISO date-time — for tests and plain-words display. */
  nextFireISO: string;
}

export interface VaultForPlanning {
  vaultId: string;
  vaultName: string;
  snapshot: VaultSnapshot;
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/** Parse a stored ISO date (YYYY-MM-DD) into parts, or null when it is not a real date. */
function parseISODate(
  iso: string,
): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(year, month - 1, day);
  if (
    probe.getFullYear() !== year ||
    probe.getMonth() !== month - 1 ||
    probe.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/** 9:00am local on a given calendar date. */
function fireTime(year: number, month: number, day: number): Date {
  return new Date(year, month - 1, day, NOTIFY_HOUR, NOTIFY_MINUTE, 0, 0);
}

/**
 * The next time a yearly date (day/month) fires at 9am, strictly
 * after `now`. 29 February only exists in leap years, so it steps
 * forward to the next leap year instead of inventing a 1 March.
 */
export function nextYearlyFire(day: number, month: number, now: Date): Date {
  for (let year = now.getFullYear(); year <= now.getFullYear() + 8; year++) {
    if (month === 2 && day === 29 && !isLeapYear(year)) continue;
    const candidate = fireTime(year, month, day);
    if (candidate.getTime() > now.getTime()) return candidate;
  }
  // Unreachable for a real day/month; a far-future date beats a crash.
  return fireTime(now.getFullYear() + 8, month, Math.min(day, 28));
}

/** Who an item belongs to, in plain words, from a snapshot's edges. */
function ownersLabel(snapshot: VaultSnapshot, item: VaultNode): string {
  const byId = new Map(snapshot.nodes.map((n) => [n.id, n]));
  const owners = snapshot.edges
    .filter((e) => e.to === item.id)
    .map((e) => byId.get(e.from))
    .filter(
      (n): n is VaultNode =>
        n !== undefined && (n.kind === "centre" || n.kind === "person"),
    );
  const names = [
    ...new Set(
      owners.map((o) => (o.kind === "centre" ? "Just for me" : o.title)),
    ),
  ];
  return names.join(", ");
}

/**
 * Plan every system notification for every vault, as of `now`.
 * Deterministic: same vaults and same `now` give the same plan, in
 * vault order then node order.
 */
export function planNotifications(
  vaults: VaultForPlanning[],
  now: Date = new Date(),
): PlannedNotification[] {
  const planned: PlannedNotification[] = [];
  const severalVaults = vaults.length > 1;
  for (const { vaultId, vaultName, snapshot } of vaults) {
    for (const node of snapshot.nodes) {
      if (node.kind !== "event" && node.kind !== "reminder") continue;
      if (!node.notify || node.date === "") continue;
      const parts = parseISODate(node.date);
      if (!parts) continue;
      const kindLabel = node.kind === "event" ? "Event" : "Thing to remember";
      const owners = ownersLabel(snapshot, node);
      const body =
        kindLabel +
        (owners !== "" ? ` · ${owners}` : "") +
        (severalVaults ? ` · ${vaultName}` : "");
      const base = {
        identifier: `${NOTIFICATION_ID_PREFIX}${vaultId}.${node.id}`,
        vaultId,
        nodeId: node.id,
        title: node.title,
        body,
      };
      if (node.kind === "event" && node.recursYearly) {
        const next = nextYearlyFire(parts.day, parts.month, now);
        if (parts.month === 2 && parts.day === 29) {
          // Yearly 29/02 triggers are unreliable in non-leap years:
          // schedule the next leap year's date as a one-off instead.
          planned.push({
            ...base,
            trigger: { type: "date", date: next.getTime() },
            nextFireISO: next.toISOString(),
          });
        } else {
          planned.push({
            ...base,
            trigger: {
              type: "yearly",
              day: parts.day,
              month: parts.month - 1,
              hour: NOTIFY_HOUR,
              minute: NOTIFY_MINUTE,
            },
            nextFireISO: next.toISOString(),
          });
        }
      } else {
        const fire = fireTime(parts.year, parts.month, parts.day);
        // 9am already gone: no system notification. "Due today" in
        // the app is the surface for it, and the screens say so.
        if (fire.getTime() <= now.getTime()) continue;
        planned.push({
          ...base,
          trigger: { type: "date", date: fire.getTime() },
          nextFireISO: fire.toISOString(),
        });
      }
    }
  }
  // One notification per identifier, even if a damaged snapshot
  // somehow held the same node twice.
  return planned.filter(
    (p, i) => planned.findIndex((o) => o.identifier === p.identifier) === i,
  );
}

/**
 * What a sync must do: cancel every identifier this app scheduled
 * before (they all carry the prefix), then schedule the new plan.
 * Identifiers from anything else are never touched.
 */
export function notificationSyncPlan(
  existingIdentifiers: string[],
  planned: PlannedNotification[],
): { toCancel: string[]; toSchedule: PlannedNotification[] } {
  return {
    toCancel: existingIdentifiers.filter((id) =>
      id.startsWith(NOTIFICATION_ID_PREFIX),
    ),
    toSchedule: planned,
  };
}

export type NotificationPermissionState =
  | "granted"
  | "denied"
  | "undetermined";

/**
 * The honest fallback decision: only "granted" schedules anything.
 * Denied (or not yet asked) means in-app "Due today" only, and the
 * message says exactly that — never a pretend notification.
 */
export function notificationPermissionMessage(
  state: NotificationPermissionState,
  plannedCount: number,
): string {
  if (state === "granted") {
    return plannedCount === 0
      ? "Notifications are allowed. Nothing is scheduled right now — switch Notify on for an event or thing to remember and it will pop up at 9am on its date, even while the app is closed."
      : `Notifications are allowed — ${plannedCount} ${plannedCount === 1 ? "notification is" : "notifications are"} scheduled to pop up at 9am on ${plannedCount === 1 ? "its" : "their"} date, even while the app is closed.`;
  }
  if (state === "denied") {
    return "Notifications are not allowed for MemoryVault on this phone, so nothing will pop up while the app is closed. Items with Notify on still show in Due today when you open the app. Allow notifications in the phone settings to get the pop-ups.";
  }
  return "Notifications have not been allowed yet, so nothing will pop up while the app is closed. Items with Notify on still show in Due today when you open the app.";
}
