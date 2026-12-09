import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VaultStore } from "../src/lib/store.ts";
import {
  crowdedAreaCircle,
  layoutGraph,
  minNodeDistance,
  REL_LABEL_ZOOM,
} from "../src/lib/graph.ts";
import {
  FAMILY_SLOTS,
  builderRelationship,
  generationLabel,
  pedigreeGenerations,
  treePromptForRelationship,
} from "../src/lib/family.ts";
import { RELATIONSHIP_SUGGESTIONS } from "../src/lib/store.ts";

// Names here are invented test data only; the vault itself starts
// empty and no relationship is ever pre-filled.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");

function minGap(placed) {
  let worst = Infinity;
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      worst = Math.min(worst, d - minNodeDistance(a.node.kind, b.node.kind));
    }
  }
  return worst;
}

function assertNoOverlap(placed, label) {
  assert.ok(
    minGap(placed) >= -0.1,
    `${label}: two nodes are closer than their minimum distance (shortest gap ${minGap(placed).toFixed(2)})`,
  );
}

function assertVisibleGap(placed, label) {
  let worst = Infinity;
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      worst = Math.min(worst, d - 32 - 32);
    }
  }
  assert.ok(
    worst >= 40 - 0.1,
    `${label}: closest pair must have at least 40 units of daylight (got ${worst.toFixed(2)})`,
  );
}

/** Largest angular gap between neighbours around a centre point. */
function maxAngularGap(placed, cx, cy) {
  const angles = placed
    .map((p) => Math.atan2(p.y - cy, p.x - cx))
    .sort((a, b) => a - b);
  let maxGap = 0;
  for (let i = 0; i < angles.length; i++) {
    const next = angles[(i + 1) % angles.length];
    const gap = (next - angles[i] + 2 * Math.PI) % (2 * Math.PI);
    maxGap = Math.max(maxGap, gap);
  }
  return maxGap;
}

/** A small family vault: centre + partner, two children, mother,
 *  grandmother, great-grandmother and a grandchild — all on the
 *  tree — plus one off-tree friend. */
function makeFamily() {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  const partnerId = store.addPerson("Partner", [family]);
  const childAId = store.addPerson("Child A", [family]);
  const childBId = store.addPerson("Child B", [family]);
  const motherId = store.addPerson("Mum", [family]);
  const grandmotherId = store.addPerson("Gran", [family]);
  const greatId = store.addPerson("Great Gran", [family]);
  const grandchildId = store.addPerson("Grandchild", [family]);
  const friendId = store.addPerson("Friend", [family]);
  store.addRelationship(partnerId, centreId, "Wife");
  store.addRelationship(childAId, centreId, "Daughter");
  store.addRelationship(childBId, centreId, "Son");
  store.addRelationship(motherId, centreId, "Mother");
  store.addRelationship(grandmotherId, centreId, "Grandmother");
  store.addRelationship(greatId, motherId, "Grandmother");
  store.addRelationship(grandchildId, childAId, "Son");
  store.addRelationship(friendId, centreId, "Friend");
  for (const id of [
    partnerId, childAId, childBId, motherId, grandmotherId, greatId, grandchildId,
  ]) {
    store.setOnTree(id, true);
  }
  return {
    store,
    centreId,
    partnerId,
    childAId,
    childBId,
    motherId,
    grandmotherId,
    greatId,
    grandchildId,
    friendId,
  };
}

// --- A: full-circle crowded areas, growing circle ---

test("crowdedAreaCircle: radius grows with headcount from the 116-unit minimum", () => {
  // peopleRadius = ceil(count × 116 / 2π), floored at 240 and
  // capped at 480 — no magic numbers, it is the radius a circle
  // needs so neighbours sit at least 116 units apart.
  assert.deepEqual(crowdedAreaCircle(5), { peopleRadius: 240, areaRadius: 480 });
  assert.deepEqual(crowdedAreaCircle(13), { peopleRadius: 241, areaRadius: 481 });
  assert.deepEqual(crowdedAreaCircle(20), { peopleRadius: 370, areaRadius: 610 });
  assert.deepEqual(crowdedAreaCircle(30), { peopleRadius: 480, areaRadius: 720 });
});

test("graph: thirteen people in one area wrap the full circle with a visible gap", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  const names = [
    "Alex", "Beth", "Carl", "Dana", "Eli", "Faye", "Gus",
    "Hana", "Ivan", "June", "Karl", "Lena", "Milo",
  ];
  const ids = names.map((n) => store.addPerson(n, [home]));
  store.addRelationship(ids[0], ids[1], "Husband");
  store.addRelationship(ids[1], ids[2], "Mother");
  store.addRelationship(ids[1], ids[3], "Mother");
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  assertNoOverlap(placed, "thirteen people in Home");
  assertVisibleGap(placed, "thirteen people in Home");
  const areaPos = placed.find((p) => p.node.kind === "branch");
  assert.ok(areaPos, "area node placed");
  const people = placed.filter((p) => p.node.kind === "person");
  // Evenly round the whole circle around the area node: the
  // largest gap between neighbours stays under 0.6 rad (13 people
  // evenly spaced are 0.48 rad apart), where the old wedge left
  // 217° of the circle empty.
  const gap = maxAngularGap(people, areaPos.x, areaPos.y);
  assert.ok(gap < 0.6, `people must cover the whole circle (largest gap ${gap.toFixed(2)} rad)`);
  // And each person sits on the circle around the area node, not
  // on the old 560-unit ring from the centre.
  for (const person of people) {
    const d = Math.hypot(person.x - areaPos.x, person.y - areaPos.y);
    assert.ok(
      Math.abs(d - 240) < 5,
      `person must sit 240 units from the area node (got ${d.toFixed(1)})`,
    );
  }
});

test("graph: area node moves with its group, and the circle grows with headcount", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  for (let i = 0; i < 20; i++) store.addPerson(`Person ${i}`, [home]);
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const areaPos = placed.find((p) => p.node.kind === "branch");
  assert.ok(areaPos, "area node placed");
  // Twenty people need a 370-unit people circle, so the area node
  // sits 610 units from the centre — not left in the middle with
  // lines fanning out, and not stuck at the old 280.
  const areaDist = Math.hypot(areaPos.x, areaPos.y);
  assert.ok(
    Math.abs(areaDist - 610) < 5,
    `area node must move out to 610 units for twenty people (got ${areaDist.toFixed(1)})`,
  );
  const people = placed.filter((p) => p.node.kind === "person");
  for (const person of people) {
    const d = Math.hypot(person.x - areaPos.x, person.y - areaPos.y);
    assert.ok(
      Math.abs(d - 370) < 5,
      `person must sit 370 units from the area node (got ${d.toFixed(1)})`,
    );
  }
  assertNoOverlap(placed, "twenty people in Home");
});

test("graph: a small area stays as it was — wedge, 280 and 560", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  store.addPerson("Alex", [home]);
  store.addPerson("Beth", [home]);
  store.addPerson("Carl", [home]);
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const areaPos = placed.find((p) => p.node.kind === "branch");
  assert.ok(areaPos, "area node placed");
  assert.ok(
    Math.abs(Math.hypot(areaPos.x, areaPos.y) - 280) < 1,
    `quiet area node stays at 280 (got ${Math.hypot(areaPos.x, areaPos.y).toFixed(1)})`,
  );
  for (const person of placed.filter((p) => p.node.kind === "person")) {
    assert.ok(
      Math.abs(Math.hypot(person.x, person.y) - 560) < 5,
      `person in a quiet area stays near the 560 ring (got ${Math.hypot(person.x, person.y).toFixed(1)})`,
    );
  }
});

// --- B: relationship labels hidden until zoomed ---

test("graph: relationship labels are hidden below 1.6× and shown above it", () => {
  assert.equal(REL_LABEL_ZOOM, 1.6, "threshold must be 1.6×");
  const screen = read("src/screens/GraphScreen.tsx");
  assert.ok(
    screen.includes("scale >= REL_LABEL_ZOOM"),
    "GraphScreen must gate labels on the zoom level",
  );
  assert.ok(
    screen.includes("Relationship labels appear when you"),
    "GraphScreen must tell the user labels appear when zoomed in",
  );
  // The detail panel is not gated: it shows a selected node's
  // relationships in full at any zoom.
  assert.ok(
    screen.includes("relationshipPhrases(node.id)"),
    "detail panel must still show relationship labels in full",
  );
});

// --- C: family-tree builder ---

test("builder: slots cover the whole tree, with no plain Child or Sibling", () => {
  const labels = FAMILY_SLOTS.flatMap((s) => s.labels);
  for (const wanted of [
    "Wife", "Husband", "Partner", "Mother", "Father", "Son", "Daughter",
    "Brother", "Sister", "Grandmother", "Grandfather", "Uncle", "Auntie",
    "Nephew", "Niece", "Cousin",
  ]) {
    assert.ok(labels.includes(wanted), `builder must offer ${wanted}`);
  }
  assert.ok(!labels.includes("Child"), "no plain Child label");
  assert.ok(!labels.includes("Sibling"), "no plain Sibling label");
  assert.ok(
    !RELATIONSHIP_SUGGESTIONS.includes("Child"),
    "suggestions must not include plain Child",
  );
  assert.ok(
    !RELATIONSHIP_SUGGESTIONS.includes("Sibling"),
    "suggestions must not include plain Sibling",
  );
  for (const wanted of ["Grandmother", "Auntie", "Nephew", "Cousin"]) {
    assert.ok(
      RELATIONSHIP_SUGGESTIONS.includes(wanted),
      `suggestions must include ${wanted}`,
    );
  }
});

test("builder: one action creates the person AND the relationship, label from the slot", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  // What the builder does for one slot row: add the person, then
  // the relationship from the slot's label, in one go.
  const personId = store.addPerson("New Daughter", [family]);
  const rel = builderRelationship(centreId, personId, "Daughter");
  assert.equal(rel.fromId, personId, "new person is the from end");
  assert.equal(rel.toId, centreId, "focal person is the to end");
  assert.equal(rel.label, "Daughter", "label comes from the slot");
  store.addRelationship(rel.fromId, rel.toId, rel.label);
  store.setOnTree(personId, true);
  assert.ok(store.isOnTree(personId), "builder puts the person on the tree");
  const phrases = store.relationshipPhrases(personId);
  assert.ok(
    phrases.some((p) => p.includes("Daughter")),
    "quick view must say Daughter",
  );
});

test("builder: linking someone already in the vault links instead of duplicating", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  const existingId = store.addPerson("Existing Mum", [family]);
  const before = store.people().length;
  // The picker's chip: link the existing person with the slot's
  // label, instead of typing the name again.
  const rel = builderRelationship(centreId, existingId, "Mother");
  store.addRelationship(rel.fromId, rel.toId, rel.label);
  assert.equal(store.people().length, before, "no duplicate person created");
  assert.ok(
    store.relationships().some(
      (r) => r.fromId === existingId && r.toId === centreId && r.label === "Mother",
    ),
    "existing person linked as Mother",
  );
});

test("builder: same-name warning and session per-row remove", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  store.addPerson("Alex", [family]);
  // A typed name matching someone already there is the warning
  // case the builder shows, so the user can link instead.
  const match = store
    .people()
    .find((p) => p.title.toLowerCase() === "alex");
  assert.ok(match, "same-name match must be found");
  // Per-row remove: a person created in a session goes with the
  // relationships created for them in that session.
  const newId = store.addPerson("Session Person", [family]);
  const relId = store.addRelationship(newId, centreId, "Brother");
  store.deleteNode(newId);
  assert.ok(!store.node(newId), "session person removed");
  assert.ok(
    !store.relationships().some((r) => r.id === relId),
    "session relationships removed with them",
  );
  // Removing a linked (not created) person only removes the
  // relationship made in the session, never the person.
  const otherId = store.addPerson("Linked Person", [family]);
  const rel2 = store.addRelationship(otherId, centreId, "Cousin");
  store.removeRelationship(rel2);
  assert.ok(store.node(otherId), "linked person must survive the remove");
});

// --- D: tree membership + rules with prompts + pedigree ---

test("tree: old snapshots load with onTree off for everyone except the centre", () => {
  const store = new VaultStore();
  // An old snapshot has no onTree field at all.
  store.restoreSnapshot({
    version: 1,
    nodes: [
      { id: "c1", kind: "centre", title: "Me", note: "", date: "", happenedDate: "", notify: false, tags: [], pinned: false, quickCapture: false, recursYearly: false },
      { id: "p1", kind: "person", title: "Someone", note: "", date: "", happenedDate: "", notify: false, tags: [], pinned: false, quickCapture: false, recursYearly: false },
    ],
    edges: [],
    relationships: [],
    nextId: 3,
    nextRelId: 1,
  });
  assert.ok(store.isOnTree("c1"), "centre is always on the tree");
  assert.ok(!store.isOnTree("p1"), "old vaults must not silently gain a tree");
});

test("tree: toggle on/off never deletes the person or anything of theirs", () => {
  const { store, partnerId, centreId } = makeFamily();
  store.addMemoryForCentreAndPeople(
    [partnerId],
    "Shared memory",
    "",
    {},
  );
  store.setOnTree(partnerId, false);
  assert.ok(store.node(partnerId), "person still there after leaving the tree");
  assert.ok(
    store.relationships().some((r) => r.fromId === partnerId),
    "relationships still there",
  );
  assert.ok(
    store.allNodes().some((n) => n.kind === "memory"),
    "memories still there",
  );
  store.setOnTree(partnerId, true);
  assert.ok(store.isOnTree(partnerId), "can join the tree again later");
  // The centre node can never be taken off the tree.
  store.setOnTree(centreId, false);
  assert.ok(store.isOnTree(centreId), "centre stays on the tree");
});

test("tree: rules prompt on marriage/partnership and on having a child — never silently", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  store.setOnTree(centreId, true);
  const partnerId = store.addPerson("Partner", [family]);
  const childId = store.addPerson("Child", [family]);
  const friendId = store.addPerson("Friend", [family]);
  const nodesById = new Map(store.allNodes().map((n) => [n.id, n]));
  // Marrying someone on the tree: ask first.
  const marriage = { id: "r1", fromId: partnerId, toId: centreId, label: "Wife" };
  const partnerPrompt = treePromptForRelationship(marriage, nodesById);
  assert.ok(partnerPrompt, "marriage to a tree member must prompt");
  assert.equal(partnerPrompt.personId, partnerId);
  assert.ok(partnerPrompt.question.includes("Partner"));
  assert.ok(!store.isOnTree(partnerId), "nobody added until the user says yes");
  // Having a child with someone on the tree: ask first.
  const parenthood = { id: "r2", fromId: childId, toId: centreId, label: "Daughter" };
  const childPrompt = treePromptForRelationship(parenthood, nodesById);
  assert.ok(childPrompt, "a parent/child link to a tree member must prompt");
  assert.equal(childPrompt.personId, childId);
  // A friend of someone on the tree: no prompt, no tree.
  const friendship = { id: "r3", fromId: friendId, toId: centreId, label: "Friend" };
  assert.equal(
    treePromptForRelationship(friendship, nodesById),
    null,
    "a brother's friend is not on the tree",
  );
  // Both ends off the tree: no prompt either way.
  const offTree = { id: "r4", fromId: friendId, toId: childId, label: "Wife" };
  assert.equal(
    treePromptForRelationship(offTree, nodesById),
    null,
    "no prompt when nobody involved is on the tree",
  );
});

test("pedigree: three generations up to great-grandparents, partners beside their person", () => {
  const { store, centreId, partnerId, childAId, motherId, grandmotherId, greatId, grandchildId } =
    makeFamily();
  const { generations, partners } = pedigreeGenerations(
    centreId,
    store.allNodes(),
    store.relationships(),
  );
  const at = (gen) => (generations.get(gen) ?? []).map((n) => n.id);
  assert.ok(at(-3).includes(greatId), "great-grandparents at the top");
  assert.ok(at(-2).includes(grandmotherId), "grandparents next");
  assert.ok(at(-1).includes(motherId), "parents next");
  assert.ok(at(0).includes(centreId), "focal generation");
  assert.ok(at(0).includes(partnerId), "partner on the same generation row");
  assert.ok(at(1).includes(childAId), "children below");
  assert.ok(at(2).includes(grandchildId), "grandchildren below that");
  // Partners sit beside their person, not on a row of their own.
  assert.equal(partners.get(centreId), partnerId);
  assert.equal(partners.get(partnerId), centreId);
  assert.equal(
    generationLabel(-3, "Me"),
    "Great-grandparents",
    "generation -3 labelled",
  );
  assert.equal(generationLabel(0, "Me"), "Me's generation");
});

test("pedigree: tree members only, and nobody invented", () => {
  const { store, centreId, friendId, childAId } = makeFamily();
  const { generations } = pedigreeGenerations(
    centreId,
    store.allNodes(),
    store.relationships(),
  );
  const shown = [...generations.values()].flat().map((n) => n.id);
  assert.ok(!shown.includes(friendId), "off-tree friend must not appear");
  // A tree member with no parents recorded simply has no row
  // above them — the view shows them without inventing any.
  const { generations: childGens } = pedigreeGenerations(
    childAId,
    store.allNodes(),
    store.relationships(),
  );
  assert.ok(childGens.has(0), "focal person shown");
  assert.ok(childGens.has(-1), "their parent shown");
  assert.ok(childGens.has(-2), "their grandparent shown");
});

// --- Screens exist and are reachable ---

test("screens: Add family and Tree are wired into Today, the tab bar and the screens", () => {
  // "Add family" lives on the Tree tab (and the family builder
  // itself); the Tree tab is in the tab bar, and the quick view
  // keeps its one-row tree toggle and the tree prompt.
  const tree = read("src/screens/TreeScreen.tsx");
  assert.ok(tree.includes("Add family"), "Tree must offer Add family");
  assert.ok(tree.includes("Family tree"), "Tree must name the family tree");
  const app = read("App.tsx");
  assert.ok(app.includes("FamilyBuilderScreen"), "App must route the builder");
  assert.ok(app.includes("TreeScreen"), "App must route the tree");
  assert.ok(app.includes("Family tree"), "tab bar must have a Tree tab");
  assert.ok(
    read("src/screens/FamilyBuilderScreen.tsx").includes("Around who?"),
    "builder must let the focal person change",
  );
  assert.ok(
    tree.includes("Show earlier generations"),
    "tree must expand to earlier generations",
  );
  const person = read("src/screens/PersonScreen.tsx");
  assert.ok(person.includes("Family tree"), "quick view must have the tree toggle");
  assert.ok(person.includes("treePrompt"), "quick view must show the tree prompt");
});
