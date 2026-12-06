/**
 * The vault store — an in-memory TypeScript mirror of the Rust `Graph`
 * in `rust-core/src/graph.rs`.
 *
 * The vault starts EMPTY. Nothing is pre-seeded: no centre node, no
 * branches, no people. The user sets up the centre node and adds people
 * himself, in the app. Any code that adds a person here at module scope
 * would be a bug — see the smoke test that checks for it.
 *
 * Writes are synchronous in memory, and every mutation also
 * schedules a durable save through the attached storage (see
 * `attachStorage`, `saveNow`, `loadFromStorage`). A write either
 * completes and returns an id, or throws — so a screen can only
 * report "Saved" after the write has actually succeeded. It must
 * never show a false "saved" message. Capture waits for the durable
 * save before it says "Saved."; other screens rely on the autosave
 * below, which is debounced so one tap does not write the file twice.
 *
 * Corrupt saved data: if the saved vault cannot be read, loading
 * reports "corrupt" and the store stays empty in memory — the saved
 * value is left exactly as it is, and no save is allowed to overwrite
 * it until the user deliberately chooses "Start fresh". A bad file
 * must never silently wipe a vault.
 */

import type {
  CentreQuickView,
  Edge,
  NodeKind,
  PersonQuickView,
  Relationship,
  RelationshipView,
  VaultNode,
  VaultSnapshot,
  VaultStorage,
} from "./types";
import {
  loadVaultSnapshot,
  saveVaultSnapshot,
  validateSnapshot,
  VAULT_KEY,
} from "./persistence.ts";

/**
 * Relationship labels offered as suggestions — suggestions only,
 * never pre-added and never inferred. The user picks one or types
 * their own. The list is deliberately ordinary family and social
 * words; anything else goes in the custom input.
 */
export const RELATIONSHIP_SUGGESTIONS = [
  "Wife",
  "Husband",
  "Daughter",
  "Son",
  "Mother",
  "Father",
  "Brother",
  "Sister",
  "Partner",
  "Friend",
  "Colleague",
] as const;

export interface ItemOptions {
  /** Optional date the item is due / happens, ISO YYYY-MM-DD internally (the user types DD/MM/YYYY). */
  date?: string;
  /** Optional date it actually happened, ISO YYYY-MM-DD internally. */
  happenedDate?: string;
  /** Optional notification on `date`, off by default. */
  notify?: boolean;
}

function validDate(value: string): boolean {
  return value === "" || /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function checkDates(date = "", happenedDate = ""): void {
  // Dates arrive here as ISO YYYY-MM-DD (Capture converts the
  // DD/MM/YYYY the user typed). The messages still speak the format
  // the user sees, so a bad date tells him what to type.
  if (!validDate(date)) {
    throw new Error("Use a date like 28/11/2026, or leave it blank.");
  }
  if (!validDate(happenedDate)) {
    throw new Error("Use a happened date like 28/11/2026, or leave it blank.");
  }
}

function numericId(id: string): number {
  return Number(id.replace(/^n/, "")) || 0;
}

/** What loading the saved vault found. "corrupt" means the saved value could not be read — it is left untouched and saving is blocked. */
export interface LoadStatus {
  status: "empty" | "loaded" | "corrupt";
  error?: string;
}

export class VaultStore {
  private nodes = new Map<string, VaultNode>();
  private edges: Edge[] = [];
  private nextId = 0;
  /**
   * Relationships between people, kept apart from the structural
   * edges above. Structural edges drive the graph layout and the
   * filter ancestors (centre → area → person → item); a relationship
   * is a second kind of connection — it must never move a person on
   * the graph or pull extra nodes into a filtered view. The graph
   * reads these through `relationships()` and draws them only when
   * both ends are shown.
   */
  private relationshipList: Relationship[] = [];
  private nextRelId = 0;

  /**
   * Durable storage, attached once by the app (AsyncStorage). Until
   * it is attached the store is memory-only and `saveNow` is a
   * no-op — so screens keep working in contexts with no storage.
   */
  private storage: VaultStorage | null = null;
  /** While true, no save may overwrite the stored vault (see `loadFromStorage` — a corrupt saved vault). */
  private saveBlocked = false;
  /** The last autosave failure, in plain words, or "" when saving is fine. Screens can show it. */
  lastSaveError = "";
  /** Called after every mutation, so the app can schedule a save. */
  onChange: (() => void) | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveChain: Promise<void> = Promise.resolve();
  private restoring = false;

  /** Tell the store something changed — schedules a debounced durable save, and notifies `onChange`. */
  private changed(): void {
    if (this.restoring) return;
    if (this.onChange) this.onChange();
    if (!this.storage || this.saveBlocked) return;
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveChain = this.saveChain
        .then(() => this.writeVault())
        .catch((e: unknown) => {
          this.lastSaveError =
            e instanceof Error ? e.message : "Could not save the vault.";
        });
    }, 250);
  }

  /** Attach durable storage and load whatever it holds. Call once, at launch, before any screen writes. */
  async attachStorage(storage: VaultStorage): Promise<LoadStatus> {
    this.storage = storage;
    return this.loadFromStorage();
  }

  /** Read the saved vault back into this store. Returns what was found — see `LoadStatus`. */
  async loadFromStorage(): Promise<LoadStatus> {
    if (!this.storage) return { status: "empty" };
    const snapshot = await loadVaultSnapshot(this.storage);
    if (snapshot === null) return { status: "empty" };
    if (snapshot instanceof Error) {
      // Corrupt: leave the saved value exactly as it is and block
      // every later save, so a bad file can never silently wipe the
      // vault. The user chooses "Start fresh" to clear it.
      this.saveBlocked = true;
      this.lastSaveError = snapshot.message;
      return { status: "corrupt", error: snapshot.message };
    }
    this.restoreSnapshot(snapshot);
    return { status: "loaded" };
  }

  /** Write the vault to storage now. Throws when saving is blocked (corrupt saved vault) or the write itself fails. */
  async saveNow(): Promise<void> {
    if (!this.storage) return;
    if (this.saveBlocked) {
      throw new Error(
        "Your saved vault could not be read, so nothing new is being saved yet — it has not been deleted.",
      );
    }
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.writeVault();
  }

  private async writeVault(): Promise<void> {
    if (!this.storage) return;
    try {
      await saveVaultSnapshot(this.storage, this.toSnapshot());
      this.lastSaveError = "";
    } catch (e) {
      this.lastSaveError =
        e instanceof Error ? e.message : "Could not save the vault.";
      throw e;
    }
  }

  /**
   * Deliberately clear a corrupt saved vault and unblock saving.
   * Only ever called from the user's own "Start fresh" choice after
   * a corrupt load — never automatically. What is in memory stays
   * in memory; the next save writes that.
   */
  async discardCorruptSavedVault(): Promise<void> {
    if (!this.storage) return;
    await this.storage.removeItem(VAULT_KEY);
    this.saveBlocked = false;
    this.lastSaveError = "";
  }

  /** Whether saving is currently blocked because the saved vault could not be read. */
  get isSaveBlocked(): boolean {
    return this.saveBlocked;
  }

  /** The whole vault as a plain versioned snapshot — what persistence and the protected export both write. */
  toSnapshot(): VaultSnapshot {
    return {
      version: 1,
      nodes: this.allNodes(),
      edges: this.allEdges(),
      relationships: this.relationships(),
      nextId: this.nextId,
      nextRelId: this.nextRelId,
    };
  }

  /**
   * Replace this store's contents with a validated snapshot. Throws
   * on a bad snapshot and leaves the store untouched in that case.
   * Does not trigger a save — loading must never write back over
   * what was just read.
   */
  restoreSnapshot(snapshot: VaultSnapshot): void {
    validateSnapshot(snapshot);
    this.restoring = true;
    try {
      this.nodes = new Map(snapshot.nodes.map((n) => [n.id, { ...n }]));
      this.edges = snapshot.edges.map((e) => ({ ...e }));
      this.relationshipList = snapshot.relationships.map((r) => ({ ...r }));
      this.nextId = snapshot.nextId;
      this.nextRelId = snapshot.nextRelId;
    } finally {
      this.restoring = false;
    }
  }

  get nodeCount(): number {
    return this.nodes.size;
  }

  /** Add any node. Returns its id (`n1`, `n2`, …). */
  addNode(
    kind: NodeKind,
    title: string,
    note = "",
    date = "",
    options: ItemOptions = {},
  ): string {
    const cleanTitle = title.trim();
    if (cleanTitle === "") {
      throw new Error("A title is needed before anything can be saved.");
    }
    checkDates(date, options.happenedDate ?? "");
    this.nextId += 1;
    const id = `n${this.nextId}`;
    this.nodes.set(id, {
      id,
      kind,
      title: cleanTitle,
      note,
      date,
      happenedDate: options.happenedDate ?? "",
      notify: options.notify ?? false,
    });
    this.changed();
    return id;
  }

  /** Link two nodes. Both must exist; otherwise the edge is dropped. */
  addEdge(from: string, to: string, label: string): boolean {
    if (this.nodes.has(from) && this.nodes.has(to)) {
      this.edges.push({ from, to, label });
      this.changed();
      return true;
    }
    return false;
  }

  node(id: string): VaultNode | undefined {
    return this.nodes.get(id);
  }

  /** The centre node — you — or undefined until the user sets it up. */
  centre(): VaultNode | undefined {
    for (const node of this.nodes.values()) {
      if (node.kind === "centre") return node;
    }
    return undefined;
  }

  /** Set yourself up as the centre node. Only one centre node is allowed. */
  addCentre(name: string): string {
    if (this.centre()) {
      throw new Error("The centre node is already set up.");
    }
    return this.addNode("centre", name);
  }

  /**
   * Add a secondary node — an area of life, e.g. Work or Home — under
   * the centre node. Areas are never pre-filled; the user adds them
   * himself, choosing from suggestions or typing his own. The centre
   * node must exist first.
   */
  addBranch(name: string): string {
    const centre = this.centre();
    if (!centre) {
      throw new Error("Set up your centre node first.");
    }
    const id = this.addNode("branch", name);
    this.addEdge(centre.id, id, "has");
    return id;
  }

  /** Every area (branch) in the vault, in the order added. */
  branches(): VaultNode[] {
    return [...this.nodes.values()]
      .filter((n) => n.kind === "branch")
      .sort((a, b) => numericId(a.id) - numericId(b.id));
  }

  /**
   * Add a person to the vault, under zero, one or several areas.
   * A person can belong to more than one secondary node — e.g. under
   * both Home and Work — so areas are a list, not a single id. The
   * old single-area call still works: a plain string is treated as a
   * one-area list, so existing single-area data is not lost.
   * No person is ever added automatically.
   */
  addPerson(name: string, areaIds: string[] | string = []): string {
    const ids = Array.isArray(areaIds) ? areaIds : areaIds === "" ? [] : [areaIds];
    // Validate every area first, so a bad area never leaves an orphan.
    // De-duplicate, keeping the order the user picked them in.
    const uniqueIds = [...new Set(ids)];
    for (const areaId of uniqueIds) {
      const area = this.nodes.get(areaId);
      if (!area || area.kind !== "branch") {
        throw new Error("That area is not in the vault.");
      }
    }
    const id = this.addNode("person", name);
    for (const areaId of uniqueIds) {
      this.addEdge(areaId, id, "has");
    }
    return id;
  }

  /** Add a person under a specific area. The area must exist. */
  addPersonUnder(areaId: string, name: string): string {
    return this.addPerson(name, [areaId]);
  }

  /** Add an existing person to another area. Returns false if already there. */
  addPersonToArea(personId: string, areaId: string): boolean {
    const person = this.nodes.get(personId);
    const area = this.nodes.get(areaId);
    if (!person || person.kind !== "person") {
      throw new Error("That person is not in the vault.");
    }
    if (!area || area.kind !== "branch") {
      throw new Error("That area is not in the vault.");
    }
    if (this.branchesOfPerson(personId).some((b) => b.id === areaId)) {
      return false;
    }
    return this.addEdge(areaId, personId, "has");
  }

  /** People directly under an area. A person in two areas counts in both. */
  peopleInBranch(branchId: string): VaultNode[] {
    return this.childrenOf(branchId).filter((n) => n.kind === "person");
  }

  /** Every area a person belongs to, in the order the areas were added. */
  branchesOfPerson(personId: string): VaultNode[] {
    const areas: VaultNode[] = [];
    for (const edge of this.edges) {
      if (edge.to !== personId) continue;
      const from = this.nodes.get(edge.from);
      if (from && from.kind === "branch") areas.push(from);
    }
    return areas.sort((a, b) => numericId(a.id) - numericId(b.id));
  }

  /** The first area a person belongs to, if any. Kept for callers that only need one. */
  branchOfPerson(personId: string): VaultNode | undefined {
    return this.branchesOfPerson(personId)[0];
  }

  /** Every node in the vault — what the graph screen draws. */
  allNodes(): VaultNode[] {
    return [...this.nodes.values()].sort(
      (a, b) => numericId(a.id) - numericId(b.id),
    );
  }

  /** Every edge in the vault — what the graph screen draws. */
  allEdges(): Edge[] {
    return [...this.edges];
  }

  /** Every person in the vault, in the order they were added. */
  people(): VaultNode[] {
    return [...this.nodes.values()]
      .filter((n) => n.kind === "person")
      .sort((a, b) => numericId(a.id) - numericId(b.id));
  }

  /** Direct children of a node (nodes it links to). */
  childrenOf(id: string): VaultNode[] {
    return this.edges
      .filter((e) => e.from === id)
      .map((e) => this.nodes.get(e.to))
      .filter((n): n is VaultNode => n !== undefined);
  }

  private addLinked(
    personId: string,
    kind: NodeKind,
    title: string,
    note: string,
    date: string,
    label: string,
    options: ItemOptions = {},
  ): string {
    const person = this.nodes.get(personId);
    if (!person || person.kind !== "person") {
      throw new Error("That person is not in the vault.");
    }
    const id = this.addNode(kind, title, note, date, options);
    this.addEdge(personId, id, label);
    return id;
  }

  private addLinkedToOwners(
    ownerIds: string[],
    kind: NodeKind,
    title: string,
    note: string,
    date: string,
    label: string,
    options: ItemOptions = {},
  ): string {
    if (ownerIds.length === 0) {
      throw new Error("Choose who this is for — Just for me, or a person.");
    }
    // Validate every owner before writing anything, so a bad id can
    // never leave a half-saved node behind. An owner is the centre
    // node or a person — never an area.
    for (const ownerId of ownerIds) {
      const owner = this.nodes.get(ownerId);
      if (!owner || (owner.kind !== "centre" && owner.kind !== "person")) {
        throw new Error("That owner is not in the vault.");
      }
    }
    // One shared node, linked to each person — a memory between family
    // members is the same memory for all of them, not a copy each.
    // The same holds when the centre node is one of the owners: one
    // node, linked to the centre and to each person.
    const id = this.addNode(kind, title, note, date, options);
    for (const ownerId of ownerIds) {
      this.addEdge(ownerId, id, label);
    }
    return id;
  }

  private addLinkedToPeople(
    personIds: string[],
    kind: NodeKind,
    title: string,
    note: string,
    date: string,
    label: string,
    options: ItemOptions = {},
  ): string {
    if (personIds.length === 0) {
      throw new Error("Choose a person first.");
    }
    return this.addLinkedToOwners(
      personIds,
      kind,
      title,
      note,
      date,
      label,
      options,
    );
  }

  /**
   * A thing to remember for a person. Reminders are for one person.
   * Optional: a due date, an optional notification on that date, and
   * an optional happened date. The notification is a stored
   * preference shown in the app on the day (see `dueItems`) — it is
   * not a scheduled system notification yet. A notification with no
   * date is refused here in the store, not just in the UI, so no
   * entry path can ever save a notification that can never fire.
   */
  addReminder(
    personId: string,
    title: string,
    note = "",
    options: ItemOptions = {},
  ): string {
    if (options.notify && (options.date ?? "") === "") {
      throw new Error(
        "Pick a date to be notified on, or switch the notification off.",
      );
    }
    return this.addLinked(
      personId,
      "reminder",
      title,
      note,
      options.date ?? "",
      "remember",
      options,
    );
  }

  /** A dated event for one or more people. Date is ISO YYYY-MM-DD when given (Capture converts the DD/MM/YYYY the user typed). */
  addEventForPeople(
    personIds: string[],
    title: string,
    date = "",
    note = "",
    options: ItemOptions = {},
  ): string {
    if (options.notify && date === "") {
      throw new Error(
        "Pick a date to be notified on, or switch the notification off.",
      );
    }
    checkDates(date, options.happenedDate ?? "");
    return this.addLinkedToPeople(
      personIds,
      "event",
      title,
      note,
      date,
      "has",
      options,
    );
  }

  /** A dated event for a person. Date is ISO YYYY-MM-DD when given. */
  addEvent(
    personId: string,
    title: string,
    date = "",
    note = "",
    options: ItemOptions = {},
  ): string {
    return this.addEventForPeople([personId], title, date, note, options);
  }

  /** A memory shared with one or more people — one node, linked to each. */
  addMemoryForPeople(
    personIds: string[],
    title: string,
    note = "",
    options: ItemOptions = {},
  ): string {
    checkDates("", options.happenedDate ?? "");
    return this.addLinkedToPeople(
      personIds,
      "memory",
      title,
      note,
      "",
      "has",
      options,
    );
  }

  /** A memory shared with a person. */
  addMemory(
    personId: string,
    title: string,
    note = "",
    options: ItemOptions = {},
  ): string {
    return this.addMemoryForPeople([personId], title, note, options);
  }

  /**
   * Items attached directly to the centre node — "just for me", with
   * no person attached. A memory, event or thing to remember that is
   * only yours has nowhere else to go, so it links straight to the
   * centre node. The same optional happened date (and, for events
   * and reminders, the same notification toggle) applies as for a
   * person's items.
   */
  addMemoryForCentre(
    title: string,
    note = "",
    options: ItemOptions = {},
  ): string {
    const centre = this.centre();
    if (!centre) {
      throw new Error("Set up your centre node first.");
    }
    checkDates("", options.happenedDate ?? "");
    return this.addLinkedToOwners([centre.id], "memory", title, note, "", "has", options);
  }

  /** A dated event attached directly to the centre node. */
  addEventForCentre(
    title: string,
    date = "",
    note = "",
    options: ItemOptions = {},
  ): string {
    const centre = this.centre();
    if (!centre) {
      throw new Error("Set up your centre node first.");
    }
    if (options.notify && date === "") {
      throw new Error(
        "Pick a date to be notified on, or switch the notification off.",
      );
    }
    checkDates(date, options.happenedDate ?? "");
    return this.addLinkedToOwners([centre.id], "event", title, note, date, "has", options);
  }

  /**
   * A thing to remember for the centre node only. Reminders stay
   * single-owner: this one belongs to the centre node, not to a person.
   */
  addReminderForCentre(
    title: string,
    note = "",
    options: ItemOptions = {},
  ): string {
    const centre = this.centre();
    if (!centre) {
      throw new Error("Set up your centre node first.");
    }
    if (options.notify && (options.date ?? "") === "") {
      throw new Error(
        "Pick a date to be notified on, or switch the notification off.",
      );
    }
    return this.addLinkedToOwners(
      [centre.id],
      "reminder",
      title,
      note,
      options.date ?? "",
      "remember",
      options,
    );
  }

  /**
   * A memory linked to the centre node AND one or more people — one
   * shared node, appearing in the centre node's "Just for me" list
   * and in each selected person's quick view.
   */
  addMemoryForCentreAndPeople(
    personIds: string[],
    title: string,
    note = "",
    options: ItemOptions = {},
  ): string {
    const centre = this.centre();
    if (!centre) {
      throw new Error("Set up your centre node first.");
    }
    checkDates("", options.happenedDate ?? "");
    return this.addLinkedToOwners(
      [centre.id, ...personIds],
      "memory",
      title,
      note,
      "",
      "has",
      options,
    );
  }

  /** An event linked to the centre node AND one or more people — one shared node. */
  addEventForCentreAndPeople(
    personIds: string[],
    title: string,
    date = "",
    note = "",
    options: ItemOptions = {},
  ): string {
    const centre = this.centre();
    if (!centre) {
      throw new Error("Set up your centre node first.");
    }
    if (options.notify && date === "") {
      throw new Error(
        "Pick a date to be notified on, or switch the notification off.",
      );
    }
    checkDates(date, options.happenedDate ?? "");
    return this.addLinkedToOwners(
      [centre.id, ...personIds],
      "event",
      title,
      note,
      date,
      "has",
      options,
    );
  }

  /** Memories, events and reminders attached directly to the centre node. */
  centreItems(): VaultNode[] {
    const centre = this.centre();
    if (!centre) return [];
    return this.childrenOf(centre.id).filter(
      (n) => n.kind === "memory" || n.kind === "event" || n.kind === "reminder",
    );
  }

  /**
   * The centre node's quick view: its own items, grouped and sorted
   * exactly like a person's quick view — reminders in the order
   * added, events date-sorted (undated last), memories newest first.
   * Returns undefined until the centre node is set up.
   */
  centreQuickView(): CentreQuickView | undefined {
    const centre = this.centre();
    if (!centre) return undefined;
    const view: CentreQuickView = {
      centre,
      memories: [],
      events: [],
      reminders: [],
    };
    for (const child of this.centreItems()) {
      if (child.kind === "memory") view.memories.push(child);
      else if (child.kind === "event") view.events.push(child);
      else if (child.kind === "reminder") view.reminders.push(child);
    }
    view.events.sort((a, b) => {
      if (a.date === "" && b.date === "") return 0;
      if (a.date === "") return 1;
      if (b.date === "") return -1;
      return a.date.localeCompare(b.date);
    });
    view.memories.sort((a, b) => numericId(b.id) - numericId(a.id));
    return view;
  }

  /**
   * Items to surface on a given date (ISO YYYY-MM-DD): reminders and
   * events with notifications switched on whose date is that day.
   * Callers pass the LOCAL today (see `todayISO` in lib/dates) — the
   * old UTC date could be a different day from the phone's date.
   * This is the in-app reminder surface — the app shows these when
   * it is opened, because no system notification is scheduled yet.
   */
  dueItems(onDate: string): {
    item: VaultNode;
    people: VaultNode[];
    centre: boolean;
  }[] {
    const out: { item: VaultNode; people: VaultNode[]; centre: boolean }[] = [];
    for (const node of this.nodes.values()) {
      if (
        (node.kind !== "reminder" && node.kind !== "event") ||
        !node.notify ||
        node.date === "" ||
        node.date !== onDate
      ) {
        continue;
      }
      const owners = this.allEdges()
        .filter((e) => e.to === node.id)
        .map((e) => this.nodes.get(e.from))
        .filter((n): n is VaultNode => n !== undefined);
      const people = owners.filter((n) => n.kind === "person");
      // A centre-node item has the centre node as an owner instead
      // of (or as well as) a person — it is still due today.
      const centre = owners.some((n) => n.kind === "centre");
      out.push({ item: node, people, centre });
    }
    return out;
  }

  /**
   * The person quick-view: everything linked to one person, grouped so a
   * screen can answer "what should I remember for this person?"
   * Reminders in the order added, events date-sorted (undated last),
   * memories newest first. Returns undefined for a missing/non-person node.
   */
  personQuickView(personId: string): PersonQuickView | undefined {
    const person = this.nodes.get(personId);
    if (!person || person.kind !== "person") {
      return undefined;
    }
    const view: PersonQuickView = {
      person,
      memories: [],
      events: [],
      reminders: [],
    };
    for (const child of this.childrenOf(personId)) {
      if (child.kind === "memory") view.memories.push(child);
      else if (child.kind === "event") view.events.push(child);
      else if (child.kind === "reminder") view.reminders.push(child);
    }
    view.events.sort((a, b) => {
      if (a.date === "" && b.date === "") return 0;
      if (a.date === "") return 1;
      if (b.date === "") return -1;
      return a.date.localeCompare(b.date);
    });
    view.memories.sort((a, b) => numericId(b.id) - numericId(a.id));
    return view;
  }

  /** The single most useful line: how many things to remember, next event. */
  quickLine(personId: string): string {
    const view = this.personQuickView(personId);
    if (!view) return "";
    const next = view.events[0];
    return `${view.reminders.length} thing(s) to remember · next: ${next ? next.title : "no events"}`;
  }

  /**
   * Add a relationship between two people — either end may be the
   * centre node. The label says how `from` relates to `to` and is
   * stored exactly as the user picked or typed it. Nothing is
   * inferred: no relationship is ever created from names, areas, or
   * shared memories. A relationship needs two different people, a
   * label, and both ends in the vault; the same triple twice is
   * refused, while the same two people may carry more than one label
   * (e.g. wife and colleague).
   */
  addRelationship(fromId: string, toId: string, label: string): string {
    const cleanLabel = label.trim();
    if (cleanLabel === "") {
      throw new Error("Add a label for the relationship — e.g. Wife.");
    }
    if (fromId === toId) {
      throw new Error("A relationship needs two different people.");
    }
    for (const id of [fromId, toId]) {
      const node = this.nodes.get(id);
      if (!node || (node.kind !== "person" && node.kind !== "centre")) {
        throw new Error("That person is not in the vault.");
      }
    }
    if (
      this.relationshipList.some(
        (r) => r.fromId === fromId && r.toId === toId && r.label === cleanLabel,
      )
    ) {
      throw new Error("That relationship is already saved.");
    }
    this.nextRelId += 1;
    const id = `r${this.nextRelId}`;
    this.relationshipList.push({ id, fromId, toId, label: cleanLabel });
    this.changed();
    return id;
  }

  /** Remove a relationship. Returns false when there is no such id. */
  removeRelationship(id: string): boolean {
    const index = this.relationshipList.findIndex((r) => r.id === id);
    if (index === -1) return false;
    this.relationshipList.splice(index, 1);
    this.changed();
    return true;
  }

  /** Every relationship in the vault, in the order added. */
  relationships(): Relationship[] {
    return [...this.relationshipList];
  }

  /**
   * Every relationship touching one person (or the centre node),
   * from both ends: ones they are the `from` of, and ones they are
   * the `to` of. Sorted by the other person's name, so the list is
   * stable. Returns an empty list when the person has none — never
   * an invented one.
   */
  relationshipsOf(personId: string): RelationshipView[] {
    const out: RelationshipView[] = [];
    for (const relationship of this.relationshipList) {
      if (relationship.fromId === personId) {
        const other = this.nodes.get(relationship.toId);
        if (other) out.push({ relationship, other, fromMe: true });
      } else if (relationship.toId === personId) {
        const other = this.nodes.get(relationship.fromId);
        if (other) out.push({ relationship, other, fromMe: false });
      }
    }
    return out.sort(
      (a, b) =>
        a.other.title.localeCompare(b.other.title) ||
        a.relationship.label.localeCompare(b.relationship.label),
    );
  }

  /**
   * Plain phrases for a person's relationships, for the quick view
   * and the graph detail. From the person's own end the phrase reads
   * "Wife of …"; from the other end it reads "… is the daughter
   * of …". No inverse label is ever invented — each phrase states
   * exactly the label that was saved, from the right end.
   */
  relationshipPhrases(personId: string): string[] {
    const person = this.nodes.get(personId);
    if (!person) return [];
    return this.relationshipsOf(personId).map(({ relationship, other, fromMe }) => {
      if (fromMe) {
        return `${relationship.label} of ${other.title}`;
      }
      const label =
        relationship.label.charAt(0).toLowerCase() +
        relationship.label.slice(1);
      return `${other.title} is the ${label} of ${person.title}`;
    });
  }

  /**
   * Who a memory is linked to: the centre node and/or people, read
   * from the structural edges into the memory. The centre node comes
   * first, then people in the order they were added. This is a plain
   * link, not a relationship — it carries no label.
   */
  memoryOwners(memoryId: string): VaultNode[] {
    const memory = this.nodes.get(memoryId);
    if (!memory || memory.kind !== "memory") {
      throw new Error("That memory is not in the vault.");
    }
    const owners = this.allEdges()
      .filter((e) => e.to === memoryId)
      .map((e) => this.nodes.get(e.from))
      .filter(
        (n): n is VaultNode =>
          n !== undefined && (n.kind === "centre" || n.kind === "person"),
      );
    return owners.sort((a, b) => {
      if (a.kind === "centre") return -1;
      if (b.kind === "centre") return 1;
      return numericId(a.id) - numericId(b.id);
    });
  }

  /**
   * Link another person — or the centre node ("Just for me") — to a
   * memory that already exists. At creation a memory can only be
   * linked to people through Capture's picker; afterwards, someone
   * else may turn out to have been there too, and this is how they
   * are added. The memory stays ONE shared node, not a copy: linking
   * adds one structural edge, so the memory then appears in that
   * person's quick view and under them in the graph, exactly as if
   * they had been selected at creation. Linking the same person
   * twice is refused. Memories only — events are not extended here,
   * and reminders stay single-owner by design.
   */
  linkMemoryToOwner(memoryId: string, ownerId: string): boolean {
    const memory = this.nodes.get(memoryId);
    if (!memory) {
      throw new Error("That memory is not in the vault.");
    }
    if (memory.kind !== "memory") {
      throw new Error(
        "That is not a memory — only memories can be linked to people after they are saved.",
      );
    }
    const owner = this.nodes.get(ownerId);
    if (!owner || (owner.kind !== "centre" && owner.kind !== "person")) {
      throw new Error("That person is not in the vault.");
    }
    if (
      this.edges.some((e) => e.from === ownerId && e.to === memoryId)
    ) {
      throw new Error(`${owner.title} is already linked to this memory.`);
    }
    return this.addEdge(ownerId, memoryId, "has");
  }

  /**
   * Remove a person's (or the centre node's) link from a memory.
   * Returns false when they were not linked. A memory must keep at
   * least one owner — centre or person — so removing the last one is
   * refused, not silently saved: link someone else first.
   */
  unlinkMemoryFromOwner(memoryId: string, ownerId: string): boolean {
    const memory = this.nodes.get(memoryId);
    if (!memory || memory.kind !== "memory") {
      throw new Error("That memory is not in the vault.");
    }
    const owners = this.memoryOwners(memoryId);
    if (!owners.some((o) => o.id === ownerId)) {
      return false;
    }
    if (owners.length <= 1) {
      throw new Error(
        "A memory needs at least one person — link someone else to it first.",
      );
    }
    const index = this.edges.findIndex(
      (e) => e.from === ownerId && e.to === memoryId,
    );
    if (index === -1) return false;
    this.edges.splice(index, 1);
    this.changed();
    return true;
  }
}

/** The vault. One instance, starting empty. */
export const vaultStore = new VaultStore();
