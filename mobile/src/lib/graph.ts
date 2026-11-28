/**
 * Graph layout and filtering — pure logic, no React Native imports.
 *
 * The layout is deterministic: the centre node sits in the middle,
 * areas (branches) ring it, people ring their area, and memories /
 * events / reminders ring their person. No random placement, so the
 * same vault always draws the same way, and nodes do not clump.
 *
 * Filtering is also pure: given the store's nodes and edges plus the
 * user's filter selection, it returns the nodes and edges to draw.
 * A node is shown when it matches any active filter, plus the
 * ancestors of every shown node (centre → area → person), so the
 * graph stays connected and readable instead of showing floating
 * items with no context.
 */

import type { Edge, NodeKind, VaultNode } from "./types";

/** Area suggestions offered on Home — suggestions only, never pre-added. */
export const AREA_SUGGESTIONS = [
  "Work",
  "Home",
  "Health",
  "Family",
  "Friends",
  "Hobbies",
  "Money",
  "Learning",
  "Travel",
] as const;

export interface GraphFilters {
  /** Branch (area) ids to show. Empty means no area filter. */
  areas: string[];
  /** Person ids to show. Empty means no person filter. */
  persons: string[];
  /** Node kinds to show. Empty means no kind filter. */
  kinds: NodeKind[];
}

export const EMPTY_FILTERS: GraphFilters = {
  areas: [],
  persons: [],
  kinds: [],
};

export function filtersActive(filters: GraphFilters): boolean {
  return (
    filters.areas.length > 0 ||
    filters.persons.length > 0 ||
    filters.kinds.length > 0
  );
}

/**
 * Apply the filters to a vault's nodes and edges.
 * With no filter active, everything is shown. With filters active, a
 * node is shown when it matches any active filter dimension, plus the
 * ancestors of every shown node (so a memory is never drawn without
 * its person and area). Edges are shown only when both ends are shown.
 */
export function applyFilters(
  nodes: VaultNode[],
  edges: Edge[],
  filters: GraphFilters,
): { nodes: VaultNode[]; edges: Edge[] } {
  if (!filtersActive(filters)) {
    return { nodes, edges };
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const parents = new Map<string, string[]>();
  for (const edge of edges) {
    const list = parents.get(edge.to) ?? [];
    list.push(edge.from);
    parents.set(edge.to, list);
  }

  const visible = new Set<string>();
  const centre = nodes.find((n) => n.kind === "centre");
  if (centre) visible.add(centre.id);

  // Area filter: the area, its people, and their items.
  for (const areaId of filters.areas) {
    const area = byId.get(areaId);
    if (!area || area.kind !== "branch") continue;
    visible.add(area.id);
    const people = edges
      .filter((e) => e.from === areaId)
      .map((e) => byId.get(e.to))
      .filter((n): n is VaultNode => n !== undefined && n.kind === "person");
    for (const person of people) {
      visible.add(person.id);
      for (const item of edges
        .filter((e) => e.from === person.id)
        .map((e) => byId.get(e.to))
        .filter((n): n is VaultNode => n !== undefined)) {
        visible.add(item.id);
      }
    }
  }

  // Person filter: the person and their items.
  for (const personId of filters.persons) {
    const person = byId.get(personId);
    if (!person || person.kind !== "person") continue;
    visible.add(person.id);
    for (const item of edges
      .filter((e) => e.from === personId)
      .map((e) => byId.get(e.to))
      .filter((n): n is VaultNode => n !== undefined)) {
      visible.add(item.id);
    }
  }

  // Kind filter: every node of a chosen kind.
  if (filters.kinds.length > 0) {
    for (const node of nodes) {
      if (filters.kinds.includes(node.kind)) visible.add(node.id);
    }
  }

  // Ancestors of every shown node, so nothing floats without context.
  const queue = [...visible];
  while (queue.length > 0) {
    const id = queue.pop() as string;
    for (const parentId of parents.get(id) ?? []) {
      if (!visible.has(parentId)) {
        visible.add(parentId);
        queue.push(parentId);
      }
    }
  }

  const shownNodes = nodes.filter((n) => visible.has(n.id));
  const shownEdges = edges.filter(
    (e) => visible.has(e.from) && visible.has(e.to),
  );
  return { nodes: shownNodes, edges: shownEdges };
}

export interface PlacedNode {
  node: VaultNode;
  /** Position in canvas coordinates, centre of the canvas is (0, 0). */
  x: number;
  y: number;
}

/**
 * Deterministic radial layout. Centre at (0, 0); areas on a ring of
 * radius 280; people on a ring of radius 560 around their area's
 * angle; memories, events and reminders on a ring of radius 800
 * around their person's angle. Children are spread evenly, so nodes
 * do not sit in a clump or overlap for a reasonable number of nodes.
 * Nodes with no parent in the drawn set (orphans) go on an outer ring.
 */
export function layoutGraph(
  nodes: VaultNode[],
  edges: Edge[],
): PlacedNode[] {
  const placed = new Map<string, PlacedNode>();
  const childrenOf = (id: string): VaultNode[] =>
    edges
      .filter((e) => e.from === id)
      .map((e) => nodes.find((n) => n.id === e.to))
      .filter((n): n is VaultNode => n !== undefined);

  const centre = nodes.find((n) => n.kind === "centre");
  if (centre) {
    placed.set(centre.id, { node: centre, x: 0, y: 0 });
  }

  const branches = nodes.filter((n) => n.kind === "branch");
  branches.forEach((branch, i) => {
    const angle = (2 * Math.PI * i) / Math.max(branches.length, 1) - Math.PI / 2;
    const bx = Math.cos(angle) * 280;
    const by = Math.sin(angle) * 280;
    placed.set(branch.id, { node: branch, x: bx, y: by });

    const people = childrenOf(branch.id).filter((n) => n.kind === "person");
    people.forEach((person, j) => {
      const spread = people.length > 1 ? 0.9 : 0;
      const pAngle =
        angle + (people.length > 1 ? (j / (people.length - 1) - 0.5) * spread : 0);
      const px = Math.cos(pAngle) * 560;
      const py = Math.sin(pAngle) * 560;
      placed.set(person.id, { node: person, x: px, y: py });

      const items = childrenOf(person.id);
      items.forEach((item, k) => {
        const itemSpread = items.length > 1 ? 0.5 : 0;
        const iAngle =
          pAngle +
          (items.length > 1 ? (k / (items.length - 1) - 0.5) * itemSpread : 0);
        placed.set(item.id, {
          node: item,
          x: Math.cos(iAngle) * 800,
          y: Math.sin(iAngle) * 800,
        });
      });
    });
  });

  // People not under any area, and anything else not yet placed, go
  // on an outer ring so they are still reachable, never hidden.
  const unplaced = nodes.filter((n) => !placed.has(n.id));
  unplaced.forEach((node, i) => {
    const angle =
      (2 * Math.PI * i) / Math.max(unplaced.length, 1) - Math.PI / 2;
    const radius = node.kind === "person" ? 560 : 800;
    placed.set(node.id, {
      node,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
    });
  });

  return nodes
    .map((n) => placed.get(n.id))
    .filter((p): p is PlacedNode => p !== undefined);
}

/** Zoom limits for the graph view. */
export const MIN_ZOOM = 0.3;
export const MAX_ZOOM = 4.5;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}
