/**
 * Graph layout and filtering — pure logic, no React Native imports.
 *
 * The layout is deterministic: the centre node sits in the middle,
 * areas (branches) ring it, people ring their area, and memories /
 * events / reminders ring their person. An item shared between two
 * or more people sits between its owners on the items ring, so no
 * owner's edge to it runs through the centre node. No random
 * placement, so the same vault always draws the same way, and nodes
 * do not clump.
 *
 * Filtering is also pure: given the store's nodes and edges plus the
 * user's filter selection, it returns the nodes and edges to draw.
 * A node is shown when it matches any active filter, plus the
 * ancestors of every shown node (centre → area → person), so the
 * graph stays connected and readable instead of showing floating
 * items with no context.
 */

import type { Edge, NodeKind, Relationship, VaultNode } from "./types";

/**
 * The relationship edges to draw for a set of shown nodes: a
 * relationship is drawn only when both ends are shown, so filtering
 * one person out takes their relationship lines with them. The edges
 * carry the saved label, and are drawn separately from the structural
 * edges — they never affect layout or filter ancestors.
 */
export function relationshipEdgesFor(
  nodes: VaultNode[],
  relationships: Relationship[],
): Edge[] {
  const shown = new Set(nodes.map((n) => n.id));
  return relationships
    .filter((r) => shown.has(r.fromId) && shown.has(r.toId))
    .map((r) => ({ from: r.fromId, to: r.toId, label: r.label }));
}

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
  /** Show only the centre node and its own items ("Just for me"). */
  justForMe: boolean;
}

export const EMPTY_FILTERS: GraphFilters = {
  areas: [],
  persons: [],
  kinds: [],
  justForMe: false,
};

export function filtersActive(filters: GraphFilters): boolean {
  return (
    filters.areas.length > 0 ||
    filters.persons.length > 0 ||
    filters.kinds.length > 0 ||
    filters.justForMe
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

  // "Just for me" filter: the centre node and the items attached
  // directly to it — memories, events and things to remember with
  // no person attached. (The ancestor step below keeps the centre
  // anyway; this adds its own items.)
  if (filters.justForMe) {
    const centreNode = nodes.find((n) => n.kind === "centre");
    if (centreNode) {
      visible.add(centreNode.id);
      for (const item of edges
        .filter((e) => e.from === centreNode.id)
        .map((e) => byId.get(e.to))
        .filter(
          (n): n is VaultNode =>
            n !== undefined &&
            (n.kind === "memory" || n.kind === "event" || n.kind === "reminder"),
        )) {
        visible.add(item.id);
      }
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
 * around their person's angle. An item shared between two or more
 * people (and not the centre node) sits once on the 800 ring
 * between its owners, at the average angle of their positions, so
 * each owner's edge to it is a short chord and none of them runs
 * through the centre node. Items attached directly to the centre
 * node ("Just for me") ring the centre itself on a radius of 170 —
 * inside the areas ring, so they are clearly the centre's own.
 * Children are spread evenly, so nodes do not sit in a clump or
 * overlap for a reasonable number of nodes.
 * A person in more than one area is placed once, at the average
 * angle of their areas, with an edge drawn to each area — so they
 * are reachable from both, instead of being drawn twice or hidden
 * under one area only. Nodes with no parent in the drawn set
 * (orphans) go on an outer ring.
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
  const parentsOf = (id: string): VaultNode[] =>
    edges
      .filter((e) => e.to === id)
      .map((e) => nodes.find((n) => n.id === e.from))
      .filter((n): n is VaultNode => n !== undefined);

  const centre = nodes.find((n) => n.kind === "centre");
  if (centre) {
    placed.set(centre.id, { node: centre, x: 0, y: 0 });
  }

  const branches = nodes.filter((n) => n.kind === "branch");
  const branchAngle = new Map<string, number>();
  branches.forEach((branch, i) => {
    const angle = (2 * Math.PI * i) / Math.max(branches.length, 1) - Math.PI / 2;
    branchAngle.set(branch.id, angle);
    const bx = Math.cos(angle) * 280;
    const by = Math.sin(angle) * 280;
    placed.set(branch.id, { node: branch, x: bx, y: by });
  });

  // People: one placement each, at the average angle of their areas
  // (a person in one area sits at that area's angle; a person in
  // two areas sits between them, with an edge to each).
  const people = nodes.filter((n) => n.kind === "person");
  // Items shared between two or more people (and not the centre
  // node) are placed later, between their owners — see below.
  const sharedItems = new Map<string, VaultNode>();
  const noAreaPeople = people.filter(
    (p) => parentsOf(p.id).filter((n) => n.kind === "branch").length === 0,
  );
  for (const person of people) {
    const areas = parentsOf(person.id).filter((n) => n.kind === "branch");
    const angles = areas
      .map((a) => branchAngle.get(a.id))
      .filter((a): a is number => a !== undefined);
    // Spread people sharing an area so they do not sit on top of
    // each other: offset within ±0.45 rad around the area angle.
    // People with no area are spread evenly around the ring instead.
    const siblings = areas.length > 0
      ? childrenOf(areas[0].id).filter((n) => n.kind === "person")
      : [];
    const indexInArea = siblings.findIndex((s) => s.id === person.id);
    let pAngle: number;
    if (angles.length === 0) {
      const index = noAreaPeople.findIndex((p) => p.id === person.id);
      pAngle =
        (2 * Math.PI * index) / Math.max(noAreaPeople.length, 1) - Math.PI / 2;
    } else {
      const baseAngle = angles.reduce((sum, a) => sum + a, 0) / angles.length;
      const spread =
        siblings.length > 1
          ? (indexInArea / (siblings.length - 1) - 0.5) * 0.9
          : 0;
      pAngle = baseAngle + spread;
    }
    const px = Math.cos(pAngle) * 560;
    const py = Math.sin(pAngle) * 560;
    placed.set(person.id, { node: person, x: px, y: py });

    // This person's items. An item owned by the centre node is
    // placed by the centre-items block below, at radius 170. An
    // item owned by two or more people (and not the centre) is
    // deferred to the shared-items block below — placing it here,
    // once per owner, would leave it on the last owner's ring,
    // with the other owner's edge running straight across the
    // canvas, through the centre node, even though the centre was
    // never linked to it. Only single-owner items ring their
    // person here.
    const items = childrenOf(person.id).filter((item) => {
      const owners = parentsOf(item.id).filter(
        (n) => n.kind === "centre" || n.kind === "person",
      );
      if (owners.some((n) => n.kind === "centre")) return false;
      const personOwners = owners.filter((n) => n.kind === "person");
      if (personOwners.length > 1) {
        sharedItems.set(item.id, item);
        return false;
      }
      return true;
    });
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
  }

  // Items shared between two or more people (and not the centre
  // node): place each one once, between its owners, on the items
  // ring (radius 800) at the average angle of its owners. The
  // average is taken as a vector sum, so angles either side of the
  // wrap-around still average correctly. When the owners sit
  // exactly opposite each other the vectors cancel out, so the
  // item sits halfway round from the first owner instead — both
  // edges are then chords that miss the centre node.
  for (const item of sharedItems.values()) {
    const owners = parentsOf(item.id).filter((n) => n.kind === "person");
    const angles = owners.map((owner) => {
      const p = placed.get(owner.id);
      return p ? Math.atan2(p.y, p.x) : 0;
    });
    let sumX = 0;
    let sumY = 0;
    for (const angle of angles) {
      sumX += Math.cos(angle);
      sumY += Math.sin(angle);
    }
    const angle =
      Math.hypot(sumX, sumY) < 0.01
        ? angles[0] + Math.PI / 2
        : Math.atan2(sumY, sumX);
    placed.set(item.id, {
      node: item,
      x: Math.cos(angle) * 800,
      y: Math.sin(angle) * 800,
    });
  }

  // Items attached directly to the centre node ("Just for me"):
  // ring the centre itself on a radius of 170, inside the areas
  // ring, spread evenly so they do not sit on top of each other or
  // of the centre node. Their edge to the centre keeps them anchored.
  if (centre) {
    const centreItems = childrenOf(centre.id).filter(
      (n) => n.kind === "memory" || n.kind === "event" || n.kind === "reminder",
    );
    centreItems.forEach((item, i) => {
      const angle =
        (2 * Math.PI * i) / Math.max(centreItems.length, 1) - Math.PI / 2;
      placed.set(item.id, {
        node: item,
        x: Math.cos(angle) * 170,
        y: Math.sin(angle) * 170,
      });
    });
  }

  // Anything else not yet placed goes on an outer ring so it is
  // still reachable, never hidden.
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
