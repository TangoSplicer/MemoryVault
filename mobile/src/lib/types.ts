/**
 * Shared types for the mobile app.
 *
 * These mirror the Rust graph in `rust-core/src/graph.rs`: the same five
 * node kinds, the same person quick-view grouping. The mobile store in
 * `store.ts` is a TypeScript mirror of that graph; the Rust core is the
 * source of truth for the model, and the two must stay in step.
 */

export type NodeKind =
  | "centre"
  | "branch"
  | "person"
  | "memory"
  | "event"
  | "reminder";

/** What Capture is adding. A memory happened, an event is dated, a reminder is a thing to remember. */
export type CaptureKind = "memory" | "event" | "reminder";

export interface VaultNode {
  id: string;
  kind: NodeKind;
  /** Display title, e.g. a person's name or "Birthday". */
  title: string;
  /** Free-text detail. For a Reminder this is the thing to remember. */
  note: string;
  /** ISO date (YYYY-MM-DD) stored internally for events, and for reminders their due date; empty otherwise. The user types and sees DD/MM/YYYY — see lib/dates. */
  date: string;
  /**
   * Optional ISO date (YYYY-MM-DD) stored internally for when a memory, event or thing
   * to remember actually happened. Blank by default — the user only
   * fills it in when it matters, typing DD/MM/YYYY. Distinct from `date`, which for an
   * event is when it happens (or is due).
   */
  happenedDate: string;
  /**
   * Optional notification on `date`, off by default. Stored on the
   * node; the app surfaces due items when it is opened (see
   * `dueItems`). This is NOT a scheduled system notification yet —
   * there is no notification library wired up and no persistence, so
   * nothing can fire while the app is closed. Say so in the UI and
   * docs; do not present it as a system alarm.
   */
  notify: boolean;
}

export interface Edge {
  from: string;
  to: string;
  /** Relationship label, e.g. "has", "remember". */
  label: string;
}

/**
 * A relationship between two people — either end may be the centre
 * node. The label says how `from` relates to `to`, e.g. from a
 * person to the centre node with label "Wife" means that person is
 * the wife of the centre node. Labels are never inferred: the user
 * picks a suggestion or types their own, and nothing is ever
 * pre-filled.
 */
export interface Relationship {
  id: string;
  fromId: string;
  toId: string;
  label: string;
}

/** One end of a relationship, as seen from one person's quick view. */
export interface RelationshipView {
  relationship: Relationship;
  /** The person (or centre node) on the other end. */
  other: VaultNode;
  /**
   * True when this person is the `from` end — the phrase reads
   * "Wife of …". False when they are the `to` end — the phrase reads
   * "… is the daughter of …".
   */
  fromMe: boolean;
}

export interface PersonQuickView {
  person: VaultNode;
  memories: VaultNode[];
  events: VaultNode[];
  reminders: VaultNode[];
}

/**
 * The centre node's own quick view: memories, events and things to
 * remember attached directly to the centre node, with no person
 * attached — "just for me". Grouped and sorted exactly like a
 * person's quick view: reminders first, then events date-sorted,
 * then memories newest first.
 */
export interface CentreQuickView {
  centre: VaultNode;
  memories: VaultNode[];
  events: VaultNode[];
  reminders: VaultNode[];
}

export interface PersonSummary {
  id: string;
  name: string;
  /** e.g. "2 things to remember · next: Birthday" */
  quickLine: string;
}

export type Screen =
  | { name: "home" }
  | { name: "graph" }
  | { name: "person"; personId: string }
  | { name: "capture"; personId?: string; kind?: CaptureKind; forCentre?: boolean };
