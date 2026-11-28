import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(root, "..");

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) {
      if (entry === "node_modules") continue;
      walk(p, out);
    } else if (/\.(ts|tsx|rs|md)$/.test(entry)) {
      out.push(p);
    }
  }
  return out;
}

test("app entry and screens exist", () => {
  for (const file of [
    "App.tsx",
    "app.json",
    "package.json",
    "src/lib/store.ts",
    "src/lib/types.ts",
    "src/screens/HomeScreen.tsx",
    "src/screens/PersonScreen.tsx",
    "src/screens/CaptureScreen.tsx",
  ]) {
    const text = read(file);
    assert.ok(text.length > 0, file);
  }
});

test("package pins Expo SDK 58 / React Native 0.88", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.dependencies.expo, /58/);
  assert.equal(pkg.dependencies["react-native"], "0.88.1");
});

test("entry point registers the root component", () => {
  // The Metro entry must be Expo's AppEntry, which imports App and calls
  // registerRootComponent. Pointing "main" at App.tsx directly builds a
  // bundle that never registers anything, so the installed APK crashes
  // on launch with "Application has not been registered".
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.main, "node_modules/expo/AppEntry.js");
});

test("vault starts empty: no pre-filled names anywhere in the app or docs", () => {
  // The user sets the centre node and people up himself. No real or demo
  // names may be seeded in code, docs, or test fixtures.
  const forbidden = ["Jen", "Emilia", "Jack", "Jason"];
  const files = [
    ...walk(join(root, "src")),
    join(root, "App.tsx"),
    join(repoRoot, "README.md"),
    join(repoRoot, "rust-core", "src", "graph.rs"),
  ];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const name of forbidden) {
      assert.ok(
        !text.includes(name),
        `${file} must not contain the pre-filled name "${name}"`,
      );
    }
  }
});

test("store starts empty: nothing is added at module scope", () => {
  const store = read("src/lib/store.ts");
  assert.match(store, /export const vaultStore = new VaultStore\(\)/);
  // No addNode/addPerson/addCentre call outside the class body.
  const afterClass = store.slice(store.indexOf("export const vaultStore"));
  assert.ok(!afterClass.includes("addNode("), "no seeded nodes");
  assert.ok(!afterClass.includes("addPerson("), "no seeded people");
});

test("PersonScreen order: reminders, then events, then memories", () => {
  const screen = read("src/screens/PersonScreen.tsx");
  const reminders = screen.indexOf('"Things to remember"');
  const events = screen.indexOf('"Upcoming events"');
  const memories = screen.indexOf('"Recent memories together"');
  assert.ok(reminders > 0 && events > 0 && memories > 0);
  assert.ok(reminders < events, "reminders first");
  assert.ok(events < memories, "events before memories");
  assert.ok(screen.includes("vaultStore.personQuickView"));
});

test("Capture only confirms after the store write succeeds", () => {
  const capture = read("src/screens/CaptureScreen.tsx");
  const saveCall = Math.max(
    capture.indexOf("vaultStore.addMemory"),
    capture.indexOf("vaultStore.addEvent"),
    capture.indexOf("vaultStore.addReminder"),
  );
  const confirmed = capture.indexOf("setSaved(true)");
  assert.ok(saveCall > 0 && confirmed > saveCall, "saved only after write");
  assert.ok(capture.includes("catch"), "write failures are caught, not confirmed");
});
