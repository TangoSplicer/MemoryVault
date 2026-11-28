/**
 * The vault store — an in-memory TypeScript mirror of the Rust `Graph`
 * in `rust-core/src/graph.rs`.
 *
 * The vault starts EMPTY. Nothing is pre-seeded: no centre node, no
 * branches, no people. The user sets up the centre node and adds people
 * himself, in the app. Any code that adds a person here at module scope
 * would be a bug — see the smoke test that checks for it.
 *
 * Writes are synchronous and in-memory for now (persistence lands with
 * the protected export). A write either completes and returns an id, or
 * throws — so a screen can only report "Saved" after the write has
 * actually succeeded. It must never show a false "saved" message.
 */

import type { Edge, NodeKind, PersonQuickView, VaultNode } from "./types";

function numericId(id: string): number {
  return Number(id.replace(/^n/, "")) || 0;
}

export class VaultStore {
  private nodes = new Map<string, VaultNode>();
  private edges: Edge[] = [];
  private nextId = 0;

  get nodeCount(): number {
    return this.nodes.size;
  }

  /** Add any node. Returns its id (`n1`, `n2`, …). */
  addNode(
    kind: NodeKind,
    title: string,
    note = "",
    date = "",
  ): string {
    const cleanTitle = title.trim();
    if (cleanTitle === "") {
      throw new Error("A title is needed before anything can be saved.");
    }
    this.nextId += 1;
    const id = `n${this.nextId}`;
    this.nodes.set(id, { id, kind, title: cleanTitle, note, date });
    return id;
  }

  /** Link two nodes. Both must exist; otherwise the edge is dropped. */
  addEdge(from: string, to: string, label: string): boolean {
    if (this.nodes.has(from) && this.nodes.has(to)) {
      this.edges.push({ from, to, label });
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

  /** Add a person to the vault. No person is ever added automatically. */
  addPerson(name: string, areaId?: string): string {
    // Validate the area first, so a bad area never leaves an orphan.
    if (areaId !== undefined) {
      const area = this.nodes.get(areaId);
      if (!area || area.kind !== "branch") {
        throw new Error("That area is not in the vault.");
      }
    }
    const id = this.addNode("person", name);
    if (areaId !== undefined) {
      this.addEdge(areaId, id, "has");
    }
    return id;
  }

  /** Add a person under a specific area. The area must exist. */
  addPersonUnder(areaId: string, name: string): string {
    return this.addPerson(name, areaId);
  }

  /** People directly under an area. */
  peopleInBranch(branchId: string): VaultNode[] {
    return this.childrenOf(branchId).filter((n) => n.kind === "person");
  }

  /** The area a person belongs to, if any. */
  branchOfPerson(personId: string): VaultNode | undefined {
    for (const edge of this.edges) {
      if (edge.to !== personId) continue;
      const from = this.nodes.get(edge.from);
      if (from && from.kind === "branch") return from;
    }
    return undefined;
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
  ): string {
    const person = this.nodes.get(personId);
    if (!person || person.kind !== "person") {
      throw new Error("That person is not in the vault.");
    }
    const id = this.addNode(kind, title, note, date);
    this.addEdge(personId, id, label);
    return id;
  }

  private addLinkedToPeople(
    personIds: string[],
    kind: NodeKind,
    title: string,
    note: string,
    date: string,
    label: string,
  ): string {
    if (personIds.length === 0) {
      throw new Error("Choose a person first.");
    }
    // Validate every person before writing anything, so a bad id can
    // never leave a half-saved node behind.
    for (const personId of personIds) {
      const person = this.nodes.get(personId);
      if (!person || person.kind !== "person") {
        throw new Error("That person is not in the vault.");
      }
    }
    // One shared node, linked to each person — a memory between family
    // members is the same memory for all of them, not a copy each.
    const id = this.addNode(kind, title, note, date);
    for (const personId of personIds) {
      this.addEdge(personId, id, label);
    }
    return id;
  }

  /** A thing to remember for a person. Reminders are for one person. */
  addReminder(personId: string, title: string, note = ""): string {
    return this.addLinked(personId, "reminder", title, note, "", "remember");
  }

  /** A dated event for one or more people. Date must be YYYY-MM-DD when given. */
  addEventForPeople(
    personIds: string[],
    title: string,
    date = "",
    note = "",
  ): string {
    if (date !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new Error("Use a date like 2027-01-02, or leave it blank.");
    }
    return this.addLinkedToPeople(
      personIds,
      "event",
      title,
      note,
      date,
      "has",
    );
  }

  /** A dated event for a person. Date must be YYYY-MM-DD when given. */
  addEvent(
    personId: string,
    title: string,
    date = "",
    note = "",
  ): string {
    return this.addEventForPeople([personId], title, date, note);
  }

  /** A memory shared with one or more people — one node, linked to each. */
  addMemoryForPeople(
    personIds: string[],
    title: string,
    note = "",
  ): string {
    return this.addLinkedToPeople(personIds, "memory", title, note, "", "has");
  }

  /** A memory shared with a person. */
  addMemory(personId: string, title: string, note = ""): string {
    return this.addMemoryForPeople([personId], title, note);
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
}

/** The vault. One instance, starting empty. */
export const vaultStore = new VaultStore();
