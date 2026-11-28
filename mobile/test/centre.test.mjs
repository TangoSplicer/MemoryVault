import test from "node:test";
import assert from "node:assert/strict";
import { isoToUK, todayISO } from "../src/lib/dates.ts";
import { VaultStore } from "../src/lib/store.ts";
import { applyFilters, EMPTY_FILTERS, layoutGraph } from "../src/lib/graph.ts";

// Node 24 strips types, so the .ts sources can be imported directly
// and exercised for real — not just grepped for strings.

test("centre items: a memory, event and reminder can live on the centre node with no person", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const memory = store.addMemoryForCentre("First day", "It went well", {
    happenedDate: "2026-11-28",
  });
  const event = store.addEventForCentre("Dentist", todayISO(), "", {
    notify: true,
  });
  const reminder = store.addReminderForCentre("Renew the car", "", {
    date: todayISO(),
    notify: true,
  });
  assert.equal(store.nodeCount, 4);

  const view = store.centreQuickView();
  assert.ok(view);
  assert.equal(view.centre.title, "Me");
  assert.deepEqual(
    view.memories.map((m) => m.id),
    [memory],
  );
  assert.deepEqual(
    view.events.map((e) => e.id),
    [event],
  );
  assert.deepEqual(
    view.reminders.map((r) => r.id),
    [reminder],
  );
  // The happened date round-trips as DD/MM/YYYY for display.
  assert.equal(isoToUK(view.memories[0].happenedDate), "28/11/2026");
  // Nothing is attached to a person — there are no people at all.
  assert.equal(store.people().length, 0);
  // And the centre items are the centre's children, so the graph
  // can draw them ringed around it.
  assert.equal(store.centreItems().length, 3);
});

test("centre items: no centre node yet, centre saves are refused", () => {
  const store = new VaultStore();
  assert.equal(store.centreQuickView(), undefined);
  assert.deepEqual(store.centreItems(), []);
  assert.throws(
    () => store.addMemoryForCentre("Too soon", ""),
    /Set up your centre node first/,
  );
  assert.equal(store.nodeCount, 0);
});

test("centre items: a memory/event shared with the centre node and a person is one node, in both quick views", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const person = store.addPerson("Someone");
  const shared = store.addMemoryForCentreAndPeople(
    [person],
    "A day out",
    "Good weather",
    { happenedDate: "2026-12-25" },
  );
  // One node, not a copy each.
  assert.equal(store.nodeCount, 3);
  assert.deepEqual(
    store.centreQuickView().memories.map((m) => m.id),
    [shared],
  );
  assert.deepEqual(
    store.personQuickView(person).memories.map((m) => m.id),
    [shared],
  );
  assert.equal(
    isoToUK(store.centreQuickView().memories[0].happenedDate),
    "25/12/2026",
  );

  const event = store.addEventForCentreAndPeople(
    [person],
    "Lunch",
    "2026-12-01",
    "",
    {},
  );
  assert.equal(store.nodeCount, 4);
  assert.deepEqual(
    store.centreQuickView().events.map((e) => e.id),
    [event],
  );
  assert.deepEqual(
    store.personQuickView(person).events.map((e) => e.id),
    [event],
  );
});

test("centre items: reminders stay single-owner — centre or one person, never both", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const person = store.addPerson("Someone");
  store.addReminderForCentre("Just mine", "", { date: todayISO() });
  store.addReminder(person, "Just theirs", "", { date: todayISO() });
  assert.equal(store.centreQuickView().reminders.length, 1);
  assert.equal(store.personQuickView(person).reminders.length, 1);
  assert.notEqual(
    store.centreQuickView().reminders[0].id,
    store.personQuickView(person).reminders[0].id,
  );
  // A centre reminder with notify on and no date is refused, and
  // nothing is saved by the refused write.
  assert.throws(
    () => store.addReminderForCentre("No date", "", { notify: true }),
    /Pick a date to be notified on/,
  );
  assert.equal(store.nodeCount, 4);
});

test("centre items: Due today includes centre-node events and reminders", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const today = todayISO();
  store.addEventForCentre("Mine today", today, "", { notify: true });
  store.addReminderForCentre("Also mine", "", { date: today, notify: true });
  // A future centre event with notify on is not due today.
  store.addEventForCentre("Mine later", "2027-06-01", "", { notify: true });
  // A centre event today with notify off is not due today either.
  store.addEventForCentre("Mine, no bell", today, "", { notify: false });
  const due = store.dueItems(today);
  assert.equal(due.length, 2);
  assert.ok(due.every((d) => d.centre === true));
  assert.deepEqual(
    due.map((d) => d.people),
    [[], []],
  );
  assert.deepEqual(
    due.map((d) => d.item.title).sort(),
    ["Also mine", "Mine today"],
  );
});

test("centre items: centre quick view orders like a person quick view", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  store.addMemoryForCentre("Older", "", { happenedDate: "2026-01-01" });
  store.addMemoryForCentre("Newer", "", { happenedDate: "2026-12-25" });
  store.addEventForCentre("Later event", "2027-01-10", "");
  store.addEventForCentre("Sooner event", "2026-12-01", "");
  store.addEventForCentre("Undated event", "", "");
  store.addReminderForCentre("First reminder", "");
  store.addReminderForCentre("Second reminder", "");
  const view = store.centreQuickView();
  // Memories newest first.
  assert.deepEqual(
    view.memories.map((m) => m.title),
    ["Newer", "Older"],
  );
  // Events date-sorted, undated last.
  assert.deepEqual(
    view.events.map((e) => e.title),
    ["Sooner event", "Later event", "Undated event"],
  );
  // Reminders in the order added.
  assert.deepEqual(
    view.reminders.map((r) => r.title),
    ["First reminder", "Second reminder"],
  );
});

test("centre items: graph places them ringed around the centre, and the Just for me filter shows only them", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const branch = store.addBranch("Home");
  const person = store.addPerson("Someone", [branch]);
  store.addMemoryForPeople([person], "Theirs", "");
  const mine = store.addMemoryForCentre("Mine", "");
  const placed = layoutGraph(store.allNodes(), store.allEdges());
  const minePlaced = placed.find((p) => p.node.id === mine);
  assert.ok(minePlaced);
  // Ringed around the centre (radius 170), well inside the areas
  // ring (280) and the people ring (560).
  const dist = Math.hypot(minePlaced.x, minePlaced.y);
  assert.ok(dist > 100 && dist < 280, `centre item at ${dist}`);
  // The edge from the centre to the item is there, so it never
  // floats without its centre ancestor.
  assert.ok(
    store.allEdges().some((e) => e.from === store.centre().id && e.to === mine),
  );

  // "Just for me" filter: centre + centre items only — the person's
  // memory and the person and area are hidden.
  const filtered = applyFilters(store.allNodes(), store.allEdges(), {
    ...EMPTY_FILTERS,
    justForMe: true,
  });
  assert.deepEqual(
    filtered.nodes.map((n) => n.title).sort(),
    ["Me", "Mine"],
  );
  // With no filter, everything shows.
  assert.equal(
    applyFilters(store.allNodes(), store.allEdges(), EMPTY_FILTERS).nodes
      .length,
    store.nodeCount,
  );
});

test("centre items: saving with no owner at all is still refused", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  // The person-only save still needs a person.
  assert.throws(
    () => store.addMemoryForPeople([], "Nobody", ""),
    /Choose a person first/,
  );
  assert.equal(store.nodeCount, 1);
});
