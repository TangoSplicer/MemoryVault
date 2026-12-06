import test from "node:test";
import assert from "node:assert/strict";
import { VaultStore } from "../src/lib/store.ts";
import { applyFilters, EMPTY_FILTERS, layoutGraph } from "../src/lib/graph.ts";

// Node 24 strips types, so the .ts sources can be imported directly
// and exercised for real — not just grepped for strings.

function setup() {
  const store = new VaultStore();
  store.addCentre("Me");
  const first = store.addPerson("First");
  const second = store.addPerson("Second");
  return { store, first, second };
}

test("link a person to an existing memory: one shared node, in both quick views", () => {
  const { store, first, second } = setup();
  const memory = store.addMemoryForPeople([first], "A day out", "Good weather", {
    happenedDate: "2026-12-25",
  });
  assert.equal(store.nodeCount, 4);

  // Afterwards, someone else turns out to have been there too.
  assert.equal(store.linkMemoryToOwner(memory, second), true);
  // Still one node — not a copy.
  assert.equal(store.nodeCount, 4);
  assert.deepEqual(
    store.memoryOwners(memory).map((o) => o.title).sort(),
    ["First", "Second"],
  );
  assert.deepEqual(
    store.personQuickView(first).memories.map((m) => m.id),
    [memory],
  );
  assert.deepEqual(
    store.personQuickView(second).memories.map((m) => m.id),
    [memory],
  );
});

test("link a person to an existing memory: the centre node can be linked too", () => {
  const { store, first } = setup();
  const memory = store.addMemoryForPeople([first], "A day out", "");
  store.linkMemoryToOwner(memory, store.centre().id);
  assert.deepEqual(
    store.centreQuickView().memories.map((m) => m.id),
    [memory],
  );
  assert.deepEqual(
    store.memoryOwners(memory).map((o) => o.title),
    ["Me", "First"],
  );
});

test("link a person to an existing memory: duplicates, non-memories and non-people are refused", () => {
  const { store, first, second } = setup();
  const memory = store.addMemoryForPeople([first], "A day out", "");
  const edgesBefore = store.allEdges().length;
  assert.throws(
    () => store.linkMemoryToOwner(memory, first),
    /already linked to this memory/,
  );
  assert.equal(store.allEdges().length, edgesBefore);
  assert.equal(store.nodeCount, 4);

  // An event is not a memory — only memories can be linked after
  // they are saved. Events are deliberately not extended here.
  const event = store.addEventForPeople([first], "Lunch", "2026-12-01", "");
  assert.throws(
    () => store.linkMemoryToOwner(event, second),
    /only memories can be linked/,
  );
  // An area is not a person or the centre node.
  const area = store.addBranch("Home");
  assert.throws(
    () => store.linkMemoryToOwner(memory, area),
    /not in the vault/,
  );
  // A missing memory.
  assert.throws(() => store.linkMemoryToOwner("n99", second), /not in the vault/);
});

test("unlink a person from a memory: they leave the quick view, the memory stays", () => {
  const { store, first, second } = setup();
  const memory = store.addMemoryForPeople([first], "A day out", "");
  store.linkMemoryToOwner(memory, second);
  assert.equal(store.unlinkMemoryFromOwner(memory, second), true);
  assert.deepEqual(store.personQuickView(second).memories, []);
  assert.deepEqual(
    store.personQuickView(first).memories.map((m) => m.id),
    [memory],
  );
  assert.equal(store.nodeCount, 4);
  // Unlinking someone who was never linked is a no-op, not an error.
  assert.equal(store.unlinkMemoryFromOwner(memory, second), false);
});

test("unlink a person from a memory: the last owner cannot be removed", () => {
  const { store, first, second } = setup();
  const memory = store.addMemoryForPeople([first], "A day out", "");
  assert.throws(
    () => store.unlinkMemoryFromOwner(memory, first),
    /at least one person/,
  );
  // Nothing was removed by the refused write.
  assert.deepEqual(
    store.personQuickView(first).memories.map((m) => m.id),
    [memory],
  );
  // Link someone else first, then the first person can leave.
  store.linkMemoryToOwner(memory, second);
  assert.equal(store.unlinkMemoryFromOwner(memory, first), true);
  assert.deepEqual(
    store.memoryOwners(memory).map((o) => o.title),
    ["Second"],
  );
});

test("link a person to an existing memory: the graph shows it under both people", () => {
  const { store, first, second } = setup();
  const memory = store.addMemoryForPeople([first], "A day out", "");
  store.linkMemoryToOwner(memory, second);
  // One edge from each owner to the same memory node.
  const edges = store
    .allEdges()
    .filter((e) => e.to === memory);
  assert.deepEqual(
    edges.map((e) => e.from).sort(),
    [first, second].sort(),
  );
  // Filtering by the second person shows the memory, with the
  // second person kept as its ancestor — never floating alone.
  const filtered = applyFilters(store.allNodes(), store.allEdges(), {
    ...EMPTY_FILTERS,
    persons: [second],
  });
  assert.ok(filtered.nodes.some((n) => n.id === memory));
  assert.ok(filtered.nodes.some((n) => n.id === second));
  // The layout places the memory once, not twice.
  const placed = layoutGraph(store.allNodes(), store.allEdges());
  assert.equal(placed.filter((p) => p.node.id === memory).length, 1);
});

// Shortest distance from a point to a line segment — used to check
// an edge does not run through the centre node.
function distanceToSegment(
  px,
  py,
  x1,
  y1,
  x2,
  y2,
) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(
    0,
    Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)),
  );
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

test("link a person to an existing memory: the graph places it between its two people, not through the centre", () => {
  // Two people in different areas, so their rings are at different
  // angles (Home -90°, Work 30° with a third area present). Before
  // the fix the memory ended up on the last owner's ring and the
  // other owner's edge ran straight across the canvas, through the
  // centre node — even though the centre was never linked to it.
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  store.addBranch("Work");
  store.addBranch("Health");
  const first = store.addPerson("First", [home]);
  const work = store.branches().find((b) => b.title === "Work").id;
  const second = store.addPerson("Second", [work]);
  const memory = store.addMemoryForPeople([first], "A day out", "");
  store.linkMemoryToOwner(memory, second);
  assert.deepEqual(
    store.memoryOwners(memory).map((o) => o.title),
    ["First", "Second"],
  );
  const placed = new Map(
    layoutGraph(store.allNodes(), store.allEdges()).map((p) => [p.node.id, p]),
  );
  const mem = placed.get(memory);
  const p1 = placed.get(first);
  const p2 = placed.get(second);
  // Still on the items ring, halfway between the two owners' angles
  // (-90° and 30° average to -30°).
  assert.ok(Math.abs(Math.hypot(mem.x, mem.y) - 800) < 1);
  assert.ok(Math.abs(Math.atan2(mem.y, mem.x) - (-Math.PI / 6)) < 0.05);
  // Roughly the same distance from each owner — not sitting on one
  // person's ring with a long edge from the other.
  const d1 = Math.hypot(mem.x - p1.x, mem.y - p1.y);
  const d2 = Math.hypot(mem.x - p2.x, mem.y - p2.y);
  assert.ok(Math.abs(d1 - d2) < 50, `distances ${d1} vs ${d2}`);
  // Neither owner's edge to the memory passes through the centre.
  assert.ok(distanceToSegment(0, 0, p1.x, p1.y, mem.x, mem.y) > 100);
  assert.ok(distanceToSegment(0, 0, p2.x, p2.y, mem.x, mem.y) > 100);
});

test("link a person to an existing memory: opposite owners still miss the centre", () => {
  // Two people with no areas sit opposite each other (-90° and
  // 90°), so the average of their angles cancels out. The memory
  // must still sit between them, not on one owner's ring with the
  // other owner's edge running through the centre.
  const { store, first, second } = setup();
  const memory = store.addMemoryForPeople([first], "A day out", "");
  store.linkMemoryToOwner(memory, second);
  const placed = new Map(
    layoutGraph(store.allNodes(), store.allEdges()).map((p) => [p.node.id, p]),
  );
  const mem = placed.get(memory);
  const p1 = placed.get(first);
  const p2 = placed.get(second);
  assert.ok(Math.abs(Math.hypot(mem.x, mem.y) - 800) < 1);
  const d1 = Math.hypot(mem.x - p1.x, mem.y - p1.y);
  const d2 = Math.hypot(mem.x - p2.x, mem.y - p2.y);
  assert.ok(Math.abs(d1 - d2) < 50, `distances ${d1} vs ${d2}`);
  assert.ok(distanceToSegment(0, 0, p1.x, p1.y, mem.x, mem.y) > 100);
  assert.ok(distanceToSegment(0, 0, p2.x, p2.y, mem.x, mem.y) > 100);
});

test("a memory with one owner still rings that person; a centre-shared memory still rings the centre", () => {
  const { store, first, second } = setup();
  const single = store.addMemoryForPeople([first], "Just us", "");
  const shared = store.addMemoryForPeople([first], "With me too", "");
  store.linkMemoryToOwner(shared, store.centre().id);
  const placed = new Map(
    layoutGraph(store.allNodes(), store.allEdges()).map((p) => [p.node.id, p]),
  );
  const p1 = placed.get(first);
  // Single-owner memory: on the items ring around its person.
  const s = placed.get(single);
  assert.ok(Math.abs(Math.hypot(s.x, s.y) - 800) < 1);
  assert.ok(Math.hypot(s.x - p1.x, s.y - p1.y) < 300);
  // Centre-shared memory: still ringed around the centre at 170,
  // as designed — the centre really is an owner here.
  const c = placed.get(shared);
  assert.ok(Math.abs(Math.hypot(c.x, c.y) - 170) < 1);
  assert.deepEqual(
    store.memoryOwners(shared).map((o) => o.title),
    ["Me", "First"],
  );
  void second;
});
