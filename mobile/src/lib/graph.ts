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
 *
 * Repulsion: after the ring/cluster placement, a deterministic
 * repulsion pass (see repelNodes) pushes any two nodes apart until
 * they are at least their combined radii plus a visible clearance
 * apart, so two nodes can never sit on top of each other — and never
 * sit so close that they look like one blob. Nodes
 * stay anchored near their ring/cluster position — the pass is a
 * weak spring back to the placed position plus full repulsion —
 * and the centre node never moves. No random jitter: the same vault
 * always draws the same way.
 */

import type { Edge, NodeKind, Relationship, VaultNode } from "./types";

/**
 * Node diameters on the canvas, in layout units. This is the single
 * source of truth for node size: GraphScreen imports it to draw the
 * nodes, and the layout uses it to work out how far apart two nodes
 * must sit. Keep the two in step — if a size changes here, the
 * drawn node and the repulsion distance change together.
 */
export const NODE_SIZE: Record<NodeKind, number> = {
  centre: 96,
  branch: 84,
  person: 76,
  memory: 64,
  event: 64,
  reminder: 64,
};

/** Clearance between two node discs, in layout units, on top of their radii.
 * This is a visible gap, not just anti-touch: 8 units was enough to stop
 * discs overlapping, but at the phone's display scale that is only a few
 * screen pixels, so two nodes at the minimum distance still looked like
 * one blob. 40 units is a gap you can actually see. */
export const NODE_CLEARANCE = 40;

/**
 * Relationship labels are hidden until the graph is zoomed to this
 * scale (1.6× — the same scale Focus uses). At the default zoom a
 * dense web of relationships is a wall of label pills piled on top
 * of each other; zoomed in, the labels are readable and have room.
 * The selected node's detail below the canvas always shows its
 * relationship labels in full, at any zoom.
 */
export const REL_LABEL_ZOOM = 1.6;

/**
 * A crowded area: when the spread its people would need exceeds
 * this (2.0 rad, about 115°), the wedge is abandoned — its people
 * wrap the full circle around their area node instead of bunching
 * into an arc. Thirteen people in one area need a 2.49 rad spread,
 * so they are crowded; ten people need 1.89 rad, so they stay in
 * the wedge.
 */
export const CROWDED_SPREAD_RADIANS = 2.0;

/** Smallest circle an area's people may ring around their area node. */
export const AREA_CIRCLE_BASE_RADIUS = 240;
/** Largest circle, so a very crowded area cannot push its people off the canvas. */
export const AREA_CIRCLE_MAX_RADIUS = 480;

/**
 * The circle a crowded area's people ring around their area node.
 * The radius grows with headcount: the circumference must hold one
 * person node plus the visible clearance (116 units) per person,
 * so radius = count × 116 / 2π, never below the base radius and
 * never above the maximum. The area node itself sits at the centre
 * of that circle, `areaRadius` from the canvas centre, so the
 * circle clears the centre node instead of fanning lines out of
 * the middle.
 */
export function crowdedAreaCircle(count: number): {
  peopleRadius: number;
  areaRadius: number;
} {
  const needed = Math.ceil(
    (count * minNodeDistance("person", "person")) / (2 * Math.PI),
  );
  const peopleRadius = Math.min(
    AREA_CIRCLE_MAX_RADIUS,
    Math.max(AREA_CIRCLE_BASE_RADIUS, needed),
  );
  return { peopleRadius, areaRadius: peopleRadius + AREA_CIRCLE_BASE_RADIUS };
}

/** Minimum centre-to-centre distance between two nodes of these kinds. */
export function minNodeDistance(a: NodeKind, b: NodeKind): number {
  return (NODE_SIZE[a] + NODE_SIZE[b]) / 2 + NODE_CLEARANCE;
}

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

/** Area suggestions offered on the People tab — suggestions only, never pre-added. */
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
  /** Tertiary family group (branch owned by a person) ids to show. Empty means no group filter. */
  groups: string[];
  /** Person ids to show. Empty means no person filter. */
  persons: string[];
  /** Node kinds to show. Empty means no kind filter. */
  kinds: NodeKind[];
  /** Show only the centre node and its own items ("Just for me"). */
  justForMe: boolean;
}

export const EMPTY_FILTERS: GraphFilters = {
  areas: [],
  groups: [],
  persons: [],
  kinds: [],
  justForMe: false,
};

export function filtersActive(filters: GraphFilters): boolean {
  return (
    filters.areas.length > 0 ||
    filters.groups.length > 0 ||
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
  // A tertiary family group's owner is its parent in the model
  // (parentId, not an edge), so a visible group pulls its owner in
  // as an ancestor — otherwise the group would draw with no owner.
  for (const node of nodes) {
    if (node.kind === "branch" && node.parentId) {
      const list = parents.get(node.id) ?? [];
      list.push(node.parentId);
      parents.set(node.id, list);
    }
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

  // Family group filter: the group, its people, and their items —
  // the same shape as the area filter. Ancestors (below) pull in
  // the group's owner through parentId.
  for (const groupId of filters.groups) {
    const group = byId.get(groupId);
    if (!group || group.kind !== "branch") continue;
    visible.add(group.id);
    const people = edges
      .filter((e) => e.from === groupId)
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
 * overlap for a reasonable number of nodes — and the spread grows
 * with the number of children, so a crowded area spreads wider
 * instead of piling people on top of each other. Finally a
 * deterministic repulsion pass (repelNodes) guarantees no two nodes
 * overlap at all, even in a crowded vault: a node may leave its
 * exact ring radius to achieve that, but it stays anchored near
 * its placed position and the centre node never moves.
 * A person in more than one area is placed once, at the average
 * angle of their areas, with an edge drawn to each area — so they
 * are reachable from both, instead of being drawn twice or hidden
 * under one area only. Nodes with no parent in the drawn set
 * (orphans) go on an outer ring.
 *
 * Tertiary family groups (a branch owned by a person): the group
 * node sits just outside its owner, and its people ring around it
 * on the same growing circle a crowded area uses, centred on the
 * group node. A person in a group is placed once, on their first
 * group — group membership wins over top-level areas for placement.
 *
 * People with no area are gathered near their relationships (see
 * gatheredNoAreaAngles): at the mean angle of their placed
 * connections, or the midpoint of the largest gap between placed
 * people, or the old even spread when nobody is placed yet — so an
 * unconnected person sits near the cluster, not diametrically
 * opposite it on a long line.
 *
 * Connected groups stay together: people are ordered around the
 * ring by their relationship clusters (see personClusterOrder), so
 * people linked by relationships — or by a shared memory or event —
 * sit next to each other instead of on opposite sides of the canvas
 * with a long line crossing the centre. Areas are placed in the gaps
 * between people, never on top of a person's radial line or on a
 * relationship line between two people (see chooseBranchAngles), so
 * adding an area after people already exist does not drop it over
 * other nodes or connections. The layout stays deterministic: the
 * same vault always draws the same way, with no random jitter.
 */
function nodeNum(id: string): number {
  return Number(id.replace(/^n/, "")) || 0;
}

/**
 * Angles for people with no area, gathered near their relationships
 * instead of spread evenly round the full circle.
 *
 * The rule, in cluster order, one person at a time:
 * - When a connected person is already placed — a relationship
 *   either way, or a co-owner of a shared memory or event — the
 *   person sits at the circular mean of their placed connections'
 *   angles, nudged round in minimum steps until no placed person
 *   is closer than one person node plus the visible clearance.
 *   So a Jade-like person sits near the cluster, not diametrically
 *   opposite it on a long line.
 * - When nobody they are connected to is placed yet, they sit at
 *   the midpoint of the largest angular gap between placed people
 *   — out of the way, not on top of anyone.
 * - When nobody is placed at all yet, the old even spread round
 *   the full circle, in cluster order — so linked pairs still sit
 *   next to each other when the whole vault has no areas.
 *
 * `placedAngles` starts with the angles of the people already
 * placed (area people, by atan2 of their position) and gains each
 * no-area person's angle as they are placed, so later people can
 * anchor to them. Deterministic: cluster order, lowest id first
 * among equal choices, no randomness.
 */
export function gatheredNoAreaAngles(
  noAreaPeople: VaultNode[],
  placedAngles: Map<string, number>,
  relationships: Relationship[],
  edges: Edge[],
): Map<string, number> {
  const minStep =
    2 * Math.asin(minNodeDistance("person", "person") / 2 / 560);
  const out = new Map<string, number>();
  // Connected people, either way: relationships, and co-owners of
  // a shared memory or event.
  const connected = (personId: string): string[] => {
    const out: string[] = [];
    for (const r of relationships) {
      if (r.fromId === personId) out.push(r.toId);
      else if (r.toId === personId) out.push(r.fromId);
    }
    const ownersByItem = new Map<string, string[]>();
    for (const e of edges) {
      const list = ownersByItem.get(e.to) ?? [];
      list.push(e.from);
      ownersByItem.set(e.to, list);
    }
    for (const owners of ownersByItem.values()) {
      if (!owners.includes(personId)) continue;
      for (const owner of owners) {
        if (owner !== personId) out.push(owner);
      }
    }
    return [...new Set(out)];
  };
  noAreaPeople.forEach((person, indexInNoArea) => {
    const neighbours = connected(person.id)
      .map((id) => placedAngles.get(id))
      .filter((a): a is number => a !== undefined);
    let angle: number;
    if (neighbours.length > 0) {
      // Circular mean, so angles either side of the wrap-around
      // still average correctly. Opposite neighbours cancel out;
      // fall back to halfway round from the first.
      let sumX = 0;
      let sumY = 0;
      for (const a of neighbours) {
        sumX += Math.cos(a);
        sumY += Math.sin(a);
      }
      angle =
        Math.hypot(sumX, sumY) < 0.01
          ? neighbours[0] + Math.PI / 2
          : Math.atan2(sumY, sumX);
    } else if (placedAngles.size > 0) {
      const sorted = [...placedAngles.values()].sort((a, b) => a - b);
      let bestGap = -1;
      let bestMid = -Math.PI / 2;
      for (let i = 0; i < sorted.length; i++) {
        const a = sorted[i];
        const b = sorted[(i + 1) % sorted.length] + (i === sorted.length - 1 ? 2 * Math.PI : 0);
        const gap = b - a;
        if (gap > bestGap) {
          bestGap = gap;
          bestMid = a + gap / 2;
        }
      }
      angle = bestMid;
    } else {
      angle =
        (2 * Math.PI * indexInNoArea) / Math.max(noAreaPeople.length, 1) -
        Math.PI / 2;
    }
    // Nudge round until no placed person is closer than one node
    // plus the visible clearance — the same minimum step the area
    // wedge uses. Capped, so a pathological vault still finishes.
    for (let guard = 0; guard < 40; guard++) {
      let tooClose = false;
      for (const placed of placedAngles.values()) {
        if (angularDistance(angle, placed) < minStep - 1e-9) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) break;
      angle += minStep;
    }
    // Keep the angle in range for the callers that compare it.
    angle = ((angle + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    out.set(person.id, angle);
    placedAngles.set(person.id, angle);
  });
  return out;
}

/** Smallest circular distance between two angles, in radians. */
function angularDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return d > Math.PI ? 2 * Math.PI - d : d;
}

/** Distance from a point to a line segment. */
function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

/** Farthest a node may be pushed from the centre, in layout units. */
export const MAX_NODE_RADIUS = 1200;

/**
 * Deterministic repulsion: push any two nodes apart until they are
 * at least minNodeDistance apart, so two nodes can never sit on top
 * of each other — and, since the clearance is 40 units, never sit
 * so close they look like one blob either.
 *
 * How it works: fixed iterations, no randomness, pairs visited in
 * the order given — so the same input always gives the same output.
 * Each iteration, every overlapping pair is pushed apart along the
 * line between their centres, by exactly the overlap (half each,
 * or the full overlap onto the other node when one of the pair is
 * the centre node, which never moves). A weak spring (3% per
 * iteration) pulls every other node back toward its placed position,
 * so nodes stay anchored near their ring/cluster position instead
 * of drifting across the canvas. Two nodes placed at exactly the
 * same point are pushed apart along a deterministic direction
 * (golden-angle step by pair index), never a random one. After the
 * anchored phase, a repulsion-only phase runs until no pair
 * overlaps (or a fixed cap) — that is the guarantee: the spring
 * can never hold two nodes closer than the minimum, because the
 * last phase has no spring in it. Positions are clamped to
 * MAX_NODE_RADIUS so a crowded vault cannot fling a node off the
 * canvas; a node that must leave its exact ring radius to avoid
 * overlapping another node does so — the rings are targets, not
 * rails, once the vault is crowded enough that the ring cannot hold
 * everyone apart.
 *
 * No edge attraction is added: cluster ordering already puts
 * connected people next to each other, and an attraction force
 * would fight the repulsion and the anchor and make the result
 * harder to reason about. Repulsion alone, plus the ordering, is
 * what keeps connected nodes near each other.
 */
export function repelNodes(placed: PlacedNode[]): PlacedNode[] {
  const points = placed.map((p) => ({ node: p.node, x: p.x, y: p.y }));
  const anchors = placed.map((p) => ({ x: p.x, y: p.y }));
  const centreIndex = points.findIndex((p) => p.node.kind === "centre");

  const clampRadius = (pt: { x: number; y: number }) => {
    const r = Math.hypot(pt.x, pt.y);
    if (r > MAX_NODE_RADIUS) {
      pt.x = (pt.x / r) * MAX_NODE_RADIUS;
      pt.y = (pt.y / r) * MAX_NODE_RADIUS;
    }
  };

  // Largest overlap remaining, in layout units (0 when separated).
  const maxOverlap = (): number => {
    let worst = 0;
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const d = Math.hypot(
          points[i].x - points[j].x,
          points[i].y - points[j].y,
        );
        const need = minNodeDistance(
          points[i].node.kind,
          points[j].node.kind,
        );
        worst = Math.max(worst, need - d);
      }
    }
    return worst;
  };

  // One repulsion sweep over every pair, in fixed order.
  const pushApart = () => {
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const a = points[i];
        const b = points[j];
        const need = minNodeDistance(a.node.kind, b.node.kind);
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d >= need) continue;
        if (d < 1e-6) {
          // Exactly on top of each other: push apart along a
          // deterministic direction, never a random one.
          const angle = ((i * 2.399963 + j * 1.618034) % (2 * Math.PI));
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          d = 1;
        } else {
          dx /= d;
          dy /= d;
        }
        const overlap = need - d;
        if (i === centreIndex) {
          b.x += dx * overlap;
          b.y += dy * overlap;
        } else if (j === centreIndex) {
          a.x -= dx * overlap;
          a.y -= dy * overlap;
        } else {
          a.x -= dx * (overlap / 2);
          a.y -= dy * (overlap / 2);
          b.x += dx * (overlap / 2);
          b.y += dy * (overlap / 2);
        }
        clampRadius(a);
        clampRadius(b);
      }
    }
  };

  // Anchored phase: repulsion plus a weak spring back to the placed
  // position, so nodes stay near their ring/cluster spot.
  for (let step = 0; step < 300 && maxOverlap() > 0.05; step++) {
    pushApart();
    for (let i = 0; i < points.length; i++) {
      if (i === centreIndex) continue;
      points[i].x += (anchors[i].x - points[i].x) * 0.03;
      points[i].y += (anchors[i].y - points[i].y) * 0.03;
      clampRadius(points[i]);
    }
  }
  // Guarantee phase: repulsion only, no spring — the spring can
  // never hold two nodes closer than the minimum after this. It
  // runs until the largest remaining overlap is at most 0.05
  // layout units — a twentieth of a unit, invisible against nodes
  // 64–96 wide (the last fraction is floating-point noise in the
  // distance itself, not a visible overlap).
  for (let step = 0; step < 200 && maxOverlap() > 0.05; step++) {
    pushApart();
  }

  return points.map((p) => ({ node: p.node, x: p.x, y: p.y }));
}

/**
 * Order people so connected groups sit together around the ring.
 * Two people are connected when they share a relationship (either
 * direction) or co-own a memory or an event. Connected components
 * are found by breadth-first search from the lowest-numbered person
 * in each component, neighbours in id order, and components are
 * ordered by their lowest-numbered member — so the order is fully
 * deterministic for a given vault, and people who are actually
 * connected end up adjacent instead of scattered by creation order.
 */
export function personClusterOrder(
  people: VaultNode[],
  relationships: Relationship[],
  edges: Edge[],
): VaultNode[] {
  const byId = new Map(people.map((p) => [p.id, p]));
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (a === b || !byId.has(a) || !byId.has(b)) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)?.add(b);
    adj.get(b)?.add(a);
  };
  for (const r of relationships) link(r.fromId, r.toId);
  // Co-owners of a memory or event are connected too.
  const ownersByItem = new Map<string, string[]>();
  for (const e of edges) {
    const to = byId.get(e.to);
    const from = byId.get(e.from);
    if (!to || !from) continue;
    if (to.kind !== "memory" && to.kind !== "event") continue;
    const list = ownersByItem.get(e.to) ?? [];
    list.push(e.from);
    ownersByItem.set(e.to, list);
  }
  for (const owners of ownersByItem.values()) {
    for (let i = 0; i < owners.length; i++) {
      for (let j = i + 1; j < owners.length; j++) {
        link(owners[i], owners[j]);
      }
    }
  }
  const sorted = [...people].sort((a, b) => nodeNum(a.id) - nodeNum(b.id));
  const seen = new Set<string>();
  const components: VaultNode[][] = [];
  for (const start of sorted) {
    if (seen.has(start.id)) continue;
    const component: VaultNode[] = [];
    const queue = [start];
    seen.add(start.id);
    while (queue.length > 0) {
      const current = queue.shift() as VaultNode;
      component.push(current);
      const neighbours = [...(adj.get(current.id) ?? [])]
        .map((id) => byId.get(id))
        .filter((n): n is VaultNode => n !== undefined)
        .sort((a, b) => nodeNum(a.id) - nodeNum(b.id));
      for (const n of neighbours) {
        if (!seen.has(n.id)) {
          seen.add(n.id);
          queue.push(n);
        }
      }
    }
    components.push(component);
  }
  components.sort(
    (a, b) => nodeNum(a[0].id) - nodeNum(b[0].id),
  );
  return components.flat();
}

/**
 * Pick angles for the areas (branches) so a new area never lands on
 * top of an existing node or connection. With no people without an
 * area, areas keep the old evenly spaced angles. Otherwise each
 * area angle is chosen greedily from a 1° grid to maximise its
 * distance from every person without an area and from every area
 * already placed — so it lands in a gap between people — and an
 * angle whose area node would sit on a relationship line between
 * two people without an area is scored down to near zero. Ties go
 * to the smallest angle, so the choice is deterministic.
 */
export function chooseBranchAngles(
  count: number,
  noAreaAngles: number[],
  noAreaRelSegments: { ax: number; ay: number; bx: number; by: number }[],
): number[] {
  if (count === 0) return [];
  if (noAreaAngles.length === 0) {
    return Array.from(
      { length: count },
      (_, i) => (2 * Math.PI * i) / count - Math.PI / 2,
    );
  }
  const chosen: number[] = [];
  for (let i = 0; i < count; i++) {
    let bestAngle = 0;
    let bestScore = -Infinity;
    for (let deg = 0; deg < 360; deg++) {
      const angle = (deg * Math.PI) / 180;
      let score = Math.min(
        ...noAreaAngles.map((a) => angularDistance(angle, a)),
      );
      if (chosen.length > 0) {
        score = Math.min(
          score,
          ...chosen.map((a) => angularDistance(angle, a)),
        );
      }
      // An area node is 84 wide, so its centre must stay well clear
      // of any relationship line it is not an endpoint of.
      const px = Math.cos(angle) * 280;
      const py = Math.sin(angle) * 280;
      for (const s of noAreaRelSegments) {
        const d = distToSegment(px, py, s.ax, s.ay, s.bx, s.by);
        if (d < 60) score *= d / 60;
      }
      if (score > bestScore) {
        bestScore = score;
        bestAngle = angle;
      }
    }
    chosen.push(bestAngle);
  }
  return chosen;
}

export function layoutGraph(
  nodes: VaultNode[],
  edges: Edge[],
  relationships: Relationship[] = [],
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
  // Top-level areas ring the centre; tertiary family groups hang
  // off their owner person instead, so they get no canvas angle
  // here — they are placed with their owner, below.
  const topBranches = branches.filter((b) => b.parentId === undefined);
  const groups = branches.filter((b) => b.parentId !== undefined);
  const people = nodes.filter((n) => n.kind === "person");
  // Order people by their connected groups first: relationship
  // clusters and shared-memory co-owners sit together around the
  // ring, instead of in creation order on opposite sides.
  const clusterOrdered = personClusterOrder(people, relationships, edges);
  const clusterRank = new Map(
    clusterOrdered.map((p, i) => [p.id, i]),
  );
  // People with no top-level area and in no family group: the
  // gathered rule below places them near their relationships
  // instead of spreading them evenly round the ring. Group members
  // are placed with their group, so they are not no-area people
  // even when they have no top-level area.
  const groupMemberIds = new Set<string>();
  for (const group of groups) {
    for (const m of childrenOf(group.id)) {
      if (m.kind === "person") groupMemberIds.add(m.id);
    }
  }
  const noAreaPeople = people.filter(
    (p) =>
      parentsOf(p.id).filter(
        (n) => n.kind === "branch" && n.parentId === undefined,
      ).length === 0 && !groupMemberIds.has(p.id),
  );
  // Angles of the people without an area, in cluster order — the
  // areas are placed in the gaps between them, below.
  const noAreaAngles = [...noAreaPeople]
    .sort(
      (a, b) =>
        (clusterRank.get(a.id) ?? 0) - (clusterRank.get(b.id) ?? 0),
    )
    .map(
      (_, i) =>
        (2 * Math.PI * i) / Math.max(noAreaPeople.length, 1) - Math.PI / 2,
    );
  const noAreaAngleById = new Map<string, number>();
  [...noAreaPeople]
    .sort(
      (a, b) =>
        (clusterRank.get(a.id) ?? 0) - (clusterRank.get(b.id) ?? 0),
    )
    .forEach((p, i) => {
      noAreaAngleById.set(
        p.id,
        (2 * Math.PI * i) / Math.max(noAreaPeople.length, 1) - Math.PI / 2,
      );
    });
  // Relationship lines between people without an area, as segments
  // an area node must not sit on.
  const noAreaRelSegments = relationships
    .filter((r) => noAreaAngleById.has(r.fromId) && noAreaAngleById.has(r.toId))
    .map((r) => {
      const a = noAreaAngleById.get(r.fromId) as number;
      const b = noAreaAngleById.get(r.toId) as number;
      return {
        ax: Math.cos(a) * 560,
        ay: Math.sin(a) * 560,
        bx: Math.cos(b) * 560,
        by: Math.sin(b) * 560,
      };
    });
  const branchAngle = new Map<string, number>();
  const chosenAngles = chooseBranchAngles(
    topBranches.length,
    noAreaAngles,
    noAreaRelSegments,
  );
  // Crowded areas, worked out before placing anything: an area
  // whose people would need a spread wider than
  // CROWDED_SPREAD_RADIANS stops being a wedge. Its people ring
  // the full circle around the area node, the circle grows with
  // headcount, and the area node moves out to the centre of that
  // circle (see crowdedAreaCircle). People in two areas use the
  // first crowded one they belong to, in area order.
  const personMinStep =
    2 * Math.asin(minNodeDistance("person", "person") / 2 / 560);
  const areaCrowd = new Map<
    string,
    { peopleRadius: number; areaRadius: number; people: VaultNode[] }
  >();
  for (const branch of topBranches) {
    const inArea = childrenOf(branch.id)
      .filter((n) => n.kind === "person")
      .sort(
        (a, b) =>
          (clusterRank.get(a.id) ?? 0) - (clusterRank.get(b.id) ?? 0),
      );
    const spread =
      inArea.length > 1
        ? Math.max(0.9, (inArea.length - 1) * personMinStep)
        : 0;
    if (spread > CROWDED_SPREAD_RADIANS) {
      areaCrowd.set(branch.id, {
        ...crowdedAreaCircle(inArea.length),
        people: inArea,
      });
    }
  }
  topBranches.forEach((branch, i) => {
    const angle = chosenAngles[i];
    branchAngle.set(branch.id, angle);
    const crowd = areaCrowd.get(branch.id);
    // A crowded area's node moves out to the centre of its
    // people's circle; a quiet area stays on the 280 ring.
    const radius = crowd ? crowd.areaRadius : 280;
    const bx = Math.cos(angle) * radius;
    const by = Math.sin(angle) * radius;
    placed.set(branch.id, { node: branch, x: bx, y: by });
  });
  // Where each person in a crowded area stands on their area's
  // circle: evenly spaced around the full circle, in cluster
  // order, starting at the area's own angle (the outermost point).
  // The angle stored here is the direction from the area node to
  // the person — it is also the outward direction their items
  // ring around them.
  const crowdedSpot = new Map<
    string,
    { cx: number; cy: number; angle: number; radius: number }
  >();
  for (const branch of [...topBranches].sort(
    (a, b) => nodeNum(a.id) - nodeNum(b.id),
  )) {
    const crowd = areaCrowd.get(branch.id);
    if (!crowd) continue;
    const areaPos = placed.get(branch.id);
    if (!areaPos) continue;
    const angle = branchAngle.get(branch.id) ?? -Math.PI / 2;
    crowd.people.forEach((person, i) => {
      if (crowdedSpot.has(person.id)) return;
      crowdedSpot.set(person.id, {
        cx: areaPos.x,
        cy: areaPos.y,
        angle: angle + (2 * Math.PI * i) / crowd.people.length,
        radius: crowd.peopleRadius,
      });
    });
  }

  /**
   * Where a person with top-level areas stands: the average angle
   * of their areas, spread among the people sharing their first
   * area — or their crowded-area circle spot when they are in one.
   * The spread grows with headcount so neighbours stay at least
   * one person node plus the visible clearance apart (116 units,
   * about 0.21 rad at radius 560); within an area, people are
   * ordered by their connected group, so linked people sit next to
   * each other. Pulled out of the loop below so the gathered
   * no-area angles can be worked out from the same positions the
   * loop uses.
   */
  function positionForAreas(person: VaultNode): {
    x: number;
    y: number;
    angle: number;
  } {
    const areas = parentsOf(person.id).filter(
      (n) => n.kind === "branch" && n.parentId === undefined,
    );
    const spot = crowdedSpot.get(person.id);
    if (spot) {
      return {
        angle: spot.angle,
        x: spot.cx + Math.cos(spot.angle) * spot.radius,
        y: spot.cy + Math.sin(spot.angle) * spot.radius,
      };
    }
    const angles = areas
      .map((a) => branchAngle.get(a.id))
      .filter((a): a is number => a !== undefined);
    const siblings =
      areas.length > 0
        ? childrenOf(areas[0].id)
            .filter((n) => n.kind === "person")
            .sort(
              (a, b) =>
                (clusterRank.get(a.id) ?? 0) - (clusterRank.get(b.id) ?? 0),
            )
        : [];
    const indexInArea = siblings.findIndex((s) => s.id === person.id);
    const baseAngle = angles.reduce((sum, a) => sum + a, 0) / angles.length;
    const minStep =
      2 * Math.asin(minNodeDistance("person", "person") / 2 / 560);
    const spread =
      siblings.length > 1
        ? Math.max(0.9, (siblings.length - 1) * minStep)
        : 0;
    const pAngle =
      baseAngle +
      (siblings.length > 1
        ? (indexInArea / (siblings.length - 1) - 0.5) * spread
        : 0);
    return { angle: pAngle, x: Math.cos(pAngle) * 560, y: Math.sin(pAngle) * 560 };
  }

  // Gathered no-area angles, worked out before anyone is placed:
  // a person with no area sits near their relationships instead of
  // spread evenly round the full circle (see
  // gatheredNoAreaAngles). Area people's angles seed it, so a
  // no-area person anchors to the cluster they are actually linked
  // to; group members are not in it — they are placed with their
  // group, below.
  const placedAngles = new Map<string, number>();
  for (const person of people) {
    if (groupMemberIds.has(person.id)) continue;
    if (
      parentsOf(person.id).some(
        (n) => n.kind === "branch" && n.parentId === undefined,
      )
    ) {
      const pos = positionForAreas(person);
      placedAngles.set(person.id, Math.atan2(pos.y, pos.x));
    }
  }
  const gatheredAngleById = gatheredNoAreaAngles(
    [...noAreaPeople].sort(
      (a, b) =>
        (clusterRank.get(a.id) ?? 0) - (clusterRank.get(b.id) ?? 0),
    ),
    placedAngles,
    relationships,
    edges,
  );

  // People: one placement each, at the average angle of their areas
  // (a person in one area sits at that area's angle; a person in
  // two areas sits between them, with an edge to each).
  // Items shared between two or more people (and not the centre
  // node) are placed later, between their owners — see below.
  const sharedItems = new Map<string, VaultNode>();
  // Group members are placed with their group, after this loop —
  // a person in a group is placed once, on their group's circle,
  // even when they also belong to a top-level area.
  const deferredGroupMembers: { groupId: string; person: VaultNode }[] = [];
  for (const person of people) {
    const personGroups = parentsOf(person.id).filter(
      (n) => n.kind === "branch" && n.parentId !== undefined,
    );
    if (personGroups.length > 0) {
      const firstGroup = [...personGroups].sort(
        (a, b) => nodeNum(a.id) - nodeNum(b.id),
      )[0];
      deferredGroupMembers.push({ groupId: firstGroup.id, person });
      continue;
    }
    const areas = parentsOf(person.id).filter(
      (n) => n.kind === "branch" && n.parentId === undefined,
    );
    const angles = areas
      .map((a) => branchAngle.get(a.id))
      .filter((a): a is number => a !== undefined);
    // A person in a crowded area stands on their area's circle,
    // around the area node — not in a wedge around the canvas
    // centre. Everyone else keeps the ring placement below; the
    // wedge itself is worked out by positionForAreas, above.
    const spot = crowdedSpot.get(person.id);
    let pAngle: number;
    let px: number;
    let py: number;
    if (spot) {
      pAngle = spot.angle;
      px = spot.cx + Math.cos(spot.angle) * spot.radius;
      py = spot.cy + Math.sin(spot.angle) * spot.radius;
    } else if (angles.length === 0) {
      // No area: the gathered angle — near their relationships,
      // not spread evenly round the circle.
      pAngle = gatheredAngleById.get(person.id) ?? -Math.PI / 2;
      px = Math.cos(pAngle) * 560;
      py = Math.sin(pAngle) * 560;
    } else {
      const pos = positionForAreas(person);
      pAngle = pos.angle;
      px = pos.x;
      py = pos.y;
    }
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
      // Same adaptive spread as for people: the total spread grows
      // with the number of items, so neighbours stay at least one
      // item node plus the visible clearance apart on the ring (a
      // 104-unit chord at radius 800 is about 0.13 rad). A fixed
      // 0.5 rad spread would pile up six or more items on one person.
      // Around a person in a crowded area, items ring the person
      // instead: 200 units out, centred on the outward direction
      // from their area node, so they stay outside the people's
      // circle rather than inside it.
      if (spot) {
        const itemStep =
          2 * Math.asin(minNodeDistance("memory", "memory") / 2 / 200);
        const itemSpread =
          items.length > 1 ? Math.max(0.5, (items.length - 1) * itemStep) : 0;
        const iAngle =
          spot.angle +
          (items.length > 1 ? (k / (items.length - 1) - 0.5) * itemSpread : 0);
        placed.set(item.id, {
          node: item,
          x: px + Math.cos(iAngle) * 200,
          y: py + Math.sin(iAngle) * 200,
        });
        return;
      }
      const itemStep =
        2 * Math.asin(minNodeDistance("memory", "memory") / 2 / 800);
      const itemSpread =
        items.length > 1 ? Math.max(0.5, (items.length - 1) * itemStep) : 0;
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

  // Tertiary family groups, placed after their owners: the group
  // node sits just outside its owner person, and its people ring
  // around it on the same growing circle a crowded area uses
  // (crowdedAreaCircle: radius grows with headcount, floored at
  // 240, capped at 480), centred on the group node, in cluster
  // order. The owner stays outside the ring: the group node stands
  // one ring radius plus a visible gap beyond the owner, along the
  // owner's direction from the canvas centre. A person in two
  // groups is placed once, on their first group in id order (the
  // deferral above); their other groups still draw an edge to them.
  // With more than about 13 members the far side of the ring can
  // pass the canvas clamp (1200) — repulsion pulls it back in, as
  // it does for any over-crowded ring. Items of group members ring
  // their person 200 units out, centred on the outward direction
  // from the group node, exactly like items of people in a crowded
  // area. Groups are placed in passes so an owner who is
  // themselves a member of another group is placed first; whatever
  // is left (owner filtered out, or a circular ownership chain)
  // falls back to the 280 ring, so the group is still reachable.
  const placeGroup = (group: VaultNode, useOwner: boolean) => {
    const members = deferredGroupMembers
      .filter((d) => d.groupId === group.id)
      .map((d) => d.person)
      .sort(
        (a, b) =>
          (clusterRank.get(a.id) ?? 0) - (clusterRank.get(b.id) ?? 0),
      );
    const circle = crowdedAreaCircle(members.length);
    const ownerPos =
      useOwner && group.parentId ? placed.get(group.parentId) : undefined;
    let gx: number;
    let gy: number;
    let outward: number;
    if (ownerPos) {
      outward = Math.atan2(ownerPos.y, ownerPos.x);
      const dist = circle.peopleRadius + 100;
      gx = ownerPos.x + Math.cos(outward) * dist;
      gy = ownerPos.y + Math.sin(outward) * dist;
    } else {
      const k = pendingGroups.findIndex((g) => g.id === group.id);
      outward =
        (2 * Math.PI * k) / Math.max(pendingGroups.length, 1) -
        Math.PI / 2 +
        Math.PI / 7;
      gx = Math.cos(outward) * 280;
      gy = Math.sin(outward) * 280;
    }
    placed.set(group.id, { node: group, x: gx, y: gy });
    members.forEach((person, i) => {
      const angle = outward + (2 * Math.PI * i) / Math.max(members.length, 1);
      const px = gx + Math.cos(angle) * circle.peopleRadius;
      const py = gy + Math.sin(angle) * circle.peopleRadius;
      placed.set(person.id, { node: person, x: px, y: py });
      const spot = { cx: gx, cy: gy, angle, radius: circle.peopleRadius };
      // This person's single-owner items ring them, as in a crowded
      // area. Shared items are deferred to the shared-items block.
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
        const itemStep =
          2 * Math.asin(minNodeDistance("memory", "memory") / 2 / 200);
        const itemSpread =
          items.length > 1 ? Math.max(0.5, (items.length - 1) * itemStep) : 0;
        const iAngle =
          spot.angle +
          (items.length > 1 ? (k / (items.length - 1) - 0.5) * itemSpread : 0);
        placed.set(item.id, {
          node: item,
          x: px + Math.cos(iAngle) * 200,
          y: py + Math.sin(iAngle) * 200,
        });
      });
    });
  };
  const pendingGroups = [...groups].sort(
    (a, b) => nodeNum(a.id) - nodeNum(b.id),
  );
  let madeProgress = true;
  while (pendingGroups.length > 0 && madeProgress) {
    madeProgress = false;
    for (let i = pendingGroups.length - 1; i >= 0; i--) {
      const group = pendingGroups[i];
      if (group.parentId && placed.has(group.parentId)) {
        placeGroup(group, true);
        pendingGroups.splice(i, 1);
        madeProgress = true;
      }
    }
  }
  for (const group of [...pendingGroups]) {
    placeGroup(group, false);
    pendingGroups.splice(pendingGroups.indexOf(group), 1);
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

  // Repulsion last: push any two nodes apart until no two overlap.
  // The ring/cluster placement above is the anchor — repulsion
  // keeps nodes near it, and only moves a node off its exact ring
  // radius when that is what it takes to stop an overlap. The
  // centre node never moves.
  const settled = repelNodes([...placed.values()]);
  const settledById = new Map(settled.map((p) => [p.node.id, p]));

  return nodes
    .map((n) => settledById.get(n.id))
    .filter((p): p is PlacedNode => p !== undefined);
}

/** Zoom limits for the graph view. */
export const MIN_ZOOM = 0.3;
export const MAX_ZOOM = 4.5;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}
