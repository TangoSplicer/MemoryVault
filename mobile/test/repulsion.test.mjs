import test from "node:test";
import assert from "node:assert/strict";
import { VaultStore } from "../src/lib/store.ts";
import {
  layoutGraph,
  minNodeDistance,
  repelNodes,
} from "../src/lib/graph.ts";

// Node 24 strips types, so the .ts sources can be imported directly
// and exercised for real — not just grepped for strings.
// Names here are invented test data only; the vault itself starts
// empty and no relationship is ever pre-filled.

/**
 * Smallest (distance − minimum distance) over every pair of placed
 * nodes. Must stay at or above −0.1: the repulsion guarantee runs
 * until the largest remaining overlap is at most 0.05 layout units,
 * and the last fraction is floating-point noise in the distance
 * itself (nodes are 64–96 wide, so a tenth of a unit is invisible).
 */
function minGap(placed) {
  let worst = Infinity;
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      worst = Math.min(
        worst,
        d - minNodeDistance(a.node.kind, b.node.kind),
      );
    }
  }
  return worst;
}

function assertNoOverlap(placed, label) {
  assert.ok(
    minGap(placed) >= -0.1,
    `${label}: two nodes are closer than their minimum distance ` +
      `(shortest gap ${minGap(placed).toFixed(2)})`,
  );
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function angleOf(placed, id) {
  const p = placed.find((q) => q.node.id === id);
  return Math.atan2(p.y, p.x);
}

// --- Diagnosis: thirteen people in one area used to pile up ---

test("repulsion: thirteen people in one area do not overlap", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  store.addBranch("Work");
  const names = [
    "Alex", "Beth", "Carl", "Dana", "Eli", "Faye", "Gus",
    "Hana", "Ivan", "June", "Karl", "Lena", "Milo",
  ];
  const ids = names.map((n) => store.addPerson(n, [home]));
  store.addRelationship(ids[0], ids[1], "Husband");
  store.addRelationship(ids[1], ids[2], "Mother");
  store.addRelationship(ids[1], ids[3], "Mother");
  store.addRelationship(ids[4], ids[5], "Brother");
  store.addRelationship(ids[6], ids[7], "Sister");
  store.addRelationship(ids[8], ids[9], "Father");
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  // Before the fix this shape had 23 overlapping pairs, the
  // closest two people 42 units apart where 84 are needed.
  assertNoOverlap(placed, "thirteen people in Home");
  // And they are no longer squeezed into the old fixed ±0.45 rad
  // spread: thirteen people need about 1.8 rad of arc to sit one
  // node apart on the ring.
  const angles = placed
    .filter((p) => p.node.kind === "person")
    .map((p) => Math.atan2(p.y, p.x));
  const spread = Math.max(...angles) - Math.min(...angles);
  assert.ok(
    spread > 1.5,
    `people in one area must spread wider than the old 0.9 rad (got ${spread.toFixed(2)})`,
  );
});

test("repulsion: adding people to Home one at a time never piles them up", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  const names = ["Alex", "Beth", "Carl", "Dana", "Eli", "Faye", "Gus", "Hana"];
  for (const name of names) {
    store.addPerson(name, [home]);
    const placed = layoutGraph(
      store.allNodes(),
      store.allEdges(),
      store.relationships(),
    );
    assertNoOverlap(placed, `after adding ${name} to Home`);
  }
});

// --- The screenshot shape: 13 people, 2 areas, relationships ---

test("repulsion: the screenshot shape has no overlapping nodes", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  const work = store.addBranch("Work");
  // 13 people: most in Home, some in Work, a couple with no area —
  // the shape of the reported graph (16 nodes, 2 areas, 13 people).
  const inHome = ["Alex", "Beth", "Carl", "Dana", "Eli", "Faye", "Gus", "Hana"];
  const inWork = ["Ivan", "June", "Karl"];
  const noArea = ["Lena", "Milo"];
  const ids = {};
  for (const n of inHome) ids[n] = store.addPerson(n, [home]);
  for (const n of inWork) ids[n] = store.addPerson(n, [work]);
  for (const n of noArea) ids[n] = store.addPerson(n);
  store.addRelationship(ids.Alex, ids.Beth, "Husband");
  store.addRelationship(ids.Beth, ids.Carl, "Mother");
  store.addRelationship(ids.Beth, ids.Dana, "Mother");
  store.addRelationship(ids.Eli, ids.Faye, "Brother");
  store.addRelationship(ids.Gus, ids.Hana, "Sister");
  store.addRelationship(ids.Ivan, ids.June, "Father");
  store.addRelationship(ids.Karl, ids.Lena, "Partner");
  store.addRelationship(ids.Milo, ids.Alex, "Son");
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  assert.equal(placed.length, 16);
  assertNoOverlap(placed, "screenshot shape");
  // Nobody is flung off the canvas by the repulsion.
  for (const p of placed) {
    assert.ok(
      Math.hypot(p.x, p.y) <= 1200,
      `${p.node.title} must stay within the canvas`,
    );
  }
  // The centre node never moves.
  const centre = placed.find((p) => p.node.kind === "centre");
  assert.equal(centre.x, 0);
  assert.equal(centre.y, 0);
});

// --- Determinism and the centre node ---

test("repulsion is deterministic: the same vault draws the same way twice", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  const names = ["Alex", "Beth", "Carl", "Dana", "Eli", "Faye", "Gus"];
  const ids = names.map((n) => store.addPerson(n, [home]));
  store.addRelationship(ids[0], ids[1], "Husband");
  store.addRelationship(ids[2], ids[3], "Sister");
  const first = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const second = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  assert.deepEqual(
    second.map((p) => [p.node.id, p.x, p.y]),
    first.map((p) => [p.node.id, p.x, p.y]),
  );
});

test("repulsion: the centre node never moves, even in a crowded vault", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  for (let i = 0; i < 10; i++) {
    store.addPerson(`Person${i}`, [home]);
    store.addMemoryForCentre(`Centre memory ${i}`);
  }
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const centre = placed.find((p) => p.node.kind === "centre");
  assert.equal(centre.x, 0);
  assert.equal(centre.y, 0);
  assertNoOverlap(placed, "crowded vault with centre items");
});

// --- Repulsion must not break the earlier placement guarantees ---

test("repulsion: a shared memory still sits between its owners", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const first = store.addPerson("First");
  const second = store.addPerson("Second");
  const memory = store.addMemoryForPeople(
    [first, second],
    "A day out",
    "A note",
  );
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  assertNoOverlap(placed, "shared memory");
  // Neither owner's edge to the memory runs through the centre.
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const m = byId.get(memory);
  for (const ownerId of [first, second]) {
    const o = byId.get(ownerId);
    assert.ok(
      distToSegment(0, 0, o.x, o.y, m.x, m.y) > 100,
      "an owner's edge to a shared memory must not cross the centre",
    );
  }
});

test("repulsion: many items of one person, and many centre items, do not overlap", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const person = store.addPerson("Alex");
  for (let i = 0; i < 8; i++) {
    store.addMemory(person, `Memory ${i}`, `Note ${i}`);
  }
  for (let i = 0; i < 12; i++) {
    store.addMemoryForCentre(`Centre memory ${i}`);
  }
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  assertNoOverlap(placed, "many items of one person plus centre items");
});

// --- repelNodes on its own ---

test("repelNodes: two nodes on exactly the same point are separated, deterministically", () => {
  const a = { node: { id: "n1", kind: "person" }, x: 100, y: 100 };
  const b = { node: { id: "n2", kind: "person" }, x: 100, y: 100 };
  const first = repelNodes([a, b]);
  const second = repelNodes([a, b]);
  assert.deepEqual(second, first);
  const d = Math.hypot(first[0].x - first[1].x, first[0].y - first[1].y);
  assert.ok(d >= 84 - 0.1, `coincident nodes must end a node apart (got ${d})`);
});

test("repelNodes: the centre node is pinned when another node lands on it", () => {
  const centre = { node: { id: "n1", kind: "centre" }, x: 0, y: 0 };
  const person = { node: { id: "n2", kind: "person" }, x: 0, y: 0 };
  const settled = repelNodes([centre, person]);
  assert.equal(settled[0].x, 0);
  assert.equal(settled[0].y, 0);
  const d = Math.hypot(settled[1].x, settled[1].y);
  assert.ok(d >= 94 - 0.1, `a person on the centre must be pushed a node away (got ${d})`);
});
