import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VaultStore } from "../src/lib/store.ts";
import {
  EMPTY_FILTERS,
  FOCUS_ZOOM,
  ITEM_ZOOM,
  NOTE_ZOOM,
  REL_LABEL_ZOOM,
  applyCollapse,
  fitView,
  focusTargetForFilters,
  layoutCluster,
  layoutGraph,
  layoutHierarchy,
  neighbourhoodIds,
  shouldShowNodeKind,
} from "../src/lib/graph.ts";

// Node 24 strips types, so the .ts sources can be imported directly
// and exercised for real — not just grepped for strings.
// Names here are invented test data only; the vault itself starts
// empty and no group is ever created automatically.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");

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

/** Angular distance between two angles, in radians. */
function angularDistance(a, b) {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return d > Math.PI ? 2 * Math.PI - d : d;
}

function angleOf(p) {
  return Math.atan2(p.y, p.x);
}

// --- 1. Item-4 focus fix: search-and-centre ---

test("focus: a single group/area/person filter targets that node at 1.6x", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  const ownerId = store.addPerson("Alex", [family]);
  const groupId = store.addFamilyGroup(ownerId);
  store.addPerson("Sam", [family]);
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const byId = new Map(placed.map((p) => [p.node.id, p]));

  const groupTarget = focusTargetForFilters(placed, {
    ...EMPTY_FILTERS,
    groups: [groupId],
  });
  assert.ok(groupTarget, "one group filter must give a focus target");
  assert.equal(groupTarget.nodeId, groupId);
  assert.equal(groupTarget.scale, FOCUS_ZOOM);
  const g = byId.get(groupId);
  assert.deepEqual(groupTarget.translate, {
    x: -g.x * FOCUS_ZOOM,
    y: -g.y * FOCUS_ZOOM,
  });

  const areaTarget = focusTargetForFilters(placed, {
    ...EMPTY_FILTERS,
    areas: [family],
  });
  assert.ok(areaTarget, "one area filter must give a focus target");
  assert.equal(areaTarget.nodeId, family);

  const personTarget = focusTargetForFilters(placed, {
    ...EMPTY_FILTERS,
    persons: [ownerId],
  });
  assert.ok(personTarget, "one person filter must give a focus target");
  assert.equal(personTarget.nodeId, ownerId);

  // No single thing to focus: no filter, or more than one.
  assert.equal(
    focusTargetForFilters(placed, EMPTY_FILTERS),
    null,
    "no filter must give no focus target — fit-to-view instead",
  );
  assert.equal(
    focusTargetForFilters(placed, {
      ...EMPTY_FILTERS,
      groups: [groupId],
      areas: [family],
    }),
    null,
    "two filtered things must give no focus target",
  );
  assert.equal(
    focusTargetForFilters(placed, {
      ...EMPTY_FILTERS,
      groups: ["does-not-exist"],
    }),
    null,
    "a filter for a node that is not placed must give no target",
  );
  void centreId;
});

// --- 2. Centre-owned group placement ---

test("centre-owned group: treated like a top-level area, out on the ring in a gap", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  // Six members, as in Jason's 10 December screenshot.
  const memberIds = [];
  for (const name of ["Jen", "Mag", "Emm", "Jack", "Ann", "Lyn"]) {
    memberIds.push(store.addPerson(name, [family]));
  }
  const groupId = store.addFamilyGroup(centreId);
  for (const id of memberIds) {
    store.addPersonToArea(id, groupId);
  }
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const group = byId.get(groupId);
  const centrePos = byId.get(centreId);
  assert.ok(group, "the centre-owned group must be placed");
  // Six members: peopleRadius 240, areaRadius 480 — the group node
  // must sit at areaRadius from the centre, not at 340 as before.
  const groupDist = Math.hypot(group.x - centrePos.x, group.y - centrePos.y);
  assert.ok(
    groupDist >= 470,
    `centre-owned group must sit out on the ring (got ${groupDist.toFixed(0)}, need >= 470)`,
  );
  // Its people ring around it, in clear space: no member inside
  // the centre's own items ring (radius 170).
  for (const id of memberIds) {
    const m = byId.get(id);
    const fromCentre = Math.hypot(m.x - centrePos.x, m.y - centrePos.y);
    assert.ok(
      fromCentre > 170,
      `group member must sit outside the centre items ring (got ${fromCentre.toFixed(0)})`,
    );
    const fromGroup = Math.hypot(m.x - group.x, m.y - group.y);
    assert.ok(
      Math.abs(fromGroup - 240) < 120,
      `group member must ring the group node at ~240 (got ${fromGroup.toFixed(0)})`,
    );
  }
});

test("crowded threshold: six people in one area wrap the full circle; five stay in the wedge", () => {
  // Jason's 10 December screenshot: six people in "Jason's Family"
  // bunched into a tight 60° wedge with the area node at 280. The
  // wedge is only comfortable while the spread sits at its 0.9 rad
  // floor; six people need 1.05 rad, so they must wrap instead.
  const six = new VaultStore();
  six.addCentre("Me");
  const family = six.addBranch("Family");
  for (const name of ["Jen", "Mag", "Emm", "Jack", "Ann", "Lyn"]) {
    six.addPerson(name, [family]);
  }
  const sixPlaced = layoutGraph(
    six.allNodes(),
    six.allEdges(),
    six.relationships(),
  );
  const sixArea = sixPlaced.find((p) => p.node.kind === "branch");
  const sixAreaDist = Math.hypot(sixArea.x, sixArea.y);
  assert.ok(
    sixAreaDist >= 470,
    `six-person area node must move out to the centre of its circle (got ${sixAreaDist.toFixed(0)}, need >= 470)`,
  );
  // Its people ring the area node, not the canvas centre.
  for (const p of sixPlaced.filter((q) => q.node.kind === "person")) {
    const fromArea = Math.hypot(p.x - sixArea.x, p.y - sixArea.y);
    assert.ok(
      Math.abs(fromArea - 240) < 120,
      `person in a six-person area must ring the area node at ~240 (got ${fromArea.toFixed(0)})`,
    );
  }

  const five = new VaultStore();
  five.addCentre("Me");
  const home = five.addBranch("Home");
  for (const name of ["A", "B", "C", "D", "E"]) {
    five.addPerson(name, [home]);
  }
  const fivePlaced = layoutGraph(
    five.allNodes(),
    five.allEdges(),
    five.relationships(),
  );
  const fiveArea = fivePlaced.find((p) => p.node.kind === "branch");
  assert.ok(
    Math.abs(Math.hypot(fiveArea.x, fiveArea.y) - 280) < 1,
    `five-person area node stays at 280 (got ${Math.hypot(fiveArea.x, fiveArea.y).toFixed(1)})`,
  );
  for (const p of fivePlaced.filter((q) => q.node.kind === "person")) {
    assert.ok(
      Math.abs(Math.hypot(p.x, p.y) - 560) < 5,
      `person in a five-person area stays near the 560 ring (got ${Math.hypot(p.x, p.y).toFixed(1)})`,
    );
  }
});

test("centre-owned group: a family group can be created for the centre node itself", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  // Before 0.5.0 addFamilyGroup refused the centre node ("A family
  // group needs a person to belong to"), so a group owned by you
  // could not be made from your own quick view.
  const groupId = store.addFamilyGroup(centreId);
  const group = store.branches().find((b) => b.id === groupId);
  assert.ok(group, "the group must be created");
  assert.equal(group.parentId, centreId, "the group must be owned by the centre node");
  assert.ok(store.isFamilyGroup(group), "it must count as a family group");
  assert.equal(group.title, "Me's Family", "it must be auto-named from the centre node");
});

test("person-owned group: Jamie-style placement is unchanged", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const family = store.addBranch("Family");
  const ownerId = store.addPerson("Jamie", [family]);
  const groupId = store.addFamilyGroup(ownerId);
  for (const name of ["Max", "Alice", "Laura"]) {
    const id = store.addPerson(name, [family]);
    store.addPersonToArea(id, groupId);
  }
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const group = byId.get(groupId);
  const owner = byId.get(ownerId);
  const centrePos = byId.get(store.centre().id);
  // The group still sits just outside its owner: owner on the 560
  // ring, group ~900 units from the centre.
  const groupDist = Math.hypot(group.x - centrePos.x, group.y - centrePos.y);
  assert.ok(
    groupDist > 800,
    `person-owned group must sit ~900 out (got ${groupDist.toFixed(0)})`,
  );
  const ownerDist = Math.hypot(group.x - owner.x, group.y - owner.y);
  assert.ok(
    ownerDist > 200 && ownerDist < 400,
    `group must sit just outside its owner (got ${ownerDist.toFixed(0)})`,
  );
});

// --- 3. Centre-only no-area people gathered into the closest cluster ---

test("centre-only no-area person: gathered in with the centre's closest cluster", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  const jenId = store.addPerson("Jen", [family]);
  store.addRelationship(centreId, jenId, "Wife");
  // Ken is related only to the centre, and has no area — the case
  // that used to fall through to the largest gap on the longest line.
  const kenId = store.addPerson("Ken");
  store.addRelationship(centreId, kenId, "Friend");
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const ken = byId.get(kenId);
  const jen = byId.get(jenId);
  const gap = angularDistance(angleOf(ken), angleOf(jen));
  assert.ok(
    gap < 1.0,
    `Ken must sit near Jen's cluster, not in the empty half (angular gap ${gap.toFixed(2)} rad)`,
  );
});

// --- 4. Fit-to-view ---

test("fit-to-view: every placed node lands on screen", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const family = store.addBranch("Family");
  for (let i = 0; i < 8; i++) {
    store.addPerson(`Person${i}`, [family]);
  }
  store.addBranch("Work");
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const viewW = 390;
  const viewH = 600;
  const fit = fitView(placed, viewW, viewH);
  assert.ok(fit.scale >= 0.3 && fit.scale <= 4.5, "fit scale must be within zoom limits");
  assert.ok(fit.scale <= 1.6, "fit scale must be capped at 1.6x");
  for (const p of placed) {
    const sx = p.x * fit.scale + fit.translate.x;
    const sy = p.y * fit.scale + fit.translate.y;
    assert.ok(
      Math.abs(sx) <= viewW / 2 + 1,
      `node ${p.node.title} must fit horizontally (got ${sx.toFixed(0)})`,
    );
    assert.ok(
      Math.abs(sy) <= viewH / 2 + 1,
      `node ${p.node.title} must fit vertically (got ${sy.toFixed(0)})`,
    );
  }
  assert.deepEqual(fitView([], 390, 600), {
    scale: 1,
    translate: { x: 0, y: 0 },
  });
});

// --- 5. Minimap ---

test("minimap: shared component exists and GraphScreen renders it", () => {
  assert.ok(
    read("src/components/Minimap.tsx").includes("onJump"),
    "Minimap must offer tap-to-jump",
  );
  const graph = read("src/screens/GraphScreen.tsx");
  assert.ok(graph.includes("Minimap"), "GraphScreen must render the Minimap");
  assert.ok(graph.includes("fitToView"), "GraphScreen must offer Fit");
});

// --- 6. Collapsible household clusters ---

test("collapse: a collapsed group renders as one node; expanding brings everyone back", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const family = store.addBranch("Family");
  const ownerId = store.addPerson("Alex", [family]);
  const groupId = store.addFamilyGroup(ownerId);
  const memberId = store.addPerson("Sam");
  store.addPersonToArea(memberId, groupId);
  const otherId = store.addPerson("Pat", [family]);
  const sharedId = store.addMemoryForPeople(
    [memberId, otherId],
    "Shared day",
    "",
    {},
  );
  const soloId = store.addMemoryForPeople([memberId], "Solo day", "", {});
  const collapsed = applyCollapse(
    store.allNodes(),
    store.allEdges(),
    [groupId],
  );
  const ids = new Set(collapsed.nodes.map((n) => n.id));
  assert.ok(ids.has(groupId), "the collapsed group node itself stays");
  assert.ok(!ids.has(memberId), "the group's member is hidden while collapsed");
  assert.ok(ids.has(otherId), "a person outside the group stays");
  assert.ok(
    ids.has(sharedId),
    "a memory shared with someone outside the group stays",
  );
  assert.ok(
    !ids.has(soloId),
    "a memory owned only by the hidden member goes with them",
  );
  assert.ok(
    collapsed.edges.every((e) => ids.has(e.from) && ids.has(e.to)),
    "no edge may point at a hidden node",
  );
  const uncollapsed = applyCollapse(store.allNodes(), store.allEdges(), []);
  assert.equal(
    uncollapsed.nodes.length,
    store.allNodes().length,
    "expanding brings everyone back",
  );
});

// --- 7. Focus / neighbourhood mode ---

test("focus mode: 1 hop and 2 hops show exactly the neighbourhood", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  const aId = store.addPerson("A", [family]);
  const bId = store.addPerson("B", [family]);
  const cId = store.addPerson("C", [family]);
  store.addRelationship(aId, bId, "Friend");
  store.addRelationship(bId, cId, "Friend");
  const memoryId = store.addMemoryForPeople([aId], "A memory", "", {});
  const nodes = store.allNodes();
  const edges = store.allEdges();
  const rels = store.relationships();

  const one = neighbourhoodIds(nodes, edges, rels, aId, 1);
  assert.ok(one.has(aId), "1 hop includes the focus person");
  assert.ok(one.has(bId), "1 hop includes a direct relationship");
  assert.ok(one.has(memoryId), "1 hop includes the focus person's items");
  assert.ok(one.has(family), "1 hop includes the focus person's area");
  assert.ok(!one.has(cId), "1 hop must not include C (two steps away)");

  const two = neighbourhoodIds(nodes, edges, rels, aId, 2);
  assert.ok(two.has(cId), "2 hops includes C through B");
  assert.ok(two.has(centreId), "2 hops includes the centre through the area");
  assert.ok(
    [...two].every((id) => nodes.some((n) => n.id === id)),
    "every neighbourhood id must be a real node",
  );
});

// --- 8. Semantic zoom ---

test("semantic zoom: items hidden below 0.8x, labels at 1.6x, notes at 2.5x", () => {
  assert.equal(shouldShowNodeKind("memory", 0.5), false);
  assert.equal(shouldShowNodeKind("event", 0.5), false);
  assert.equal(shouldShowNodeKind("reminder", 0.5), false);
  assert.equal(shouldShowNodeKind("memory", 0.8), true);
  assert.equal(shouldShowNodeKind("memory", 1.0), true);
  assert.equal(shouldShowNodeKind("person", 0.5), true);
  assert.equal(shouldShowNodeKind("branch", 0.5), true);
  assert.equal(shouldShowNodeKind("centre", 0.5), true);
  assert.equal(REL_LABEL_ZOOM, 1.6, "relationship labels still appear at 1.6x");
  assert.equal(ITEM_ZOOM, 0.8, "items appear from 0.8x");
  assert.equal(NOTE_ZOOM, 2.5, "notes appear from 2.5x");
  assert.ok(ITEM_ZOOM < REL_LABEL_ZOOM, "items must appear before labels");
  assert.ok(REL_LABEL_ZOOM < NOTE_ZOOM, "labels must appear before notes");
});

// --- 9. Layout switcher ---

test("layout switcher: hierarchy and cluster place every node, deterministically, radial stays default", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const family = store.addBranch("Family");
  const work = store.addBranch("Work");
  const aId = store.addPerson("A", [family]);
  store.addPerson("B", [family]);
  store.addPerson("C", [work]);
  store.addMemoryForPeople([aId], "A memory", "a note", {});
  const nodes = store.allNodes();
  const edges = store.allEdges();
  const rels = store.relationships();

  for (const [name, fn] of [
    ["hierarchy", layoutHierarchy],
    ["cluster", layoutCluster],
  ]) {
    const first = fn(nodes, edges, rels);
    const second = fn(nodes, edges, rels);
    assert.deepEqual(
      first.map((p) => p.node.id).sort(),
      nodes.map((n) => n.id).sort(),
      `${name} must place every node`,
    );
    assert.deepEqual(
      first,
      second,
      `${name} must be deterministic — same input, same output`,
    );
    for (const p of first) {
      assert.ok(
        Number.isFinite(p.x) && Number.isFinite(p.y),
        `${name} must place ${p.node.title} at finite coordinates`,
      );
    }
  }
  // Hierarchy is top-down: centre above branches above people.
  const hier = layoutHierarchy(nodes, edges, rels);
  const byId = new Map(hier.map((p) => [p.node.id, p]));
  assert.ok(
    byId.get(store.centre().id).y < byId.get(family).y,
    "hierarchy: centre above areas",
  );
  assert.ok(
    byId.get(family).y < byId.get(aId).y,
    "hierarchy: areas above people",
  );
  // Cluster groups by branch: A and B share a cluster centre,
  // C sits in a different one.
  const cluster = layoutCluster(nodes, edges, rels);
  const cById = new Map(cluster.map((p) => [p.node.id, p]));
  const aPos = cById.get(aId);
  const bPos = cById.get(store.people().find((p) => p.title === "B").id);
  const cPos = cById.get(store.people().find((p) => p.title === "C").id);
  const ab = Math.hypot(aPos.x - bPos.x, aPos.y - bPos.y);
  const ac = Math.hypot(aPos.x - cPos.x, aPos.y - cPos.y);
  assert.ok(ab < ac, "cluster: same-household people must sit closer than people in different households");

  const graph = read("src/screens/GraphScreen.tsx");
  assert.ok(
    graph.includes('useState<LayoutMode>("radial")'),
    "radial must be the default layout",
  );
  assert.ok(graph.includes("Hierarchy"), "the switcher must offer Hierarchy");
  assert.ok(graph.includes("Cluster"), "the switcher must offer Cluster");
});

// --- 10. Persistence: old snapshots still load (0.5.0 adds no new persisted fields) ---

test("persistence: a vault saved before 0.5.0 loads, and round-trips", async () => {
  const storage = memoryStorage();
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  const personId = store.addPerson("Alex", [family]);
  store.addMemoryForPeople([personId], "A day out", "at the park", {});
  store.addFamilyGroup(personId);
  await store.attachStorage(storage);
  await store.saveNow();

  const loaded = new VaultStore();
  const status = await loaded.attachStorage(storage);
  assert.equal(status.status, "loaded");
  assert.equal(loaded.centre().id, centreId);
  assert.equal(loaded.people().length, 1);
  assert.equal(loaded.familyGroups().length, 1);
  assert.equal(loaded.allNodes().length, store.allNodes().length);
});

// --- 11. Usability pass (0.5.0) ---

test("usability: sticky action rows on Capture, Edit and the builder", () => {
  for (const file of [
    "src/screens/CaptureScreen.tsx",
    "src/screens/EditScreen.tsx",
    "src/screens/FamilyBuilderScreen.tsx",
  ]) {
    const text = read(file);
    assert.ok(
      text.includes("actionRow"),
      `${file} must have a fixed action row so its primary action is always reachable`,
    );
  }
  const capture = read("src/screens/CaptureScreen.tsx");
  assert.ok(
    capture.includes("Save") && capture.includes("actionButton"),
    "Capture's Save must sit in the sticky action row",
  );
  const edit = read("src/screens/EditScreen.tsx");
  assert.ok(
    edit.includes("Save changes"),
    "Edit's Save changes must sit in the sticky action row",
  );
});

test("usability: no chip walls left for areas/groups; People adds a person above the list", () => {
  const person = read("src/screens/PersonScreen.tsx");
  assert.ok(
    person.includes("Pick areas for this person"),
    "the quick view must pick areas from a dropdown, not a chip wall",
  );
  assert.ok(
    person.includes("Pick family groups for this person"),
    "the quick view must pick family groups from a dropdown, not a chip wall",
  );
  assert.ok(
    !person.includes("Tap an area to add or remove"),
    "the quick view must not keep the old chip-wall instruction",
  );
  const people = read("src/screens/PeopleScreen.tsx");
  const addAt = people.indexOf("Add a person");
  const listAt = people.indexOf("shownPeople.map");
  assert.ok(
    addAt !== -1 && listAt !== -1 && addAt < listAt,
    "People must offer Add person above the list, not below it",
  );
  const builder = read("src/screens/FamilyBuilderScreen.tsx");
  assert.ok(
    builder.includes("Pick areas or families for this session"),
    "the builder must pick session areas from a dropdown, not a chip wall",
  );
});

test("usability: quick view sections do not repeat their headings, and Born and died is an accordion", () => {
  const person = read("src/screens/PersonScreen.tsx");
  assert.ok(
    person.includes("hideTitle"),
    "quick view item sections inside accordions must not repeat their heading",
  );
  assert.ok(
    person.includes("Born and died —"),
    "Born and died must be an accordion with a summary line",
  );
});

test("usability: Today stays a short dashboard; explanatory text is one line", () => {
  const today = read("src/screens/TodayScreen.tsx");
  assert.ok(
    !today.includes("Memories, events and things to remember attached directly"),
    "Today must not repeat what Just for me already says",
  );
  assert.ok(
    today.includes("Nothing from this day in past years yet — only memories"),
    "On this day's empty state must be one line",
  );
});

// --- 12. Version (0.5.0 then; bumped to 0.6.0 with the tree rebuild) ---

test("version is 0.9.0 in the app, app.json and package.json", () => {
  const version = read("src/lib/version.ts");
  const match = version.match(/APP_VERSION = "([^"]+)"/);
  assert.ok(match, "the app version must be declared in one place");
  assert.equal(match[1], "0.9.0");
  const appJson = JSON.parse(read("app.json"));
  assert.equal(appJson.expo.version, "0.9.0");
  const packageJson = JSON.parse(read("package.json"));
  assert.equal(packageJson.version, "0.9.0");
  const settings = read("src/screens/SettingsScreen.tsx");
  assert.ok(
    settings.includes("Version {APP_VERSION}"),
    "Settings must show the version in large readable text",
  );
});
