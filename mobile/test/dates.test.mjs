import test from "node:test";
import assert from "node:assert/strict";
import { isoToUK, isValidUKDate, todayISO, ukToISO } from "../src/lib/dates.ts";
import { VaultStore } from "../src/lib/store.ts";

// Node 24 strips types, so the .ts sources can be imported directly
// and exercised for real — not just grepped for strings.

test("dates are DD/MM/YYYY in, ISO out: 28/11/2026 and 01/01/1900", () => {
  assert.equal(ukToISO("28/11/2026"), "2026-11-28");
  assert.equal(ukToISO("01/01/1900"), "1900-01-01");
  assert.equal(ukToISO("25/12/2026"), "2026-12-25");
  assert.equal(ukToISO(""), "");
  assert.equal(ukToISO("  28/11/2026  "), "2026-11-28");
});

test("dates: impossible and non-dates are rejected, leap years handled", () => {
  for (const bad of [
    "32/13/2026",
    "31/04/2026",
    "29/02/2025",
    "00/01/2026",
    "15/00/2026",
    "hello",
    "2026-11-28",
    "28-11-2026",
    "28/11/26",
    "1/1/2026",
  ]) {
    assert.equal(isValidUKDate(bad), false, bad);
    assert.throws(() => ukToISO(bad), /28\/11\/2026/, bad);
  }
  assert.equal(isValidUKDate("29/02/2024"), true, "2024 is a leap year");
  assert.equal(ukToISO("29/02/2024"), "2024-02-29");
});

test("dates: ISO back to DD/MM/YYYY for display", () => {
  assert.equal(isoToUK("2026-12-25"), "25/12/2026");
  assert.equal(isoToUK("1900-01-01"), "01/01/1900");
  assert.equal(isoToUK(""), "");
});

test("dates: today is the phone's local date, not UTC", () => {
  // 00:30 local on the 29th: UTC would still say the 28th in
  // summer time, but the local date is the 29th.
  const local = new Date(2026, 10, 29, 0, 30);
  assert.equal(todayISO(local), "2026-11-29");
  assert.equal(todayISO(new Date(2026, 11, 25, 23, 45)), "2026-12-25");
});

test("notifications: an event today with notify on appears in dueItems today", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  const person = store.addPerson("Someone", [home]);
  const today = todayISO();
  store.addEventForPeople([person], "Birthday", today, "", {
    notify: true,
  });
  const due = store.dueItems(today);
  assert.equal(due.length, 1);
  assert.equal(due[0].item.title, "Birthday");
  assert.equal(due[0].people[0].title, "Someone");

  // A future event with notify on is not due today.
  store.addEventForPeople([person], "Later", "2027-06-01", "", {
    notify: true,
  });
  assert.equal(store.dueItems(today).length, 1);

  // Notify off: dated today, but not in Due today.
  store.addEventForPeople([person], "No bell", today, "", {
    notify: false,
  });
  assert.equal(store.dueItems(today).length, 1);

  // A reminder due today with notify on also appears.
  store.addReminder(person, "Call back", "", {
    date: today,
    notify: true,
  });
  assert.equal(store.dueItems(today).length, 2);
});

test("notifications: switching notify on with no date is refused", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const person = store.addPerson("Someone");
  assert.throws(
    () => store.addEventForPeople([person], "No date", "", "", { notify: true }),
    /Pick a date to be notified on/,
  );
  assert.throws(
    () =>
      store.addReminder(person, "No date", "", { notify: true }),
    /Pick a date to be notified on/,
  );
  // Nothing was saved by the refused writes.
  assert.equal(store.nodeCount, 2);
});

test("happened date: stored as ISO, so the quick view can show it as DD/MM/YYYY", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const person = store.addPerson("Someone");
  store.addMemoryForPeople([person], "Christmas", "", {
    happenedDate: "2026-12-25",
  });
  const view = store.personQuickView(person);
  assert.equal(view.memories[0].happenedDate, "2026-12-25");
  assert.equal(isoToUK(view.memories[0].happenedDate), "25/12/2026");
});
