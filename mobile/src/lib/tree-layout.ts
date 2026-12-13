/**
 * Family-tree canvas layout (0.6.0) — pure logic, no React Native
 * imports, so it is testable in Node exactly like lib/graph.ts.
 *
 * The pedigree itself (who is in which generation, who partners
 * whom, filters, spouses' families) still comes from
 * `pedigreeGenerations` in lib/family.ts. This module only turns
 * those generations into cards on a pan/zoom canvas, in one of two
 * orientations:
 *
 * - "vertical" (the default) — the extended family tree: ancestors
 *   above the focal person, descendants below, everyone on the
 *   tree. One row per generation, partners beside their person,
 *   siblings in age order (the order pedigreeGenerations gives).
 * - "horizontal" — the pedigree chart: the focal person on the
 *   left, direct ancestors only, each earlier generation one
 *   column further right. Children, siblings and the focal
 *   person's partner are not direct ancestors, so they are not
 *   shown here; they are all in the vertical view.
 *
 * How much of the tree is drawn:
 * - Upwards, three generations by default (back to
 *   great-grandparents). Earlier generations exist in the data but
 *   are not drawn until the user asks: "Show earlier generations"
 *   draws them all, and a grow-a-line arrow on a person whose
 *   parents are still hidden grows just that line by one
 *   generation per tap.
 * - Downwards there is no cap: children, grandchildren and beyond
 *   are always drawn.
 * - Collapse by parent hides that person's descendants (never the
 *   parent, never the focal person); collapse by generation hides
 *   a whole row/column.
 *
 * Connectors are elbows: straight axis-aligned segments from a
 * parent card to a child card (down, across, down in the vertical
 * view; across, up/down, across in the horizontal view). Curved
 * edges are Graph-only (0.7.0); the tree keeps its elbows.
 */

import { ancestorIds, descendantIds } from "./family.ts";
import { clampZoom, FOCUS_ZOOM } from "./graph.ts";
import type { Relationship, VaultNode } from "./types";

export type TreeOrientation = "vertical" | "horizontal";

/** Person card size on the canvas, in canvas units. */
export const TREE_CARD_W = 176;
export const TREE_CARD_H = 84;
/** Gap between neighbouring cards in a row (vertical view). */
const GAP_X = 28;
/** Gap between neighbouring cards in a column (horizontal view). */
const GAP_Y = 16;
/** Row pitch in the vertical view: card height plus connector room. */
const ROW_H = TREE_CARD_H + 56;
/** Column pitch in the horizontal view: card width plus connector room. */
const COL_W = TREE_CARD_W + 72;

/** Generations up drawn by default: back to great-grandparents. */
export const TREE_DEFAULT_UP = 3;

export interface TreeCard {
  node: VaultNode;
  /** Centre of the card in canvas coordinates; the focal card sits at or near (0, 0). */
  x: number;
  y: number;
  generation: number;
  isFocal: boolean;
}

export interface TreeSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface TreeConnector {
  parentId: string;
  childId: string;
  /** Elbow segments, parent card edge to child card edge. */
  segments: TreeSegment[];
}

export interface GrowArrow {
  /** The visible person whose line can grow — tapping reveals their parents. */
  personId: string;
  /** Centre of the arrow button in canvas coordinates. */
  x: number;
  y: number;
  /** Which way the line grows: up in the vertical view, right in the pedigree. */
  direction: "up" | "right";
}

export interface TreeLayout {
  cards: TreeCard[];
  connectors: TreeConnector[];
  growArrows: GrowArrow[];
}

export interface TreeLayoutOptions {
  focalId: string;
  /** From pedigreeGenerations: generation → people, age order, partners recorded separately. */
  generations: Map<number, VaultNode[]>;
  partners: Map<string, string>;
  relationships: Relationship[];
  orientation: TreeOrientation;
  /** Generations up to draw (default TREE_DEFAULT_UP). 99 draws every earlier generation. */
  upShown?: number;
  /** Person ids whose line has been grown: their parents are drawn even beyond upShown. */
  grownLines?: ReadonlySet<string>;
  /** Person ids whose descendants are hidden. */
  collapsedParents?: ReadonlySet<string>;
  /** Generation numbers hidden whole. */
  collapsedGenerations?: ReadonlySet<number>;
}

export interface ParentChildLink {
  parentId: string;
  childId: string;
  /** 1 for a parent, 2 for a grandparent linked straight to a grandchild. */
  generations: 1 | 2;
}

/**
 * Parent/child links from the relationships alone. The label says
 * how the `from` end relates to the `to` end, so "Mother" means
 * from is the parent and "Daughter" means to is the parent.
 * Grandmother/Grandfather links (the builder adds grandparents
 * straight around a focal person) count too, two generations up,
 * so a grandparent card is never left floating with no line.
 * Nothing is inferred beyond the labels the user saved.
 */
export function parentChildLinks(
  relationships: Relationship[],
): ParentChildLink[] {
  const links: ParentChildLink[] = [];
  const seen = new Set<string>();
  const add = (parentId: string, childId: string, generations: 1 | 2) => {
    const key = `${parentId}->${childId}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ parentId, childId, generations });
  };
  for (const r of relationships) {
    if (r.label === "Mother" || r.label === "Father") {
      add(r.fromId, r.toId, 1);
    } else if (r.label === "Son" || r.label === "Daughter") {
      add(r.toId, r.fromId, 1);
    } else if (r.label === "Grandmother" || r.label === "Grandfather") {
      add(r.fromId, r.toId, 2);
    }
  }
  return links;
}

/**
 * Elbow connector between a parent card and a child card: three
 * axis-aligned segments (the middle one may be zero-length when
 * the cards already line up). Vertical: out of the parent's bottom
 * edge, across at the mid-height, into the child's top edge.
 * Horizontal: out of the child's right edge, up/down at the
 * mid-width, into the parent's left edge — ancestors sit to the
 * right of their descendants in the pedigree.
 */
export function elbowSegments(
  parent: { x: number; y: number },
  child: { x: number; y: number },
  orientation: TreeOrientation,
): TreeSegment[] {
  if (orientation === "vertical") {
    const startY = parent.y + TREE_CARD_H / 2;
    const endY = child.y - TREE_CARD_H / 2;
    const midY = (startY + endY) / 2;
    return [
      { x1: parent.x, y1: startY, x2: parent.x, y2: midY },
      { x1: parent.x, y1: midY, x2: child.x, y2: midY },
      { x1: child.x, y1: midY, x2: child.x, y2: endY },
    ];
  }
  const startX = child.x + TREE_CARD_W / 2;
  const endX = parent.x - TREE_CARD_W / 2;
  const midX = (startX + endX) / 2;
  return [
    { x1: startX, y1: child.y, x2: midX, y2: child.y },
    { x1: midX, y1: child.y, x2: midX, y2: parent.y },
    { x1: midX, y1: parent.y, x2: endX, y2: parent.y },
  ];
}

/** Initials for the card's photo slot, shown when the person has no photo (0.8.0). */
export function initialsFor(title: string): string {
  const parts = title.trim().split(/\s+/).filter((p) => p !== "");
  if (parts.length === 0) return "?";
  const first = parts[0].charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : "";
  return (first + last).toUpperCase();
}

/**
 * Find in tree: people whose name matches the query, names that
 * start with it first, then alphabetical. An empty query matches
 * nobody — the search box shows nothing until something is typed.
 */
export function findInTree(people: VaultNode[], query: string): VaultNode[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [];
  return people
    .filter((p) => p.title.toLowerCase().includes(q))
    .sort((a, b) => {
      const aStarts = a.title.toLowerCase().startsWith(q) ? 0 : 1;
      const bStarts = b.title.toLowerCase().startsWith(q) ? 0 : 1;
      return aStarts - bStarts || a.title.localeCompare(b.title);
    });
}

/** The translate that centres a canvas point on screen at a given zoom (the Graph's maths). */
export function centreViewOn(
  x: number,
  y: number,
  scale: number,
): { scale: number; translate: { x: number; y: number } } {
  const clamped = clampZoom(scale);
  return { scale: clamped, translate: { x: -x * clamped, y: -y * clamped } };
}

/**
 * Fit the whole tree on screen: bounding box of the cards (card
 * size included, unlike the Graph's node-radius margin), scaled to
 * fit the viewport, capped at the focus zoom so a tiny tree does
 * not open with giant cards, never outside the zoom limits.
 */
export function fitTreeView(
  cards: TreeCard[],
  viewWidth: number,
  viewHeight: number,
): { scale: number; translate: { x: number; y: number } } {
  if (cards.length === 0 || viewWidth <= 0 || viewHeight <= 0) {
    return { scale: 1, translate: { x: 0, y: 0 } };
  }
  const margin = 24;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of cards) {
    minX = Math.min(minX, c.x - TREE_CARD_W / 2 - margin);
    maxX = Math.max(maxX, c.x + TREE_CARD_W / 2 + margin);
    minY = Math.min(minY, c.y - TREE_CARD_H / 2 - margin);
    maxY = Math.max(maxY, c.y + TREE_CARD_H / 2 + margin);
  }
  const boxW = Math.max(maxX - minX, 1);
  const boxH = Math.max(maxY - minY, 1);
  const scale = clampZoom(
    Math.min(viewWidth / boxW, viewHeight / boxH, FOCUS_ZOOM),
  );
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return { scale, translate: { x: -cx * scale, y: -cy * scale } };
}

interface Unit {
  members: VaultNode[];
  /** Position of the unit's centre along the row/column axis. */
  centre: number;
  /** Order the unit was first seen in — the stable tiebreak. */
  order: number;
}

/**
 * Group one generation row/column into units: a partner pair is
 * one unit (partners sit beside their person), everyone else is a
 * unit of one. Row order is the pedigree's order, so siblings keep
 * their age order inside the row.
 */
function unitsFor(
  row: VaultNode[],
  partners: Map<string, string>,
  visible: ReadonlySet<string>,
): Unit[] {
  const byId = new Map(row.map((n) => [n.id, n]));
  const used = new Set<string>();
  const units: Unit[] = [];
  for (const person of row) {
    if (used.has(person.id)) continue;
    const partnerId = partners.get(person.id);
    const partner =
      partnerId !== undefined && visible.has(partnerId)
        ? byId.get(partnerId)
        : undefined;
    if (partner && !used.has(partner.id)) {
      used.add(person.id);
      used.add(partner.id);
      units.push({ members: [person, partner], centre: 0, order: units.length });
    } else {
      used.add(person.id);
      units.push({ members: [person], centre: 0, order: units.length });
    }
  }
  return units;
}

/** Lay units out in a line, centred on 0, each unit's members side by side. */
function placeUnits(units: Unit[], cardSize: number, gap: number): void {
  const widths = units.map(
    (u) => u.members.length * cardSize + (u.members.length - 1) * gap,
  );
  const total =
    widths.reduce((sum, w) => sum + w, 0) + Math.max(units.length - 1, 0) * gap;
  let cursor = -total / 2;
  units.forEach((unit, i) => {
    unit.centre = cursor + widths[i] / 2;
    cursor += widths[i] + gap;
  });
}

/** Where each member of a unit sits along the axis, given the unit centre. */
function memberOffsets(unit: Unit, cardSize: number, gap: number): number[] {
  const width =
    unit.members.length * cardSize + (unit.members.length - 1) * gap;
  return unit.members.map(
    (_, i) => unit.centre - width / 2 + cardSize / 2 + i * (cardSize + gap),
  );
}

export function layoutTree(options: TreeLayoutOptions): TreeLayout {
  const {
    focalId,
    generations,
    partners,
    relationships,
    orientation,
  } = options;
  const upShown = options.upShown ?? TREE_DEFAULT_UP;
  const grownLines = options.grownLines ?? new Set<string>();
  const collapsedParents = options.collapsedParents ?? new Set<string>();
  const collapsedGenerations =
    options.collapsedGenerations ?? new Set<number>();

  const genOf = new Map<string, number>();
  const nodeOf = new Map<string, VaultNode>();
  for (const [gen, list] of generations) {
    for (const node of list) {
      genOf.set(node.id, gen);
      nodeOf.set(node.id, node);
    }
  }
  if (!nodeOf.has(focalId)) {
    return { cards: [], connectors: [], growArrows: [] };
  }

  const links = parentChildLinks(relationships);
  const parentsOf = new Map<string, string[]>();
  const childrenOf = new Map<string, string[]>();
  for (const link of links) {
    parentsOf.set(link.childId, [
      ...(parentsOf.get(link.childId) ?? []),
      link.parentId,
    ]);
    childrenOf.set(link.parentId, [
      ...(childrenOf.get(link.parentId) ?? []),
      link.childId,
    ]);
  }

  // Who is drawn at all. Base rule: every generation from
  // -upShown down (no cap downwards). In the horizontal pedigree,
  // direct ancestors of the focal person only.
  const ancestors =
    orientation === "horizontal"
      ? ancestorIds(focalId, relationships)
      : null;
  const visible = new Set<string>();
  for (const [id, gen] of genOf) {
    if (gen < -upShown) continue;
    if (ancestors && !ancestors.has(id)) continue;
    visible.add(id);
  }
  // Grown lines: a person whose line was grown shows their
  // parents even beyond upShown, one generation per tap — the
  // arrow then moves up to those parents. Fixpoint, because a
  // grown parent may themselves have been grown earlier.
  let grew = true;
  while (grew) {
    grew = false;
    for (const id of [...visible]) {
      if (!grownLines.has(id)) continue;
      for (const parentId of parentsOf.get(id) ?? []) {
        if (!nodeOf.has(parentId) || visible.has(parentId)) continue;
        if (ancestors && !ancestors.has(parentId)) continue;
        visible.add(parentId);
        grew = true;
      }
    }
  }
  // Collapse: a whole generation, or one parent's descendants.
  // The focal person is never hidden — the tree is viewed from
  // them, so collapsing can never lose them.
  for (const id of [...visible]) {
    if (id === focalId) continue;
    if (collapsedGenerations.has(genOf.get(id) as number)) visible.delete(id);
  }
  for (const parentId of collapsedParents) {
    for (const id of descendantIds(parentId, relationships)) {
      if (id !== parentId && id !== focalId) visible.delete(id);
    }
  }

  // Rows (vertical) or columns (horizontal) of units, keyed by
  // generation. Only generations with someone visible get a row.
  const genNumbers = [...generations.keys()]
    .filter((gen) =>
      (generations.get(gen) ?? []).some((n) => visible.has(n.id)),
    )
    .sort((a, b) => a - b);
  const rows = new Map<number, Unit[]>();
  for (const gen of genNumbers) {
    const row = (generations.get(gen) ?? []).filter((n) => visible.has(n.id));
    rows.set(gen, unitsFor(row, partners, visible));
  }

  const horizontal = orientation === "horizontal";
  const cardSize = horizontal ? TREE_CARD_H : TREE_CARD_W;
  const gap = horizontal ? GAP_Y : GAP_X;
  for (const units of rows.values()) placeUnits(units, cardSize, gap);

  // Order each row under/over its family: sort units by the
  // average position of their visible parents (top-down pass),
  // then by their visible children (bottom-up pass), so children
  // sit under their parents and parents over their children
  // instead of wherever the row order left them. Siblings share
  // the same parents, so the stable tiebreak keeps their age
  // order. In the pedigree the same passes run along the columns:
  // an ancestor column orders by where their children sit.
  const axisOf = new Map<string, number>();
  const recordAxis = () => {
    axisOf.clear();
    for (const units of rows.values()) {
      for (const unit of units) {
        const offsets = memberOffsets(unit, cardSize, gap);
        unit.members.forEach((member, i) => axisOf.set(member.id, offsets[i]));
      }
    }
  };
  const averageAxis = (ids: string[]): number | null => {
    const positions = ids
      .map((id) => axisOf.get(id))
      .filter((v): v is number => v !== undefined);
    if (positions.length === 0) return null;
    return positions.reduce((sum, v) => sum + v, 0) / positions.length;
  };
  const reorder = (gen: number, byParents: boolean) => {
    const units = rows.get(gen);
    if (!units || units.length < 2) return;
    recordAxis();
    const keyed = units.map((unit) => {
      const kin = unit.members.flatMap((member) =>
        byParents
          ? (parentsOf.get(member.id) ?? [])
          : (childrenOf.get(member.id) ?? []),
      );
      return { unit, key: averageAxis(kin) ?? unit.centre };
    });
    keyed.sort((a, b) => a.key - b.key || a.unit.order - b.unit.order);
    const sorted = keyed.map((k) => k.unit);
    sorted.forEach((unit, i) => {
      unit.order = i;
    });
    rows.set(gen, sorted);
    placeUnits(sorted, cardSize, gap);
  };
  // Vertical: generations ascending is top-down. Horizontal:
  // depth ascending (focal column first) orders each ancestor
  // column by its children, who sit one column to the left.
  const topDown = horizontal ? [...genNumbers].reverse() : genNumbers;
  for (const gen of topDown) reorder(gen, !horizontal);
  for (const gen of [...topDown].reverse()) reorder(gen, horizontal);

  const cards: TreeCard[] = [];
  const cardById = new Map<string, TreeCard>();
  for (const gen of genNumbers) {
    const units = rows.get(gen) ?? [];
    for (const unit of units) {
      const offsets = memberOffsets(unit, cardSize, gap);
      unit.members.forEach((member, i) => {
        const card: TreeCard = horizontal
          ? {
              node: member,
              x: (0 - gen) * COL_W,
              y: offsets[i],
              generation: gen,
              isFocal: member.id === focalId,
            }
          : {
              node: member,
              x: offsets[i],
              y: gen * ROW_H,
              generation: gen,
              isFocal: member.id === focalId,
            };
        cards.push(card);
        cardById.set(member.id, card);
      });
    }
  }

  const connectors: TreeConnector[] = [];
  for (const link of links) {
    const parent = cardById.get(link.parentId);
    const child = cardById.get(link.childId);
    if (!parent || !child) continue;
    if (parent.generation >= child.generation) continue;
    connectors.push({
      parentId: link.parentId,
      childId: link.childId,
      segments: elbowSegments(parent, child, orientation),
    });
  }

  // Grow-a-line arrows: a visible person with a parent (or
  // grandparent) in the pedigree who is not drawn only because
  // they sit beyond the generations shown. A parent hidden by a
  // collapse or a filter gets no arrow — growing would not show
  // them, and the arrow must never promise what it cannot do.
  const growArrows: GrowArrow[] = [];
  for (const card of cards) {
    const hasHiddenParent = (parentsOf.get(card.node.id) ?? []).some(
      (parentId) => {
        if (!nodeOf.has(parentId) || visible.has(parentId)) return false;
        const parentGen = genOf.get(parentId) as number;
        if (parentGen >= -upShown) return false;
        if (collapsedGenerations.has(parentGen)) return false;
        if (ancestors && !ancestors.has(parentId)) return false;
        // A parent hidden because an ancestor's descendants are
        // collapsed would stay hidden after growing — no arrow.
        for (const collapsedId of collapsedParents) {
          if (
            collapsedId !== parentId &&
            descendantIds(collapsedId, relationships).has(parentId)
          ) {
            return false;
          }
        }
        return true;
      },
    );
    if (!hasHiddenParent) continue;
    growArrows.push(
      horizontal
        ? {
            personId: card.node.id,
            x: card.x + TREE_CARD_W / 2 + 24,
            y: card.y,
            direction: "right",
          }
        : {
            personId: card.node.id,
            x: card.x,
            y: card.y - TREE_CARD_H / 2 - 24,
            direction: "up",
          },
    );
  }

  return { cards, connectors, growArrows };
}
