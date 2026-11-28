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
  /** ISO date (YYYY-MM-DD) for events; empty otherwise. */
  date: string;
}

export interface Edge {
  from: string;
  to: string;
  /** Relationship label, e.g. "has", "remember". */
  label: string;
}

export interface PersonQuickView {
  person: VaultNode;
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
  | { name: "capture"; personId?: string; kind?: CaptureKind };
