import test from "node:test";
import assert from "node:assert/strict";
import { VaultStore } from "../src/lib/store.ts";
import {
  applyFilters,
  EMPTY_FILTERS,
  layoutGraph,
  relationshipEdgesFor,
} from "../src/lib/graph.ts";

// Node 24 strips types, so the .ts sources can be imported directly
// and exercised for real — not just grepped for strings.
// Names here are invented test data only; the vault itself starts
// empty and no relationship is ever pre-filled.

test("relationships: a suggestion label links two people, seen from both ends", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const alex = store.addPerson("Alex");
  const sam = store.addPerson("Sam");
  const id = store.addRelationship(alex, sam, "Wife");
  assert.ok(id.startsWith("r"));
  assert.equal(store.relationships().length, 1);

  // From Alex's end: "Wife of Sam".
  const fromAlex = store.relationshipsOf(alex);
  assert.equal(fromAlex.length, 1);
  assert.equal(fromAlex[0].other.id, sam);
  assert.equal(fromAlex[0].fromMe, true);
  assert.deepEqual(store.relationshipPhrases(alex), ["Wife of Sam"]);

  // From Sam's end the same relationship reads the other way round —
  // no inverse label is invented, the saved label is just stated.
  const fromSam = store.relationshipsOf(sam);
  assert.equal(fromSam.length, 1);
  assert.equal(fromSam[0].fromMe, false);
  assert.deepEqual(store.relationshipPhrases(sam), [
    "Alex is the wife of Sam",
  ]);

  // The relationship is a link, not a node: no extra node was added.
  assert.equal(store.nodeCount, 3);
});

test("relationships: a relationship to the centre node, and a custom label", () => {
  const store = new VaultStore();
  const centre = store.addCentre("Me");
  const pat = store.addPerson("Pat");
  store.addRelationship(pat, centre, "Daughter");
  assert.deepEqual(store.relationshipPhrases(pat), ["Daughter of Me"]);
  // From the centre end: "Pat is the daughter of Me".
  assert.deepEqual(store.relationshipPhrases(centre), [
    "Pat is the daughter of Me",
  ]);

  // A custom label, typed by the user, is stored exactly as typed.
  const alex = store.addPerson("Alex");
  store.addRelationship(alex, pat, "Godmother");
  assert.deepEqual(store.relationshipPhrases(alex), ["Godmother of Pat"]);
  assert.equal(store.relationships().length, 2);
});

test("relationships: a fresh vault has none — nothing is ever pre-filled", () => {
  const store = new VaultStore();
  assert.deepEqual(store.relationships(), []);
  store.addCentre("Me");
  const alex = store.addPerson("Alex");
  assert.deepEqual(store.relationshipsOf(alex), []);
  assert.deepEqual(store.relationshipPhrases(alex), []);
});

test("relationships: bad saves are refused and nothing is saved by them", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const alex = store.addPerson("Alex");
  const sam = store.addPerson("Sam");
  store.addRelationship(alex, sam, "Wife");
  assert.equal(store.relationships().length, 1);

  // Same triple twice.
  assert.throws(
    () => store.addRelationship(alex, sam, "Wife"),
    /already saved/,
  );
  // A relationship to yourself.
  assert.throws(
    () => store.addRelationship(alex, alex, "Friend"),
    /two different people/,
  );
  // An end that is not in the vault.
  assert.throws(
    () => store.addRelationship(alex, "n999", "Friend"),
    /not in the vault/,
  );
  // No label at all.
  assert.throws(
    () => store.addRelationship(alex, sam, "   "),
    /Add a label/,
  );
  assert.equal(store.relationships().length, 1);

  // The same two people may carry a second, different label.
  store.addRelationship(alex, sam, "Colleague");
  assert.equal(store.relationships().length, 2);
});

test("relationships: removing one leaves the rest, and unknown ids do nothing", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const alex = store.addPerson("Alex");
  const sam = store.addPerson("Sam");
  const pat = store.addPerson("Pat");
  const first = store.addRelationship(alex, sam, "Wife");
  store.addRelationship(alex, pat, "Friend");
  assert.equal(store.removeRelationship(first), true);
  assert.equal(store.relationships().length, 1);
  assert.deepEqual(store.relationshipPhrases(alex), ["Friend of Pat"]);
  assert.deepEqual(store.relationshipPhrases(sam), []);
  assert.equal(store.removeRelationship("r999"), false);
  assert.equal(store.removeRelationship(first), false);
});

test("relationships: the graph draws the edge only when both ends are shown", () => {
  const store = new VaultStore();
  store.addCentre("Me");
  const branch = store.addBranch("Home");
  const alex = store.addPerson("Alex", [branch]);
  const sam = store.addPerson("Sam", [branch]);
  store.addRelationship(alex, sam, "Wife");

  // A relationship never becomes a structural edge: it must not move
  // anyone on the graph or pull nodes into a filtered view.
  assert.equal(
    store.allEdges().filter((e) => e.label === "Wife").length,
    0,
  );

  // With no filter, both ends are shown, so the edge is drawn.
  const all = relationshipEdgesFor(
    store.allNodes(),
    store.relationships(),
  );
  assert.equal(all.length, 1);
  assert.equal(all[0].label, "Wife");

  // Filter to Alex only: Sam is hidden, so the relationship edge goes
  // with them — it is never drawn to a hidden node.
  const filtered = applyFilters(store.allNodes(), store.allEdges(), {
    ...EMPTY_FILTERS,
    persons: [alex],
  });
  assert.ok(!filtered.nodes.some((n) => n.id === sam));
  assert.deepEqual(
    relationshipEdgesFor(filtered.nodes, store.relationships()),
    [],
  );

  // Layout positions do not move when a relationship is added: people
  // stay on their area ring, whatever they are related to.
  const before = layoutGraph(store.allNodes(), store.allEdges());
  const alexBefore = before.find((p) => p.node.id === alex);
  assert.ok(alexBefore);
  const dist = Math.hypot(alexBefore.x, alexBefore.y);
  assert.ok(dist > 500 && dist < 620, `person on the 560 ring, at ${dist}`);
});
