/**
 * Family tree — pure logic, no React Native imports.
 *
 * Two things live here: the family builder's slots (which label a
 * new person gets, and which way the relationship points), and the
 * pedigree (which generation each tree member sits in, and when
 * adding a relationship should prompt the user to put someone on
 * the tree).
 *
 * Labels: the label always says how the NEW person relates to the
 * focal person — "Mum is the Mother of the focal person", "a daughter is the
 * Daughter of the focal person". There are no plain "Child" or "Sibling" labels:
 * the user scrapped them; the specific ones (Son/Daughter,
 * Brother/Sister) are used instead. "Auntie", not "Aunt".
 *
 * Tree membership is a per-person on/off state (see `onTree` on the
 * node). A person can be connected by relationships and memories
 * without being on the tree, and can join it later. Nothing is ever
 * put on the tree silently: the builder says so on screen, the
 * prompts below ask first, and the toggle in a quick view is the
 * user's own choice. Removing someone from the tree never deletes
 * them or anything of theirs.
 */

import type { Relationship, VaultNode } from "./types";

/** One slot in the family builder: a group of relatives to add around a focal person. */
export interface FamilySlot {
  id: string;
  /** e.g. "Parents". */
  title: string;
  /** Labels the new person may carry, e.g. Mother/Father. */
  labels: string[];
}

export const FAMILY_SLOTS: FamilySlot[] = [
  { id: "partner", title: "Partner", labels: ["Wife", "Husband", "Partner"] },
  { id: "parents", title: "Parents", labels: ["Mother", "Father"] },
  { id: "children", title: "Children", labels: ["Son", "Daughter"] },
  { id: "siblings", title: "Brothers and sisters", labels: ["Brother", "Sister"] },
  { id: "grandparents", title: "Grandparents", labels: ["Grandmother", "Grandfather"] },
  { id: "auntsUncles", title: "Aunts and uncles", labels: ["Auntie", "Uncle"] },
  { id: "nephewsNieces", title: "Nephews and nieces", labels: ["Nephew", "Niece"] },
  { id: "cousins", title: "Cousins", labels: ["Cousin"] },
];

/**
 * Which way a builder relationship points. The label always says
 * how the NEW person relates to the focal person, so the new person
 * is always the `from` end: "a daughter is the Daughter of the focal person" is stored
 * as from the daughter, to the focal person, label Daughter. One rule for every slot.
 */
export function builderRelationship(
  focalId: string,
  newPersonId: string,
  label: string,
): { fromId: string; toId: string; label: string } {
  return { fromId: newPersonId, toId: focalId, label };
}

/** Labels that mean "this person is partnered to that person". */
export const TREE_PROMPT_PARTNER_LABELS = ["Wife", "Husband", "Partner"] as const;

/**
 * Labels that mean "this person is a parent or a child of that
 * person" — the two directions of the parent/child link, including
 * grandparents (a grandparent is a parent's parent, but the prompt
 * rule is the same: a family link to a tree member).
 */
export const TREE_PROMPT_PARENT_LABELS = [
  "Mother",
  "Father",
  "Son",
  "Daughter",
  "Grandmother",
  "Grandfather",
] as const;

export interface TreePrompt {
  /** The person who is not on the tree yet. */
  personId: string;
  personName: string;
  /** Why the prompt appears, in plain words. */
  reason: string;
  /** The question to ask. */
  question: string;
}

/**
 * Should adding this relationship prompt the user to put someone
 * on the family tree? The rules, as the user put them: a brother's
 * friend is not on the tree, but if they marry someone on the tree
 * they are; unmarried, they can still be on the tree if children
 * have been had. So the prompt fires when one end is on the tree,
 * the other end is a person who is not, and the label is a partner
 * label or a parent/child label. Other labels (Brother, Sister,
 * Cousin, Auntie, Uncle, Nephew, Niece, Friend, Colleague, custom)
 * never prompt — the user puts those people on the tree by hand if
 * they want them there. The prompt only ever asks; it never adds
 * anyone by itself. Pass `isOnTree` for each end — the centre node
 * counts as on the tree.
 */
export function treePromptForRelationship(
  relationship: Relationship,
  nodesById: Map<string, VaultNode>,
): TreePrompt | null {
  const from = nodesById.get(relationship.fromId);
  const to = nodesById.get(relationship.toId);
  if (!from || !to) return null;
  if (from.kind !== "person" && from.kind !== "centre") return null;
  if (to.kind !== "person" && to.kind !== "centre") return null;
  const fromOnTree = from.kind === "centre" ? true : from.onTree;
  const toOnTree = to.kind === "centre" ? true : to.onTree;
  if (fromOnTree === toOnTree) return null;
  const label = relationship.label;
  const isPartner = (TREE_PROMPT_PARTNER_LABELS as readonly string[]).includes(label);
  const isParentChild = (TREE_PROMPT_PARENT_LABELS as readonly string[]).includes(label);
  if (!isPartner && !isParentChild) return null;
  const offTree = fromOnTree ? to : from;
  const onTree = fromOnTree ? from : to;
  if (offTree.kind !== "person") return null;
  const labelLower = label.charAt(0).toLowerCase() + label.slice(1);
  const reason = isPartner
    ? `${offTree.title} is now the ${labelLower} of ${onTree.title}, who is on the family tree.`
    : `${offTree.title} is now linked as the ${labelLower} of ${onTree.title}, who is on the family tree.`;
  return {
    personId: offTree.id,
    personName: offTree.title,
    reason,
    question: `Add ${offTree.title} to the family tree?`,
  };
}

/**
 * Generation change across one relationship, from the `from` end
 * to the `to` end. The label says how `from` relates to `to`:
 * a mother sits one generation above her child, a daughter one
 * below her parent, a grandmother two above, an auntie one above,
 * a nephew one below; partners, siblings and cousins sit on the
 * same generation. Anything else (Friend, Colleague, custom) is
 * treated as the same generation — it never moves anyone up or
 * down the tree.
 */
export function generationDelta(label: string): number {
  switch (label) {
    case "Mother":
    case "Father":
      return 1;
    case "Son":
    case "Daughter":
      return -1;
    case "Grandmother":
    case "Grandfather":
      return 2;
    case "Auntie":
    case "Uncle":
      return 1;
    case "Nephew":
    case "Niece":
      return -1;
    default:
      return 0;
  }
}

function nodeNum(id: string): number {
  return Number(id.replace(/^n/, "")) || 0;
}

export interface Pedigree {
  /** Generation number → people in it, in vault order. 0 is the focal person's generation; negative is above (parents), positive below (children). */
  generations: Map<number, VaultNode[]>;
  /** Person id → their partner's id, when the partner is in the same generation and on the tree. */
  partners: Map<string, string>;
}

/**
 * Work out the pedigree around a focal person, from the
 * relationships alone — nothing is invented. Generations are found
 * by breadth-first search from the focal person over every
 * relationship, using `generationDelta` for each step; the first
 * route found wins, so the result is deterministic. Only tree
 * members are shown, plus the focal person themselves (who may
 * not be flagged on the tree — the centre node always is, and a
 * focal person picked from the vault is shown because the tree is
 * being viewed from them). A partner on the same generation is
 * recorded so the view can seat them beside their person, as a
 * normal family tree would.
 *
 * Generations are unbounded in both directions: great-grandparents
 * are generation −3, and further generations appear as they are
 * added. The screen decides how many to show at once.
 */
export function pedigreeGenerations(
  focalId: string,
  nodes: VaultNode[],
  relationships: Relationship[],
): Pedigree {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const focal = byId.get(focalId);
  const generations = new Map<number, VaultNode[]>();
  const partners = new Map<string, string>();
  if (!focal) return { generations, partners };
  const shown = (n: VaultNode): boolean =>
    n.id === focalId || n.kind === "centre" || n.onTree;
  const genOf = new Map<string, number>();
  genOf.set(focalId, 0);
  const queue = [focalId];
  // Breadth-first, neighbours in relationship order, so the first
  // route to a person fixes their generation deterministically.
  while (queue.length > 0) {
    const currentId = queue.shift() as string;
    const currentGen = genOf.get(currentId) as number;
    for (const r of relationships) {
      let otherId: string | null = null;
      let delta = 0;
      if (r.fromId === currentId) {
        otherId = r.toId;
        delta = generationDelta(r.label);
      } else if (r.toId === currentId) {
        otherId = r.fromId;
        delta = -generationDelta(r.label);
      } else {
        continue;
      }
      if (otherId === null || genOf.has(otherId)) continue;
      const other = byId.get(otherId);
      if (!other) continue;
      genOf.set(otherId, currentGen + delta);
      queue.push(otherId);
    }
  }
  for (const [id, gen] of genOf) {
    const node = byId.get(id);
    if (!node || !shown(node)) continue;
    const list = generations.get(gen) ?? [];
    list.push(node);
    generations.set(gen, list);
  }
  for (const list of generations.values()) {
    list.sort((a, b) => nodeNum(a.id) - nodeNum(b.id));
  }
  // Partners seated beside their person: a Wife/Husband/Partner
  // link between two people in the same generation, both shown.
  const partnerLabels = new Set<string>(TREE_PROMPT_PARTNER_LABELS);
  for (const r of relationships) {
    if (!partnerLabels.has(r.label)) continue;
    const a = byId.get(r.fromId);
    const b = byId.get(r.toId);
    if (!a || !b) continue;
    if (genOf.get(a.id) !== genOf.get(b.id)) continue;
    if (!shown(a) || !shown(b)) continue;
    if (!partners.has(a.id)) partners.set(a.id, b.id);
    if (!partners.has(b.id)) partners.set(b.id, a.id);
  }
  return { generations, partners };
}

/** Plain-words label for a generation, as a normal family tree would show it. */
export function generationLabel(gen: number, focalName: string): string {
  switch (gen) {
    case -3:
      return "Great-grandparents";
    case -2:
      return "Grandparents";
    case -1:
      return "Parents";
    case 0:
      return `${focalName}'s generation`;
    case 1:
      return "Children";
    case 2:
      return "Grandchildren";
    case 3:
      return "Great-grandchildren";
    default:
      return gen < 0
        ? `Generation ${gen} (earlier)`
        : `Generation +${gen}`;
  }
}
