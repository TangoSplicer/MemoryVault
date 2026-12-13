import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VaultStore } from "../src/lib/store.ts";
import { pedigreeGenerations } from "../src/lib/family.ts";
import {
  TREE_CARD_H,
  TREE_CARD_W,
  centreViewOn,
  elbowSegments,
  findInTree,
  fitTreeView,
  initialsFor,
  layoutTree,
  parentChildLinks,
} from "../src/lib/tree-layout.ts";

// 0.6.0 tree rebuild: pan/zoom canvas, vertical extended family
// (default) and horizontal pedigree, person cards, grow-a-line
// arrows, Find in tree, re-root, Home, minimap reused.
//
// Names here are invented test data only; the vault itself starts
// empty and no relationship is ever pre-filled.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");

/**
 * Centre + partner, two children (elder/younger, with birth
 * dates), a grandchild, a brother, both parents, and a maternal
 * line five generations deep so the grow-a-line arrows have
 * somewhere to grow. Plus a partner's mother and one off-tree
 * friend.
 */
function makeFamily() {
  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const family = store.addBranch("Family");
  const partnerId = store.addPerson("Partner", [family]);
  const elderId = store.addPerson("Elder", [family]);
  const youngerId = store.addPerson("Younger", [family]);
  const grandchildId = store.addPerson("Grandchild", [family]);
  const brotherId = store.addPerson("Brother", [family]);
  const mumId = store.addPerson("Mum", [family]);
  const dadId = store.addPerson("Dad", [family]);
  const granId = store.addPerson("Gran", [family]);
  const greatId = store.addPerson("Great Gran", [family]);
  const greatGreatId = store.addPerson("Great Great Gran", [family]);
  const greatGreatGreatId = store.addPerson("Great Great Great Gran", [family]);
  const inLawId = store.addPerson("Mother-in-law", [family]);
  const friendId = store.addPerson("Friend", [family]);
  store.addRelationship(partnerId, centreId, "Wife");
  store.addRelationship(elderId, centreId, "Son");
  store.addRelationship(youngerId, centreId, "Daughter");
  store.addRelationship(grandchildId, elderId, "Son");
  store.addRelationship(brotherId, centreId, "Brother");
  store.addRelationship(mumId, centreId, "Mother");
  store.addRelationship(dadId, centreId, "Father");
  store.addRelationship(granId, mumId, "Mother");
  store.addRelationship(greatId, granId, "Mother");
  store.addRelationship(greatGreatId, greatId, "Mother");
  store.addRelationship(greatGreatGreatId, greatGreatId, "Mother");
  store.addRelationship(inLawId, partnerId, "Mother");
  store.addRelationship(friendId, centreId, "Friend");
  store.updatePerson(elderId, { birthDate: "2005-03-01" });
  store.updatePerson(youngerId, { birthDate: "2010-06-01" });
  for (const id of [
    partnerId, elderId, youngerId, grandchildId, brotherId, mumId, dadId,
    granId, greatId, greatGreatId, greatGreatGreatId, inLawId,
  ]) {
    store.setOnTree(id, true);
  }
  return {
    store, centreId, partnerId, elderId, youngerId, grandchildId,
    brotherId, mumId, dadId, granId, greatId, greatGreatId,
    greatGreatGreatId, inLawId, friendId,
  };
}

function layout(fam, focalId, extra = {}) {
  const { generations, partners } = pedigreeGenerations(
    focalId,
    fam.store.allNodes(),
    fam.store.relationships(),
    extra.pedigreeOptions ?? {},
  );
  return layoutTree({
    focalId,
    generations,
    partners,
    relationships: fam.store.relationships(),
    orientation: extra.orientation ?? "vertical",
    upShown: extra.upShown,
    grownLines: extra.grownLines,
    collapsedParents: extra.collapsedParents,
    collapsedGenerations: extra.collapsedGenerations,
  });
}

const cardOf = (result, id) => result.cards.find((c) => c.node.id === id);

function assertNoCardOverlap(result, label) {
  for (let i = 0; i < result.cards.length; i++) {
    for (let j = i + 1; j < result.cards.length; j++) {
      const a = result.cards[i];
      const b = result.cards[j];
      const overlap =
        Math.abs(a.x - b.x) < TREE_CARD_W && Math.abs(a.y - b.y) < TREE_CARD_H;
      assert.ok(!overlap, `${label}: cards for ${a.node.title} and ${b.node.title} overlap`);
    }
  }
}

// --- Vertical extended family (the default) ---

test("vertical: ancestors above, descendants below, partner beside, siblings in age order", () => {
  const fam = makeFamily();
  const result = layout(fam, fam.centreId);
  const centre = cardOf(result, fam.centreId);
  assert.ok(centre.isFocal, "focal card marked");
  assert.equal(centre.y, 0, "focal generation is the middle row");
  assert.ok(cardOf(result, fam.mumId).y < 0, "parents above");
  assert.ok(cardOf(result, fam.granId).y < cardOf(result, fam.mumId).y, "grandparents above parents");
  assert.ok(cardOf(result, fam.greatId).y < cardOf(result, fam.granId).y, "great-grandparents at the top by default");
  assert.ok(cardOf(result, fam.elderId).y > 0, "children below");
  assert.ok(cardOf(result, fam.grandchildId).y > cardOf(result, fam.elderId).y, "grandchildren below children, no cap downwards");
  // Partner beside their person: same row, neighbouring card.
  const partner = cardOf(result, fam.partnerId);
  assert.equal(partner.y, centre.y, "partner on the focal row");
  assert.ok(
    Math.abs(partner.x - centre.x) <= TREE_CARD_W + 28,
    "partner sits beside the focal person, not across the row",
  );
  // Siblings in age order: elder (born 2005) left of younger (2010).
  assert.ok(
    cardOf(result, fam.elderId).x < cardOf(result, fam.youngerId).x,
    "siblings must sit in age order",
  );
  // Everyone on the tree is there, including the brother and the
  // partner's mother; the off-tree friend is not.
  assert.ok(cardOf(result, fam.brotherId), "brother shown in the extended view");
  assert.ok(cardOf(result, fam.inLawId), "spouse's family shown by default");
  assert.ok(!cardOf(result, fam.friendId), "tree members only");
  assertNoCardOverlap(result, "vertical");
  // Deterministic: same input, same cards.
  const again = layout(fam, fam.centreId);
  assert.deepEqual(
    again.cards.map((c) => [c.node.id, c.x, c.y]),
    result.cards.map((c) => [c.node.id, c.x, c.y]),
    "layout must be deterministic",
  );
});

test("vertical: children sit under their parents, not wherever the row left them", () => {
  const fam = makeFamily();
  const result = layout(fam, fam.centreId);
  const elder = cardOf(result, fam.elderId);
  const grandchild = cardOf(result, fam.grandchildId);
  assert.ok(
    Math.abs(grandchild.x - elder.x) < TREE_CARD_W,
    "grandchild must sit under their parent",
  );
  // A connector runs from the parent card to the child card.
  const connector = result.connectors.find(
    (c) => c.parentId === fam.elderId && c.childId === fam.grandchildId,
  );
  assert.ok(connector, "parent-child connector drawn");
  assert.ok(connector.segments.length >= 2, "elbow connector has segments");
});

// --- Horizontal pedigree ---

test("pedigree: focal left, direct ancestors rightward, nobody else", () => {
  const fam = makeFamily();
  const result = layout(fam, fam.centreId, { orientation: "horizontal" });
  const centre = cardOf(result, fam.centreId);
  assert.equal(centre.x, 0, "focal person on the left");
  assert.equal(centre.y, 0, "focal person centred");
  const mum = cardOf(result, fam.mumId);
  const dad = cardOf(result, fam.dadId);
  assert.ok(mum.x > centre.x, "parents to the right of the focal person");
  assert.equal(mum.x, dad.x, "both parents in the same column");
  assert.ok(
    Math.abs(mum.y - dad.y) <= TREE_CARD_H + 16,
    "parents beside each other in their column",
  );
  assert.ok(cardOf(result, fam.granId).x > mum.x, "grandparents further right");
  assert.ok(cardOf(result, fam.greatId).x > cardOf(result, fam.granId).x, "great-grandparents further right still");
  // Direct ancestors only: no children, partner, brother, or the
  // partner's mother (she is the partner's ancestor, not the
  // focal person's).
  for (const [id, label] of [
    [fam.elderId, "children"],
    [fam.partnerId, "the partner"],
    [fam.brotherId, "siblings"],
    [fam.inLawId, "a spouse's parent"],
    [fam.friendId, "off-tree people"],
  ]) {
    assert.ok(!cardOf(result, id), `pedigree must not show ${label}`);
  }
  assertNoCardOverlap(result, "pedigree");
});

// --- Grow a line / show earlier generations ---

test("grow-a-line: arrow where more generations exist, one generation per tap", () => {
  const fam = makeFamily();
  // Default: back to great-grandparents. Two earlier generations
  // exist in the data and are not drawn.
  let result = layout(fam, fam.centreId);
  assert.ok(cardOf(result, fam.greatId), "great-grandparents shown by default");
  assert.ok(!cardOf(result, fam.greatGreatId), "earlier generations hidden by default");
  assert.ok(!cardOf(result, fam.greatGreatGreatId), "earlier generations hidden by default");
  const arrow = result.growArrows.find((a) => a.personId === fam.greatId);
  assert.ok(arrow, "grow arrow on the person whose parents are hidden");
  assert.equal(arrow.direction, "up", "vertical arrow points up");
  assert.ok(arrow.y < cardOf(result, fam.greatId).y, "arrow above the card");
  assert.ok(
    !result.growArrows.some((a) => a.personId === fam.dadId),
    "no arrow where no more generations exist",
  );

  // One tap grows that line by exactly one generation, and the
  // arrow moves up to the newly shown person.
  result = layout(fam, fam.centreId, { grownLines: new Set([fam.greatId]) });
  assert.ok(cardOf(result, fam.greatGreatId), "one tap reveals the parents");
  assert.ok(!cardOf(result, fam.greatGreatGreatId), "only one generation per tap");
  assert.ok(
    result.growArrows.some((a) => a.personId === fam.greatGreatId),
    "arrow moves up the line",
  );
  assert.ok(
    !result.growArrows.some((a) => a.personId === fam.greatId),
    "grown line has no arrow left behind",
  );

  // Growing again reaches the end of the line; no arrow remains.
  result = layout(fam, fam.centreId, {
    grownLines: new Set([fam.greatId, fam.greatGreatId]),
  });
  assert.ok(cardOf(result, fam.greatGreatGreatId), "second tap reveals the next generation");
  assert.equal(result.growArrows.length, 0, "no arrows at the end of every line");

  // "Show earlier generations" reveals them all at once.
  result = layout(fam, fam.centreId, { upShown: 99 });
  assert.ok(cardOf(result, fam.greatGreatGreatId), "show earlier generations reveals all");
  assert.equal(result.growArrows.length, 0, "nothing left to grow");
});

test("grow-a-line in the pedigree points right and grows the same way", () => {
  const fam = makeFamily();
  let result = layout(fam, fam.centreId, { orientation: "horizontal" });
  const arrow = result.growArrows.find((a) => a.personId === fam.greatId);
  assert.ok(arrow, "pedigree grow arrow on the boundary ancestor");
  assert.equal(arrow.direction, "right", "pedigree arrow points right");
  assert.ok(arrow.x > cardOf(result, fam.greatId).x, "arrow right of the card");
  result = layout(fam, fam.centreId, {
    orientation: "horizontal",
    grownLines: new Set([fam.greatId]),
  });
  assert.ok(cardOf(result, fam.greatGreatId), "grown ancestor appears");
  assert.ok(
    cardOf(result, fam.greatGreatId).x > cardOf(result, fam.greatId).x,
    "grown ancestor one column further right",
  );
});

// --- Collapse and filters, preserved ---

test("collapse by parent and by generation still work on the canvas", () => {
  const fam = makeFamily();
  let result = layout(fam, fam.centreId, {
    collapsedParents: new Set([fam.elderId]),
  });
  assert.ok(cardOf(result, fam.elderId), "collapsed parent stays");
  assert.ok(!cardOf(result, fam.grandchildId), "their descendants are hidden");
  assert.ok(cardOf(result, fam.youngerId), "everyone else stays");

  result = layout(fam, fam.centreId, {
    collapsedGenerations: new Set([-1]),
  });
  assert.ok(!cardOf(result, fam.mumId), "whole generation hidden");
  assert.ok(!cardOf(result, fam.dadId), "whole generation hidden");
  assert.ok(cardOf(result, fam.centreId), "focal generation stays");
  assert.ok(cardOf(result, fam.granId), "other generations stay");

  // Collapsing can never hide the focal person themselves.
  result = layout(fam, fam.centreId, {
    collapsedParents: new Set([fam.mumId]),
    collapsedGenerations: new Set([0]),
  });
  assert.ok(cardOf(result, fam.centreId), "focal person is never hidden");
});

test("filters and spouses toggle still narrow the canvas", () => {
  const fam = makeFamily();
  let result = layout(fam, fam.centreId, {
    pedigreeOptions: { mode: "ancestors", filterPersonId: fam.elderId },
  });
  assert.ok(cardOf(result, fam.elderId), "ancestors filter keeps the person");
  assert.ok(cardOf(result, fam.mumId), "ancestors filter keeps grandparents");
  assert.ok(!cardOf(result, fam.grandchildId), "ancestors filter drops descendants");

  result = layout(fam, fam.centreId, {
    pedigreeOptions: { includeSpouseFamilies: false },
  });
  assert.ok(cardOf(result, fam.partnerId), "partner stays beside their person");
  assert.ok(!cardOf(result, fam.inLawId), "spouse's family hidden with the toggle off");
});

// --- Connectors and links ---

test("parent-child links read the label direction, grandparents included", () => {
  const fam = makeFamily();
  const links = parentChildLinks(fam.store.relationships());
  const has = (parentId, childId) =>
    links.some((l) => l.parentId === parentId && l.childId === childId);
  assert.ok(has(fam.mumId, fam.centreId), "Mother: from is the parent");
  assert.ok(has(fam.centreId, fam.youngerId), "Daughter: to is the parent");
  assert.ok(has(fam.elderId, fam.grandchildId), "Son: to is the parent");
  assert.ok(!has(fam.partnerId, fam.centreId), "partner links are not parent links");
  assert.ok(!has(fam.brotherId, fam.centreId), "sibling links are not parent links");

  const store = new VaultStore();
  const centreId = store.addCentre("Me");
  const granId = store.addPerson("Gran", []);
  store.addRelationship(granId, centreId, "Grandmother");
  const grandLinks = parentChildLinks(store.relationships());
  assert.deepEqual(
    grandLinks.map((l) => [l.parentId, l.childId, l.generations]),
    [[granId, centreId, 2]],
    "a grandparent linked straight to a grandchild still connects",
  );
});

test("elbow connectors are axis-aligned and meet the card edges", () => {
  const parent = { x: -100, y: -140 };
  const child = { x: 100, y: 0 };
  const vertical = elbowSegments(parent, child, "vertical");
  for (const s of vertical) {
    assert.ok(s.x1 === s.x2 || s.y1 === s.y2, "segments are straight, never diagonal");
  }
  assert.equal(vertical[0].y1, parent.y + TREE_CARD_H / 2, "starts at the parent's bottom edge");
  assert.equal(vertical[vertical.length - 1].y2, child.y - TREE_CARD_H / 2, "ends at the child's top edge");

  const horizontal = elbowSegments({ x: 248, y: -50 }, { x: 0, y: 0 }, "horizontal");
  for (const s of horizontal) {
    assert.ok(s.x1 === s.x2 || s.y1 === s.y2, "segments are straight, never diagonal");
  }
  assert.equal(horizontal[0].x1, TREE_CARD_W / 2, "starts at the child's right edge");
  assert.equal(
    horizontal[horizontal.length - 1].x2,
    248 - TREE_CARD_W / 2,
    "ends at the parent's left edge",
  );
});

// --- Find, re-root, view maths ---

test("find in tree matches names, starts-with first, empty query matches nobody", () => {
  const fam = makeFamily();
  const people = fam.store.people();
  assert.deepEqual(findInTree(people, ""), [], "empty query, no results");
  assert.deepEqual(findInTree(people, "  "), [], "blank query, no results");
  const grans = findInTree(people, "gran").map((p) => p.title);
  assert.equal(grans[0], "Gran", "name starting with the query comes first");
  assert.ok(grans.includes("Great Gran"), "substring matches included");
  assert.deepEqual(
    findInTree(people, "nobody").map((p) => p.title),
    [],
    "no match, no results",
  );
});

test("re-root: laying out from another person puts them at the centre", () => {
  const fam = makeFamily();
  const result = layout(fam, fam.elderId);
  const elder = cardOf(result, fam.elderId);
  assert.ok(elder.isFocal, "new focal person marked");
  assert.equal(elder.y, 0, "new focal person on the middle row");
  assert.ok(cardOf(result, fam.centreId).y < 0, "their parent now sits above them");
  assert.ok(cardOf(result, fam.grandchildId).y > 0, "their child below them");
});

test("view maths: centre on a card, fit the whole tree, zoom limits kept", () => {
  const centred = centreViewOn(200, -100, 1);
  assert.deepEqual(centred.translate, { x: -200, y: 100 });
  assert.equal(centreViewOn(0, 0, 99).scale, 4.5, "zoom never past the Graph's limit");

  const fam = makeFamily();
  const result = layout(fam, fam.centreId);
  const fit = fitTreeView(result.cards, 390, 600);
  assert.ok(fit.scale <= 1.6, "fit never opens with giant cards");
  assert.ok(fit.scale >= 0.3, "fit never below the zoom limit");
  // Every card lands inside the viewport at the fitted view.
  for (const card of result.cards) {
    const screenX = fit.translate.x + card.x * fit.scale;
    const screenY = fit.translate.y + card.y * fit.scale;
    assert.ok(Math.abs(screenX) <= 390 / 2 + 1, `${card.node.title} fits across`);
    assert.ok(Math.abs(screenY) <= 600 / 2 + 1, `${card.node.title} fits down`);
  }
  assert.deepEqual(fitTreeView([], 390, 600), {
    scale: 1,
    translate: { x: 0, y: 0 },
  });
});

test("card photo slot initials, ready for photos in a later batch", () => {
  assert.equal(initialsFor("Alex Smith"), "AS");
  assert.equal(initialsFor("Alex"), "A");
  assert.equal(initialsFor("  alex   van  berg "), "AB");
  assert.equal(initialsFor(""), "?");
});

// --- Screen wiring ---

test("screen: canvas with Graph interaction, both orientations, find, re-root, Home, minimap", () => {
  const tree = read("src/screens/TreeScreen.tsx");
  assert.ok(tree.includes("PanResponder"), "pinch/pan like the Graph");
  assert.ok(tree.includes("layoutTree"), "cards placed by the pure layout");
  assert.ok(tree.includes("<Minimap"), "minimap reused from the Graph");
  assert.ok(tree.includes('"vertical"'), "vertical orientation, the default");
  assert.ok(tree.includes('"horizontal"'), "horizontal pedigree orientation");
  assert.ok(tree.includes("Pedigree"), "pedigree switch labelled");
  assert.ok(tree.includes("Find in tree"), "find in tree search");
  assert.ok(tree.includes("View tree from here"), "re-root from a selected card");
  assert.ok(tree.includes("Home"), "Home button back to the centre node");
  assert.ok(tree.includes("growLine"), "grow-a-line arrows wired");
  assert.ok(tree.includes("photoSlot"), "card structure ready for a photo");
  assert.ok(tree.includes("groupBadge"), "group badge on the card");
  assert.ok(tree.includes("lifeDatesLabel"), "birth/death years on the card");
  assert.ok(tree.includes("relationToFocal"), "relationship to focal on the card");
  assert.ok(tree.includes("Add family"), "Add family around the focal person kept");
  assert.ok(tree.includes("Show earlier generations"), "show earlier generations kept");
  assert.ok(tree.includes("Hide descendants"), "collapse by parent kept");
  // The old list layout is gone: no generation rows rendered as a
  // scrolling list of chips.
  assert.ok(!tree.includes("visibleGens"), "list layout removed, all-in on the canvas");
  assert.ok(!tree.includes("personChip"), "old person chips removed");
});

test("version is 0.9.0 in the app, app.json and package.json", () => {
  const versionTs = read("src/lib/version.ts");
  const match = versionTs.match(/APP_VERSION = "([^"]+)"/);
  assert.ok(match, "APP_VERSION present");
  assert.equal(match[1], "0.9.0");
  assert.equal(JSON.parse(read("app.json")).expo.version, "0.9.0");
  assert.equal(JSON.parse(read("package.json")).version, "0.9.0");
});
