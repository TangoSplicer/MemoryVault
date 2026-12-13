/**
 * Curved graph edges (0.7.0) — pure geometry, no React Native
 * imports, so every rule here is Node-testable.
 *
 * Each edge is one quadratic Bezier: M from Q control to. The
 * screen draws the paths with react-native-svg (one Svg surface for
 * all edges, inside the existing pan/zoom transform); this module
 * only decides where the curves go. Deterministic: the same placed
 * nodes and edges always produce the same paths, in input order.
 *
 * Rules:
 * - Bow: the control point sits off the chord's midpoint, on the
 *   side AWAY from the canvas centre, so a curve arcs out around a
 *   cluster instead of cutting straight through its middle. (When
 *   the chord midpoint is effectively at the centre — an edge
 *   straight across — the side is picked by canonical id order, so
 *   it is still deterministic.) Relationship edges bow more than
 *   structural ones: they are the lines that cross the canvas.
 * - Same pair, several edges (two labels between the same people,
 *   opposite directions, or a structural edge plus a relationship):
 *   each gets its own slot, centred on the base bow and spaced
 *   PAIR_OFFSET apart along the canonical normal, so every line —
 *   and every arrowhead — stays separately visible.
 * - Bundling: long edges (>= BUNDLE_MIN_LENGTH) of the same kind
 *   that share an endpoint and leave it within BUNDLE_MAX_ANGLE of
 *   each other have their control points pulled BUNDLE_PULL of the
 *   way toward a common bundle point (shared endpoint + average
 *   direction x half the average length), capped at
 *   BUNDLE_MAX_SHIFT. Parallel lines then travel together for a
 *   stretch and fan out at the ends, instead of a spray of near-
 *   identical curves. Same-pair edges are exempt — their offset
 *   separation matters more. Short edges are exempt — bundling a
 *   short spoke only drags it across its neighbours.
 * - Direction: relationship edges carry an arrowhead on the curve,
 *   just outside the target node's disc, pointing along the curve
 *   tangent toward the target (the "of" person: "Wife of X" arrows
 *   to X), readable with no label. Structural edges get no
 *   arrowhead — centre-out hierarchy is already read from the
 *   layout, and a subtler curve keeps them in the background.
 * - Label anchor: the true Bezier midpoint B(0.5), not the chord
 *   midpoint, so a pill sits on its curve.
 */

export interface CurvePoint {
  x: number;
  y: number;
}

export type CurveKind = "structural" | "relationship";

export interface CurveInput {
  fromId: string;
  toId: string;
  from: CurvePoint;
  to: CurvePoint;
  kind: CurveKind;
  label?: string;
  /** Radius of the target node disc, so the arrowhead stops outside it. */
  targetRadius?: number;
}

export interface Arrowhead {
  tip: CurvePoint;
  left: CurvePoint;
  right: CurvePoint;
  /** Tangent angle at the tip, radians. */
  angle: number;
  /** "x,y x,y x,y" for an SVG Polygon. */
  points: string;
}

export interface CurvedEdge {
  fromId: string;
  toId: string;
  kind: CurveKind;
  label?: string;
  from: CurvePoint;
  to: CurvePoint;
  control: CurvePoint;
  /** True Bezier midpoint B(0.5) — the label-pill anchor. */
  midpoint: CurvePoint;
  /** Signed bow along the canonical normal, before bundling. */
  bow: number;
  /** True when bundling moved this edge's control point. */
  bundled: boolean;
  /** SVG path data: M from Q control to. */
  path: string;
  /** Relationship edges only. */
  arrow?: Arrowhead;
}

/** Bow as a fraction of chord length, clamped per kind. */
export const STRUCTURAL_BOW = { fraction: 0.08, min: 6, max: 42 } as const;
export const RELATIONSHIP_BOW = { fraction: 0.16, min: 14, max: 90 } as const;
/** Spacing between same-pair edges, along the canonical normal. */
export const PAIR_OFFSET = 30;
/** Bundling only for long edges leaving a shared endpoint close together. */
export const BUNDLE_MIN_LENGTH = 180;
export const BUNDLE_MAX_ANGLE = 0.3; // radians, ~17 degrees
export const BUNDLE_PULL = 0.35;
export const BUNDLE_MAX_SHIFT = 60;
export const ARROW_LENGTH = 17;
export const ARROW_HALF_WIDTH = 8;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Point on a quadratic Bezier at t (0..1). */
export function quadraticPoint(
  from: CurvePoint,
  control: CurvePoint,
  to: CurvePoint,
  t: number,
): CurvePoint {
  const u = 1 - t;
  return {
    x: u * u * from.x + 2 * u * t * control.x + t * t * to.x,
    y: u * u * from.y + 2 * u * t * control.y + t * t * to.y,
  };
}

/** Tangent direction (not normalised) of a quadratic Bezier at t. */
export function quadraticTangent(
  from: CurvePoint,
  control: CurvePoint,
  to: CurvePoint,
  t: number,
): CurvePoint {
  return {
    x: 2 * (1 - t) * (control.x - from.x) + 2 * t * (to.x - control.x),
    y: 2 * (1 - t) * (control.y - from.y) + 2 * t * (to.y - control.y),
  };
}

interface Working {
  input: CurveInput;
  index: number;
  length: number;
  /** Canonical normal: perpendicular to the chord, oriented by id order. */
  normal: CurvePoint;
  bow: number;
  control: CurvePoint;
  bundled: boolean;
  pairCount: number;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

/**
 * Turn placed edges into curved edges. `origin` is the canvas
 * centre the bow arcs away from (layout coords: {0,0}; the screen
 * passes its canvas centre because it draws in canvas coords).
 */
export function curvedEdges(
  inputs: CurveInput[],
  origin: CurvePoint = { x: 0, y: 0 },
): CurvedEdge[] {
  // Same-pair slots, assigned in input order within each pair.
  const pairCounts = new Map<string, number>();
  for (const input of inputs) {
    const key = pairKey(input.fromId, input.toId);
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }
  const pairSeen = new Map<string, number>();

  const working: Working[] = inputs.map((input, index) => {
    const { from, to } = input;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    const key = pairKey(input.fromId, input.toId);
    const pairCount = pairCounts.get(key) ?? 1;
    const slot = pairSeen.get(key) ?? 0;
    pairSeen.set(key, slot + 1);
    const slotOffset = (slot - (pairCount - 1) / 2) * PAIR_OFFSET;

    if (length < 1) {
      // Degenerate (same point / self-loop — the store refuses
      // these, but never crash the canvas): a small loop out and
      // back, offset by slot so repeats stay apart.
      const control = {
        x: from.x + 64 + slotOffset,
        y: from.y - 64,
      };
      return {
        input,
        index,
        length,
        normal: { x: 0, y: -1 },
        bow: slotOffset,
        control,
        bundled: false,
        pairCount,
      };
    }

    // Canonical chord direction: from the lexicographically smaller
    // id to the larger, so opposite-direction edges share one
    // normal and their slots space evenly instead of mirroring.
    const flip = input.fromId > input.toId;
    const cdx = flip ? -dx : dx;
    const cdy = flip ? -dy : dy;
    const normal = { x: -cdy / length, y: cdx / length };

    const spec =
      input.kind === "relationship" ? RELATIONSHIP_BOW : STRUCTURAL_BOW;
    const magnitude = clamp(length * spec.fraction, spec.min, spec.max);
    const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    // Bow away from the canvas centre; a chord through the centre
    // (dot ~ 0) takes the canonical side.
    const away = normal.x * (mid.x - origin.x) + normal.y * (mid.y - origin.y);
    const sign = away < -1 ? -1 : 1;
    const bow = sign * magnitude + slotOffset;
    const control = {
      x: mid.x + normal.x * bow,
      y: mid.y + normal.y * bow,
    };
    return { input, index, length, normal, bow, control, bundled: false, pairCount };
  });

  applyBundling(working);

  return working.map((w) => {
    const { from, to } = w.input;
    const midpoint = quadraticPoint(from, w.control, to, 0.5);
    const edge: CurvedEdge = {
      fromId: w.input.fromId,
      toId: w.input.toId,
      kind: w.input.kind,
      label: w.input.label,
      from,
      to,
      control: w.control,
      midpoint,
      bow: w.bow,
      bundled: w.bundled,
      path:
        `M ${round2(from.x)} ${round2(from.y)} ` +
        `Q ${round2(w.control.x)} ${round2(w.control.y)} ` +
        `${round2(to.x)} ${round2(to.y)}`,
    };
    if (w.input.kind === "relationship" && w.length >= 1) {
      edge.arrow = arrowhead(w);
    }
    return edge;
  });
}

/**
 * Pull parallel long edges toward a shared bundle point. For each
 * endpoint, same-kind edges leaving it within BUNDLE_MAX_ANGLE are
 * clustered greedily in angle order; a cluster of 2+ shares a
 * bundle point. An edge bundled at both ends averages the two
 * pulls. All iteration is over sorted keys/angles — deterministic.
 */
function applyBundling(working: Working[]): void {
  const eligible = working.filter(
    (w) => w.length >= BUNDLE_MIN_LENGTH && w.pairCount === 1,
  );
  if (eligible.length < 2) return;

  // endpointId -> entries leaving that endpoint
  const byEndpoint = new Map<
    string,
    { w: Working; angle: number; dir: CurvePoint; at: CurvePoint }[]
  >();
  for (const w of eligible) {
    for (const end of ["from", "to"] as const) {
      const at = end === "from" ? w.input.from : w.input.to;
      const other = end === "from" ? w.input.to : w.input.from;
      const id = end === "from" ? w.input.fromId : w.input.toId;
      const dir = {
        x: (other.x - at.x) / w.length,
        y: (other.y - at.y) / w.length,
      };
      const list = byEndpoint.get(id) ?? [];
      list.push({ w, angle: Math.atan2(dir.y, dir.x), dir, at });
      byEndpoint.set(id, list);
    }
  }

  const pulls = new Map<number, CurvePoint[]>();
  for (const id of [...byEndpoint.keys()].sort()) {
    const entries = byEndpoint.get(id)!;
    // Cluster per kind: structural spokes bundle with structural,
    // relationships with relationships, never across.
    for (const kind of ["structural", "relationship"] as const) {
      const sorted = entries
        .filter((e) => e.w.input.kind === kind)
        .sort((a, b) => a.angle - b.angle || a.w.index - b.w.index);
      let cluster: typeof sorted = [];
      const flush = () => {
        if (cluster.length >= 2) {
          const avgDir = cluster.reduce(
            (acc, e) => ({ x: acc.x + e.dir.x, y: acc.y + e.dir.y }),
            { x: 0, y: 0 },
          );
          const norm = Math.hypot(avgDir.x, avgDir.y) || 1;
          const avgLen =
            cluster.reduce((acc, e) => acc + e.w.length, 0) / cluster.length;
          const at = cluster[0].at;
          const bundlePoint = {
            x: at.x + (avgDir.x / norm) * avgLen * 0.5,
            y: at.y + (avgDir.y / norm) * avgLen * 0.5,
          };
          for (const e of cluster) {
            const list = pulls.get(e.w.index) ?? [];
            list.push(bundlePoint);
            pulls.set(e.w.index, list);
          }
        }
        cluster = [];
      };
      for (const entry of sorted) {
        if (
          cluster.length > 0 &&
          entry.angle - cluster[0].angle > BUNDLE_MAX_ANGLE
        ) {
          flush();
        }
        cluster.push(entry);
      }
      flush();
    }
  }

  for (const w of eligible) {
    const targets = pulls.get(w.index);
    if (!targets || targets.length === 0) continue;
    const target = {
      x: targets.reduce((acc, p) => acc + p.x, 0) / targets.length,
      y: targets.reduce((acc, p) => acc + p.y, 0) / targets.length,
    };
    let shiftX = (target.x - w.control.x) * BUNDLE_PULL;
    let shiftY = (target.y - w.control.y) * BUNDLE_PULL;
    const shift = Math.hypot(shiftX, shiftY);
    if (shift < 0.5) continue;
    if (shift > BUNDLE_MAX_SHIFT) {
      shiftX *= BUNDLE_MAX_SHIFT / shift;
      shiftY *= BUNDLE_MAX_SHIFT / shift;
    }
    w.control = { x: w.control.x + shiftX, y: w.control.y + shiftY };
    w.bundled = true;
  }
}

/** Arrowhead on the curve, just outside the target disc. */
function arrowhead(w: Working): Arrowhead {
  const { from, to } = w.input;
  const radius = w.input.targetRadius ?? 38;
  // Stop the tip just outside the target disc; clamp so a short
  // edge still gets its arrow past halfway, where direction reads.
  const t = clamp(1 - (radius + 8) / w.length, 0.55, 0.95);
  const tip = quadraticPoint(from, w.control, to, t);
  const tangent = quadraticTangent(from, w.control, to, t);
  const norm = Math.hypot(tangent.x, tangent.y) || 1;
  const ux = tangent.x / norm;
  const uy = tangent.y / norm;
  const base = {
    x: tip.x - ux * ARROW_LENGTH,
    y: tip.y - uy * ARROW_LENGTH,
  };
  const left = {
    x: base.x - uy * ARROW_HALF_WIDTH,
    y: base.y + ux * ARROW_HALF_WIDTH,
  };
  const right = {
    x: base.x + uy * ARROW_HALF_WIDTH,
    y: base.y - ux * ARROW_HALF_WIDTH,
  };
  return {
    tip,
    left,
    right,
    angle: Math.atan2(uy, ux),
    points: [tip, left, right]
      .map((p) => `${round2(p.x)},${round2(p.y)}`)
      .join(" "),
  };
}
