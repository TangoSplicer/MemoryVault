/**
 * Shared types for the mobile app.
 *
 * These mirror the Rust graph in `rust-core/src/graph.rs`: the same six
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
   * node. Since 0.8.0 it does two things: the item shows in "Due
   * today" when the app is opened (see `dueItems`), and — when the
   * phone has allowed notifications — a system notification is
   * scheduled for 9:00am on the date, so it pops up even while the
   * app is closed (see lib/notifications.ts). When permission is
   * denied there is no pop-up and the app says so plainly; "Due
   * today" is the fallback, never a pretend notification.
   */
  notify: boolean;
  /**
   * Pinned to the top of its owner's quick view. Memories only.
   * Rule: at most one pinned memory per person — pinning another
   * memory for that person unpins the first (see `pinMemory` in
   * the store). A shared memory pinned for one owner is pinned for
   * all of them, because it is one node, not a copy.
   */
  pinned: boolean;
  /**
   * Plain-text tags on a memory, e.g. "holiday", "firsts". Memories
   * only. Typed by the user, never pre-filled; search picks them up.
   */
  tags: string[];
  /**
   * An event that repeats every year on the same day/month, e.g. a
   * birthday. One node with a rule, not a copy per year. Events only.
   * With the notification on, it shows in "Due today" every year on
   * that day, and a yearly system notification is scheduled for
   * 9:00am on that day/month (see lib/notifications.ts).
   */
  recursYearly: boolean;
  /**
   * True when this memory was saved through Quick capture and has
   * not been tidied up yet. Memories only. Editing it clears the
   * flag — once it has been tidied, it is just a memory.
   */
  quickCapture: boolean;
  /**
   * On the family tree. People only (the centre node is always on
   * the tree — it is you, the root). Off by default for everyone
   * else: a person can be connected by relationships and memories
   * without being on the tree, and can join the tree later — from
   * the family builder, from a prompt when a relationship brings
   * them onto it, or from the toggle in their quick view. Removing
   * someone from the tree never deletes them or anything of theirs;
   * it only takes them off the tree (and out of the pedigree view).
   * A vault saved before this field existed loads with it off.
   */
  onTree: boolean;
  /**
   * Tertiary families (0.4.0): for a branch, the person who owns
   * the group — e.g. "Joshua's Family" is a branch whose parentId
   * is Joshua. A branch with no parentId is a top-level area under
   * the centre node. Only branches carry this; people keep their
   * group membership as edges (branch → person), exactly like areas.
   */
  parentId?: string;
  /**
   * Photo (0.8.0): a downscaled JPEG data URI
   * (`data:image/jpeg;base64,…`) stored inside the snapshot — see
   * lib/photos.ts for why, and for the size cap. People, the centre
   * node and memories only; absent when no photo was added. A vault
   * saved before 0.8.0 loads with no photos.
   */
  photo?: string;
  /** Birth date of a person, ISO (YYYY-MM-DD), "" when not set. */
  birthDate?: string;
  /** Death date of a person, ISO (YYYY-MM-DD), "" when not set. */
  deathDate?: string;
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
  /** Free-text note on the relationship, "" when none (0.4.0). */
  note?: string;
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

/**
 * Durable storage for the vault — a tiny key/value interface so the
 * store never depends on one native library. The app wires it to
 * AsyncStorage (see lib/async-storage.ts); tests pass an in-memory
 * adapter. Nothing here touches the network or any cloud.
 */
export interface VaultStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/**
 * A saved graph view (0.9.0): a named graph state — filters,
 * layout, zoom, pan and label mode — the user saved to reopen in
 * one tap. Saved views live inside the vault snapshot (below), so
 * they are per-vault by construction. Rules are in
 * lib/saved-views.ts. Nothing is pre-filled: the list starts empty.
 */
export interface SavedView {
  id: string;
  /** The name the user gave it, e.g. "Work". Unique in the vault. */
  name: string;
  filters: {
    areas: string[];
    groups: string[];
    persons: string[];
    kinds: NodeKind[];
    justForMe: boolean;
  };
  layout: "radial" | "hierarchy" | "cluster";
  /** Graph zoom when saved (0.3×–4.5×). */
  scale: number;
  /** Graph pan when saved. */
  translate: { x: number; y: number };
  labelsFull: boolean;
}

/**
 * The whole vault as plain JSON, versioned so a future format can be
 * recognised and refused instead of misread. Since 0.8.0 each vault
 * has its own snapshot under its own storage key (lib/vaults.ts) —
 * fully separate centre, people and items. Anything per-vault
 * belongs inside this snapshot, so it is separate per vault by
 * construction — saved views (0.9.0) live here for that reason.
 */
export interface VaultSnapshot {
  version: 1;
  nodes: VaultNode[];
  edges: Edge[];
  relationships: Relationship[];
  /** Next node id number (nodes are n1, n2, …). */
  nextId: number;
  /** Next relationship id number (relationships are r1, r2, …). */
  nextRelId: number;
  /** Saved graph views (0.9.0). Absent in a vault saved before 0.9.0 — loads as an empty list. */
  savedViews?: SavedView[];
  /** Next saved-view id number (views are v1, v2, …). Absent before 0.9.0. */
  nextViewId?: number;
}

/** One export in the export history: when it happened and what was in the vault — counts only, never the contents themselves. */
export interface ExportRecord {
  id: string;
  /** ISO date-time of the export, e.g. 2026-12-06T22:30:00.000Z. */
  exportedAt: string;
  /** File name of the ZIP as saved, e.g. memoryvault-backup-20261206-2230.zip. */
  fileName: string;
  people: number;
  memories: number;
  events: number;
  reminders: number;
  relationships: number;
  /** Which vault was exported (0.8.0 multi-vault). Absent on records from before 0.8.0. */
  vaultName?: string;
}

/** App settings kept apart from the vault data itself. */
export interface VaultSettings {
  /** Fingerprint / face unlock to open the vault. Off by default — see lib/gate.ts. */
  biometricGate: boolean;
}

export type Screen =
  | { name: "home" }
  | { name: "graph" }
  | { name: "people" }
  | { name: "settings" }
  | { name: "person"; personId: string }
  | { name: "capture"; personId?: string; kind?: CaptureKind; forCentre?: boolean }
  /** Search across titles, notes and tags. `query` pre-fills the search, e.g. from a tag chip. */
  | { name: "search"; query?: string }
  /** Edit an existing memory, event or reminder. `ownerId` is whose quick view it was opened from, so a shared item can be removed for that person only. */
  | { name: "edit"; nodeId: string; ownerId?: string }
  /** Add family around a focal person — the family-tree builder. */
  | { name: "family"; focalId?: string }
  /** Pedigree view of the family tree, generations top-down. */
  | { name: "tree"; focalId?: string };
