import test from "node:test";
import assert from "node:assert/strict";
import { VaultStore } from "../src/lib/store.ts";
import {
  VAULT_KEY,
  loadExportHistory,
  loadSettings,
  makeExportRecord,
  saveExportHistory,
  saveSettings,
  validateSnapshot,
} from "../src/lib/persistence.ts";
import {
  buildProtectedZip,
  checkExportPassword,
  exportFileName,
  readProtectedZip,
} from "../src/lib/zip-export.ts";
import { gateDecision, gateUnavailableMessage } from "../src/lib/gate.ts";

// Node 24 strips types, so the .ts sources can be imported directly
// and exercised for real — not just grepped for strings.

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function buildVault() {
  const store = new VaultStore();
  store.addCentre("Me");
  const home = store.addBranch("Home");
  const work = store.addBranch("Work");
  const first = store.addPerson("First", [home, work]);
  const second = store.addPerson("Second", [home]);
  const memory = store.addMemoryForPeople([first], "A day out", "Good weather", {
    happenedDate: "2026-12-25",
  });
  store.linkMemoryToOwner(memory, second);
  const event = store.addEventForPeople([first], "Birthday", "2027-01-02", "", {
    notify: true,
  });
  const reminder = store.addReminder(first, "Buy a card", "", {
    date: "2027-01-01",
  });
  store.addRelationship(first, second, "Friend");
  return { store, first, second, memory, event, reminder };
}

// --- 1. Persistence ---

test("persistence: save then reload restores the whole vault", async () => {
  const storage = memoryStorage();
  const { store, first, second, memory, event, reminder } = buildVault();
  await store.attachStorage(storage);
  await store.saveNow();

  const reloaded = new VaultStore();
  const status = await reloaded.attachStorage(storage);
  assert.equal(status.status, "loaded");
  assert.equal(reloaded.nodeCount, store.nodeCount);
  assert.equal(reloaded.centre().title, "Me");
  assert.deepEqual(
    reloaded.branches().map((b) => b.title),
    ["Home", "Work"],
  );
  assert.deepEqual(
    reloaded.branchesOfPerson(first).map((b) => b.title),
    ["Home", "Work"],
  );
  assert.deepEqual(
    reloaded.personQuickView(first).memories.map((m) => m.id),
    [memory],
  );
  assert.deepEqual(
    reloaded.personQuickView(second).memories.map((m) => m.id),
    [memory],
  );
  assert.deepEqual(
    reloaded.memoryOwners(memory).map((o) => o.title),
    ["First", "Second"],
  );
  assert.deepEqual(
    reloaded.personQuickView(first).events.map((e) => e.id),
    [event],
  );
  assert.deepEqual(
    reloaded.personQuickView(first).reminders.map((r) => r.id),
    [reminder],
  );
  assert.deepEqual(
    reloaded.relationships().map((r) => r.label),
    ["Friend"],
  );
  // New ids keep counting from where the saved vault left off —
  // restoring must never reuse an id and overwrite a node.
  const extra = reloaded.addPerson("Third");
  assert.notEqual(extra, first);
  assert.notEqual(extra, second);
});

test("persistence: a fresh install still starts empty", async () => {
  const storage = memoryStorage();
  const store = new VaultStore();
  const status = await store.attachStorage(storage);
  assert.equal(status.status, "empty");
  assert.equal(store.nodeCount, 0);
  assert.equal(store.centre(), undefined);
});

test("persistence: a change autosaves without an explicit save call", async () => {
  const storage = memoryStorage();
  const store = new VaultStore();
  await store.attachStorage(storage);
  store.addCentre("Me");
  store.addPerson("First");
  await sleep(500);
  const saved = JSON.parse(storage.map.get(VAULT_KEY));
  assert.equal(saved.nodes.length, 2);
  assert.equal(saved.nodes[1].title, "First");
});

test("persistence: corrupt saved data is reported, left alone, and never overwritten", async () => {
  const storage = memoryStorage();
  await storage.setItem(VAULT_KEY, "{this is not json");
  const store = new VaultStore();
  const status = await store.attachStorage(storage);
  assert.equal(status.status, "corrupt");
  assert.match(status.error, /damaged|cannot be read/);
  assert.equal(store.nodeCount, 0);
  // The damaged value is still exactly as it was.
  assert.equal(storage.map.get(VAULT_KEY), "{this is not json");
  // Saving is blocked while the corrupt value is there — a bad
  // file must never be silently overwritten by an empty vault.
  store.addCentre("Me");
  await assert.rejects(store.saveNow(), /could not be read/);
  assert.equal(storage.map.get(VAULT_KEY), "{this is not json");
  // Only the user's deliberate "Start fresh" clears it.
  await store.discardCorruptSavedVault();
  // Start fresh replaces the corrupt value with what is in memory
  // (the centre node added above), so it survives closing the app.
  assert.notEqual(storage.map.get(VAULT_KEY), "{this is not json");
  await store.saveNow();
  const reloaded = new VaultStore();
  assert.equal((await reloaded.attachStorage(storage)).status, "loaded");
  assert.equal(reloaded.centre().title, "Me");
});

test("persistence: bad snapshots are refused and leave the store untouched", () => {
  const { store } = buildVault();
  const before = store.nodeCount;
  const good = store.toSnapshot();
  assert.throws(
    () => store.restoreSnapshot({ ...good, version: 2 }),
    /newer version/,
  );
  assert.throws(
    () =>
      store.restoreSnapshot({
        ...good,
        edges: [...good.edges, { from: "n1", to: "n999", label: "has" }],
      }),
    /not in it/,
  );
  assert.throws(
    () =>
      store.restoreSnapshot({
        ...good,
        nodes: [{ ...good.nodes[0], kind: "spaceship" }],
      }),
    /cannot read/,
  );
  assert.throws(
    () => store.restoreSnapshot({ ...good, nextId: 0 }),
    /id counter/,
  );
  assert.equal(store.nodeCount, before);
});

test("persistence: settings default to the gate off, and survive a round-trip", async () => {
  const storage = memoryStorage();
  assert.deepEqual(await loadSettings(storage), { biometricGate: false });
  await saveSettings(storage, { biometricGate: true });
  assert.deepEqual(await loadSettings(storage), { biometricGate: true });
  // Damaged settings never lock anyone out — they read as off.
  await storage.setItem("memoryvault.settings.v1", "{broken");
  assert.deepEqual(await loadSettings(storage), { biometricGate: false });
});

// --- 2. Protected ZIP export + export history ---

test("export: the ZIP opens with the right password and only with it", async () => {
  const { store } = buildVault();
  const zip = await buildProtectedZip(store.toSnapshot(), "correct horse");
  assert.ok(zip.length > 100);
  const text = await readProtectedZip(zip, "correct horse");
  const parsed = JSON.parse(text);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.nodes.length, store.nodeCount);
  await assert.rejects(readProtectedZip(zip, "wrong password"), /Invalid password/);
  await assert.rejects(readProtectedZip(zip), /password is needed/);
});

test("export: a short password is refused", () => {
  assert.throws(() => checkExportPassword("abc"), /at least 4 characters/);
  checkExportPassword("abcd");
});

test("export: file names are stable, dated backup names", () => {
  assert.equal(
    exportFileName(new Date("2026-12-06T22:30:00Z")),
    "memoryvault-backup-20261206-2230.zip",
  );
});

test("export: history records counts, never contents, and survives a round-trip", async () => {
  const storage = memoryStorage();
  assert.deepEqual(await loadExportHistory(storage), []);
  const { store } = buildVault();
  const record = makeExportRecord(store.toSnapshot(), "memoryvault-backup-20261206-2230.zip");
  assert.equal(record.people, 2);
  assert.equal(record.memories, 1);
  assert.equal(record.events, 1);
  assert.equal(record.reminders, 1);
  assert.equal(record.relationships, 1);
  assert.ok(!JSON.stringify(record).includes("A day out"));
  await saveExportHistory(storage, [record]);
  const loaded = await loadExportHistory(storage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].fileName, "memoryvault-backup-20261206-2230.zip");
  // Damaged history reads as empty — it is only a log, never vault data.
  await storage.setItem("memoryvault.exports.v1", "{broken");
  assert.deepEqual(await loadExportHistory(storage), []);
});

// --- 3. Biometric gate ---

test("gate: off by default, enforced only when the phone can actually check", () => {
  assert.equal(gateDecision(false, { hardware: true, enrolled: true }), "off");
  assert.equal(gateDecision(true, { hardware: true, enrolled: true }), "enforce");
  assert.equal(gateDecision(true, { hardware: false, enrolled: false }), "no-hardware");
  assert.equal(gateDecision(true, { hardware: true, enrolled: false }), "not-enrolled");
  // A gate that cannot be enforced says so in plain words — it
  // never shows a lock screen that can never be passed.
  assert.match(gateUnavailableMessage("no-hardware"), /no fingerprint or face unlock/);
  assert.match(gateUnavailableMessage("not-enrolled"), /no fingerprint or face is set up/);
  assert.equal(gateUnavailableMessage("off"), "");
  assert.equal(gateUnavailableMessage("enforce"), "");
});
