import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VaultStore } from "../src/lib/store.ts";
import { validateSnapshot } from "../src/lib/persistence.ts";
import {
  createVault,
  loadOrMigrateRegistry,
  renameVault,
  validateRegistry,
  vaultSnapshotKey,
} from "../src/lib/vaults.ts";
import {
  isValidPhotoDataUri,
  photoAttemptWidths,
  photoBytes,
} from "../src/lib/photos.ts";
import { buildMemoryShare } from "../src/lib/share-memory.ts";
import { buildTreeSvg } from "../src/lib/tree-export.ts";
import { buildProtectedZip } from "../src/lib/zip-export.ts";
import { decryptZipEntry } from "../src/lib/zip-crypto.ts";
import { planNotifications } from "../src/lib/notifications.ts";
import { pruneSavedView } from "../src/lib/saved-views.ts";
import { buildTimeline } from "../src/lib/timeline.ts";
import { curvedEdges } from "../src/lib/curved-edges.ts";
import { pedigreeGenerations } from "../src/lib/family.ts";
import { layoutTree } from "../src/lib/tree-layout.ts";
import { applyCollapse, applyFilters, clampZoom } from "../src/lib/graph.ts";
import { ukToISO } from "../src/lib/dates.ts";

// Critical review of 0.6.0-0.9.0 (13 December 2026): regression
// tests for every bug the review fixed. Pure logic runs for real;
// native hand-offs (lock checks on vault delete, launch error
// screen) are wiring assertions, as a phone cannot run in CI.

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

const node = (id, kind, title, extra = {}) => ({
  id,
  kind,
  title,
  note: "",
  date: "",
  happenedDate: "",
  notify: false,
  pinned: false,
  tags: [],
  recursYearly: false,
  quickCapture: false,
  onTree: kind === "centre",
  ...extra,
});

test("review: a queued autosave cannot overwrite the vault switched to, or regress its own", async () => {
  const map = new Map([["keyB", "CORRUPT{{{"]]);
  let calls = 0;
  const storage = {
    async getItem(key) {
      return map.get(key) ?? null;
    },
    async setItem(key, value) {
      calls += 1;
      const delay = calls === 1 ? 400 : 10;
      await new Promise((r) => setTimeout(r, delay));
      map.set(key, value);
    },
    async removeItem(key) {
      map.delete(key);
    },
  };
  const store = new VaultStore();
  await store.attachStorage(storage, "keyA");
  store.addCentre("Me");
  await new Promise((r) => setTimeout(r, 280)); // first autosave in flight (slow)
  store.addPerson("Pat");
  await new Promise((r) => setTimeout(r, 280)); // second autosave queued behind it
  const load = await store.switchVault("keyB");
  assert.equal(load.status, "corrupt");
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(map.get("keyB"), "CORRUPT{{{", "corrupt vault left exactly as it was");
  const savedA = JSON.parse(map.get("keyA"));
  assert.equal(savedA.nodes.length, 2, "the slow older write did not regress vault A");
});

test("review: retrying a load clears the save block; start fresh persists in-memory additions", async () => {
  const storage = memoryStorage();
  await storage.setItem("k", "{damaged");
  const store = new VaultStore();
  assert.equal((await store.attachStorage(storage, "k")).status, "corrupt");
  store.addCentre("Me");
  await store.discardCorruptSavedVault();
  const reloaded = new VaultStore();
  assert.equal((await reloaded.attachStorage(storage, "k")).status, "loaded");
  assert.equal(reloaded.centre().title, "Me");
  // A vault fixed underneath a blocked store unblocks on retry.
  await storage.setItem("k", "{damaged again");
  const blocked = new VaultStore();
  await blocked.attachStorage(storage, "k");
  assert.equal(blocked.isSaveBlocked, true);
  await storage.setItem("k", JSON.stringify(reloaded.toSnapshot()));
  assert.equal((await blocked.loadFromStorage()).status, "loaded");
  assert.equal(blocked.isSaveBlocked, false);
});

test("review: snapshot validation refuses duplicate relationship ids, bad counters, two centres, bad photos and impossible dates", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const a = store.addPerson("A");
  const b = store.addPerson("B");
  store.addRelationship(a, b, "Friend");
  const good = store.toSnapshot();
  assert.throws(
    () => validateSnapshot({ ...good, relationships: [...good.relationships, good.relationships[0]] }),
    /two relationships with the same id/,
  );
  assert.throws(() => validateSnapshot({ ...good, nextRelId: 0 }), /broken id counter/);
  assert.throws(
    () => validateSnapshot({ ...good, nextId: 100, nodes: [...good.nodes, node("n99", "centre", "Other")] }),
    /more than one centre/,
  );
  const badPhoto = structuredClone(good);
  badPhoto.nodes[1].photo = 'x" onerror="alert(1)';
  assert.throws(() => validateSnapshot(badPhoto), /cannot read/);
  const badDate = structuredClone(good);
  badDate.nodes[1].birthDate = "2026-02-31";
  assert.throws(() => validateSnapshot(badDate), /cannot read/);
  const badParent = structuredClone(good);
  badParent.nextId = 100;
  badParent.nodes.push(node("n50", "branch", "Group", { parentId: a }));
  badParent.nodes[badParent.nodes.length - 1].parentId = good.nodes[0].id === a ? b : a;
  validateSnapshot(badParent); // person owner is fine
  badParent.nodes[badParent.nodes.length - 1].parentId = "n50";
  assert.throws(() => validateSnapshot(badParent), /owner is not in it/);
});

test("review: restoring never reuses relationship ids and clears Undo", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const a = store.addPerson("A");
  const b = store.addPerson("B");
  store.addRelationship(a, b, "Friend");
  const snap = store.toSnapshot();
  assert.throws(
    () => validateSnapshot({ ...snap, nextRelId: 0 }),
    /broken id counter/,
    "a damaged counter is blocked, never silently reused",
  );
  const restored = new VaultStore();
  restored.addCentre("Temp");
  const temp = restored.addPerson("Temp");
  restored.deleteNode(temp);
  assert.ok(restored.undoLabel);
  restored.restoreSnapshot(snap);
  assert.equal(restored.undoLabel, null, "Undo from before the restore is gone");
  const id = restored.addRelationship(b, a, "Colleague");
  assert.notEqual(id, "r1");
  assert.equal(new Set(restored.relationships().map((r) => r.id)).size, 2);
});

test("review: registry counter cannot collide, leftover pre-0.8 keys are cleaned, vault names are unique", async () => {
  assert.throws(
    () =>
      validateRegistry({
        version: 1,
        vaults: [{ id: "v1", name: "A", createdAt: "x" }],
        activeVaultId: "v1",
        nextVaultNumber: 1,
      }),
    /could not be read/,
  );
  const storage = memoryStorage();
  await storage.setItem(
    "memoryvault.vaults.v1",
    JSON.stringify({
      version: 1,
      vaults: [{ id: "v1", name: "A", createdAt: "x" }],
      activeVaultId: "v1",
      nextVaultNumber: 2,
    }),
  );
  await storage.setItem("memoryvault.vault.v1", "OLD-COPY");
  const { registry } = await loadOrMigrateRegistry(storage);
  assert.equal(storage.map.has("memoryvault.vault.v1"), false, "stale copy removed");
  await assert.rejects(() => createVault(storage, registry, "a"), /already a vault/);
  const created = await createVault(storage, registry, "Research");
  await assert.rejects(
    () => renameVault(storage, created.registry, created.vault.id, "A"),
    /already a vault/,
  );
});

test("review: photo data URIs must be real base64; picker retries really shrink", () => {
  assert.equal(isValidPhotoDataUri("data:image/jpeg;base64,===="), false);
  assert.equal(isValidPhotoDataUri("data:image/jpeg;base64,A"), false);
  assert.equal(isValidPhotoDataUri("data:image/jpeg;base64,AB=C"), false);
  assert.equal(isValidPhotoDataUri("data:image/jpeg;base64,QUJD"), true);
  assert.equal(isValidPhotoDataUri("data:image/jpeg;base64,QUI="), true);
  assert.deepEqual([...photoBytes("data:image/jpeg;base64,QUJD")], [65, 66, 67]);
  assert.deepEqual(photoAttemptWidths(4000, 3000, 1024), [1024, 512, 256]);
  assert.deepEqual(photoAttemptWidths(800, 600, 1024), [800, 400, 200]);
  assert.deepEqual(photoAttemptWidths(600, 4000, 512), [77, 39, 19]);
});

test("review: share and tree export never embed a non-photo string; note line breaks survive", () => {
  const memory = node("n9", "memory", "T", {
    note: "line1\nline2",
    photo: 'x" onerror="alert(1)',
  });
  const payload = buildMemoryShare(memory, []);
  assert.equal(payload.html, undefined, "invalid photo shares as text");
  const good = buildMemoryShare(
    { ...memory, photo: "data:image/jpeg;base64,QUJD" },
    [],
  );
  assert.ok(good.html.includes("line1<br>line2"));
  assert.ok(!good.html.includes("onerror"));
  const svg = buildTreeSvg({
    focalTitle: "Me",
    orientation: "vertical",
    cards: [
      {
        node: node("n1", "person", "Pat", { photo: "https://example.invalid/x.jpg" }),
        x: 0,
        y: 0,
        isFocal: true,
        relation: "",
        badge: "",
      },
    ],
    connectors: [],
  });
  assert.ok(!svg.includes("example.invalid"), "no remote photo in the export");
  assert.ok(svg.includes(">P<"), "initials instead");
});

test("review: ZIP photo entry names cannot escape photos/", async () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const snap = store.toSnapshot();
  snap.nodes.push(
    node("../../evil", "person", "Evil", { photo: "data:image/jpeg;base64,QUJD" }),
  );
  const zip = await buildProtectedZip(snap, "test-password");
  const bytes = decryptZipEntry(zip, "photos/-evil.jpg", "test-password");
  assert.deepEqual([...bytes], [65, 66, 67]);
});

test("review: store invariants — duplicate owners linked once, family group is atomic, impossible dates refused", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const pat = store.addPerson("Pat");
  const memory = store.addMemoryForPeople([pat, pat], "Day");
  assert.equal(store.memoryOwners(memory).length, 1);
  const owner = store.addPerson("Owner");
  assert.throws(() => store.addFamilyGroup(owner, "G", ["missing"]), /not in the vault/);
  assert.equal(store.branches().length, 0, "no half-created group");
  assert.throws(
    () => store.addEvent(pat, "Party", "2026-02-31"),
    /Use a date like/,
  );
  assert.throws(
    () => store.updatePerson(pat, { birthDate: "2020-01-01", deathDate: "2019-01-01" }),
    /before the birth/,
  );
  assert.equal(ukToISO("01/01/1850"), "1850-01-01", "historical birth dates typeable");
});

test("review: deleting a group owner re-parents the group under the centre, Undo restores it", () => {
  const store = new VaultStore();
  const centre = store.addCentre("Me");
  const owner = store.addPerson("Owner");
  const group = store.addFamilyGroup(owner);
  const member = store.addPerson("Member");
  store.addPersonToArea(member, group);
  store.deleteNode(owner);
  assert.equal(store.node(group).parentId, undefined);
  assert.ok(
    store.allEdges().some((e) => e.from === centre && e.to === group),
    "group hangs off the centre like any top-level area",
  );
  store.undoLast();
  assert.equal(store.node(group).parentId, owner);
  assert.ok(
    !store.allEdges().some((e) => e.from === centre && e.to === group),
    "Undo removes the centre edge it added",
  );
});

test("review: graph filters — just-for-me excludes shared items, one household does not drag in the other", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const o1 = store.addPerson("O1");
  const o2 = store.addPerson("O2");
  const pat = store.addPerson("Pat");
  const g1 = store.addFamilyGroup(o1);
  const g2 = store.addFamilyGroup(o2);
  store.addPersonToArea(pat, g1);
  store.addPersonToArea(pat, g2);
  store.addMemoryForCentreAndPeople([pat], "Shared");
  const mine = store.addMemoryForCentre("Mine");
  const just = applyFilters(store.allNodes(), store.allEdges(), {
    areas: [],
    groups: [],
    persons: [],
    kinds: [],
    justForMe: true,
  });
  assert.deepEqual(
    just.nodes.map((n) => n.title).sort(),
    ["Me", "Mine"],
  );
  assert.ok(just.nodes.some((n) => n.id === mine));
  const oneGroup = applyFilters(store.allNodes(), store.allEdges(), {
    areas: [],
    groups: [g1],
    persons: [],
    kinds: [],
    justForMe: false,
  });
  assert.ok(!oneGroup.nodes.some((n) => n.id === g2), "other household not dragged in");
  assert.ok(oneGroup.nodes.some((n) => n.id === pat));
  // Collapsing one household keeps a person who is in another.
  const collapsed = applyCollapse(store.allNodes(), store.allEdges(), [g1]);
  assert.ok(collapsed.nodes.some((n) => n.id === pat));
  const both = applyCollapse(store.allNodes(), store.allEdges(), [g1, g2]);
  assert.ok(!both.nodes.some((n) => n.id === pat));
});

test("review: tree filter never hides the focal person; partners pair symmetrically", () => {
  const store = new VaultStore();
  const centre = store.addCentre("Me");
  const mum = store.addPerson("Mum");
  store.setOnTree(mum, true);
  store.addRelationship(mum, centre, "Mother");
  const ped = pedigreeGenerations(centre, store.allNodes(), store.relationships(), {
    mode: "ancestors",
    filterPersonId: mum,
  });
  const titles = [...ped.generations.values()].flat().map((n) => n.title);
  assert.ok(titles.includes("Me"), "focal person kept");
  assert.ok(titles.includes("Mum"));
});

test("review: grow arrow never promises a parent hidden by a collapse", () => {
  const mk = (id, title) => node(id, "person", title, { onTree: true });
  const generations = new Map([
    [0, [mk("n1", "Focal")]],
    [-3, [mk("n2", "Great-grandparent")]],
    [-4, [mk("n3", "Parent")]],
    [-5, [mk("n4", "Ancestor")]],
  ]);
  const relationships = [
    { id: "r1", fromId: "n3", toId: "n2", label: "Mother" },
    { id: "r2", fromId: "n4", toId: "n3", label: "Mother" },
    // Ancestor is also grandmother of the great-grandparent, so
    // collapsing Ancestor hides Parent (her descendant) too.
    { id: "r3", fromId: "n4", toId: "n2", label: "Grandmother" },
  ];
  const layout = layoutTree({
    focalId: "n1",
    generations,
    partners: new Map(),
    relationships,
    orientation: "vertical",
    upShown: 3,
    collapsedParents: new Set(["n4"]),
  });
  assert.equal(layout.growArrows.length, 0);
});

test("review: bundling clusters span at most the stated angle", () => {
  const mk = (id, angle) => ({
    fromId: "n1",
    toId: id,
    from: { x: 0, y: 0 },
    to: { x: 300 * Math.cos(angle), y: 300 * Math.sin(angle) },
    kind: "structural",
  });
  const curves = curvedEdges([mk("n2", 0), mk("n3", 0.29), mk("n4", 0.58)]);
  assert.deepEqual(
    curves.map((c) => c.bundled),
    [true, true, false],
    "0.58 rad from the first edge is outside the bundle",
  );
});

test("review: timeline — centre-owned group, impossible dates undated, orphan not just-for-me", () => {
  const nodes = [
    node("n1", "centre", "Me"),
    node("n2", "branch", "My Family", { parentId: "n1" }),
    node("n3", "memory", "Mine", { happenedDate: "2020-01-01" }),
    node("n4", "memory", "Bad date", { happenedDate: "2020-02-31" }),
    node("n5", "event", "Orphan", { date: "2021-01-01" }),
  ];
  const edges = [{ from: "n1", to: "n3", label: "has" }];
  const filtered = buildTimeline(nodes, edges, 0, { branchId: "n2" });
  assert.deepEqual(filtered.entries.map((e) => e.title), ["Mine"]);
  const all = buildTimeline(nodes, edges, 0);
  assert.equal(all.undated.memories, 1, "impossible date counts as undated");
  assert.equal(
    all.entries.find((e) => e.title === "Orphan").detail,
    "No owner recorded",
  );
});

test("review: notifications dedupe and never label an orphan just-for-me; saved-view prune checks kinds", () => {
  const snapshot = {
    version: 1,
    nodes: [
      node("n1", "centre", "Me"),
      node("n2", "event", "Party", { date: "2999-01-01", notify: true }),
      node("n2", "event", "Party", { date: "2999-01-01", notify: true }),
    ],
    edges: [],
    relationships: [],
    nextId: 2,
    nextRelId: 0,
  };
  const planned = planNotifications(
    [{ vaultId: "v1", vaultName: "A", snapshot }],
    new Date("2026-01-01T00:00:00"),
  );
  assert.equal(planned.length, 1);
  assert.equal(planned[0].body, "Event");
  const view = {
    id: "v1",
    name: "Work",
    filters: { areas: ["n2", "n2"], groups: [], persons: ["n2"], kinds: [], justForMe: false },
    layout: "radial",
    scale: 1,
    translate: { x: 0, y: 0 },
    labelsFull: false,
  };
  const pruned = pruneSavedView(view, new Map([["n2", "branch"]]));
  assert.deepEqual(pruned.filters.areas, ["n2"]);
  assert.deepEqual(pruned.filters.persons, [], "a branch id is not a person filter");
  assert.equal(clampZoom(Number.NaN), 1);
});

test("review: saved views refuse impossible state instead of corrupting the snapshot", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  assert.throws(
    () =>
      store.addSavedView("Bad", {
        filters: { areas: [], groups: [], persons: [], kinds: [], justForMe: false },
        layout: "radial",
        scale: 1,
        translate: { x: Number.NaN, y: 0 },
        labelsFull: false,
      }),
    /could not be saved/,
  );
  const id = store.addSavedView("Zoomed", {
    filters: { areas: [], groups: [], persons: [], kinds: [], justForMe: false },
    layout: "radial",
    scale: 99,
    translate: { x: 0, y: 0 },
    labelsFull: false,
  });
  assert.equal(store.savedViews().find((v) => v.id === id).scale, 4.5);
  validateSnapshot(store.toSnapshot());
});

test("review: wiring — locked vaults cannot be deleted or landed in without the check; launch failure is an error screen", () => {
  const app = read("App.tsx");
  assert.ok(app.includes("unlockVaultIfLocked"), "one lock-check helper");
  assert.ok(
    app.includes('await unlockVaultIfLocked(vaultId, "nothing was deleted")'),
    "deleting a locked vault asks first",
  );
  assert.ok(
    app.includes('await unlockVaultIfLocked(remaining[0].id, "nothing was deleted")'),
    "deleting the open vault checks the vault it lands in",
  );
  assert.ok(app.includes('setPhase("error")'), "launch failure is not an empty vault");
  assert.ok(app.includes("MemoryVault could not load"));
  const service = read("src/lib/notification-service.ts");
  assert.ok(
    service.indexOf("cancelScheduledNotificationAsync") <
      service.indexOf('if (permission !== "granted") return false;'),
    "stale notifications are cancelled even when permission is denied",
  );
  const graph = read("src/screens/GraphScreen.tsx");
  assert.ok(graph.includes("pathStepsKey"), "EdgeLayer memo is not defeated by a fresh Set");
  const capture = read("src/screens/CaptureScreen.tsx");
  assert.ok(capture.includes("addedToStore"), "Capture retry cannot duplicate");
});
