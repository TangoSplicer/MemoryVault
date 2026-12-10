import test from "node:test";
import assert from "node:assert/strict";
import { VaultStore } from "../src/lib/store.ts";
import {
  NODE_SIZE,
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

/**
 * Smallest edge-to-edge gap over every pair: centre distance minus
 * both radii. "No overlap" on its own was not enough — with an
 * 8-unit clearance the closest pair sat 8 units apart, about six
 * screen pixels, and still looked like one blob. A visible gap
 * means daylight you can actually see between two discs.
 */
function minEdgeGap(placed) {
  let worst = Infinity;
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      worst = Math.min(
        worst,
        d - (NODE_SIZE[a.node.kind] + NODE_SIZE[b.node.kind]) / 2,
      );
    }
  }
  return worst;
}

function assertVisibleGap(placed, label) {
  assert.ok(
    minEdgeGap(placed) >= 30,
    `${label}: two nodes are too close to tell apart ` +
      `(smallest edge-to-edge gap ${minEdgeGap(placed).toFixed(2)} units)`,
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
  assertVisibleGap(placed, "thirteen people in Home");
  // Thirteen people in one area is a crowded area (their spread
  // would be past 1.0 rad), so they wrap the full circle around
  // their area node instead of a wedge — the largest angular gap
  // between neighbours around the area node stays small, and the
  // area node moves out to the centre of that circle.
  const areaPos = placed.find((p) => p.node.kind === "branch");
  assert.ok(areaPos, "area node placed");
  const areaDist = Math.hypot(areaPos.x, areaPos.y);
  assert.ok(
    areaDist > 400,
    `area node must move out with a crowded group (got ${areaDist.toFixed(0)})`,
  );
  const around = placed
    .filter((p) => p.node.kind === "person")
    .map((p) => Math.atan2(p.y - areaPos.y, p.x - areaPos.x))
    .sort((a, b) => a - b);
  let maxGap = 0;
  for (let i = 0; i < around.length; i++) {
    const next = around[(i + 1) % around.length];
    const gap = ((next - around[i] + 2 * Math.PI) % (2 * Math.PI));
    maxGap = Math.max(maxGap, gap);
  }
  assert.ok(
    maxGap < 0.6,
    `people in a crowded area must cover the whole circle around their area node (largest gap ${maxGap.toFixed(2)} rad)`,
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
  assertVisibleGap(placed, "screenshot shape");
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

// --- The reported failure: nodes at the minimum distance still
// looked like one blob, and a relationship label was truncated ---

test("repulsion: Jason's vault shape has a visible gap between neighbours", () => {
  // The shape from the 18:23 screenshot on 8 December 2026: centre,
  // 2 areas, 13 people — five in Home, one in Work, seven with no
  // area — and one connected relationship web. Names here are
  // invented; only the shape is reproduced. On the build before
  // this fix the closest pair (two people in Home, and a Home
  // person with a no-area person) sat exactly at the minimum
  // distance with an 8-unit edge gap — about six screen pixels —
  // so they still looked like one blob.
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  const work = store.addBranch("Work");
  const ids = {};
  for (const n of ["Ann", "Beth", "Cara", "Dan", "Ella"]) {
    ids[n] = store.addPerson(n, [home]);
  }
  ids["Fred"] = store.addPerson("Fred", [work]);
  for (const n of ["Gus", "Hana", "Ivan", "June", "Karl", "Lena", "Milo"]) {
    ids[n] = store.addPerson(n);
  }
  const R = (a, b, l) => store.addRelationship(ids[a], ids[b], l);
  R("Gus", "Hana", "Husband");
  R("Gus", "Ann", "Father");
  R("Hana", "Ann", "Mother");
  R("Hana", "Cara", "Mother");
  R("Ann", "Cara", "Mother");
  R("Beth", "Cara", "Daughter");
  R("Cara", "Dan", "Daughter");
  R("Ivan", "June", "Brother");
  R("Ivan", "Karl", "Brother");
  R("June", "Karl", "Sister");
  R("June", "Lena", "Daughter");
  R("June", "Milo", "Daughter");
  R("Karl", "Lena", "Son");
  R("Karl", "Milo", "Son");
  R("Lena", "Milo", "Partner");
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  assert.equal(placed.length, 16);
  assertNoOverlap(placed, "Jason's vault shape");
  // The failure this test exists for: the closest pair must have
  // daylight between the discs, not just no overlap.
  assertVisibleGap(placed, "Jason's vault shape");
  // And the five people in Home must not all be squeezed to the
  // minimum: neighbours in Home keep a real gap too.
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const homePeople = ["Ann", "Beth", "Cara", "Dan", "Ella"]
    .map((n) => byId.get(ids[n]))
    .sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));
  for (let i = 0; i < homePeople.length - 1; i++) {
    const d = Math.hypot(
      homePeople[i].x - homePeople[i + 1].x,
      homePeople[i].y - homePeople[i + 1].y,
    );
    assert.ok(
      d >= 100,
      `neighbours in Home must keep a visible gap (got ${d.toFixed(1)})`,
    );
  }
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
  assert.ok(
    d >= minNodeDistance("person", "person") - 0.1,
    `coincident nodes must end a node apart (got ${d})`,
  );
});

test("repelNodes: the centre node is pinned when another node lands on it", () => {
  const centre = { node: { id: "n1", kind: "centre" }, x: 0, y: 0 };
  const person = { node: { id: "n2", kind: "person" }, x: 0, y: 0 };
  const settled = repelNodes([centre, person]);
  assert.equal(settled[0].x, 0);
  assert.equal(settled[0].y, 0);
  const d = Math.hypot(settled[1].x, settled[1].y);
  assert.ok(
    d >= minNodeDistance("centre", "person") - 0.1,
    `a person on the centre must be pushed a node away (got ${d})`,
  );
});
