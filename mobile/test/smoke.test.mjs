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

test("safe area: App uses SafeAreaProvider and real insets, not RN SafeAreaView", () => {
  // Expo SDK 58 enables edge-to-edge on Android, so content draws under
  // the status bar and the system navigation bar unless the insets are
  // applied. React Native's built-in SafeAreaView does not handle the
  // Android navigation bar — that is what put the bottom tab bar under
  // the system navigation, unreachable, on Jason's Pixel.
  const pkg = JSON.parse(read("package.json"));
  assert.ok(
    pkg.dependencies["react-native-safe-area-context"],
    "safe-area-context must be installed",
  );
  const app = read("App.tsx");
  assert.ok(app.includes("SafeAreaProvider"), "App must wrap in SafeAreaProvider");
  assert.ok(app.includes("useSafeAreaInsets"), "App must read the insets");
  assert.ok(app.includes("insets.top"), "top inset must pad the content");
  assert.ok(app.includes("insets.bottom"), "bottom inset must pad the tab bar");
  assert.ok(
    !app.includes("<SafeAreaView") &&
      !/import[^;]*SafeAreaView[^;]*from "react-native"/.test(app),
    "must not import or render RN's SafeAreaView — it ignores the Android nav bar",
  );
});

test("screens are scrollable so bottom buttons stay reachable", () => {
  // Home and Capture were plain Views: when their content was taller
  // than the screen, the Save/Cancel buttons at the bottom could not
  // be reached at all. All three screens scroll within the safe area.
  for (const file of [
    "src/screens/HomeScreen.tsx",
    "src/screens/PersonScreen.tsx",
    "src/screens/CaptureScreen.tsx",
  ]) {
    const screen = read(file);
    assert.ok(screen.includes("<ScrollView"), `${file} must scroll`);
    assert.ok(
      screen.includes("contentContainerStyle"),
      `${file} must pad its scroll content`,
    );
  }
});

test("Capture supports multi-person memories and events, single-person reminders", () => {
  const store = read("src/lib/store.ts");
  assert.ok(
    store.includes("addMemoryForPeople"),
    "store must save one memory linked to several people",
  );
  assert.ok(
    store.includes("addEventForPeople"),
    "store must save one event linked to several people",
  );
  // One shared node, not a copy per person.
  assert.ok(
    store.includes("One shared node, linked to each person"),
    "shared memory must be one node with an edge per person",
  );
  const capture = read("src/screens/CaptureScreen.tsx");
  assert.ok(capture.includes("selectedPersonIds"), "Capture must track several people");
  assert.ok(
    capture.includes("vaultStore.addMemoryForPeople"),
    "memories must use the multi-person save",
  );
  assert.ok(
    capture.includes("vaultStore.addEventForPeople"),
    "events must use the multi-person save",
  );
  assert.ok(
    capture.includes("vaultStore.addReminder(selectedPersonIds[0]"),
    "reminders stay single-person",
  );
});

test("Capture only confirms after the store write succeeds", () => {
  const capture = read("src/screens/CaptureScreen.tsx");
  const saveCall = Math.max(
    capture.indexOf("vaultStore.addMemoryForPeople"),
    capture.indexOf("vaultStore.addEventForPeople"),
    capture.indexOf("vaultStore.addReminder"),
  );
  const confirmed = capture.indexOf("setSaved(true)");
  assert.ok(saveCall > 0 && confirmed > saveCall, "saved only after write");
  assert.ok(capture.includes("catch"), "write failures are caught, not confirmed");
});
