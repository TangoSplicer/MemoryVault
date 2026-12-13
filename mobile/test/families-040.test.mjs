import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VaultStore } from "../src/lib/store.ts";
import { VAULT_KEY } from "../src/lib/persistence.ts";
import {
  EMPTY_FILTERS,
  crowdedAreaCircle,
  gatheredNoAreaAngles,
  layoutGraph,
} from "../src/lib/graph.ts";
import {
  ancestorIds,
  descendantIds,
  familyGroupName,
  lifeDatesLabel,
  pedigreeGenerations,
} from "../src/lib/family.ts";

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

// --- A: tertiary families / households ---

test("tertiary families: a group is a branch owned by a person, auto-named after its owner", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  const ownerId = store.addPerson("Alex", [family]);
  // Nothing is created automatically: adding a person creates no group.
  assert.equal(store.familyGroups().length, 0);
  const groupId = store.addFamilyGroup(ownerId);
  const group = store.node(groupId);
  assert.equal(group.title, "Alex's Family");
  assert.equal(familyGroupName("Alex"), "Alex's Family");
  assert.equal(group.parentId, ownerId);
  assert.ok(store.isFamilyGroup(group), "a group is a branch with a person as parent");
  assert.ok(!store.topLevelBranches().some((b) => b.id === groupId), "a group is not a top-level area");
  assert.ok(store.familyGroups().some((g) => g.id === groupId));
  // An explicit name is kept as typed.
  const namedId = store.addFamilyGroup(ownerId, "The Alex Household");
  assert.equal(store.node(namedId).title, "The Alex Household");
  // A group can start with its first member.
  const memberId = store.addPerson("Sam", [family]);
  const withMemberId = store.addFamilyGroup(ownerId, undefined, [memberId]);
  assert.deepEqual(store.peopleInBranch(withMemberId).map((p) => p.id), [memberId]);
  // A group can also start empty.
  const emptyId = store.addFamilyGroup(ownerId, "Empty Household");
  assert.equal(store.peopleInBranch(emptyId).length, 0);
  assert.equal(store.node(emptyId).title, "Empty Household");
  // The owner must be a person or the centre node — since 0.5.0
  // a group owned by you can be made from your own quick view —
  // and a group must not be created under another group.
  assert.equal(store.addFamilyGroup(centreId), store.familyGroups().find((g) => g.parentId === centreId).id);
  assert.throws(() => store.addFamilyGroup("no-such-person"), /person/);
  assert.throws(() => store.addFamilyGroup(groupId), /person/);
  // Renaming works like an area; a blank name is refused.
  store.renameBranch(groupId, "Alex Household");
  assert.equal(store.node(groupId).title, "Alex Household");
  assert.throws(() => store.renameBranch(groupId, "   "), /name/);
});

test("tertiary families: deleting the owner re-parents the group to the centre, and Undo restores it", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const family = store.addBranch("Family");
  const ownerId = store.addPerson("Alex", [family]);
  const memberId = store.addPerson("Sam", [family]);
  const groupId = store.addFamilyGroup(ownerId, undefined, [memberId]);
  const label = store.deleteNode(ownerId);
  assert.match(label, /top-level/, "the delete must say the group is now top-level, not deleted");
  // The group survives its owner: it becomes a top-level area.
  assert.ok(store.node(groupId), "the group must not be deleted with its owner");
  assert.equal(store.node(groupId).parentId, undefined);
  assert.ok(store.topLevelBranches().some((b) => b.id === groupId));
  // Its member is untouched.
  assert.deepEqual(store.peopleInBranch(groupId).map((p) => p.id), [memberId]);
  assert.ok(store.node(memberId));
  // Undo puts the owner back and the group back under them.
  store.undoLast();
  assert.ok(store.node(ownerId));
  assert.equal(store.node(groupId).parentId, ownerId);
  assert.ok(!store.topLevelBranches().some((b) => b.id === groupId));
});

test("delete: removing a group leaves members with their other groups and never strands anyone", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const family = store.addBranch("Family");
  const ownerA = store.addPerson("Alex", [family]);
  const ownerB = store.addPerson("Beth", [family]);
  const bothId = store.addPerson("Sam", [family]);
  // Dana belongs to group A and nothing else — no area at all.
  const onlyAId = store.addPerson("Dana", []);
  const groupA = store.addFamilyGroup(ownerA, undefined, [bothId]);
  store.addPersonToArea(onlyAId, groupA);
  const groupB = store.addFamilyGroup(ownerB, undefined, [bothId]);
  store.deleteNode(groupA);
  assert.ok(!store.node(groupA), "the group itself is gone");
  // The member in both groups keeps the other one (and the Family
  // area they were created under).
  assert.deepEqual(
    store.branchesOfPerson(bothId).map((b) => b.id).sort(),
    [family, groupB].sort(),
  );
  // The member only in the deleted group is left with no area —
  // never stranded, never deleted.
  assert.ok(store.node(onlyAId), "a member only in the deleted group still exists");
  assert.deepEqual(store.branchesOfPerson(onlyAId), []);
  // Undo restores the group with its members.
  store.undoLast();
  assert.ok(store.node(groupA));
  assert.deepEqual(
    store.peopleInBranch(groupA).map((p) => p.id).sort(),
    [bothId, onlyAId].sort(),
  );
});

test("graph: group members ring the group node, the circle growing with headcount", () => {
  function ringRadius(memberCount) {
    const store = new VaultStore();
    store.addCentre("Me");
    const family = store.addBranch("Family");
    const ownerId = store.addPerson("Alex", [family]);
    const groupId = store.addFamilyGroup(ownerId);
    const memberIds = [];
    for (let i = 0; i < memberCount; i++) {
      memberIds.push(store.addPerson(`Member ${i}`, [groupId]));
    }
    const placed = layoutGraph(
      store.allNodes(),
      store.allEdges(),
      store.relationships(),
    );
    const byId = new Map(placed.map((p) => [p.node.id, p]));
    const groupNode = byId.get(groupId);
    const owner = byId.get(ownerId);
    // The group node sits just outside its owner, not on top of them.
    const ownerGap = Math.hypot(groupNode.x - owner.x, groupNode.y - owner.y);
    assert.ok(ownerGap > 200, `group node must sit outside its owner (got ${ownerGap.toFixed(1)})`);
    // Every member rings the group node, at the growing-circle radius.
    const expected = crowdedAreaCircle(memberCount).peopleRadius;
    const radii = memberIds.map((id) => {
      const p = byId.get(id);
      return Math.hypot(p.x - groupNode.x, p.y - groupNode.y);
    });
    const mean = radii.reduce((a, b) => a + b, 0) / radii.length;
    assert.ok(
      Math.abs(mean - expected) < 60,
      `${memberCount} members must ring the group at about ${expected} (mean ${mean.toFixed(1)})`,
    );
    return mean;
  }
  const small = ringRadius(5);
  const large = ringRadius(20);
  assert.ok(
    large > small + 50,
    `the ring must grow with headcount (5 members: ${small.toFixed(1)}, 20 members: ${large.toFixed(1)})`,
  );
});

test("graph: a person in two groups is placed once", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const family = store.addBranch("Family");
  const ownerA = store.addPerson("Alex", [family]);
  const ownerB = store.addPerson("Beth", [family]);
  const memberId = store.addPerson("Sam", [family]);
  const groupA = store.addFamilyGroup(ownerA, undefined, [memberId]);
  const groupB = store.addFamilyGroup(ownerB, undefined, [memberId]);
  // Family area plus both groups.
  assert.equal(store.branchesOfPerson(memberId).length, 3);
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const copies = placed.filter((p) => p.node.id === memberId);
  assert.equal(copies.length, 1, "a person in two groups must appear once on the graph");
  // And the two groups are both drawn.
  assert.ok(placed.some((p) => p.node.id === groupA));
  assert.ok(placed.some((p) => p.node.id === groupB));
});

test("graph: a group wins over a top-level area for placement", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const family = store.addBranch("Family");
  const home = store.addBranch("Home");
  const ownerId = store.addPerson("Alex", [family]);
  const memberId = store.addPerson("Sam", [family, home]);
  const groupId = store.addFamilyGroup(ownerId, undefined, [memberId]);
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  // The member rings the group node, not the Home area.
  const groupNode = byId.get(groupId);
  const member = byId.get(memberId);
  const memberGap = Math.hypot(member.x - groupNode.x, member.y - groupNode.y);
  const expected = crowdedAreaCircle(1).peopleRadius;
  assert.ok(
    Math.abs(memberGap - expected) < 60,
    `a group member must ring their group (gap ${memberGap.toFixed(1)}, expected about ${expected})`,
  );
});

test("search: hits say which family group they are in", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const family = store.addBranch("Family");
  const ownerId = store.addPerson("Alex", [family]);
  const memberId = store.addPerson("Sam", [family]);
  const groupId = store.addFamilyGroup(ownerId, undefined, [memberId]);
  const memoryId = store.addMemoryForPeople([memberId], "A day out", "Good weather", {});
  // A person hit carries their groups.
  const personHit = store.search("Sam")[0];
  assert.ok(personHit.groups.some((g) => g.id === groupId), "a person hit must name their group");
  // An item hit carries its owners' groups.
  const memoryHit = store.search("day out")[0];
  assert.ok(memoryHit.groups.some((g) => g.id === groupId), "an item hit must name its owners' groups");
  assert.equal(memoryHit.node.id, memoryId);
  // The group itself is findable by name, and is its own group.
  const groupHit = store.search("Alex's Family")[0];
  assert.equal(groupHit.node.id, groupId);
  assert.deepEqual(groupHit.groups.map((g) => g.id), [groupId]);
  // The group filter narrows to the group's people.
  const filtered = store.search("Sam").filter((h) =>
    h.groups.some((g) => g.id === groupId),
  );
  assert.equal(filtered.length, 1);
});

// --- C: gathered placement for people with no area ---

test("gathered placement: a person with no area sits near their relationships", () => {
  // Direct: one placed person at angle 0, one no-area person
  // related to them — the gathered angle must hug the anchor.
  const rel = { id: "r1", fromId: "q", toId: "p", label: "Daughter" };
  const angles = gatheredNoAreaAngles(
    [{ id: "q", kind: "person" }],
    new Map([["p", 0]]),
    [rel],
    [],
  );
  const qAngle = angles.get("q");
  assert.ok(
    angularDistance(qAngle, 0) < 0.35,
    `a no-area person must sit near their relationship (angle ${qAngle.toFixed(3)}, anchor 0)`,
  );
  // On the graph: the same shape — three people in Home, one
  // no-area person related to one of them — must not end up
  // diametrically opposite the cluster.
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  const aId = store.addPerson("Alex", [home]);
  store.addPerson("Beth", [home]);
  store.addPerson("Carl", [home]);
  const qId = store.addPerson("Dana", []);
  store.addRelationship(qId, aId, "Daughter");
  const placed = layoutGraph(
    store.allNodes(),
    store.allEdges(),
    store.relationships(),
  );
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const a = byId.get(aId);
  const q = byId.get(qId);
  const aAngle = Math.atan2(a.y, a.x);
  const qAngleOnGraph = Math.atan2(q.y, q.x);
  assert.ok(
    angularDistance(qAngleOnGraph, aAngle) < 1.0,
    `a no-area person must sit near their relationship on the graph (gap ${angularDistance(qAngleOnGraph, aAngle).toFixed(2)} rad)`,
  );
});

// --- D: advanced tree ---

test("tree: birth and death dates are years on a node, and siblings order by age", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  const elderId = store.addPerson("Elder", [family]);
  const youngerId = store.addPerson("Younger", [family]);
  store.addRelationship(elderId, centreId, "Son");
  store.addRelationship(youngerId, centreId, "Daughter");
  store.setOnTree(elderId, true);
  store.setOnTree(youngerId, true);
  // Birth dates: the elder was born first.
  store.updatePerson(elderId, { birthDate: "2005-03-01" });
  store.updatePerson(youngerId, { birthDate: "2010-06-01", deathDate: "2020-01-15" });
  const elder = store.node(elderId);
  const younger = store.node(youngerId);
  assert.equal(lifeDatesLabel(elder), "b. 2005");
  assert.equal(lifeDatesLabel(younger), "b. 2010 · d. 2020");
  assert.equal(lifeDatesLabel(store.node(centreId)), "", "no dates recorded means no label");
  // Siblings sit in age order — earliest birth first — in the
  // generation below the focal person (children are +1; parents
  // are −1, grandparents −2).
  const { generations } = pedigreeGenerations(
    centreId,
    store.allNodes(),
    store.relationships(),
  );
  const children = generations.get(1).map((n) => n.id);
  assert.deepEqual(children, [elderId, youngerId], "siblings must order by birth, earliest first");
  // A bad date is refused, and a death before a birth is refused.
  assert.throws(() => store.updatePerson(elderId, { birthDate: "not-a-date" }), /date/);
  assert.throws(
    () => store.updatePerson(elderId, { birthDate: "2010-01-01", deathDate: "2005-01-01" }),
    /before/,
  );
});

test("tree filters: ancestors and descendants of a person, with spouses' families on or off", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  const partnerId = store.addPerson("Partner", [family]);
  const childId = store.addPerson("Child", [family]);
  const motherId = store.addPerson("Mum", [family]);
  const granId = store.addPerson("Gran", [family]);
  const inLawId = store.addPerson("Mother-in-law", [family]);
  store.addRelationship(partnerId, centreId, "Wife");
  store.addRelationship(childId, centreId, "Daughter");
  store.addRelationship(motherId, centreId, "Mother");
  store.addRelationship(granId, motherId, "Mother");
  store.addRelationship(inLawId, partnerId, "Mother");
  for (const id of [partnerId, childId, motherId, granId, inLawId]) {
    store.setOnTree(id, true);
  }
  const shown = (pedigree) =>
    new Set([...pedigree.generations.values()].flat().map((n) => n.id));

  // Ancestors of the child: the child, their parents and
  // grandparents — not the partner's mother.
  const ancestors = pedigreeGenerations(centreId, store.allNodes(), store.relationships(), {
    mode: "ancestors",
    filterPersonId: childId,
  });
  const ancestorSet = shown(ancestors);
  assert.ok(ancestorSet.has(childId));
  assert.ok(ancestorSet.has(centreId));
  assert.ok(ancestorSet.has(motherId));
  assert.ok(ancestorSet.has(granId));
  assert.ok(!ancestorSet.has(inLawId), "a spouse's parent is not an ancestor");

  // Descendants of the grandmother: her, her daughter, her
  // grandchild and great-grandchild — not the partner.
  const descendants = pedigreeGenerations(centreId, store.allNodes(), store.relationships(), {
    mode: "descendants",
    filterPersonId: granId,
  });
  const descendantSet = shown(descendants);
  assert.ok(descendantSet.has(granId));
  assert.ok(descendantSet.has(motherId));
  assert.ok(descendantSet.has(centreId));
  assert.ok(descendantSet.has(childId));
  assert.ok(!descendantSet.has(partnerId), "the partner is not a descendant");

  // Spouses' families off: the partner stays beside their person,
  // but the partner's own family goes.
  const noSpouses = pedigreeGenerations(centreId, store.allNodes(), store.relationships(), {
    includeSpouseFamilies: false,
  });
  const noSpouseSet = shown(noSpouses);
  assert.ok(noSpouseSet.has(partnerId), "the partner still sits beside their person");
  assert.ok(!noSpouseSet.has(inLawId), "with spouses' families off, the partner's mother goes");
  const withSpouses = pedigreeGenerations(centreId, store.allNodes(), store.relationships(), {
    includeSpouseFamilies: true,
  });
  assert.ok(
    shown(withSpouses).has(inLawId),
    "with spouses' families on, the partner's mother stays",
  );
});

test("tree collapse: descendantIds powers hiding a parent's descendants, and both collapse controls exist", () => {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  const childId = store.addPerson("Child", [family]);
  const grandchildId = store.addPerson("Grandchild", [family]);
  store.addRelationship(childId, centreId, "Daughter");
  store.addRelationship(grandchildId, childId, "Son");
  const descendants = descendantIds(centreId, store.relationships());
  assert.ok(descendants.has(centreId), "a person counts as their own descendant root");
  assert.ok(descendants.has(childId));
  assert.ok(descendants.has(grandchildId));
  const ancestors = ancestorIds(grandchildId, store.relationships());
  assert.ok(ancestors.has(grandchildId));
  assert.ok(ancestors.has(childId));
  assert.ok(ancestors.has(centreId));
  // The screen itself has both controls: collapse by parent and
  // collapse by whole generation.
  const tree = read("src/screens/TreeScreen.tsx");
  assert.ok(tree.includes("collapsedParents"), "tree must collapse by parent");
  assert.ok(tree.includes("collapsedGenerations"), "tree must collapse by generation");
  assert.ok(tree.includes("Hide descendants"), "a parent must offer to hide their descendants");
  assert.ok(tree.includes("hidden)"), "a hidden generation must say how many it hides");
});

test("relationship notes: saved, shown in the phrase, editable, cleared by blank", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const family = store.addBranch("Family");
  const aId = store.addPerson("Alex", [family]);
  const bId = store.addPerson("Beth", [family]);
  const centreId = store.centre().id;
  const relId = store.addRelationship(aId, centreId, "Son", "Met at the reunion");
  const phrase = store.relationshipPhrases(aId)[0];
  assert.match(phrase, /Son of Me/);
  assert.match(phrase, /Met at the reunion/, "the note must ride on the phrase");
  store.updateRelationshipNote(relId, "A different note");
  assert.match(store.relationshipPhrases(aId)[0], /A different note/);
  store.updateRelationshipNote(relId, "");
  assert.ok(
    !store.relationshipPhrases(aId)[0].includes("—"),
    "clearing the note must take it off the phrase",
  );
  // A note typed once rides on every relationship saved together.
  // The "Friend" link to Beth already exists, so it is skipped as a
  // duplicate and only the new one to the centre is saved — with
  // the note on it. (A same pair with a different label is not a
  // duplicate: that is why the "Son" link above did not block this.)
  store.addRelationship(aId, bId, "Friend");
  const { saved, skipped } = store.addRelationships(aId, [bId, centreId], "Friend", "Old friends");
  assert.equal(saved.length, 1, "the duplicate to Beth is skipped, the other is saved");
  assert.equal(skipped.length, 1);
  const rel = store.relationships().find((r) => r.id === saved[0]);
  assert.equal(rel.note, "Old friends");
});

test("old snapshots: a vault saved before 0.4.0 loads, with the new fields defaulted", async () => {
  const storage = memoryStorage();
  const store = new VaultStore();
  store.addCentre("Me");
  const family = store.addBranch("Family");
  const aId = store.addPerson("Alex", [family]);
  store.addRelationship(aId, store.centre().id, "Son");
  // A pre-0.4.0 snapshot has no parentId, birthDate, deathDate or
  // note fields at all — strip them, as an old saved vault would have.
  const snapshot = store.toSnapshot();
  for (const node of snapshot.nodes) {
    delete node.parentId;
    delete node.birthDate;
    delete node.deathDate;
  }
  for (const rel of snapshot.relationships) {
    delete rel.note;
  }
  await storage.setItem(VAULT_KEY, JSON.stringify(snapshot));
  const reloaded = new VaultStore();
  const status = await reloaded.attachStorage(storage);
  assert.equal(status.status, "loaded");
  assert.equal(reloaded.nodeCount, store.nodeCount);
  for (const node of reloaded.allNodes()) {
    if (node.kind === "branch") assert.equal(node.parentId, undefined);
    if (node.kind === "person") {
      assert.equal(node.birthDate, "");
      assert.equal(node.deathDate, "");
    }
  }
  for (const rel of reloaded.relationships()) {
    assert.equal(rel.note, "");
  }
  // And the new features work on the migrated vault.
  const groupId = reloaded.addFamilyGroup(aId);
  assert.equal(reloaded.node(groupId).title, "Alex's Family");
  reloaded.updatePerson(aId, { birthDate: "2005-03-01" });
  assert.equal(lifeDatesLabel(reloaded.node(aId)), "b. 2005");
});

// --- B: UI overhaul — screens and the shared picker ---

test("screens: one shared searchable person picker is used everywhere a full people list appears", () => {
  const picker = read("src/components/PersonPicker.tsx");
  assert.ok(picker.length > 0, "there must be one shared person picker component");
  assert.ok(picker.includes("Search people"), "the picker must have a search box");
  assert.ok(picker.includes("multi"), "the picker must do multi-select where needed");
  for (const file of [
    "src/screens/CaptureScreen.tsx",
    "src/screens/TodayScreen.tsx",
    "src/screens/PersonScreen.tsx",
    "src/screens/FamilyBuilderScreen.tsx",
    "src/screens/TreeScreen.tsx",
    "src/screens/GraphScreen.tsx",
  ]) {
    const screen = read(file);
    assert.ok(
      screen.includes("PersonPicker"),
      `${file} must use the shared person picker, not its own chip list`,
    );
  }
});

test("screens: Today is only the dashboard; People lists people; Settings holds backup, lock and version", () => {
  const today = read("src/screens/TodayScreen.tsx");
  assert.ok(today.includes("Due today"), "Today must show Due today");
  assert.ok(today.includes("Quick capture"), "Today must offer quick capture");
  assert.ok(today.includes("Just for me"), "Today must show the Just for me summary");
  assert.ok(!today.includes("Backup &amp; export"), "Today must not hold backup and export");
  assert.ok(!today.includes("Version {APP_VERSION}"), "Today must not show the version");
  assert.ok(!today.includes("Vault lock"), "Today must not hold the vault lock");

  const people = read("src/screens/PeopleScreen.tsx");
  assert.ok(people.includes("Search people"), "People must have search at the top");
  assert.ok(people.includes("branchesOfPerson"), "People rows must show areas");
  assert.ok(people.includes("Areas of life"), "People must manage areas of life");
  assert.ok(people.includes("Family groups"), "People must list family groups");

  const settings = read("src/screens/SettingsScreen.tsx");
  assert.ok(settings.includes("Backup &amp; export"), "Settings must hold backup and export");
  assert.ok(settings.includes("Export history"), "Settings must hold the export history");
  assert.ok(settings.includes("Vault lock"), "Settings must hold the vault lock");
  assert.ok(settings.includes("Version {APP_VERSION}"), "Settings must show the version");
  assert.ok(settings.includes("Start fresh"), "Settings must hold the corrupt-vault handling");

  const app = read("App.tsx");
  for (const tab of ["Today", "People", "Graph", "Tree", "Search", "Settings"]) {
    assert.ok(app.includes(`tab("${tab}"`), `the tab bar must have a ${tab} tab`);
  }
  assert.ok(app.includes("tabButtonActive"), "the active tab must be visibly distinct");
  assert.ok(app.includes("PeopleScreen"), "App must render the People tab");
  assert.ok(app.includes("SettingsScreen"), "App must render the Settings tab");
  assert.ok(app.includes("TodayScreen"), "App must render the Today tab");
});

test("screens: Graph filter is dropdown panels with a legend, not a chip wall", () => {
  const graph = read("src/screens/GraphScreen.tsx");
  assert.ok(graph.includes("SelectDropdown"), "Graph filters must be dropdown panels");
  assert.ok(graph.includes("Family group"), "Graph filters must have a family group section");
  assert.ok(graph.includes("PersonPicker"), "the Graph person filter must be the shared picker");
  assert.ok(
    graph.includes("Labels show from 1.6× zoom"),
    "the Graph must have a one-line legend",
  );
  assert.ok(graph.includes("Amber curve = relationship"), "the legend must explain the amber curve (0.7.0)");
});

test("screens: quick view relationships are a label dropdown and a person dropdown, with a note", () => {
  const person = read("src/screens/PersonScreen.tsx");
  assert.ok(person.includes("SelectDropdown"), "the relationship label must be a dropdown");
  assert.ok(person.includes("PersonPicker"), "the relationship people must be the shared picker");
  assert.ok(person.includes("Note (optional)"), "the relationship form must offer a note");
  assert.ok(person.includes("Edit note"), "a saved relationship's note must be editable");
  assert.ok(person.includes("Families"), "the quick view must have a Families section");
  assert.ok(person.includes("New family"), "the quick view must offer a new family group");
  assert.ok(person.includes("Born — DD/MM/YYYY"), "the quick view must edit the birth date");
  assert.ok(person.includes("Died — DD/MM/YYYY"), "the quick view must edit the death date");
});

test("screens: builder slots are accordions, one open at a time, with birth and death dates", () => {
  const builder = read("src/screens/FamilyBuilderScreen.tsx");
  assert.ok(builder.includes("openSlot"), "builder slots must be accordions, one open at a time");
  assert.ok(builder.includes("PersonPicker"), "the builder must use the shared picker");
  assert.ok(builder.includes("Born — DD/MM/YYYY"), "a new person can be given a birth date");
  assert.ok(builder.includes("Died — DD/MM/YYYY"), "a new person can be given a death date");
  assert.ok(
    builder.includes("(family)"),
    "the builder's session area picker must list family groups as destinations",
  );
});

test("version is 0.9.0 in the app, app.json and package.json", () => {
  const version = read("src/lib/version.ts");
  const match = version.match(/APP_VERSION = "([^"]+)"/);
  assert.ok(match, "the app version must be declared in one place");
  assert.equal(match[1], "0.9.0");
  const appJson = JSON.parse(read("app.json"));
  const packageJson = JSON.parse(read("package.json"));
  assert.equal(appJson.expo.version, "0.9.0", "app.json must say 0.9.0");
  assert.equal(packageJson.version, "0.9.0", "package.json must say 0.9.0");
  assert.ok(
    !version.includes("0.4.0") && !appJson.expo.version.includes("0.4.0"),
    "no 0.4.0 must remain",
  );
});
