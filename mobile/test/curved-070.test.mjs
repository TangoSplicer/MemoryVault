import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUNDLE_MAX_SHIFT,
  PAIR_OFFSET,
  curvedEdges,
  quadraticPoint,
} from "../src/lib/curved-edges.ts";
import { NOTE_ZOOM, REL_LABEL_ZOOM } from "../src/lib/graph.ts";

// 0.7.0 curved edges: pure geometry in lib/curved-edges.ts, drawn
// with react-native-svg in GraphScreen. Names are invented test
// data only; the vault starts empty.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");

const rel = (fromId, toId, from, to, label = "Wife") => ({
  fromId,
  toId,
  from,
  to,
  kind: "relationship",
  label,
  targetRadius: 38,
});
const structural = (fromId, toId, from, to) => ({
  fromId,
  toId,
  from,
  to,
  kind: "structural",
});
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// --- Curve shape ---

test("curve: path is a quadratic Bezier from node to node, off the chord", () => {
  const [curve] = curvedEdges([
    rel("a", "b", { x: -300, y: 200 }, { x: 300, y: 200 }),
  ]);
  assert.match(curve.path, /^M -300 200 Q [\d.-]+ [\d.-]+ 300 200$/);
  // Control is off the straight chord (y=200): a real curve.
  assert.notEqual(curve.control.y, 200);
  assert.ok(Math.abs(curve.control.y - 200) >= 14);
});

test("curve: bows away from the canvas centre, around the cluster", () => {
  // Chord above the centre: control goes further out, not in
  // through the middle.
  const [above] = curvedEdges([
    rel("a", "b", { x: -300, y: 200 }, { x: 300, y: 200 }),
  ]);
  assert.ok(above.control.y > 200, "bows outward, away from centre");
  assert.ok(
    Math.hypot(above.control.x, above.control.y) > 200,
    "control is further from the centre than the chord midpoint",
  );
  // Same below the centre, mirrored.
  const [below] = curvedEdges([
    rel("a", "b", { x: -300, y: -200 }, { x: 300, y: -200 }),
  ]);
  assert.ok(below.control.y < -200);
  // A chord straight through the centre still curves, deterministically.
  const through = () =>
    curvedEdges([rel("a", "b", { x: -400, y: 0 }, { x: 400, y: 0 })])[0];
  assert.notEqual(through().control.y, 0);
  assert.deepEqual(through().control, through().control);
});

test("curve: relationship bows more than structural; structural has no arrow", () => {
  const from = { x: -300, y: 200 };
  const to = { x: 300, y: 200 };
  const [s] = curvedEdges([structural("a", "b", from, to)]);
  const [r] = curvedEdges([rel("a", "b", from, to)]);
  assert.ok(Math.abs(r.bow) > Math.abs(s.bow), "amber curves stronger");
  assert.ok(Math.abs(s.bow) > 0, "structural still curved, subtly");
  assert.equal(s.arrow, undefined, "no arrowhead on structural edges");
  assert.ok(r.arrow, "relationship carries a direction cue");
});

test("curve: short edges bow a little, long edges are capped", () => {
  const [short] = curvedEdges([
    rel("a", "b", { x: 0, y: 200 }, { x: 60, y: 200 }),
  ]);
  assert.ok(Math.abs(short.bow) >= 14 && Math.abs(short.bow) < 30);
  const [long] = curvedEdges([
    rel("a", "b", { x: -900, y: 200 }, { x: 900, y: 200 }),
  ]);
  assert.ok(Math.abs(long.bow) <= 90, "bow capped so it stays gentle");
});

// --- Same pair, several edges ---

test("offset: multiple edges between the same pair are spaced apart", () => {
  const from = { x: -300, y: 200 };
  const to = { x: 300, y: 200 };
  const curves = curvedEdges([
    rel("a", "b", from, to, "Wife"),
    rel("a", "b", from, to, "Colleague"),
    rel("b", "a", to, from, "Husband"),
  ]);
  assert.equal(curves.length, 3);
  for (let i = 1; i < curves.length; i++) {
    assert.equal(
      curves[i].bow - curves[i - 1].bow,
      PAIR_OFFSET,
      "each same-pair edge gets its own slot",
    );
    assert.ok(
      dist(curves[i].midpoint, curves[i - 1].midpoint) >= 10,
      "midpoints (and label pills) do not sit on each other",
    );
  }
  // All three paths distinct, arrowheads on opposite ends for the
  // opposite-direction relationship.
  assert.equal(new Set(curves.map((c) => c.path)).size, 3);
  assert.ok(curves[0].arrow.tip.x > 0, "a->b arrow near b");
  assert.ok(curves[2].arrow.tip.x < 0, "b->a arrow near a");
});

test("offset: a structural edge and a relationship on one pair separate", () => {
  const from = { x: -300, y: 200 };
  const to = { x: 300, y: 200 };
  const [s, r] = curvedEdges([
    structural("a", "b", from, to),
    rel("a", "b", from, to),
  ]);
  assert.notEqual(s.path, r.path);
  assert.ok(dist(s.midpoint, r.midpoint) >= 10);
});

// --- Direction cue ---

test("arrow: tip sits just outside the target disc, pointing at it", () => {
  const to = { x: 300, y: 200 };
  const [curve] = curvedEdges([rel("a", "b", { x: -300, y: 200 }, to)]);
  const gap = dist(curve.arrow.tip, to);
  assert.ok(gap >= 38, `tip outside the 38-radius disc (got ${gap})`);
  assert.ok(gap <= 60, `tip close to the disc, not halfway (got ${gap})`);
  // Tangent points toward the target: angle within ~35 degrees of +x.
  assert.ok(Math.abs(curve.arrow.angle) < 0.6);
  // Triangle: tip ahead of both base corners along the tangent.
  assert.ok(curve.arrow.tip.x > curve.arrow.left.x);
  assert.ok(curve.arrow.tip.x > curve.arrow.right.x);
  assert.match(curve.arrow.points, /^[\d.-]+,[\d.-]+ [\d.-]+,[\d.-]+ [\d.-]+,[\d.-]+$/);
});

test("arrow: reversing the relationship reverses the arrow", () => {
  const [forward] = curvedEdges([
    rel("a", "b", { x: -300, y: 200 }, { x: 300, y: 200 }),
  ]);
  const [back] = curvedEdges([
    rel("b", "a", { x: 300, y: 200 }, { x: -300, y: 200 }, "Husband"),
  ]);
  assert.ok(Math.abs(Math.abs(back.arrow.angle) - Math.PI) < 0.6);
  assert.ok(forward.arrow.tip.x > 0 && back.arrow.tip.x < 0);
});

// --- Label anchor ---

test("midpoint: label anchor is the true Bezier midpoint, on the curve", () => {
  const from = { x: -300, y: 200 };
  const to = { x: 300, y: 200 };
  const [curve] = curvedEdges([rel("a", "b", from, to)]);
  assert.deepEqual(
    curve.midpoint,
    quadraticPoint(from, curve.control, to, 0.5),
  );
  // On the curve means off the chord, halfway toward the control.
  assert.ok(curve.midpoint.y > 200);
  assert.equal(curve.midpoint.y, 200 + (curve.control.y - 200) / 2);
});

// --- Bundling ---

test("bundling: parallel long edges from one endpoint travel together", () => {
  const inputs = [
    structural("a", "b", { x: 0, y: 0 }, { x: 500, y: 60 }),
    structural("a", "c", { x: 0, y: 0 }, { x: 500, y: 130 }),
    structural("a", "d", { x: 0, y: 0 }, { x: 500, y: -20 }),
    // Divergent direction: not part of the bundle.
    structural("a", "e", { x: 0, y: 0 }, { x: -500, y: 300 }),
  ];
  const curves = curvedEdges(inputs);
  assert.ok(curves[0].bundled && curves[1].bundled && curves[2].bundled);
  assert.equal(curves[3].bundled, false, "divergent edge left alone");
  // Bundled control points are closer together than unbundled ones.
  const solo = inputs.slice(0, 3).map((i) => curvedEdges([i])[0]);
  assert.ok(
    dist(curves[0].control, curves[1].control) <
      dist(solo[0].control, solo[1].control),
    "bundle pulls parallel controls together",
  );
  // ...but never by more than the cap, and endpoints never move.
  for (let i = 0; i < 3; i++) {
    assert.ok(dist(curves[i].control, solo[i].control) <= BUNDLE_MAX_SHIFT + 1);
    assert.deepEqual(curves[i].from, inputs[i].from);
    assert.deepEqual(curves[i].to, inputs[i].to);
  }
});

test("bundling: short edges and same-pair edges are exempt", () => {
  const short = curvedEdges([
    structural("a", "b", { x: 0, y: 0 }, { x: 100, y: 10 }),
    structural("a", "c", { x: 0, y: 0 }, { x: 100, y: 30 }),
  ]);
  assert.ok(short.every((c) => !c.bundled), "short spokes not bundled");
  const pair = curvedEdges([
    rel("a", "b", { x: -300, y: 200 }, { x: 300, y: 200 }, "Wife"),
    rel("a", "b", { x: -300, y: 200 }, { x: 300, y: 200 }, "Colleague"),
    rel("a", "c", { x: -300, y: 200 }, { x: 320, y: 260 }, "Friend"),
  ]);
  assert.equal(pair[0].bundled, false, "same-pair separation wins");
  assert.equal(pair[1].bundled, false);
});

test("bundling: kinds do not bundle across each other", () => {
  const curves = curvedEdges([
    structural("a", "b", { x: 0, y: 0 }, { x: 500, y: 60 }),
    rel("a", "c", { x: 0, y: 0 }, { x: 500, y: 90 }, "Friend"),
  ]);
  assert.ok(curves.every((c) => !c.bundled));
});

// --- Determinism, degenerate, scale ---

test("deterministic: same input, same paths, input order kept", () => {
  const inputs = [
    rel("a", "b", { x: -300, y: 200 }, { x: 300, y: 200 }),
    structural("centre", "a", { x: 0, y: 0 }, { x: -300, y: 200 }),
    rel("b", "c", { x: 300, y: 200 }, { x: 100, y: -400 }, "Sister"),
  ];
  const first = curvedEdges(inputs);
  const second = curvedEdges(inputs);
  assert.deepEqual(
    first.map((c) => c.path),
    second.map((c) => c.path),
  );
  assert.deepEqual(
    first.map((c) => c.label),
    ["Wife", undefined, "Sister"],
  );
});

test("degenerate: a zero-length edge loops instead of crashing", () => {
  const [curve] = curvedEdges([
    rel("a", "a", { x: 100, y: 100 }, { x: 100, y: 100 }),
  ]);
  assert.match(curve.path, /^M 100 100 Q /);
  assert.equal(curve.arrow, undefined);
});

test("scale: 60 nodes / 120 edges curve quickly and completely", () => {
  const inputs = [];
  for (let i = 0; i < 60; i++) {
    const angle = (i / 60) * Math.PI * 2;
    const p = { x: Math.cos(angle) * 560, y: Math.sin(angle) * 560 };
    const qAngle = (((i + 7) % 60) / 60) * Math.PI * 2;
    const q = { x: Math.cos(qAngle) * 560, y: Math.sin(qAngle) * 560 };
    inputs.push(structural("centre", `n${i}`, { x: 0, y: 0 }, p));
    inputs.push(rel(`n${i}`, `n${(i + 7) % 60}`, p, q, "Friend"));
  }
  const started = performance.now();
  const curves = curvedEdges(inputs);
  const elapsed = performance.now() - started;
  assert.equal(curves.length, 120);
  assert.ok(curves.every((c) => c.path.startsWith("M ")));
  assert.ok(elapsed < 100, `geometry for 120 edges took ${elapsed}ms`);
});

// --- Screen wiring / semantic zoom preserved ---

test("screen: GraphScreen draws curves on one memoised SVG surface", () => {
  const screen = read("src/screens/GraphScreen.tsx");
  assert.ok(screen.includes('from "react-native-svg"'));
  assert.ok(screen.includes("curvedEdges"), "geometry from the lib");
  assert.ok(screen.includes("EdgeLayer"), "one edge surface");
  assert.ok(screen.includes("memo(function EdgeLayer"), "memoised layer");
  assert.ok(screen.includes("curveSignature"), "memoised on placed edges");
  assert.ok(screen.includes("curve.midpoint"), "labels on curve midpoint");
  assert.ok(!screen.includes("rotate:"), "no rotated straight-line views left");
  // Semantic zoom unchanged: labels >= 1.6x, notes >= 2.5x.
  assert.equal(REL_LABEL_ZOOM, 1.6);
  assert.equal(NOTE_ZOOM, 2.5);
  assert.ok(screen.includes("scale >= REL_LABEL_ZOOM"));
  assert.ok(screen.includes("scale >= NOTE_ZOOM"));
  // Tree keeps its elbow connectors — curves are Graph-only.
  const tree = read("src/screens/TreeScreen.tsx");
  assert.ok(!tree.includes("curvedEdges"), "tree elbows untouched");
});

test("dependency: react-native-svg is the Expo SDK 58 bundled version", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.dependencies["react-native-svg"], "15.16.0");
  const bundled = JSON.parse(
    read("node_modules/expo/bundledNativeModules.json"),
  );
  assert.equal(bundled["react-native-svg"], "15.16.0");
});

test("version is 0.9.0 in the app, app.json and package.json", () => {
  const versionTs = read("src/lib/version.ts");
  const match = versionTs.match(/APP_VERSION = "([^"]+)"/);
  assert.ok(match);
  assert.equal(match[1], "0.9.0");
  assert.equal(JSON.parse(read("app.json")).expo.version, "0.9.0");
  assert.equal(JSON.parse(read("package.json")).version, "0.9.0");
});
