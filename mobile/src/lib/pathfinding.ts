/**
 * Pathfinding between two people (0.9.0) — pure logic, no React
 * Native imports, so it is testable in Node.
 *
 * "How is X connected to Y?" The answer is the shortest chain of
 * saved relationships between them, found with breadth-first search.
 *
 * Direction handling, stated plainly: a relationship is stored
 * directed (the label says how the `from` person relates to the
 * `to` person), but for finding a path each relationship can be
 * walked either way — being someone's mother connects you to them
 * just as much as being their daughter does. The result keeps the
 * true direction of every step: each step says which way it was
 * walked and reads in plain words from the stored label, so a step
 * walked backwards still says who is whose mother, never the
 * reverse. Nothing is inferred beyond the relationships the user
 * saved: no relationship, no step.
 */

import type { Relationship, VaultNode } from "./types";

export interface PathStep {
  relationshipId: string;
  /** The person the walk leaves from (the previous person in the chain). */
  fromId: string;
  /** The person the walk arrives at (the next person in the chain). */
  toId: string;
  /** The saved label, exactly as stored. */
  label: string;
  /**
   * "forward" when the walk goes the way the relationship is stored
   * (fromId is the relationship's from end); "reverse" when it goes
   * against the stored direction.
   */
  direction: "forward" | "reverse";
  /** Plain words, always true to the stored label, e.g. "Ann is the mother of Ben". */
  text: string;
}

export interface RelationshipPath {
  /** Person ids from the start to the end, inclusive, in walk order. */
  nodeIds: string[];
  steps: PathStep[];
}

/**
 * The shortest relationship chain between two people (either may be
 * the centre node), or null when no chain of saved relationships
 * connects them. The same person at both ends is a path of length
 * zero. Unknown ids give null. When several shortest chains exist,
 * the one found first wins, walking relationships in the order
 * they were saved — deterministic for the same vault.
 */
export function findRelationshipPath(
  nodes: VaultNode[],
  relationships: Relationship[],
  fromId: string,
  toId: string,
): RelationshipPath | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  if (!byId.has(fromId) || !byId.has(toId)) return null;
  if (fromId === toId) return { nodeIds: [fromId], steps: [] };

  // Undirected adjacency for the walk; each entry keeps the stored
  // relationship so the step can report its true direction.
  const adjacency = new Map<string, { otherId: string; rel: Relationship }[]>();
  const link = (a: string, b: string, rel: Relationship) => {
    const list = adjacency.get(a) ?? [];
    list.push({ otherId: b, rel });
    adjacency.set(a, list);
  };
  for (const rel of relationships) {
    if (!byId.has(rel.fromId) || !byId.has(rel.toId)) continue;
    if (rel.fromId === rel.toId) continue;
    link(rel.fromId, rel.toId, rel);
    link(rel.toId, rel.fromId, rel);
  }

  // Breadth-first search: the first time the target is reached is
  // via a shortest chain.
  const cameFrom = new Map<
    string,
    { previousId: string; rel: Relationship }
  >();
  const seen = new Set<string>([fromId]);
  let frontier = [fromId];
  while (frontier.length > 0 && !seen.has(toId)) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const { otherId, rel } of adjacency.get(id) ?? []) {
        if (seen.has(otherId)) continue;
        seen.add(otherId);
        cameFrom.set(otherId, { previousId: id, rel });
        next.push(otherId);
      }
    }
    frontier = next;
  }
  if (!seen.has(toId)) return null;

  const nodeIds: string[] = [toId];
  const steps: PathStep[] = [];
  let current = toId;
  while (current !== fromId) {
    const step = cameFrom.get(current);
    if (!step) return null; // cannot happen: seen means reachable
    const { previousId, rel } = step;
    const forward = rel.fromId === previousId;
    const fromTitle = byId.get(rel.fromId)?.title ?? "Someone";
    const toTitle = byId.get(rel.toId)?.title ?? "someone";
    const labelLower =
      rel.label.charAt(0).toLowerCase() + rel.label.slice(1);
    steps.unshift({
      relationshipId: rel.id,
      fromId: previousId,
      toId: current,
      label: rel.label,
      direction: forward ? "forward" : "reverse",
      text: `${fromTitle} is the ${labelLower} of ${toTitle}`,
    });
    nodeIds.unshift(previousId);
    current = previousId;
  }
  return { nodeIds, steps };
}

/** The plain-words answer when there is no chain — never a guess. */
export function noPathMessage(fromTitle: string, toTitle: string): string {
  return `No chain of saved relationships connects ${fromTitle} and ${toTitle}. Add a relationship between them — or between people who link them — and the path will appear here.`;
}
