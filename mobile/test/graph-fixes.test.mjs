import test from "node:test";
import assert from "node:assert/strict";
import { VaultStore } from "../src/lib/store.ts";
import {
  chooseBranchAngles,
  layoutGraph,
  personClusterOrder,
  relationshipEdgesFor,
} from "../src/lib/graph.ts";

// Node 24 strips types, so the .ts sources can be imported directly
// and exercised for real — not just grepped for strings.
// Names here are invented test data only; the vault itself starts
// empty and no relationship is ever pre-filled.

function angleOf(placed, id) {
  const p = placed.find((q) => q.node.id === id);
  return Math.atan2(p.y, p.x);
}

function angularDistance(a, b) {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return d > Math.PI ? 2 * Math.PI - d : d;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** A branch node is 84 wide: its centre must stay clear of any line it is not an endpoint of. */
function branchClearsLines(store) {
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const structural = store.allEdges();
  const rel = relationshipEdgesFor(store.allNodes(), store.relationships());
  for (const p of placed) {
    if (p.node.kind !== "branch") continue;
    for (const e of [...structural, ...rel]) {
      if (e.from === p.node.id || e.to === p.node.id) continue;
      const from = byId.get(e.from);
      const to = byId.get(e.to);
      if (!from || !to) continue;
      const d = distToSegment(p.x, p.y, from.x, from.y, to.x, to.y);
      assert.ok(
        d >= 50,
        `area ${p.node.title} sits ${d.toFixed(0)}px from a line it is not on`,
      );
    }
  }
  return placed;
}

// --- 1. An area added after people exist must not land on them ---

test("area added later: it lands in a gap, not on a person or a connection", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const first = store.addPerson("First");
  const second = store.addPerson("Second");
  const third = store.addPerson("Third");
  store.addRelationship(first, second, "Brother");
  store.addRelationship(second, third, "Sister");
  const work = store.addBranch("Work");
  const placed = branchClearsLines(store);
  // And directly: the area's angle is well away from every
  // no-area person's angle — it is not on their radial line.
  const branchAngle = angleOf(placed, work);
  for (const id of [first, second, third]) {
    assert.ok(
      angularDistance(branchAngle, angleOf(placed, id)) >= 0.3,
      "new area must not sit on a person's radial line",
    );
  }
  // Adding a second area later must not land on one either.
  store.addBranch("Home");
  branchClearsLines(store);
});

test("area added later: the first area used to sit exactly on the first person", () => {
  // Before the fix the first branch always took angle -PI/2, which
  // is exactly where the first person without an area sits, so the
  // area node landed on that person's line. The chooser must put it
  // in a gap instead.
  const angles = chooseBranchAngles(1, [-Math.PI / 2, Math.PI / 2], []);
  assert.ok(
    angularDistance(angles[0], -Math.PI / 2) >= 0.3,
    "branch angle must avoid the person's angle",
  );
  assert.ok(
    angularDistance(angles[0], Math.PI / 2) >= 0.3,
    "branch angle must avoid the other person's angle",
  );
});

// --- Connected groups stay together on the graph ---

test("graph: people linked by relationships sit next to each other, not opposite", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  // Created interleaved, so creation order would scatter them:
  // A, X, B, Y — A is linked to B, X is linked to Y.
  const a = store.addPerson("Alex");
  const x = store.addPerson("Xander");
  const b = store.addPerson("Beth");
  const y = store.addPerson("Yara");
  store.addRelationship(a, b, "Brother");
  store.addRelationship(x, y, "Sister");
  const ordered = personClusterOrder(
    store.people(),
    store.relationships(),
    store.allEdges(),
  ).map((p) => p.id);
  // Linked pairs are adjacent in the circular order.
  const index = new Map(ordered.map((id, i) => [id, i]));
  const adjacent = (p, q) => {
    const d = Math.abs(index.get(p) - index.get(q));
    return d === 1 || d === ordered.length - 1;
  };
  assert.ok(adjacent(a, b), "Alex and Beth must be adjacent");
  assert.ok(adjacent(x, y), "Xander and Yara must be adjacent");

  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  // On the ring, a linked pair is closer than an unlinked pair.
  const ab = angularDistance(angleOf(placed, a), angleOf(placed, b));
  const ax = angularDistance(angleOf(placed, a), angleOf(placed, x));
  assert.ok(ab < ax, "linked people must be nearer than unlinked ones");
  // And the relationship line between them does not cross the centre.
  const pa = placed.find((p) => p.node.id === a);
  const pb = placed.find((p) => p.node.id === b);
  assert.ok(
    distToSegment(0, 0, pa.x, pa.y, pb.x, pb.y) > 100,
    "a relationship line between neighbours must not cross the centre",
  );
});

test("graph: a family spread over the ring clusters together, areas stay clear", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  // Twelve people, created in an interleaved order, in three
  // family clusters — the shape of a twelve-person family tree.
  const names = [
    "Greg", "Joel", "Erin", "Lena", "Molly", "Jonah",
    "June", "Amy", "Miles", "Toby", "Daisy", "Caleb",
  ];
  const ids = Object.fromEntries(
    names.map((n) => [n, store.addPerson(n)]),
  );
  store.addRelationship(ids.Greg, ids.Erin, "Father");
  store.addRelationship(ids.Greg, ids.Molly, "Father");
  store.addRelationship(ids.Erin, ids.Molly, "Sister");
  store.addRelationship(ids.Joel, ids.Lena, "Husband");
  store.addRelationship(ids.Jonah, ids.June, "Partner");
  store.addRelationship(ids.Miles, ids.Amy, "Brother");
  store.addRelationship(ids.Toby, ids.Daisy, "Brother");
  store.addRelationship(ids.Daisy, ids.Caleb, "Sister");
  store.addBranch("Work");
  store.addBranch("Home");
  const placed = branchClearsLines(store);
  // Each linked pair is nearer on the ring than the average pair.
  const angles = new Map(
    placed.map((p) => [p.node.id, Math.atan2(p.y, p.x)]),
  );
  const linked = [
    [ids.Greg, ids.Erin],
    [ids.Greg, ids.Molly],
    [ids.Joel, ids.Lena],
    [ids.Jonah, ids.June],
  ];
  for (const [p, q] of linked) {
    const d = angularDistance(angles.get(p), angles.get(q));
    assert.ok(
      d <= Math.PI / 2,
      "linked people must sit within a quarter of the ring of each other",
    );
  }
});

test("graph: people in the same area are ordered by their connected group", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  const a = store.addPerson("Alex", [home]);
  const x = store.addPerson("Xander", [home]);
  const b = store.addPerson("Beth", [home]);
  store.addRelationship(a, b, "Brother");
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const ab = angularDistance(angleOf(placed, a), angleOf(placed, b));
  const ax = angularDistance(angleOf(placed, a), angleOf(placed, x));
  assert.ok(ab < ax, "linked people in one area must sit nearer each other");
});

// --- 2. Add a person to an area after they were created ---

test("areas after creation: add and remove a person, including their last area", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  const work = store.addBranch("Work");
  const alex = store.addPerson("Alex");
  assert.deepEqual(store.branchesOfPerson(alex), []);
  assert.equal(store.addPersonToArea(alex, home), true);
  assert.deepEqual(
    store.branchesOfPerson(alex).map((b) => b.title),
    ["Home"],
  );
  assert.equal(store.addPersonToArea(alex, home), false);
  assert.equal(store.addPersonToArea(alex, work), true);
  assert.deepEqual(
    store.branchesOfPerson(alex).map((b) => b.title),
    ["Home", "Work"],
  );
  // On the graph they now sit between their two areas.
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const homeAngle = angleOf(placed, home);
  const workAngle = angleOf(placed, work);
  const personAngle = angleOf(placed, alex);
  assert.ok(
    angularDistance(personAngle, homeAngle) <= Math.PI / 2 + 0.01 &&
      angularDistance(personAngle, workAngle) <= Math.PI / 2 + 0.01,
    "a person in two areas must sit between them",
  );
  // Removing one area leaves the other; removing the last leaves a
  // person with no area — still in the vault, never stranded.
  assert.equal(store.removePersonFromArea(alex, home), true);
  assert.deepEqual(
    store.branchesOfPerson(alex).map((b) => b.title),
    ["Work"],
  );
  assert.equal(store.removePersonFromArea(alex, work), true);
  assert.deepEqual(store.branchesOfPerson(alex), []);
  assert.ok(store.node(alex), "the person must still exist");
  assert.equal(store.removePersonFromArea(alex, work), false);
});

// --- 3. One label, several people, for a relationship ---

test("relationships: one label for several people at once, duplicates skipped only for that one", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const mum = store.addPerson("Mum");
  const first = store.addPerson("First");
  const second = store.addPerson("Second");
  const third = store.addPerson("Third");
  // A mother of two children, entered once.
  const done = store.addRelationships(mum, [first, second], "Mother");
  assert.equal(done.saved.length, 2);
  assert.deepEqual(done.skipped, []);
  assert.deepEqual(store.relationshipPhrases(mum), [
    "Mother of First",
    "Mother of Second",
  ]);
  assert.deepEqual(store.relationshipPhrases(first), [
    "Mum is the mother of First",
  ]);
  // One of them already has it, the other does not: the duplicate is
  // skipped and the new one is still saved.
  const again = store.addRelationships(mum, [first, third], "Mother");
  assert.equal(again.saved.length, 1);
  assert.equal(again.skipped.length, 1);
  assert.equal(again.skipped[0].toId, first);
  assert.equal(store.relationships().length, 3);
  // A missing label is still refused for the whole save.
  assert.throws(() => store.addRelationships(mum, [first], "  "), /label/);
  // The single-person call is unchanged.
  assert.throws(
    () => store.addRelationship(mum, first, "Mother"),
    /already saved/,
  );
});

// --- 4. Quick capture: who, what kind, and a date, in the one entry ---

test("quick capture: a memory for two people with a happened date", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const first = store.addPerson("First");
  const second = store.addPerson("Second");
  const id = store.addQuickCapture("A day out", {
    kind: "memory",
    ownerIds: [first, second],
    date: "2024-12-25",
  });
  const node = store.node(id);
  assert.equal(node.kind, "memory");
  assert.equal(node.happenedDate, "2024-12-25");
  assert.equal(node.quickCapture, true);
  assert.ok(store.personQuickView(first).memories.some((m) => m.id === id));
  assert.ok(store.personQuickView(second).memories.some((m) => m.id === id));
  assert.ok(!store.centreQuickView().memories.some((m) => m.id === id));
});

test("quick capture: an event with a date and a reminder for one person", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const first = store.addPerson("First");
  const second = store.addPerson("Second");
  const event = store.addQuickCapture("Birthday tea", {
    kind: "event",
    ownerIds: [first],
    date: "2027-01-02",
    notify: true,
  });
  assert.equal(store.node(event).kind, "event");
  assert.equal(store.node(event).date, "2027-01-02");
  assert.equal(store.node(event).notify, true);
  const reminder = store.addQuickCapture("Buy a card", {
    kind: "reminder",
    ownerIds: [second],
    date: "2027-01-01",
  });
  assert.equal(store.node(reminder).kind, "reminder");
  assert.ok(store.quickCaptures().some((n) => n.id === event));
  assert.ok(store.quickCaptures().some((n) => n.id === reminder));
  // A reminder belongs to exactly one owner — two is refused.
  assert.throws(
    () =>
      store.addQuickCapture("Too many", {
        kind: "reminder",
        ownerIds: [first, second],
      }),
    /one person/,
  );
  // A notification with no date is refused, and a bad date too.
  assert.throws(
    () =>
      store.addQuickCapture("No date", {
        kind: "event",
        notify: true,
      }),
    /notified/,
  );
  assert.throws(
    () =>
      store.addQuickCapture("Bad date", {
        kind: "event",
        date: "32/13/2026",
      }),
    /date like/,
  );
  // The old one-line call still works: a memory, just for me.
  const plain = store.addQuickCapture("Just a line");
  assert.equal(store.node(plain).kind, "memory");
  assert.deepEqual(
    store.centreQuickView().memories.map((m) => m.id),
    [plain],
  );
});
