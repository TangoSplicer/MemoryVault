import test from "node:test";
import assert from "node:assert/strict";
import { VaultStore } from "../src/lib/store.ts";
import { VAULT_KEY } from "../src/lib/persistence.ts";

// Node 24 strips types, so the .ts sources can be imported directly
// and exercised for real — not just grepped for strings.

function memoryStorage() {
  const map = new Map();
  return {
    map,
    async getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async setItem(key, value) {
      map.set(key, value);
    },
    async removeItem(key) {
      map.delete(key);
    },
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function buildVault() {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  const work = store.addBranch("Work");
  const first = store.addPerson("First", [home, work]);
  const second = store.addPerson("Second", [home]);
  const memory = store.addMemoryForPeople([first], "A day out", "Good weather", {
    happenedDate: "2024-12-25",
  });
  store.linkMemoryToOwner(memory, second);
  const event = store.addEventForPeople([first], "Birthday", "2027-01-02", "", {
    notify: true,
  });
  const reminder = store.addReminder(first, "Buy a card", "", {
    date: "2027-01-01",
  });
  store.addRelationship(first, second, "Friend");
  return { store, first, second, memory, event, reminder };
}

// --- 1. Edit and delete, with Undo ---

test("edit: change a title, note and dates, and it persists across a reload", async () => {
  const storage = memoryStorage();
  const { store, memory, event } = buildVault();
  await store.attachStorage(storage);
  store.updateNode(memory, {
    title: "A day out, fixed",
    note: "Rain instead",
    happenedDate: "2024-12-26",
  });
  store.updateNode(event, { title: "Birthday tea", date: "2027-01-03" });
  await store.saveNow();

  const reloaded = new VaultStore();
  await reloaded.attachStorage(storage);
  const reloadedMemory = reloaded.node(memory);
  assert.equal(reloadedMemory.title, "A day out, fixed");
  assert.equal(reloadedMemory.note, "Rain instead");
  assert.equal(reloadedMemory.happenedDate, "2024-12-26");
  assert.equal(reloaded.node(event).title, "Birthday tea");
  assert.equal(reloaded.node(event).date, "2027-01-03");
  // The shared memory is still shared after the edit.
  assert.deepEqual(
    reloaded.memoryOwners(memory).map((o) => o.title),
    ["First", "Second"],
  );
});

test("edit: bad edits are refused — empty title, bad date, notification with no date", () => {
  const { store, memory, event, reminder } = buildVault();
  assert.throws(() => store.updateNode(memory, { title: "   " }), /title is needed/);
  assert.throws(
    () => store.updateNode(memory, { happenedDate: "32/13/2026" }),
    /happened date like/,
  );
  assert.throws(
    () => store.updateNode(event, { date: "", notify: true }),
    /Pick a date to be notified on/,
  );
  assert.throws(
    () => store.updateNode(reminder, { recursYearly: true }),
    /Only events can repeat/,
  );
  // A memory has no date of its own.
  assert.throws(() => store.updateNode(memory, { date: "2026-01-01" }), /no date of its own/);
  // Nothing was changed by the refused edits.
  assert.equal(store.node(memory).title, "A day out");
});

test("delete: a shared memory deleted for everyone, then undone, comes back whole", () => {
  const { store, first, second, memory } = buildVault();
  const label = store.deleteNode(memory);
  assert.match(label, /Deleted A day out/);
  assert.equal(store.node(memory), undefined);
  assert.deepEqual(store.personQuickView(first).memories, []);
  assert.deepEqual(store.personQuickView(second).memories, []);
  // Undo restores the same node, with the same id and both owners.
  assert.equal(store.undoLast(), label);
  assert.equal(store.node(memory).title, "A day out");
  assert.deepEqual(
    store.memoryOwners(memory).map((o) => o.title),
    ["First", "Second"],
  );
  assert.equal(store.undoLast(), null);
});

test("delete: removing a shared memory for one person only leaves it for the other", () => {
  const { store, first, second, memory } = buildVault();
  assert.equal(store.unlinkItemFromOwner(memory, second), true);
  assert.deepEqual(store.personQuickView(second).memories, []);
  assert.deepEqual(
    store.personQuickView(first).memories.map((m) => m.id),
    [memory],
  );
  // With one owner left, removing them is refused — not silently saved.
  assert.throws(
    () => store.unlinkItemFromOwner(memory, first),
    /at least one person/,
  );
  // Undo puts the removed link back.
  assert.match(store.undoLast() ?? "", /Removed A day out for Second/);
  assert.deepEqual(
    store.personQuickView(second).memories.map((m) => m.id),
    [memory],
  );
});

test("delete: removing a person keeps shared items and drops only their own", () => {
  const { store, first, second, memory } = buildVault();
  const sharedEvent = store.addEventForPeople(
    [first, second],
    "Together",
    "2027-02-01",
  );
  const solo = store.addMemory(first, "Just for First", "");
  const label = store.deleteNode(first);
  assert.match(label, /Deleted First/);
  assert.equal(store.node(first), undefined);
  // The shared memory and event stay for the second person.
  assert.deepEqual(
    store.personQuickView(second).memories.map((m) => m.id),
    [memory],
  );
  assert.deepEqual(
    store.personQuickView(second).events.map((e) => e.id),
    [sharedEvent],
  );
  // The solo memory and the relationship are gone.
  assert.equal(store.node(solo), undefined);
  assert.deepEqual(store.relationships(), []);
  // Undo brings the person, their solo memory and the relationship back.
  store.undoLast();
  assert.equal(store.node(first).title, "First");
  assert.equal(store.node(solo).title, "Just for First");
  assert.deepEqual(
    store.relationships().map((r) => r.label),
    ["Friend"],
  );
});

test("delete: removing an area keeps the people in it", () => {
  const { store, first } = buildVault();
  const home = store.branches().find((b) => b.title === "Home").id;
  store.deleteNode(home);
  assert.equal(store.node(home), undefined);
  assert.equal(store.node(first).title, "First");
  // The person keeps their other area.
  assert.deepEqual(
    store.branchesOfPerson(first).map((b) => b.title),
    ["Work"],
  );
  store.undoLast();
  assert.equal(store.node(home).title, "Home");
});

test("delete: the centre node cannot be deleted", () => {
  const { store } = buildVault();
  assert.throws(() => store.deleteNode(store.centre().id), /cannot be deleted/);
});

// --- 2. Search ---

test("search: finds titles, notes and tags, and says who each hit belongs to", () => {
  const { store, first, second, memory } = buildVault();
  store.addTag(memory, "holiday");
  const beach = store.addMemory(first, "Beach day", "Buckets and spades");
  const hits = store.search("holiday");
  assert.deepEqual(
    hits.map((h) => h.node.id),
    [memory],
  );
  assert.deepEqual(
    hits[0].owners.map((o) => o.title),
    ["First", "Second"],
  );
  assert.deepEqual(
    store.search("buckets").map((h) => h.node.id),
    [beach],
  );
  // "DAY" matches both memories and the "Birthday" event — the
  // search is case insensitive and covers titles.
  const dayEvent = store.personQuickView(first).events[0].id;
  assert.deepEqual(
    store.search("DAY").map((h) => h.node.id),
    [memory, dayEvent, beach],
  );
  // People are found by name too.
  assert.deepEqual(
    store.search("second").map((h) => h.node.id),
    [second],
  );
  assert.deepEqual(store.search(""), []);
  assert.deepEqual(store.search("nothing like this"), []);
});

// --- 3. Quick capture ---

test("quick capture: one line saved just for me, tidied up later through edit", async () => {
  const storage = memoryStorage();
  const { store } = buildVault();
  await store.attachStorage(storage);
  const id = store.addQuickCapture("Saw a red kite over the field");
  assert.equal(store.node(id).title, "Saw a red kite over the field");
  assert.equal(store.node(id).quickCapture, true);
  assert.deepEqual(
    store.quickCaptures().map((m) => m.id),
    [id],
  );
  // It persists.
  await store.saveNow();
  const reloaded = new VaultStore();
  await reloaded.attachStorage(storage);
  assert.deepEqual(
    reloaded.quickCaptures().map((m) => m.id),
    [id],
  );
  // Tidying it up (an edit) clears the flag.
  reloaded.updateNode(id, { note: "First one this year", quickCapture: false });
  assert.deepEqual(reloaded.quickCaptures(), []);
  assert.equal(reloaded.node(id).note, "First one this year");
});

// --- 4. On this day ---

test("on this day: memories from this day in past years, newest year first", () => {
  const { store, first } = buildVault();
  store.addMemory(first, "Christmas 2023", "", { happenedDate: "2023-12-25" });
  store.addMemory(first, "Boxing Day", "", { happenedDate: "2024-12-26" });
  store.addMemory(first, "No date at all", "");
  const hits = store.onThisDay("2026-12-25");
  assert.deepEqual(
    hits.map((h) => [h.memory.title, h.year]),
    [
      ["A day out", 2024],
      ["Christmas 2023", 2023],
    ],
  );
  // The Boxing Day memory is a different day, and the undated one
  // has no day to match — neither appears.
  assert.deepEqual(store.onThisDay("2026-12-26").map((h) => h.memory.title), [
    "Boxing Day",
  ]);
});

// --- 5. Favourites / pinned ---

test("pin: at most one pinned memory per person, pinned sorts first", () => {
  const { store, first, second } = buildVault();
  const older = store.addMemory(first, "Older memory", "");
  const newer = store.addMemory(first, "Newer memory", "");
  store.pinMemory(newer);
  assert.equal(store.node(newer).pinned, true);
  // Pinning another memory for the same person unpins the first.
  store.pinMemory(older);
  assert.equal(store.node(older).pinned, true);
  assert.equal(store.node(newer).pinned, false);
  // Pinned sorts first in the quick view, ahead of newer memories.
  assert.deepEqual(
    store.personQuickView(first).memories.map((m) => m.id),
    [older, newer, store.personQuickView(first).memories.find((m) => m.title === "A day out").id],
  );
  // A shared memory pinned for one owner is pinned for the other
  // too — it is one node — and unpins the second person's own pin.
  const secondPin = store.addMemory(second, "Second's own", "");
  store.pinMemory(secondPin);
  const shared = store.personQuickView(first).memories.find((m) => m.title === "A day out").id;
  store.pinMemory(shared);
  assert.equal(store.node(shared).pinned, true);
  assert.equal(store.node(secondPin).pinned, false);
  store.unpinMemory(shared);
  assert.equal(store.node(shared).pinned, false);
  const notAMemory = store.addEventForPeople([first], "Not a memory", "2027-03-01");
  assert.throws(() => store.pinMemory(notAMemory), /Only a memory can be pinned/);
});

// --- 6. Tags ---

test("tags: add, remove, dedupe without caring about case, list by use", () => {
  const { store, memory } = buildVault();
  store.addTag(memory, "holiday");
  store.addTag(memory, "Firsts");
  assert.throws(() => store.addTag(memory, "HOLIDAY"), /already on this memory/);
  assert.throws(() => store.addTag(memory, "   "), /Type a tag first/);
  assert.deepEqual(store.node(memory).tags, ["holiday", "Firsts"]);
  assert.deepEqual(
    store.allTags().map((t) => [t.tag, t.count]),
    [
      ["Firsts", 1],
      ["holiday", 1],
    ],
  );
  assert.deepEqual(
    store.memoriesWithTag("HOLIDAY").map((m) => m.id),
    [memory],
  );
  assert.equal(store.removeTag(memory, "holiday"), true);
  assert.equal(store.removeTag(memory, "holiday"), false);
  assert.deepEqual(store.node(memory).tags, ["Firsts"]);
  // Tags are memories only.
  const noTags = store.addEventForPeople([store.people()[0].id], "No tags here", "2027-03-01");
  assert.throws(() => store.addTag(noTags, "x"), /Only a memory can be tagged/);
});

// --- 7. Birthdays and recurring dates ---

test("recurring: a birthday is due every year on its day, only with notify on", () => {
  const { store, first, event } = buildVault();
  const birthday = store.addEventForPeople([first], "Birthday", "2024-01-02", "", {
    notify: true,
    recursYearly: true,
  });
  const plain = store.addEventForPeople([first], "One-off", "2027-01-02", "", {
    notify: true,
  });
  const quiet = store.addEventForPeople([first], "Quiet birthday", "2024-01-02", "", {
    notify: false,
    recursYearly: true,
  });
  // This year and next, on the day: the birthday is due, the
  // one-off is only due in its own year, the quiet one never is.
  // (The vault's own "Birthday" event, dated 2027-01-02 with
  // notify on, is due that day too.)
  assert.deepEqual(
    store.dueItems("2027-01-02").map((d) => d.item.id),
    [event, birthday, plain],
  );
  assert.deepEqual(
    store.dueItems("2028-01-02").map((d) => d.item.id),
    [birthday],
  );
  assert.deepEqual(store.dueItems("2027-01-03"), []);
  assert.ok(!store.dueItems("2027-01-02").some((d) => d.item.id === quiet));
  // A recurring event sorts by its next occurrence, not its stored
  // year: one stored in 2020, next due March 2027, sits ahead of a
  // one-off event in June 2027.
  const sorted = new VaultStore();
  sorted.addCentre("Me");
  const person = sorted.addPerson("First");
  const later = sorted.addEvent(person, "One-off in June", "2027-06-01");
  const recurring = sorted.addEvent(person, "Old birthday", "2020-03-01", "", {
    recursYearly: true,
  });
  assert.deepEqual(
    sorted.personQuickView(person).events.map((e) => e.id),
    [recurring, later],
  );
});

// --- Persistence of the new fields, and old saved vaults ---

test("persistence: pins, tags, recurrence and quick captures survive a reload", async () => {
  const storage = memoryStorage();
  const { store, memory, event } = buildVault();
  await store.attachStorage(storage);
  store.pinMemory(memory);
  store.addTag(memory, "holiday");
  store.updateNode(event, { recursYearly: true });
  const quick = store.addQuickCapture("A quick one");
  await store.saveNow();

  const reloaded = new VaultStore();
  await reloaded.attachStorage(storage);
  assert.equal(reloaded.node(memory).pinned, true);
  assert.deepEqual(reloaded.node(memory).tags, ["holiday"]);
  assert.equal(reloaded.node(event).recursYearly, true);
  assert.equal(reloaded.node(quick).quickCapture, true);
  assert.deepEqual(
    reloaded.personQuickView(reloaded.people()[0].id).memories[0].id,
    memory,
  );
});

test("persistence: a vault saved before Batch 2 loads, with the new fields defaulted", async () => {
  const storage = memoryStorage();
  const { store } = buildVault();
  // A Batch 1 snapshot has no pinned/tags/recursYearly/quickCapture
  // fields at all — strip them, as an old saved vault would have.
  const snapshot = store.toSnapshot();
  for (const node of snapshot.nodes) {
    delete node.pinned;
    delete node.tags;
    delete node.recursYearly;
    delete node.quickCapture;
  }
  await storage.setItem(VAULT_KEY, JSON.stringify(snapshot));
  const reloaded = new VaultStore();
  const status = await reloaded.attachStorage(storage);
  assert.equal(status.status, "loaded");
  assert.equal(reloaded.nodeCount, store.nodeCount);
  for (const node of reloaded.allNodes()) {
    assert.equal(node.pinned, false);
    assert.deepEqual(node.tags, []);
    assert.equal(node.recursYearly, false);
    assert.equal(node.quickCapture, false);
  }
  // And the new features work on the migrated vault.
  const memory = reloaded.allNodes().find((n) => n.kind === "memory").id;
  reloaded.pinMemory(memory);
  assert.equal(reloaded.node(memory).pinned, true);
});
