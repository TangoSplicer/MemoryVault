/**
 * Timeline of family events (0.9.0) — pure logic, no React Native
 * imports, so it is testable in Node.
 *
 * One chronological line built only from dates the user actually
 * saved:
 * - births and deaths, from a person's birth/death dates;
 * - events, on their date (or their happened date when the event
 *   itself has no date — never both, so an event never appears
 *   twice). A yearly event appears once, on its stored date, marked
 *   as repeating — it is not copied into every year;
 * - memories, on their happened date.
 *
 * What is NOT on the timeline, stated plainly in the UI:
 * - relationships, including marriages. A relationship has no date
 *   in the app (only a label and an optional note), so there is no
 *   marriage date to place and none is invented. The count is
 *   returned so the screen can say so.
 * - anything undated: a memory with no happened date, an event with
 *   no date at all. Undated items are excluded, never guessed into
 *   a year. Reminders (things to remember) are not family events
 *   and are left out entirely.
 *
 * An optional branch filter (an area or a family group) narrows the
 * line to that branch: births/deaths of its people (the group's
 * owner counts as one of its people), and events/memories belonging
 * to at least one of them. A "just for me" item belongs to nobody
 * in the branch, so it drops out under a branch filter.
 */

import type { Edge, VaultNode } from "./types";

export type TimelineKind = "birth" | "death" | "event" | "memory";

export interface TimelineEntry {
  /** Unique per entry, e.g. "birth:n3", "memory:n7". */
  id: string;
  /** ISO date (YYYY-MM-DD) the entry sits on. */
  date: string;
  kind: TimelineKind;
  title: string;
  /** Who it belongs to / who it is about, in plain words. */
  detail: string;
  /** The node it came from (the person, event or memory). */
  nodeId: string;
  /** People it is about or belongs to — the branch filter uses these. */
  personIds: string[];
  /** Yearly events only: the date repeats every year. */
  recursYearly: boolean;
}

export interface Timeline {
  entries: TimelineEntry[];
  /** How much was left out for having no date — the screen says this plainly. */
  undated: {
    memories: number;
    events: number;
    /** Relationships (marriages included) carry no date, so none can be placed. */
    relationships: number;
  };
}

function dated(value: string | undefined): value is string {
  if (value === undefined) return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

/** Same-day order: a birth before the day's events, a death after them. */
const KIND_ORDER: Record<TimelineKind, number> = {
  birth: 0,
  event: 1,
  memory: 2,
  death: 3,
};

export function buildTimeline(
  nodes: VaultNode[],
  edges: Edge[],
  relationshipsCount: number,
  options: { branchId?: string } = {},
): Timeline {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const centre = nodes.find((n) => n.kind === "centre");

  // Owners of an item: the centre node and/or people with an edge
  // into it, centre first — the same reading as the quick views.
  const ownersOf = (itemId: string): VaultNode[] => {
    const owners = edges
      .filter((e) => e.to === itemId)
      .map((e) => byId.get(e.from))
      .filter(
        (n): n is VaultNode =>
          n !== undefined && (n.kind === "centre" || n.kind === "person"),
      );
    return [...new Map(owners.map((o) => [o.id, o])).values()].sort((a, b) =>
      a.kind === "centre" ? -1 : b.kind === "centre" ? 1 : 0,
    );
  };
  const ownersLabel = (owners: VaultNode[]): string =>
    owners.length === 0
      ? "No owner recorded"
      : owners
          .map((o) => (centre && o.id === centre.id ? "Just for me" : o.title))
          .join(", ");

  // The branch filter's people: members by edge, plus the owner of
  // a family group (the group is theirs, so they are on its line).
  let branchPeople: Set<string> | null = null;
  if (options.branchId !== undefined && options.branchId !== "") {
    branchPeople = new Set<string>();
    for (const e of edges) {
      if (e.from !== options.branchId) continue;
      const person = byId.get(e.to);
      if (person && person.kind === "person") branchPeople.add(person.id);
    }
    const branch = byId.get(options.branchId);
    if (branch && branch.kind === "branch" && branch.parentId) {
      branchPeople.add(branch.parentId);
    }
  }
  const inBranch = (personIds: string[]): boolean =>
    branchPeople === null || personIds.some((id) => branchPeople.has(id));

  const entries: TimelineEntry[] = [];
  let undatedMemories = 0;
  let undatedEvents = 0;

  for (const node of nodes) {
    if (node.kind === "person") {
      if (dated(node.birthDate) && inBranch([node.id])) {
        entries.push({
          id: `birth:${node.id}`,
          date: node.birthDate,
          kind: "birth",
          title: `${node.title} born`,
          detail: node.title,
          nodeId: node.id,
          personIds: [node.id],
          recursYearly: false,
        });
      }
      if (dated(node.deathDate) && inBranch([node.id])) {
        entries.push({
          id: `death:${node.id}`,
          date: node.deathDate,
          kind: "death",
          title: `${node.title} died`,
          detail: node.title,
          nodeId: node.id,
          personIds: [node.id],
          recursYearly: false,
        });
      }
    } else if (node.kind === "event") {
      const date = dated(node.date)
        ? node.date
        : dated(node.happenedDate)
          ? node.happenedDate
          : null;
      if (date === null) {
        undatedEvents += 1;
        continue;
      }
      const owners = ownersOf(node.id);
      const personIds = owners
        .filter((o) => o.kind === "person")
        .map((o) => o.id);
      if (!inBranch(owners.map((o) => o.id))) continue;
      entries.push({
        id: `event:${node.id}`,
        date,
        kind: "event",
        title: node.title,
        detail: ownersLabel(owners),
        nodeId: node.id,
        personIds,
        recursYearly: node.recursYearly,
      });
    } else if (node.kind === "memory") {
      if (!dated(node.happenedDate)) {
        undatedMemories += 1;
        continue;
      }
      const owners = ownersOf(node.id);
      const personIds = owners
        .filter((o) => o.kind === "person")
        .map((o) => o.id);
      if (!inBranch(owners.map((o) => o.id))) continue;
      entries.push({
        id: `memory:${node.id}`,
        date: node.happenedDate,
        kind: "memory",
        title: node.title,
        detail: ownersLabel(owners),
        nodeId: node.id,
        personIds,
        recursYearly: false,
      });
    }
  }

  entries.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.title.localeCompare(b.title) ||
      a.id.localeCompare(b.id),
  );

  return {
    entries,
    undated: {
      memories: undatedMemories,
      events: undatedEvents,
      relationships: relationshipsCount,
    },
  };
}
