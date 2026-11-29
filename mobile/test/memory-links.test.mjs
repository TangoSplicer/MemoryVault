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
