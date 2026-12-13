import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VaultStore } from "../src/lib/store.ts";
import {
  EXPORTS_KEY,
  SETTINGS_KEY,
  VAULT_KEY,
  loadExportHistory,
  loadSettings,
  makeExportRecord,
  saveExportHistory,
  saveSettings,
} from "../src/lib/persistence.ts";
import {
  VAULTS_REGISTRY_KEY,
  activeVault,
  createVault,
  deleteVault,
  loadOrMigrateRegistry,
  renameVault,
  setActiveVault,
  vaultExportsKey,
  vaultSettingsKey,
  vaultSnapshotKey,
} from "../src/lib/vaults.ts";
import {
  nextYearlyFire,
  notificationPermissionMessage,
  notificationSyncPlan,
  planNotifications,
} from "../src/lib/notifications.ts";
import {
  MAX_PHOTO_DATA_URI_CHARS,
  base64ToBytes,
  checkPhotoDataUri,
  isValidPhotoDataUri,
  photoUsage,
} from "../src/lib/photos.ts";
import { buildMemoryShare } from "../src/lib/share-memory.ts";
import {
  buildProtectedZip,
  exportFileName,
  readProtectedZip,
} from "../src/lib/zip-export.ts";
import { decryptZipEntry } from "../src/lib/zip-crypto.ts";

// 0.8.0 sharing and scale: real scheduled notifications, multi-vault,
// photos, share a single memory. Pure logic exercised for real in
// Node; the native wrappers (expo-notifications / image picker) are
// checked by wiring assertions, as a phone cannot run in CI.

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

// A tiny JPEG (SOI + EOI markers) as a stored photo data URI.
const TINY_PHOTO = "data:image/jpeg;base64,/9j/2Q==";

function buildVault() {
  const store = new VaultStore();
  const centre = store.addCentre("Me");
  const first = store.addPerson("First");
  const second = store.addPerson("Second");
  const memory = store.addMemoryForPeople([first, second], "A day out", "Good weather", {
    happenedDate: "2026-12-25",
    tags: ["holiday"],
  });
  return { store, centre, first, second, memory };
}

// --- 1. Scheduled notifications: the pure rules ---

test("notifications: only notify-on events/reminders with a future 9am are planned", () => {
  const { store, first } = buildVault();
  store.addEventForPeople([first], "Future event", "2027-01-02", "", { notify: true });
  store.addEventForPeople([first], "Quiet event", "2027-01-03", "", { notify: false });
  store.addReminder(first, "Future reminder", "", { date: "2027-01-01", notify: true });
  store.addEventForPeople([first], "Past event", "2026-01-01", "", { notify: true });
  store.addMemoryForPeople([first], "Memory with a date", "", {
    happenedDate: "2027-01-02",
  });
  const now = new Date(2026, 11, 13, 12, 0); // 13 Dec 2026, noon local
  const planned = planNotifications(
    [{ vaultId: "v1", vaultName: "Vault 1", snapshot: store.toSnapshot() }],
    now,
  );
  assert.deepEqual(
    planned.map((p) => p.title).sort(),
    ["Future event", "Future reminder"],
  );
  const event = planned.find((p) => p.title === "Future event");
  assert.equal(event.identifier, `memoryvault.v1.${event.nodeId}`);
  assert.equal(event.trigger.type, "date");
  const fire = new Date(event.trigger.date);
  assert.equal(fire.getFullYear(), 2027);
  assert.equal(fire.getMonth(), 0);
  assert.equal(fire.getDate(), 2);
  assert.equal(fire.getHours(), 9);
  assert.equal(fire.getMinutes(), 0);
  assert.match(event.body, /Event · First/);
});

test("notifications: today after 9am gets no pop-up, today before 9am does", () => {
  const { store, first } = buildVault();
  store.addReminder(first, "Today", "", { date: "2026-12-13", notify: true });
  const vaults = [{ vaultId: "v1", vaultName: "Vault 1", snapshot: store.toSnapshot() }];
  assert.equal(planNotifications(vaults, new Date(2026, 11, 13, 8, 0)).length, 1);
  assert.equal(planNotifications(vaults, new Date(2026, 11, 13, 10, 0)).length, 0);
  // Due today in the app still shows it either way.
  assert.equal(store.dueItems("2026-12-13").length, 1);
});

test("notifications: yearly events get a yearly trigger at the next occurrence", () => {
  const { store, first } = buildVault();
  store.addEventForPeople([first], "Birthday", "1990-01-02", "", {
    notify: true,
    recursYearly: true,
  });
  const planned = planNotifications(
    [{ vaultId: "v1", vaultName: "Vault 1", snapshot: store.toSnapshot() }],
    new Date(2026, 11, 13, 12, 0),
  );
  assert.equal(planned.length, 1);
  assert.deepEqual(planned[0].trigger, {
    type: "yearly",
    day: 2,
    month: 0,
    hour: 9,
    minute: 0,
  });
  const next = new Date(planned[0].nextFireISO);
  assert.equal(next.getFullYear(), 2027);
  assert.equal(next.getMonth(), 0);
  assert.equal(next.getDate(), 2);
});

test("notifications: 29 February yearly schedules the next leap year as a one-off", () => {
  const next = nextYearlyFire(29, 2, new Date(2026, 11, 13, 12, 0));
  assert.equal(next.getFullYear(), 2028);
  assert.equal(next.getMonth(), 1);
  assert.equal(next.getDate(), 29);
  const { store, first } = buildVault();
  store.addEventForPeople([first], "Leap day", "2024-02-29", "", {
    notify: true,
    recursYearly: true,
  });
  const planned = planNotifications(
    [{ vaultId: "v1", vaultName: "Vault 1", snapshot: store.toSnapshot() }],
    new Date(2026, 11, 13, 12, 0),
  );
  assert.equal(planned[0].trigger.type, "date");
});

test("notifications: every vault is planned, identifiers stable, sync cancels only ours", () => {
  const a = buildVault();
  a.store.addReminder(a.first, "In one", "", { date: "2027-01-01", notify: true });
  const b = buildVault();
  b.store.addReminder(b.first, "In two", "", { date: "2027-01-01", notify: true });
  const planned = planNotifications(
    [
      { vaultId: "v1", vaultName: "Personal", snapshot: a.store.toSnapshot() },
      { vaultId: "v2", vaultName: "Research", snapshot: b.store.toSnapshot() },
    ],
    new Date(2026, 11, 13, 12, 0),
  );
  assert.equal(planned.length, 2);
  assert.ok(planned[0].identifier.startsWith("memoryvault.v1."));
  assert.ok(planned[1].identifier.startsWith("memoryvault.v2."));
  // Several vaults: the body says which vault it belongs to.
  assert.match(planned[1].body, /Research/);
  const sync = notificationSyncPlan(
    ["memoryvault.v1.n9", "someone-elses-notification", "memoryvault.v2.n3"],
    planned,
  );
  assert.deepEqual(sync.toCancel, ["memoryvault.v1.n9", "memoryvault.v2.n3"]);
  assert.equal(sync.toSchedule.length, 2);
});

test("notifications: edit, delete and toggle-off all change the plan (reschedule)", () => {
  const { store, first } = buildVault();
  const id = store.addReminder(first, "Call", "", { date: "2027-01-01", notify: true });
  const plan = () =>
    planNotifications(
      [{ vaultId: "v1", vaultName: "Vault 1", snapshot: store.toSnapshot() }],
      new Date(2026, 11, 13, 12, 0),
    );
  assert.equal(plan().length, 1);
  store.updateNode(id, { date: "2027-02-01" });
  assert.equal(new Date(plan()[0].trigger.date).getMonth(), 1);
  store.updateNode(id, { notify: false });
  assert.equal(plan().length, 0);
  store.updateNode(id, { notify: true });
  assert.equal(plan().length, 1);
  store.deleteNode(id);
  assert.equal(plan().length, 0);
});

test("notifications: permission denied is said plainly, Due today is the fallback", () => {
  const denied = notificationPermissionMessage("denied", 3);
  assert.match(denied, /not allowed/);
  assert.match(denied, /nothing will pop up/);
  assert.match(denied, /Due today/);
  assert.match(notificationPermissionMessage("undetermined", 0), /Due today/);
  assert.match(notificationPermissionMessage("granted", 2), /2 notifications are scheduled/);
  assert.match(notificationPermissionMessage("granted", 0), /Nothing is scheduled/);
});

// --- 2. Multi-vault ---

test("multi-vault: fresh install creates one empty vault, nothing pre-filled", async () => {
  const storage = memoryStorage();
  const { registry, fresh, migrated } = await loadOrMigrateRegistry(storage);
  assert.equal(fresh, true);
  assert.equal(migrated, false);
  assert.equal(registry.vaults.length, 1);
  assert.equal(activeVault(registry).id, "v1");
  const store = new VaultStore();
  const load = await store.attachStorage(storage, vaultSnapshotKey("v1"));
  assert.equal(load.status, "empty");
  assert.equal(store.nodeCount, 0);
  assert.equal(store.centre(), undefined);
});

test("multi-vault: the old single vault migrates verbatim, data untouched", async () => {
  const storage = memoryStorage();
  const { store } = buildVault();
  await store.attachStorage(storage); // old key, pre-0.8.0
  await store.saveNow();
  await saveSettings(storage, { biometricGate: true });
  const oldRaw = storage.map.get(VAULT_KEY);
  const oldSettingsRaw = storage.map.get(SETTINGS_KEY);

  const { registry, migrated } = await loadOrMigrateRegistry(storage);
  assert.equal(migrated, true);
  assert.equal(registry.vaults.length, 1);
  // Byte for byte the same value, now under the first vault's key.
  assert.equal(storage.map.get(vaultSnapshotKey("v1")), oldRaw);
  assert.equal(storage.map.get(vaultSettingsKey("v1")), oldSettingsRaw);
  assert.equal(storage.map.has(VAULT_KEY), false);
  assert.equal(storage.map.has(SETTINGS_KEY), false);
  // And it loads as the same vault.
  const reloaded = new VaultStore();
  const load = await reloaded.attachStorage(storage, vaultSnapshotKey("v1"));
  assert.equal(load.status, "loaded");
  assert.equal(reloaded.people().length, 2);
  assert.deepEqual(await loadSettings(storage, vaultSettingsKey("v1")), {
    biometricGate: true,
  });
  // Migration is idempotent: a second load changes nothing.
  const again = await loadOrMigrateRegistry(storage);
  assert.equal(again.migrated, false);
  assert.equal(storage.map.get(vaultSnapshotKey("v1")), oldRaw);
});

test("multi-vault: a corrupt old vault migrates corrupt and stays blocked", async () => {
  const storage = memoryStorage();
  await storage.setItem(VAULT_KEY, "{this is not json");
  const { registry } = await loadOrMigrateRegistry(storage);
  assert.equal(storage.map.get(vaultSnapshotKey("v1")), "{this is not json");
  const store = new VaultStore();
  const load = await store.attachStorage(storage, vaultSnapshotKey("v1"));
  assert.equal(load.status, "corrupt");
  assert.equal(store.isSaveBlocked, true);
  await assert.rejects(() => store.saveNow());
  assert.equal(storage.map.get(vaultSnapshotKey("v1")), "{this is not json");
  // Start fresh clears only that vault's key.
  await store.discardCorruptSavedVault();
  assert.notEqual(storage.map.get(vaultSnapshotKey("v1")), "{this is not json");
  assert.ok(storage.map.has(VAULTS_REGISTRY_KEY));
  assert.equal(registry.vaults.length, 1);
});

test("multi-vault: vaults are fully separate — switch, edit, switch back", async () => {
  const storage = memoryStorage();
  let { registry } = await loadOrMigrateRegistry(storage);
  const store = new VaultStore();
  await store.attachStorage(storage, vaultSnapshotKey("v1"));
  store.addCentre("Me");
  store.addPerson("First");
  await store.saveNow();

  const created = await createVault(storage, registry, "Research");
  registry = created.registry;
  assert.equal(created.vault.name, "Research");
  assert.equal(registry.activeVaultId, created.vault.id);
  const load = await store.switchVault(vaultSnapshotKey(created.vault.id));
  assert.equal(load.status, "empty");
  assert.equal(store.nodeCount, 0); // starts empty, own centre to set up
  store.addCentre("Researcher");
  store.addPerson("Subject");
  await store.saveNow();

  registry = await setActiveVault(storage, registry, "v1");
  await store.switchVault(vaultSnapshotKey("v1"));
  assert.equal(store.centre().title, "Me");
  assert.deepEqual(store.people().map((p) => p.title), ["First"]);

  registry = await setActiveVault(storage, registry, created.vault.id);
  await store.switchVault(vaultSnapshotKey(created.vault.id));
  assert.equal(store.centre().title, "Researcher");
  assert.deepEqual(store.people().map((p) => p.title), ["Subject"]);
});

test("multi-vault: per-vault lock, export history and export file name", async () => {
  const storage = memoryStorage();
  let { registry } = await loadOrMigrateRegistry(storage);
  const created = await createVault(storage, registry, "Research");
  registry = created.registry;
  // Lock on for v1 only.
  await saveSettings(storage, { biometricGate: true }, vaultSettingsKey("v1"));
  assert.deepEqual(await loadSettings(storage, vaultSettingsKey("v1")), {
    biometricGate: true,
  });
  assert.deepEqual(
    await loadSettings(storage, vaultSettingsKey(created.vault.id)),
    { biometricGate: false },
  );
  // Export history separate per vault, record names the vault.
  const { store } = buildVault();
  const record = makeExportRecord(store.toSnapshot(), "x.zip", "Research");
  assert.equal(record.vaultName, "Research");
  await saveExportHistory(storage, [record], vaultExportsKey(created.vault.id));
  assert.equal((await loadExportHistory(storage, vaultExportsKey(created.vault.id))).length, 1);
  assert.equal((await loadExportHistory(storage, vaultExportsKey("v1"))).length, 0);
  assert.equal(
    exportFileName(new Date(2026, 11, 13, 9, 30), "Research Notes"),
    "memoryvault-backup-research-notes-20261213-0930.zip",
  );
  // The pre-0.8.0 file name shape is unchanged without a vault name.
  assert.match(exportFileName(new Date(2026, 11, 13, 9, 30)), /^memoryvault-backup-\d{8}-\d{4}\.zip$/);
});

test("multi-vault: rename, delete two-step rules, last vault refused", async () => {
  const storage = memoryStorage();
  let { registry } = await loadOrMigrateRegistry(storage);
  await assert.rejects(
    () => deleteVault(storage, registry, "v1"),
    /only vault/,
  );
  const created = await createVault(storage, registry, "");
  registry = created.registry;
  assert.equal(created.vault.name, "Vault 2"); // blank name, plain label
  registry = await renameVault(storage, registry, created.vault.id, "Research");
  assert.equal(activeVault(registry).name, "Research");
  await assert.rejects(() => renameVault(storage, registry, "v1", "  "), /needs a name/);
  // Deleting the open vault switches to the remaining one and
  // removes only its keys.
  await storage.setItem(vaultSnapshotKey(created.vault.id), "{}");
  registry = await deleteVault(storage, registry, created.vault.id);
  assert.equal(registry.vaults.length, 1);
  assert.equal(registry.activeVaultId, "v1");
  assert.equal(storage.map.has(vaultSnapshotKey(created.vault.id)), false);
  // Ids are never reused.
  const again = await createVault(storage, registry, "Third");
  assert.notEqual(again.vault.id, created.vault.id);
});

test("multi-vault: deleting the open vault does not re-save it under its old key", async () => {
  const storage = memoryStorage();
  let { registry } = await loadOrMigrateRegistry(storage);
  const store = new VaultStore();
  await store.attachStorage(storage, vaultSnapshotKey("v1"));
  store.addCentre("Me");
  await store.saveNow();
  const created = await createVault(storage, registry, "Research");
  registry = created.registry;
  await store.switchVault(vaultSnapshotKey(created.vault.id));
  store.addCentre("Researcher");
  await store.saveNow();
  registry = await deleteVault(storage, registry, created.vault.id);
  await store.switchVault(vaultSnapshotKey(registry.activeVaultId), {
    saveCurrent: false,
  });
  assert.equal(storage.map.has(vaultSnapshotKey(created.vault.id)), false);
  assert.equal(store.centre().title, "Me");
});

// --- 3. Photos ---

test("photos: set on a person and a memory, persisted, shown from the snapshot", async () => {
  const storage = memoryStorage();
  const { store, first, memory } = buildVault();
  await store.attachStorage(storage, vaultSnapshotKey("v1"));
  store.setPhoto(first, TINY_PHOTO);
  store.setPhoto(memory, TINY_PHOTO);
  assert.equal(store.hasPhoto(first), true);
  await store.saveNow();
  const reloaded = new VaultStore();
  await reloaded.attachStorage(storage, vaultSnapshotKey("v1"));
  assert.equal(reloaded.node(first).photo, TINY_PHOTO);
  assert.equal(reloaded.node(memory).photo, TINY_PHOTO);
  // Removing a photo removes only the photo.
  reloaded.setPhoto(first, null);
  assert.equal(reloaded.node(first).photo, undefined);
  assert.equal(reloaded.node(first).title, "First");
});

test("photos: refused where they do not belong, and when not an image or too large", () => {
  const { store, first } = buildVault();
  const area = store.addBranch("Home");
  assert.throws(() => store.setPhoto(area, TINY_PHOTO), /person or a memory/);
  assert.throws(() => store.setPhoto(first, "not-a-photo"), /could not be read/);
  const huge = `data:image/jpeg;base64,${"A".repeat(MAX_PHOTO_DATA_URI_CHARS)}`;
  assert.throws(() => store.setPhoto(first, huge), /too large/);
  assert.equal(isValidPhotoDataUri(TINY_PHOTO), true);
  assert.equal(isValidPhotoDataUri("data:text/plain;base64,AAAA"), false);
  assert.throws(() => checkPhotoDataUri(""), /could not be read/);
});

test("photos: inside the protected ZIP as vault.json data and as an image file", async () => {
  const { store, first, memory } = buildVault();
  store.setPhoto(first, TINY_PHOTO);
  store.setPhoto(memory, TINY_PHOTO);
  const zip = await buildProtectedZip(store.toSnapshot(), "test-password");
  const vaultJson = await readProtectedZip(zip, "test-password");
  assert.ok(vaultJson.includes(TINY_PHOTO), "photo data URI inside vault.json");
  const imageBytes = decryptZipEntry(zip, `photos/${memory}.jpg`, "test-password");
  assert.deepEqual([...imageBytes], [0xff, 0xd8, 0xff, 0xd9]);
  assert.deepEqual([...base64ToBytes("/9j/2Q==")], [0xff, 0xd8, 0xff, 0xd9]);
  const usage = photoUsage(store.allNodes());
  assert.equal(usage.count, 2);
  assert.ok(usage.bytes > 0);
});

test("photos: an old snapshot without photos loads, people stay off the tree", () => {
  const { store, first } = buildVault();
  const snapshot = store.toSnapshot();
  for (const node of snapshot.nodes) {
    delete node.photo;
    delete node.onTree;
  }
  const reloaded = new VaultStore();
  reloaded.restoreSnapshot(snapshot);
  assert.equal(reloaded.node(first).photo, undefined);
  assert.equal(reloaded.isOnTree(first), false);
  assert.equal(reloaded.isOnTree(reloaded.centre().id), true);
});

// --- 4. Share a single memory ---

test("share: payload is title, happened date, people, note and tags — nothing else", () => {
  const { store, memory } = buildVault();
  const payload = buildMemoryShare(store.node(memory), store.memoryOwners(memory));
  assert.equal(payload.title, "A day out");
  assert.match(payload.message, /A day out/);
  assert.match(payload.message, /Happened 25\/12\/2026/);
  assert.match(payload.message, /With First, Second/);
  assert.match(payload.message, /Good weather/);
  assert.match(payload.message, /Tags: holiday/);
  assert.equal(payload.photo, undefined);
  assert.equal(payload.html, undefined);
});

test("share: with a photo it is one HTML file with words and photo together", () => {
  const { store, memory } = buildVault();
  store.setPhoto(memory, TINY_PHOTO);
  const payload = buildMemoryShare(store.node(memory), store.memoryOwners(memory));
  assert.equal(payload.photo, TINY_PHOTO);
  assert.equal(payload.fileName, "a-day-out.html");
  assert.ok(payload.html.includes(TINY_PHOTO));
  assert.ok(payload.html.includes("A day out"));
  assert.ok(payload.html.includes("25/12/2026"));
  // HTML in a title is escaped, never injected.
  const evil = store.addMemoryForPeople(
    [store.people()[0].id],
    "<script>alert(1)</script>",
    "",
    {},
  );
  store.setPhoto(evil, TINY_PHOTO);
  const evilPayload = buildMemoryShare(store.node(evil), store.memoryOwners(evil));
  assert.ok(!evilPayload.html.includes("<script>alert"));
  assert.throws(
    () => buildMemoryShare(store.people()[0], []),
    /Only a memory/,
  );
});

// --- Wiring: screens, plugins, dependencies, version ---

test("wiring: notifications, vaults, photos and share reach the screens", () => {
  const app = read("App.tsx");
  assert.ok(app.includes("loadOrMigrateRegistry"), "App migrates/loads the registry");
  assert.ok(app.includes("syncNotifications"), "App re-plans notifications");
  assert.ok(app.includes("switchToVault"), "App switches vaults");
  const settings = read("src/screens/SettingsScreen.tsx");
  assert.ok(settings.includes("Vaults"), "Settings manages vaults");
  assert.ok(settings.includes("Create new vault"));
  assert.ok(settings.includes("Yes, delete this vault"), "delete is two-step");
  assert.ok(settings.includes("notificationPermissionMessage"), "denied said plainly");
  const today = read("src/screens/TodayScreen.tsx");
  assert.ok(today.includes("Due today"), "Due today stays");
  assert.ok(today.includes("vaultName"), "Today names the open vault");
  const row = read("src/screens/MemoryRow.tsx");
  assert.ok(row.includes("Share this memory"));
  assert.ok(row.includes("PhotoControls"));
  assert.ok(row.includes("thumbnail"), "memory row shows a thumbnail");
  const person = read("src/screens/PersonScreen.tsx");
  assert.ok(person.includes("PhotoControls"), "quick view photo");
  const tree = read("src/screens/TreeScreen.tsx");
  assert.ok(tree.includes("person.photo"), "tree card shows the photo");
  assert.ok(tree.includes("initialsFor"), "initials when no photo");
  const capture = read("src/screens/CaptureScreen.tsx");
  assert.ok(capture.includes("Pops up at 9am"), "Capture states the 9am rule");
  assert.ok(!capture.includes("not a system notification yet"));
});

test("dependencies: SDK 58 notification/photo libraries and config plugins", () => {
  const pkg = JSON.parse(read("package.json"));
  const bundled = JSON.parse(read("node_modules/expo/bundledNativeModules.json"));
  for (const dep of [
    "expo-notifications",
    "expo-image-picker",
    "expo-image-manipulator",
  ]) {
    assert.ok(pkg.dependencies[dep], `${dep} must be a dependency`);
    assert.ok(bundled[dep], `${dep} is an SDK 58 bundled module`);
  }
  const appJson = JSON.parse(read("app.json"));
  const plugins = appJson.expo.plugins.map((p) => (Array.isArray(p) ? p[0] : p));
  assert.ok(plugins.includes("expo-notifications"));
  assert.ok(plugins.includes("expo-image-picker"));
  const notificationsPlugin = appJson.expo.plugins.find(
    (p) => Array.isArray(p) && p[0] === "expo-notifications",
  );
  assert.equal(notificationsPlugin[1].enableRemoteNotifications, false);
  // Still no cloud, no voice, no ZIP import.
  assert.ok(!pkg.dependencies["expo-av"]);
});

test("version is 0.9.0 in the app, app.json and package.json", () => {
  const versionTs = read("src/lib/version.ts");
  const match = versionTs.match(/APP_VERSION = "([^"]+)"/);
  assert.ok(match);
  assert.equal(match[1], "0.9.0");
  assert.equal(JSON.parse(read("app.json")).expo.version, "0.9.0");
  assert.equal(JSON.parse(read("package.json")).version, "0.9.0");
});
