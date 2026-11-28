import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("app entry and screens exist", () => {
  for (const file of [
    "App.tsx",
    "app.json",
    "package.json",
    "src/screens/HomeScreen.tsx",
    "src/screens/PersonScreen.tsx",
    "src/screens/CaptureScreen.tsx",
  ]) {
    const text = readFileSync(join(root, file), "utf8");
    assert.ok(text.length > 0, file);
  }
});

test("package pins Expo SDK 58 / React Native 0.88", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.match(pkg.dependencies.expo, /58/);
  assert.equal(pkg.dependencies["react-native"], "0.88.1");
});
