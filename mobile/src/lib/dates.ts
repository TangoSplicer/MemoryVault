/**
 * Dates — what the user sees vs what the store keeps.
 *
 * User-facing format is DD/MM/YYYY (e.g. 28/11/2026, 01/01/1900):
 * that is what the user types and what the app shows him. The store
 * keeps ISO YYYY-MM-DD internally, because ISO sorts correctly and
 * compares with a plain string equality — event sorting and
 * `dueItems` both rely on that. Conversion happens at the boundary:
 * Capture converts what the user typed to ISO before saving, and
 * screens convert ISO back to DD/MM/YYYY before showing it.
 *
 * "Today" is the phone's LOCAL date, not UTC: the old code used
 * `new Date().toISOString().slice(0, 10)`, which is the UTC date
 * and can be a different day from the date on the phone (e.g. late
 * evening in British Summer Time). `todayISO()` builds the date
 * from local year/month/day instead.
 *
 * Pure functions with no imports, so they can be unit-tested
 * directly under node.
 */

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/** Strict DD/MM/YYYY check: real calendar dates only. */
export function isValidUKDate(value: string): boolean {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) return false;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1) return false;
  const daysInMonth = [
    31,
    isLeapYear(year) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ][month - 1];
  return day <= daysInMonth;
}

/**
 * Convert a user-typed date to ISO for storage. Blank stays blank.
 * Throws with a plain-words message for anything that is not a real
 * DD/MM/YYYY date — 32/13/2026, 31/04/2026, 29/02/2025, free text.
 */
export function ukToISO(value: string): string {
  const trimmed = value.trim();
  if (trimmed === "") return "";
  if (!isValidUKDate(trimmed)) {
    throw new Error(
      "Use a date like 28/11/2026 (day/month/year), or leave it blank.",
    );
  }
  const [day, month, year] = trimmed.split("/");
  return `${year}-${month}-${day}`;
}

/** Convert a stored ISO date back to DD/MM/YYYY for display. */
export function isoToUK(iso: string): string {
  if (iso === "") return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/** Today's date as ISO, from the phone's LOCAL date — not UTC. */
export function todayISO(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
