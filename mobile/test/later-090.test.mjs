import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VaultStore } from "../src/lib/store.ts";
import {
  snapshotFromJson,
  snapshotToJson,
  validateSnapshot,
} from "../src/lib/persistence.ts";
import { vaultSnapshotKey } from "../src/lib/vaults.ts";
import { pruneSavedView } from "../src/lib/saved-views.ts";
import {
  findRelationshipPath,
  noPathMessage,
} from "../src/lib/pathfinding.ts";
import { buildTimeline } from "../src/lib/timeline.ts";
import {
  buildTreeHtmlExport,
  buildTreeSvgExport,
  escapeXml,
  fileSlug,
} from "../src/lib/tree-export.ts";
import { layoutTree } from "../src/lib/tree-layout.ts";
import { pedigreeGenerations } from "../src/lib/family.ts";

// 0.9.0 later items: saved views, pathfinding, timeline of family
// events, print/export the tree. Pure logic exercised for real in
// Node; the share sheet hand-off is checked by wiring assertions,
// as a phone cannot run in CI.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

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

const VIEW_STATE = {
  filters: {
    areas: ["n2"],
    groups: [],
    persons: ["n3"],
    kinds: ["person"],
    justForMe: false,
  },
  layout: "cluster",
  scale: 1.6,
  translate: { x: -120, y: 45 },
  labelsFull: true,
};

function buildFamily() {
  const store = new VaultStore();
  const centre = store.addCentre("Me");
  const mum = store.addPerson("Mum");
  const dad = store.addPerson("Dad");
  const sister = store.addPerson("Sister");
  const cousin = store.addPerson("Cousin");
  const stranger = store.addPerson("Stranger");
  store.addRelationship(mum, centre, "Mother");
  store.addRelationship(mum, sister, "Mother");
  store.addRelationship(dad, sister, "Father");
  store.addRelationship(sister, cousin, "Cousin");
  return { store, centre, mum, dad, sister, cousin, stranger };
}

// --- 1. Saved views ---

test("saved views: store, snapshot round-trip, rename and delete", () => {
  const { store } = buildFamily();
  assert.deepEqual(store.savedViews(), [], "starts empty, nothing pre-filled");
  const id = store.addSavedView("  Work  ", VIEW_STATE);
  assert.equal(id, "v1");
  const [view] = store.savedViews();
  assert.equal(view.name, "Work", "name is trimmed");
  assert.deepEqual(view.filters, VIEW_STATE.filters);
  assert.equal(view.layout, "cluster");
  assert.equal(view.scale, 1.6);
  assert.deepEqual(view.translate, { x: -120, y: 45 });
  assert.equal(view.labelsFull, true);

  // Through the snapshot and back, exactly.
  const restored = new VaultStore();
  restored.restoreSnapshot(snapshotFromJson(snapshotToJson(store.toSnapshot())));
  assert.deepEqual(restored.savedViews(), store.savedViews());

  // Copies, not references: mutating a returned view changes nothing.
  view.filters.persons.push("n999");
  assert.deepEqual(store.savedViews()[0].filters.persons, ["n3"]);

  assert.equal(store.renameSavedView(id, "Office"), true);
  assert.equal(store.savedViews()[0].name, "Office");
  assert.equal(store.renameSavedView("v404", "Nope"), false);
  assert.equal(store.deleteSavedView(id), true);
  assert.deepEqual(store.savedViews(), []);
  assert.equal(store.deleteSavedView(id), false);
  // Ids are never reused.
  assert.equal(store.addSavedView("Again", VIEW_STATE), "v2");
});

test("saved views: empty and duplicate names are refused in plain words", () => {
  const { store } = buildFamily();
  assert.throws(() => store.addSavedView("   ", VIEW_STATE), /Give the view a name/);
  store.addSavedView("Work", VIEW_STATE);
  assert.throws(() => store.addSavedView("work", VIEW_STATE), /already a saved view/);
  const other = store.addSavedView("Home", VIEW_STATE);
  assert.throws(() => store.renameSavedView(other, "WORK"), /already a saved view/);
  // Renaming to its own name is fine.
  assert.equal(store.renameSavedView(other, "Home"), true);
});

test("saved views: per-vault isolation through a vault switch", async () => {
  const storage = memoryStorage();
  const store = new VaultStore();
  await store.attachStorage(storage, vaultSnapshotKey("vault-a"));
  store.addCentre("Me");
  store.addSavedView("Only in A", VIEW_STATE);
  await store.saveNow();

  await store.switchVault(vaultSnapshotKey("vault-b"));
  assert.deepEqual(store.savedViews(), [], "the other vault has no views");
  store.addCentre("Other me");
  store.addSavedView("Only in B", VIEW_STATE);
  await store.saveNow();

  await store.switchVault(vaultSnapshotKey("vault-a"));
  assert.deepEqual(
    store.savedViews().map((v) => v.name),
    ["Only in A"],
  );
  await store.switchVault(vaultSnapshotKey("vault-b"));
  assert.deepEqual(
    store.savedViews().map((v) => v.name),
    ["Only in B"],
  );
});

test("saved views: stale filter ids are pruned on open, the rest kept", () => {
  const { store, mum } = buildFamily();
  const id = store.addSavedView("Mum", {
    ...VIEW_STATE,
    filters: {
      areas: ["n-gone"],
      groups: [],
      persons: [mum, "n-gone-too"],
      kinds: [],
      justForMe: true,
    },
  });
  const view = store.savedViews().find((v) => v.id === id);
  const pruned = pruneSavedView(
    view,
    new Set(store.allNodes().map((n) => n.id)),
  );
  assert.deepEqual(pruned.filters.areas, []);
  assert.deepEqual(pruned.filters.persons, [mum]);
  assert.equal(pruned.filters.justForMe, true);
  assert.equal(pruned.layout, view.layout);
  assert.equal(pruned.scale, view.scale);
});

// --- 2. Pathfinding ---

test("pathfinding: shortest chain, walked either way, true directions kept", () => {
  const { store, centre, mum, sister, cousin } = buildFamily();
  const path = findRelationshipPath(
    store.allNodes(),
    store.relationships(),
    centre,
    cousin,
  );
  assert.deepEqual(path.nodeIds, [centre, mum, sister, cousin]);
  assert.equal(path.steps.length, 3);
  // Centre -> Mum walks against the stored direction (Mum is the
  // mother of Me); the words still say who is whose mother.
  assert.equal(path.steps[0].direction, "reverse");
  assert.equal(path.steps[0].text, "Mum is the mother of Me");
  assert.equal(path.steps[1].direction, "forward");
  assert.equal(path.steps[1].text, "Mum is the mother of Sister");
  assert.equal(path.steps[2].text, "Sister is the cousin of Cousin");
});

test("pathfinding: shortest wins over a longer chain", () => {
  const { store, centre, mum, dad, sister } = buildFamily();
  // A direct link makes Me -> Sister one step, not two via Mum.
  store.addRelationship(sister, centre, "Sister");
  const path = findRelationshipPath(
    store.allNodes(),
    store.relationships(),
    centre,
    sister,
  );
  assert.deepEqual(path.nodeIds, [centre, sister]);
  assert.equal(path.steps[0].text, "Sister is the sister of Me");
  // Dad is still reached the short way round.
  const toDad = findRelationshipPath(
    store.allNodes(),
    store.relationships(),
    centre,
    dad,
  );
  assert.deepEqual(toDad.nodeIds, [centre, sister, dad]);
  assert.equal(mum !== dad, true);
});

test("pathfinding: no path, same person and unknown ids", () => {
  const { store, centre, stranger } = buildFamily();
  assert.equal(
    findRelationshipPath(store.allNodes(), store.relationships(), centre, stranger),
    null,
  );
  assert.match(
    noPathMessage("Me", "Stranger"),
    /No chain of saved relationships connects Me and Stranger/,
  );
  assert.deepEqual(
    findRelationshipPath(store.allNodes(), store.relationships(), centre, centre),
    { nodeIds: [centre], steps: [] },
  );
  assert.equal(
    findRelationshipPath(store.allNodes(), store.relationships(), centre, "n404"),
    null,
  );
});

// --- 3. Timeline ---

function buildTimelineVault() {
  const store = new VaultStore();
  const centre = store.addCentre("Me");
  const mum = store.addPerson("Mum");
  const dad = store.addPerson("Dad");
  store.updatePerson(mum, { birthDate: "1960-03-04", deathDate: "2020-05-06" });
  store.updatePerson(dad, { birthDate: "1958-01-02" });
  store.addRelationship(mum, dad, "Wife"); // a marriage with no date anywhere
  store.addEventForPeople([mum, dad], "Wedding anniversary", "1985-06-07", "", {
    recursYearly: true,
  });
  store.addEventForPeople([centre], "Moved house", "", "", {
    happenedDate: "2010-09-10",
  });
  store.addEventForPeople([dad], "Undated event", "", "");
  store.addMemoryForPeople([mum], "A day at the sea", "", {
    happenedDate: "1990-07-08",
  });
  store.addMemoryForPeople([dad], "Undated memory", "");
  store.addReminder(dad, "Ring Dad", "", { date: "2027-01-01" });
  const group = store.addFamilyGroup(mum, "Mum's Family", [dad]);
  return { store, centre, mum, dad, group };
}

test("timeline: chronological, births/deaths/events/memories, undated excluded", () => {
  const { store } = buildTimelineVault();
  const timeline = buildTimeline(
    store.allNodes(),
    store.allEdges(),
    store.relationships().length,
  );
  assert.deepEqual(
    timeline.entries.map((e) => `${e.date} ${e.kind} ${e.title}`),
    [
      "1958-01-02 birth Dad born",
      "1960-03-04 birth Mum born",
      "1985-06-07 event Wedding anniversary",
      "1990-07-08 memory A day at the sea",
      "2010-09-10 event Moved house",
      "2020-05-06 death Mum died",
    ],
  );
  // The yearly event appears once, marked as repeating.
  const anniversary = timeline.entries.find((e) => e.title === "Wedding anniversary");
  assert.equal(anniversary.recursYearly, true);
  // Undated items and the undated marriage are counted, not placed.
  assert.deepEqual(timeline.undated, { memories: 1, events: 1, relationships: 1 });
  assert.ok(
    !timeline.entries.some((e) => e.title.includes("Undated")),
    "undated items never appear",
  );
  assert.ok(
    !timeline.entries.some((e) => e.title.includes("Ring Dad")),
    "reminders are not family events",
  );
});

test("timeline: same-day order is birth, event, memory, death", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const a = store.addPerson("A");
  const b = store.addPerson("B");
  store.updatePerson(a, { birthDate: "2000-01-01" });
  store.updatePerson(b, { birthDate: "1970-01-01", deathDate: "2000-01-01" });
  store.addEventForPeople([a], "Party", "2000-01-01", "");
  store.addMemoryForPeople([a], "First steps", "", { happenedDate: "2000-01-01" });
  const timeline = buildTimeline(store.allNodes(), store.allEdges(), 0);
  assert.deepEqual(
    timeline.entries
      .filter((e) => e.date === "2000-01-01")
      .map((e) => e.kind),
    ["birth", "event", "memory", "death"],
  );
});

test("timeline: branch/group filter keeps that branch only, owner included", () => {
  const { store, group } = buildTimelineVault();
  const timeline = buildTimeline(
    store.allNodes(),
    store.allEdges(),
    store.relationships().length,
    { branchId: group },
  );
  const titles = timeline.entries.map((e) => e.title);
  // Mum (the group owner) and Dad (member): their births, Mum's
  // death, their anniversary and Mum's memory all stay.
  assert.deepEqual(titles, [
    "Dad born",
    "Mum born",
    "Wedding anniversary",
    "A day at the sea",
    "Mum died",
  ]);
  // The centre-only event belongs to nobody in the group: out.
  assert.ok(!titles.includes("Moved house"));
});

// --- 4. Tree export ---

function buildTreeExportInput(orientation = "vertical") {
  const { store, centre, mum, dad } = buildFamily();
  store.updatePerson(mum, { birthDate: "1960-03-04" });
  for (const id of [mum, dad]) store.setOnTree(id, true);
  const relationships = store.relationships();
  const { generations, partners } = pedigreeGenerations(
    centre,
    store.allNodes(),
    relationships,
    {},
  );
  const layout = layoutTree({
    focalId: centre,
    generations,
    partners,
    relationships,
    orientation,
  });
  return {
    store,
    input: {
      focalTitle: "Me",
      orientation,
      cards: layout.cards.map((card) => ({
        node: card.node,
        x: card.x,
        y: card.y,
        isFocal: card.isFocal,
        relation: card.node.id === mum ? "Mother of Me" : "",
        badge: "",
      })),
      connectors: layout.connectors,
    },
  };
}

test("tree export: SVG contains focal, orientation and every shown card", () => {
  const { input } = buildTreeExportInput("vertical");
  const payload = buildTreeSvgExport(input);
  assert.equal(payload.fileName, "family-tree-me-vertical.svg");
  assert.equal(payload.mimeType, "image/svg+xml");
  assert.equal(payload.cardCount, input.cards.length);
  assert.match(payload.contents, /<svg /);
  assert.match(payload.contents, /Family tree — Me/);
  assert.match(payload.contents, /Vertical — ancestors above/);
  assert.match(payload.contents, />Mum</);
  assert.match(payload.contents, /b\. 1960/);
  assert.match(payload.contents, /Mother of Me/);
  assert.match(payload.contents, /Viewing from here/);
  assert.match(payload.contents, /<line /, "connectors are drawn");
});

test("tree export: pedigree orientation and printable HTML", () => {
  const { input } = buildTreeExportInput("horizontal");
  const svg = buildTreeSvgExport(input);
  assert.equal(svg.fileName, "family-tree-me-horizontal.svg");
  assert.match(svg.contents, /Pedigree — direct ancestors/);
  const html = buildTreeHtmlExport(input);
  assert.equal(html.fileName, "family-tree-me-horizontal.html");
  assert.equal(html.mimeType, "text/html");
  assert.match(html.contents, /<!DOCTYPE html>/);
  assert.match(html.contents, /@media print/);
  assert.match(html.contents, /save it as a PDF/);
  assert.match(html.contents, /<svg /);
  assert.equal(html.cardCount, input.cards.length);
});

test("tree export: names are escaped and photos embedded", () => {
  const store = new VaultStore();
  const centre = store.addCentre("Me & <You>");
  const photo = "data:image/jpeg;base64,/9j/2Q==";
  store.setPhoto(centre, photo);
  const payload = buildTreeSvgExport({
    focalTitle: "Me & <You>",
    orientation: "vertical",
    cards: [
      {
        node: store.node(centre),
        x: 0,
        y: 0,
        isFocal: true,
        relation: "",
        badge: "A & B",
      },
    ],
    connectors: [],
  });
  assert.ok(!payload.contents.includes("Me & <You>"), "raw name never breaks the SVG");
  assert.match(payload.contents, /Me &amp; &lt;You&gt;/);
  assert.match(payload.contents, /<image href="data:image\/jpeg;base64,/);
  assert.equal(escapeXml(`a&<>"`), "a&amp;&lt;&gt;&quot;");
  assert.equal(fileSlug("Me & <You>"), "me-you");
  assert.equal(fileSlug("!!!"), "tree");
});

// --- Old snapshots, validation, wiring, version ---

test("old snapshot without saved views loads with an empty list", () => {
  const { store } = buildFamily();
  const snapshot = store.toSnapshot();
  delete snapshot.savedViews;
  delete snapshot.nextViewId;
  const restored = new VaultStore();
  restored.restoreSnapshot(snapshotFromJson(JSON.stringify(snapshot)));
  assert.deepEqual(restored.savedViews(), []);
  assert.equal(restored.addSavedView("First", VIEW_STATE), "v1");
});

test("a snapshot with a malformed saved view is refused, not misread", () => {
  const { store } = buildFamily();
  store.addSavedView("Work", VIEW_STATE);
  const snapshot = store.toSnapshot();
  snapshot.savedViews[0].layout = "spiral";
  assert.throws(() => validateSnapshot(snapshot), /saved view/);
  const dup = store.toSnapshot();
  dup.savedViews.push({ ...dup.savedViews[0] });
  assert.throws(() => validateSnapshot(dup), /two saved views/);
});

test("screens are wired: views and path on Graph, timeline on Search, export on Tree", () => {
  const graph = read("src/screens/GraphScreen.tsx");
  assert.match(graph, /Saved views/);
  assert.match(graph, /openSavedView/);
  assert.match(graph, /How connected\?/);
  assert.match(graph, /findRelationshipPath/);
  assert.match(graph, /noPathMessage/);
  const search = read("src/screens/SearchScreen.tsx");
  assert.match(search, /Timeline of family events/);
  assert.match(search, /buildTimeline/);
  assert.match(search, /marriages included, have no date/);
  const tree = read("src/screens/TreeScreen.tsx");
  assert.match(tree, /Share SVG image/);
  assert.match(tree, /Share printable HTML/);
  assert.match(tree, /shareTreeExport/);
  const service = read("src/lib/tree-export-service.ts");
  assert.match(service, /expo-sharing/);
  assert.match(service, /expo-file-system/);
});

test("version is 0.9.0 in the app, app.json and package.json", () => {
  const version = read("src/lib/version.ts");
  const match = version.match(/APP_VERSION = "([^"]+)"/);
  assert.equal(match[1], "0.9.0");
  assert.equal(JSON.parse(read("app.json")).expo.version, "0.9.0");
  assert.equal(JSON.parse(read("package.json")).version, "0.9.0");
});
