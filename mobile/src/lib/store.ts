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
  SavedView,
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
import { todayISO } from "./dates.ts";
import { familyGroupName } from "./family.ts";
import { checkPhotoDataUri } from "./photos.ts";
import {
  checkSavedViewName,
  copySavedView,
  isSavedView,
  type SavedViewState,
} from "./saved-views.ts";
import { clampZoom } from "./graph.ts";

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
  "Grandmother",
  "Grandfather",
  "Uncle",
  "Auntie",
  "Nephew",
  "Niece",
  "Cousin",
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
  /** Pin a memory to the top of its owner's quick view. Memories only. */
  pinned?: boolean;
  /** Plain-text tags on a memory. Memories only. */
  tags?: string[];
  /** An event that repeats every year on the same day/month. Events only. */
  recursYearly?: boolean;
  /** Saved through Quick capture, not yet tidied up. Any kind. */
  quickCapture?: boolean;
  /** On the family tree (people only — the centre node is always on it). */
  onTree?: boolean;
  /** Tertiary family owner: for a branch, the person who owns the group. */
  parentId?: string;
  /** Photo data URI (people, centre, memories — see lib/photos.ts). */
  photo?: string;
  /** Birth date of a person, ISO YYYY-MM-DD. */
  birthDate?: string;
  /** Death date of a person, ISO YYYY-MM-DD. */
  deathDate?: string;
}

/** A real calendar date in ISO form (or blank) — 2026-02-31 is refused, not stored. */
function validDate(value: string): boolean {
  if (value === "") return true;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= daysInMonth;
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

/**
 * What an event sorts by: its date, or — for a yearly recurring
 * event — its next occurrence (this year if it has not happened yet,
 * otherwise next year), so a birthday in January does not sit below
 * a one-off event in December just because its stored year is old.
 * Undated events sort last.
 */
function eventSortKey(node: VaultNode, today: string): string {
  if (node.date === "") return "9999-99-99";
  if (node.kind === "event" && node.recursYearly) {
    const monthDay = node.date.slice(5);
    const thisYear = `${today.slice(0, 4)}-${monthDay}`;
    return thisYear >= today
      ? thisYear
      : `${Number(today.slice(0, 4)) + 1}-${monthDay}`;
  }
  return node.date;
}

function sortEvents(events: VaultNode[]): void {
  const today = todayISO();
  events.sort((a, b) => eventSortKey(a, today).localeCompare(eventSortKey(b, today)));
}

/** Pinned memories first, then newest first. */
function sortMemories(memories: VaultNode[]): void {
  memories.sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || numericId(b.id) - numericId(a.id),
  );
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
   * Saved graph views (0.9.0) — named graph states (filters,
   * layout, zoom, pan) kept inside this vault's snapshot, so they
   * are per-vault by construction and swap with the vault. Starts
   * empty; only views the user saved and named are ever here.
   */
  private savedViewList: SavedView[] = [];
  private nextViewId = 0;

  /**
   * Durable storage, attached once by the app (AsyncStorage). Until
   * it is attached the store is memory-only and `saveNow` is a
   * no-op — so screens keep working in contexts with no storage.
   */
  private storage: VaultStorage | null = null;
  /**
   * Which storage key this store saves to — the open vault's key
   * since 0.8.0 multi-vault (lib/vaults.ts). Defaults to the
   * pre-0.8.0 single-vault key so a store attached without a vault
   * id behaves exactly as before.
   */
  private storageKey: string = VAULT_KEY;
  /** While true, no save may overwrite the stored vault (see `loadFromStorage` — a corrupt saved vault). */
  private saveBlocked = false;
  /** The last autosave failure, in plain words, or "" when saving is fine. Screens can show it. */
  lastSaveError = "";
  /** Called after every mutation, so the app can schedule a save. */
  onChange: (() => void) | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveChain: Promise<void> = Promise.resolve();
  /**
   * Bumped whenever the open vault changes (switch/delete/corrupt
   * load). A queued autosave from the previous vault checks it
   * before writing, so a slow write can never land in — or over —
   * the vault that replaced it.
   */
  private saveGeneration = 0;
  private restoring = false;

  /** Tell the store something changed — schedules a debounced durable save, and notifies `onChange`. */
  private changed(): void {
    if (this.restoring) return;
    if (this.onChange) this.onChange();
    if (!this.storage || this.saveBlocked) return;
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    const generation = this.saveGeneration;
    const key = this.storageKey;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      if (generation !== this.saveGeneration) return;
      // Capture the snapshot now, for this vault's key: the write
      // itself is queued behind any earlier write, and by the time
      // it runs the open vault may be a different one. Writing the
      // captured snapshot to the captured key is always this
      // vault's own data; the generation check drops it entirely
      // once the vault has been switched away from.
      const snapshot = this.toSnapshot();
      this.saveChain = this.saveChain
        .then(async () => {
          if (generation !== this.saveGeneration || this.saveBlocked) return;
          await this.writeVault(key, snapshot);
        })
        .catch((e: unknown) => {
          this.lastSaveError =
            e instanceof Error ? e.message : "Could not save the vault.";
        });
    }, 250);
  }

  /** Attach durable storage and load whatever it holds. Call once, at launch, before any screen writes. `key` is the open vault's snapshot key (0.8.0). */
  async attachStorage(
    storage: VaultStorage,
    key: string = VAULT_KEY,
  ): Promise<LoadStatus> {
    this.storage = storage;
    this.storageKey = key;
    return this.loadFromStorage();
  }

  /** The storage key this store is saving to (the open vault's key). */
  get currentStorageKey(): string {
    return this.storageKey;
  }

  /**
   * Switch this store to another vault (0.8.0): save the current
   * vault first (unless its saved data is corrupt and saving is
   * blocked — then it is left exactly as it is), clear everything
   * in memory including Undo, then load the other vault from its
   * own key. The two vaults never mix: the new vault starts from
   * its own snapshot or completely empty.
   */
  async switchVault(
    key: string,
    options: { saveCurrent?: boolean } = {},
  ): Promise<LoadStatus> {
    if (!this.storage) {
      this.storageKey = key;
      return { status: "empty" };
    }
    // saveCurrent is false when the current vault was just deleted:
    // saving would recreate its snapshot under the deleted key.
    // Either way, queued autosaves for the outgoing vault are
    // cancelled by the generation bump below — after saveNow has
    // flushed them in order when saving is allowed.
    if (!this.saveBlocked && options.saveCurrent !== false) {
      await this.saveNow();
    }
    this.saveGeneration += 1;
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.nodes = new Map();
    this.edges = [];
    this.relationshipList = [];
    this.nextId = 0;
    this.nextRelId = 0;
    this.savedViewList = [];
    this.nextViewId = 0;
    this.lastUndo = null;
    this.saveBlocked = false;
    this.lastSaveError = "";
    this.storageKey = key;
    const load = await this.loadFromStorage();
    if (this.onChange) this.onChange();
    return load;
  }

  /** Read the saved vault back into this store. Returns what was found — see `LoadStatus`. */
  async loadFromStorage(): Promise<LoadStatus> {
    if (!this.storage) return { status: "empty" };
    let snapshot;
    try {
      snapshot = await loadVaultSnapshot(this.storage, this.storageKey);
    } catch (e) {
      // Storage itself failed: block saving so nothing overwrites
      // a vault we could not even read, and let the caller report it.
      this.saveBlocked = true;
      this.saveGeneration += 1;
      throw e;
    }
    if (snapshot === null) {
      this.saveBlocked = false;
      return { status: "empty" };
    }
    if (snapshot instanceof Error) {
      // Corrupt: leave the saved value exactly as it is and block
      // every later save, so a bad file can never silently wipe the
      // vault. The user chooses "Start fresh" to clear it.
      this.saveBlocked = true;
      this.saveGeneration += 1;
      this.lastSaveError = snapshot.message;
      return { status: "corrupt", error: snapshot.message };
    }
    this.restoreSnapshot(snapshot);
    this.saveBlocked = false;
    this.lastSaveError = "";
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
    // Queue behind any autosave already in flight, so writes land
    // in the order they were made — a slow older write can never
    // overwrite a newer snapshot.
    const key = this.storageKey;
    const snapshot = this.toSnapshot();
    const task = this.saveChain.then(() => this.writeVault(key, snapshot));
    this.saveChain = task.catch(() => {});
    await task;
  }

  private async writeVault(
    key: string = this.storageKey,
    snapshot: VaultSnapshot = this.toSnapshot(),
  ): Promise<void> {
    if (!this.storage) return;
    try {
      await saveVaultSnapshot(this.storage, snapshot, key);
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
    await this.storage.removeItem(this.storageKey);
    this.saveBlocked = false;
    this.lastSaveError = "";
    // Persist whatever is in memory now, so additions made while
    // saving was blocked are not lost when the app closes.
    await this.saveNow();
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
      savedViews: this.savedViews(),
      nextViewId: this.nextViewId,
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
      // A vault saved before Batch 2 has no pinned/tags/recursYearly/
      // quickCapture fields, and one saved before the family tree
      // has no onTree field — fill in the defaults instead of
      // leaving them undefined, so old saved vaults still load.
      // onTree defaults OFF for everyone except the centre node:
      // nothing is silently put on the tree by an update. A vault
      // saved before 0.4.0 likewise has no parentId (tertiary
      // family owner), birthDate/deathDate or relationship note.
      this.nodes = new Map(
        snapshot.nodes.map((n) => [
          n.id,
          {
            ...n,
            pinned: n.pinned ?? false,
            tags: Array.isArray(n.tags) ? [...n.tags] : [],
            recursYearly: n.recursYearly ?? false,
            quickCapture: n.quickCapture ?? false,
            onTree: n.kind === "centre" ? true : (n.onTree ?? false),
            // 0.8.0 photo: kept only where photos belong (person,
            // centre, memory); a vault saved before photos has none.
            photo:
              n.kind === "person" || n.kind === "centre" || n.kind === "memory"
                ? n.photo
                : undefined,
            parentId: n.kind === "branch" ? n.parentId : undefined,
            birthDate: n.kind === "person" ? (n.birthDate ?? "") : undefined,
            deathDate: n.kind === "person" ? (n.deathDate ?? "") : undefined,
          },
        ]),
      );
      // Duplicate structural edges (same from/to) are dropped on
      // load: they would otherwise list an owner or an area twice.
      this.edges = snapshot.edges
        .filter(
          (e, i) =>
            snapshot.edges.findIndex((o) => o.from === e.from && o.to === e.to) === i,
        )
        .map((e) => ({ ...e }));
      this.relationshipList = snapshot.relationships.map((r) => ({
        ...r,
        note: r.note ?? "",
      }));
      // Id counters never go below the highest id in use, so an id
      // is never reused even if a counter was damaged or missing.
      this.nextId = Math.max(
        snapshot.nextId,
        ...snapshot.nodes.map((n) => numericId(n.id)),
        0,
      );
      this.nextRelId = Math.max(
        snapshot.nextRelId,
        ...snapshot.relationships.map(
          (r) => Number(r.id.replace(/^r/, "")) || 0,
        ),
        0,
      );
      this.lastUndo = null;
      // Saved views (0.9.0): a vault saved before them has none —
      // an empty list, nothing pre-filled. The id counter never
      // goes below the highest view id in use, so an id is never
      // reused even if the counter was missing.
      this.savedViewList = (snapshot.savedViews ?? []).map(copySavedView);
      const highestViewId = this.savedViewList.reduce(
        (max, v) => Math.max(max, Number(v.id.replace(/^v/, "")) || 0),
        0,
      );
      this.nextViewId = Math.max(snapshot.nextViewId ?? 0, highestViewId);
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
    if (
      options.photo !== undefined &&
      (kind === "person" || kind === "centre" || kind === "memory")
    ) {
      checkPhotoDataUri(options.photo);
    }
    if (kind === "person") {
      if (!validDate(options.birthDate ?? "") || !validDate(options.deathDate ?? "")) {
        throw new Error("Use a date like 28/11/2026, or leave it blank.");
      }
      if (
        options.birthDate &&
        options.deathDate &&
        options.deathDate < options.birthDate
      ) {
        throw new Error("A death date cannot be before the birth date.");
      }
    }
    if (kind === "branch" && options.parentId !== undefined) {
      const owner = this.nodes.get(options.parentId);
      if (!owner || (owner.kind !== "person" && owner.kind !== "centre")) {
        throw new Error("A family group needs a person to belong to.");
      }
    }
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
      pinned: options.pinned ?? false,
      tags: options.tags ? [...options.tags] : [],
      recursYearly: options.recursYearly ?? false,
      quickCapture: options.quickCapture ?? false,
      // The centre node is always on the family tree (it is you,
      // the root); everyone else starts off it until they are put
      // on it — from the family builder, a tree prompt, or the
      // toggle in their quick view. Never silently on.
      onTree: kind === "centre" ? true : (options.onTree ?? false),
      // Tertiary family owner (branches only) and a person's birth
      // and death dates (people only) — both 0.4.0, both blank
      // unless the user set them.
      photo:
        kind === "person" || kind === "centre" || kind === "memory"
          ? options.photo
          : undefined,
      parentId: kind === "branch" ? options.parentId : undefined,
      birthDate: kind === "person" ? (options.birthDate ?? "") : undefined,
      deathDate: kind === "person" ? (options.deathDate ?? "") : undefined,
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
   * Family-tree membership. A person is either on the tree or not.
   * The centre node is always on it. Putting someone on the tree —
   * or taking them off it — never deletes them, their
   * relationships or their memories: it only changes whether they
   * appear in the pedigree view. Old vaults load with everyone off
   * the tree except the centre node.
   */
  isOnTree(personId: string): boolean {
    const node = this.nodes.get(personId);
    if (!node) return false;
    return node.kind === "centre" ? true : node.onTree;
  }

  /** Every person on the family tree, in the order they were added. */
  treeMembers(): VaultNode[] {
    return this.people().filter((p) => p.onTree);
  }

  /** Put a person on the family tree, or take them off it. People
   *  only — the centre node is always on it, so asking to move it
   *  does nothing instead of throwing (the quick-view toggle can
   *  be tapped for the centre node too, and must not error).
   *  Taking someone off never deletes them or anything of theirs. */
  setOnTree(personId: string, onTree: boolean): void {
    const node = this.nodes.get(personId);
    if (!node) {
      throw new Error("Only a person can be put on the family tree.");
    }
    if (node.kind === "centre") return;
    if (node.kind !== "person") {
      throw new Error("Only a person can be put on the family tree.");
    }
    node.onTree = onTree;
    this.changed();
  }

  /**
   * Set or clear a photo (0.8.0). People, the centre node and
   * memories only. The photo is a downscaled JPEG data URI stored
   * inside the snapshot (lib/photos.ts) — it persists, exports in
   * the protected ZIP, and is never uploaded. Passing null removes
   * it. A photo that is not a readable image, or too large even
   * after shrinking, is refused in plain words.
   */
  setPhoto(nodeId: string, photo: string | null): void {
    const node = this.nodes.get(nodeId);
    if (
      !node ||
      (node.kind !== "person" && node.kind !== "centre" && node.kind !== "memory")
    ) {
      throw new Error("A photo can only go on a person or a memory.");
    }
    if (photo !== null) checkPhotoDataUri(photo);
    node.photo = photo === null ? undefined : photo;
    this.changed();
  }

  /** Does this node have a photo? */
  hasPhoto(nodeId: string): boolean {
    return this.nodes.get(nodeId)?.photo !== undefined;
  }

  /**
   * Add a secondary node — an area of life, e.g. Work or Home — under
   * the centre node. Areas are never pre-filled; the user adds them
   * himself, choosing from suggestions or typing his own. The centre
   * node must exist first.
   *
   * With `parentId` (a person), the branch is instead a tertiary
   * family group owned by that person — e.g. "Joshua's Family" —
   * and it hangs off the owner, not the centre node. The edge from
   * the centre node is only added for top-level areas; a group is
   * reached through its owner. See `addFamilyGroup`.
   */
  addBranch(name: string, parentId?: string): string {
    const centre = this.centre();
    if (!centre) {
      throw new Error("Set up your centre node first.");
    }
    if (parentId !== undefined) {
      const owner = this.nodes.get(parentId);
      // The owner is a person — or the centre node yourself, so a
      // family group owned by you can be created from your own quick
      // view too. Before 0.5.0 this refused the centre node, so no
      // centre-owned group could be created at all through the
      // store; a group with your name on it could only ever be a
      // plain top-level area.
      if (!owner || (owner.kind !== "person" && owner.kind !== "centre")) {
        throw new Error("A family group needs a person to belong to.");
      }
    }
    const id = this.addNode("branch", name, "", "", { parentId });
    if (parentId === undefined) {
      this.addEdge(centre.id, id, "has");
    }
    return id;
  }

  /**
   * Add a tertiary family (household) group owned by a person.
   * The name defaults to "{Owner}'s Family" — auto-named after the
   * owner, as the user asked — and can be edited afterwards like an
   * area name. A group may start empty or with its first member;
   * either way it exists from here. No group is ever created
   * automatically. Returns the group's id.
   */
  addFamilyGroup(ownerId: string, name?: string, firstMemberIds: string[] = []): string {
    const owner = this.nodes.get(ownerId);
    // The owner is a person — or the centre node yourself, so a
    // family group owned by you ("My Family") can be created from
    // your own quick view too. Before 0.5.0 this refused the centre
    // node, so the only way to get a centre-owned group was a plain
    // area with the same name.
    if (!owner || (owner.kind !== "person" && owner.kind !== "centre")) {
      throw new Error("A family group needs a person to belong to.");
    }
    // Validate every first member before creating anything, so a
    // bad member never leaves a half-created group behind.
    for (const memberId of [...new Set(firstMemberIds)]) {
      const member = this.nodes.get(memberId);
      if (!member || member.kind !== "person") {
        throw new Error("That person is not in the vault.");
      }
    }
    const cleanName = (name ?? "").trim();
    const id = this.addBranch(
      cleanName === "" ? familyGroupName(owner.title) : cleanName,
      ownerId,
    );
    for (const memberId of [...new Set(firstMemberIds)]) {
      this.addPersonToArea(memberId, id);
    }
    return id;
  }

  /** Rename an area or a family group. The name must not be blank. */
  renameBranch(id: string, name: string): void {
    const node = this.nodes.get(id);
    if (!node || node.kind !== "branch") {
      throw new Error("That area is not in the vault.");
    }
    const clean = name.trim();
    if (clean === "") {
      throw new Error("An area needs a name.");
    }
    node.title = clean;
    this.changed();
  }

  /** Is this branch a tertiary family group (owned by a person)? */
  isFamilyGroup(branch: VaultNode): boolean {
    return branch.kind === "branch" && branch.parentId !== undefined;
  }

  /** Every tertiary family group in the vault, in the order added. */
  familyGroups(): VaultNode[] {
    return this.branches().filter((b) => this.isFamilyGroup(b));
  }

  /** Every top-level area (no owner), in the order added. */
  topLevelBranches(): VaultNode[] {
    return this.branches().filter((b) => !this.isFamilyGroup(b));
  }

  /** The family groups owned by one person, in the order added. */
  groupsOwnedBy(personId: string): VaultNode[] {
    return this.familyGroups().filter((b) => b.parentId === personId);
  }

  /** The family groups a person belongs to (is a member of), in the order the groups were added. */
  groupsOfPerson(personId: string): VaultNode[] {
    return this.branchesOfPerson(personId).filter((b) =>
      this.isFamilyGroup(b),
    );
  }

  /** The family groups an item's owners belong to — for search hits ("In Josh's Family"). */
  groupsOfItem(itemId: string): VaultNode[] {
    const seen = new Set<string>();
    const out: VaultNode[] = [];
    for (const owner of this.itemOwners(itemId)) {
      for (const group of this.groupsOfPerson(owner.id)) {
        if (!seen.has(group.id)) {
          seen.add(group.id);
          out.push(group);
        }
      }
    }
    return out;
  }

  /**
   * Change a person's name, note, birth date or death date.
   * Dates are ISO (the screen converts DD/MM/YYYY); a death date
   * before the birth date is refused, not silently saved. Birth
   * and death dates are optional — blank clears them.
   */
  updatePerson(
    id: string,
    patch: { title?: string; note?: string; birthDate?: string; deathDate?: string },
  ): void {
    const node = this.nodes.get(id);
    if (!node || node.kind !== "person") {
      throw new Error("That person is not in the vault.");
    }
    const title = patch.title !== undefined ? patch.title.trim() : node.title;
    if (title === "") {
      throw new Error("A person needs a name.");
    }
    const birthDate = patch.birthDate !== undefined ? patch.birthDate : (node.birthDate ?? "");
    const deathDate = patch.deathDate !== undefined ? patch.deathDate : (node.deathDate ?? "");
    if (!validDate(birthDate) || !validDate(deathDate)) {
      throw new Error("Use a date like 28/11/2026, or leave it blank.");
    }
    if (birthDate !== "" && deathDate !== "" && deathDate < birthDate) {
      throw new Error("A death date cannot be before the birth date.");
    }
    node.title = title;
    if (patch.note !== undefined) node.note = patch.note;
    node.birthDate = birthDate;
    node.deathDate = deathDate;
    this.changed();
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

  /**
   * Remove an existing person from an area. Returns false when they
   * were not in that area. Removing their last area is fine — they
   * simply become a person with no area, and stay in the vault; they
   * are never stranded or deleted by this.
   */
  removePersonFromArea(personId: string, areaId: string): boolean {
    const person = this.nodes.get(personId);
    const area = this.nodes.get(areaId);
    if (!person || person.kind !== "person") {
      throw new Error("That person is not in the vault.");
    }
    if (!area || area.kind !== "branch") {
      throw new Error("That area is not in the vault.");
    }
    const index = this.edges.findIndex(
      (e) => e.from === areaId && e.to === personId,
    );
    if (index === -1) return false;
    this.edges.splice(index, 1);
    this.changed();
    return true;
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
    // node, linked to the centre and to each person. The same owner
    // listed twice is linked once.
    const id = this.addNode(kind, title, note, date, options);
    for (const ownerId of [...new Set(ownerIds)]) {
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
   * preference shown in the app on the day (see `dueItems`) and,
   * since 0.8.0, scheduled as a system notification for 9am on the
   * date when the phone allows it (lib/notifications.ts). A
   * notification with no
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
    sortEvents(view.events);
    sortMemories(view.memories);
    return view;
  }

  /**
   * Items to surface on a given date (ISO YYYY-MM-DD): reminders and
   * events with notifications switched on whose date is that day.
   * A recurring event (a birthday, say) is due every year on the
   * same day/month, when its notification is on — the stored year
   * does not matter. Callers pass the LOCAL today (see `todayISO`
   * in lib/dates) — the old UTC date could be a different day from
   * the phone's date. This is the in-app reminder surface, shown
   * when the app is opened; since 0.8.0 the same items also get a
   * scheduled system notification for 9am (lib/notifications.ts)
   * when the phone allows notifications. "Due today" stays either
   * way — it is the fallback when permission is denied.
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
        node.date === ""
      ) {
        continue;
      }
      // Recurring events match on day/month in any year; everything
      // else matches on the exact date.
      const isDue =
        node.kind === "event" && node.recursYearly
          ? node.date.slice(5) === onDate.slice(5)
          : node.date === onDate;
      if (!isDue) continue;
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
    sortEvents(view.events);
    sortMemories(view.memories);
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
  addRelationship(fromId: string, toId: string, label: string, note = ""): string {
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
    this.relationshipList.push({ id, fromId, toId, label: cleanLabel, note: note.trim() });
    this.changed();
    return id;
  }

  /** Change the free-text note on a relationship. Blank clears it. */
  updateRelationshipNote(id: string, note: string): void {
    const rel = this.relationshipList.find((r) => r.id === id);
    if (!rel) {
      throw new Error("That relationship is not in the vault.");
    }
    rel.note = note.trim();
    this.changed();
  }

  /**
   * Add the same relationship to several people at once — e.g. a
   * mother of two children, entered once, not once per child. The
   * label says how `from` relates to each person picked.
   * Partial success, by design: a person the relationship already
   * exists for is skipped (listed in `skipped`, with the reason) and
   * the others are still saved, so one duplicate never loses the
   * rest. A label is still required, and the two ends must still be
   * different people.
   */
  addRelationships(
    fromId: string,
    toIds: string[],
    label: string,
    note = "",
  ): {
    saved: string[];
    skipped: { toId: string; reason: string }[];
  } {
    const cleanLabel = label.trim();
    if (cleanLabel === "") {
      throw new Error("Add a label for the relationship — e.g. Wife.");
    }
    const saved: string[] = [];
    const skipped: { toId: string; reason: string }[] = [];
    for (const toId of [...new Set(toIds)]) {
      try {
        saved.push(this.addRelationship(fromId, toId, cleanLabel, note));
      } catch (err) {
        skipped.push({
          toId,
          reason: err instanceof Error ? err.message : "Could not save that.",
        });
      }
    }
    return { saved, skipped };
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

  // --- Saved graph views (0.9.0) ---

  /** This vault's saved views, in the order they were saved. Copies — mutating them changes nothing. */
  savedViews(): SavedView[] {
    return this.savedViewList.map(copySavedView);
  }

  /**
   * Save the current graph state under a name the user chose.
   * Names are unique in the vault; an empty or duplicate name is
   * refused in plain words, never saved silently. Returns the id.
   */
  addSavedView(name: string, state: SavedViewState): string {
    const clean = checkSavedViewName(name, this.savedViewList);
    const view: SavedView = {
      id: `v${this.nextViewId + 1}`,
      name: clean,
      filters: {
        areas: [...new Set(state.filters.areas)],
        groups: [...new Set(state.filters.groups)],
        persons: [...new Set(state.filters.persons)],
        kinds: [...new Set(state.filters.kinds)],
        justForMe: state.filters.justForMe,
      },
      layout: state.layout,
      scale: clampZoom(state.scale),
      translate: { x: state.translate.x, y: state.translate.y },
      labelsFull: state.labelsFull,
    };
    if (!isSavedView(view)) {
      throw new Error("That view could not be saved — try setting the graph up again.");
    }
    this.nextViewId += 1;
    this.savedViewList.push(view);
    this.changed();
    return view.id;
  }

  /** Rename a saved view. Same name rules as saving; false when there is no such view. */
  renameSavedView(id: string, name: string): boolean {
    const view = this.savedViewList.find((v) => v.id === id);
    if (!view) return false;
    view.name = checkSavedViewName(name, this.savedViewList, id);
    this.changed();
    return true;
  }

  /** Delete a saved view. The vault itself is untouched. False when there is no such view. */
  deleteSavedView(id: string): boolean {
    const before = this.savedViewList.length;
    this.savedViewList = this.savedViewList.filter((v) => v.id !== id);
    if (this.savedViewList.length === before) return false;
    this.changed();
    return true;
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
      const phrase = fromMe
        ? `${relationship.label} of ${other.title}`
        : `${other.title} is the ${
            relationship.label.charAt(0).toLowerCase() +
            relationship.label.slice(1)
          } of ${person.title}`;
      // A note on the relationship rides with its phrase, so it
      // shows wherever the phrase does — quick view and graph detail.
      return relationship.note ? `${phrase} — ${relationship.note}` : phrase;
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
    return this.unlinkItemFromOwner(memoryId, ownerId);
  }

  // --- Batch 2: edit, delete with Undo, pins, tags, search, On this day, quick capture ---

  /** Who an item (memory, event or reminder) is linked to: the centre node and/or people. */
  itemOwners(itemId: string): VaultNode[] {
    const item = this.nodes.get(itemId);
    if (!item) {
      throw new Error("That item is not in the vault.");
    }
    return this.allEdges()
      .filter((e) => e.to === itemId)
      .map((e) => this.nodes.get(e.from))
      .filter(
        (n): n is VaultNode =>
          n !== undefined && (n.kind === "centre" || n.kind === "person"),
      );
  }

  /**
   * Edit a memory, event or reminder in place — fix a typo, change
   * a date, change the note, switch the notification or the yearly
   * repeat on or off. Owners are not changed here: a memory's owners
   * are managed from its own row ("Who is in this memory?"), and an
   * event's owners cannot be changed after creation. The same
   * validation as creation applies: a title is needed, dates must be
   * real DD/MM/YYYY dates, and a notification needs a date.
   */
  updateNode(
    id: string,
    patch: {
      title?: string;
      note?: string;
      date?: string;
      happenedDate?: string;
      notify?: boolean;
      recursYearly?: boolean;
      tags?: string[];
      quickCapture?: boolean;
    },
  ): void {
    const node = this.nodes.get(id);
    if (!node) {
      throw new Error("That item is not in the vault.");
    }
    if (node.kind !== "memory" && node.kind !== "event" && node.kind !== "reminder") {
      throw new Error("Only memories, events and things to remember can be edited here.");
    }
    const title = patch.title !== undefined ? patch.title.trim() : node.title;
    if (title === "") {
      throw new Error("A title is needed before anything can be saved.");
    }
    const date = patch.date !== undefined ? patch.date : node.date;
    const happenedDate =
      patch.happenedDate !== undefined ? patch.happenedDate : node.happenedDate;
    checkDates(date, happenedDate);
    if (patch.notify && node.kind === "memory") {
      throw new Error("A memory has no notification — only events and things to remember do.");
    }
    const notify =
      node.kind === "memory"
        ? false
        : patch.notify !== undefined
          ? patch.notify
          : node.notify;
    if (notify && date === "") {
      throw new Error(
        "Pick a date to be notified on, or switch the notification off.",
      );
    }
    if (patch.recursYearly !== undefined && patch.recursYearly && node.kind !== "event") {
      throw new Error("Only events can repeat every year.");
    }
    if (node.kind === "memory" && date !== "") {
      throw new Error("A memory has no date of its own — use the happened date instead.");
    }
    this.nodes.set(id, {
      ...node,
      title,
      note: patch.note !== undefined ? patch.note : node.note,
      date,
      happenedDate,
      notify,
      recursYearly:
        patch.recursYearly !== undefined ? patch.recursYearly : node.recursYearly,
      tags: patch.tags !== undefined ? [...patch.tags] : node.tags,
      quickCapture:
        patch.quickCapture !== undefined ? patch.quickCapture : node.quickCapture,
    });
    this.changed();
  }

  /** The last deletion, held so it can be undone. One slot only — a new delete replaces it. Not persisted: Undo only works in this session. */
  private lastUndo: {
    label: string;
    nodes: VaultNode[];
    edges: Edge[];
    relationships: Relationship[];
    /** Family groups re-parented when their owner was deleted (owner id → group id), so Undo can put the owner back. */
    reparentedGroups: {
      groupId: string;
      parentId: string;
      addedCentreEdge?: boolean;
    }[];
  } | null = null;

  /** Plain-words label for what the last delete removed, or null when there is nothing to undo. */
  get undoLabel(): string | null {
    return this.lastUndo ? this.lastUndo.label : null;
  }

  private captureUndo(
    label: string,
    nodes: VaultNode[],
    edges: Edge[],
    relationships: Relationship[],
    reparentedGroups: {
      groupId: string;
      parentId: string;
      addedCentreEdge?: boolean;
    }[] = [],
  ): void {
    this.lastUndo = {
      label,
      nodes: nodes.map((n) => ({ ...n, tags: [...n.tags] })),
      edges: edges.map((e) => ({ ...e })),
      relationships: relationships.map((r) => ({ ...r })),
      reparentedGroups: reparentedGroups.map((g) => ({ ...g })),
    };
  }

  /**
   * Undo the last delete (or unlink). Restores exactly what was
   * removed — the same nodes, edges and relationships, with the same
   * ids — and returns its label. Returns null when there is nothing
   * to undo. Anything added since the delete keeps its own ids, so
   * nothing is ever overwritten by the restore.
   */
  undoLast(): string | null {
    if (!this.lastUndo) return null;
    const { label, nodes, edges, relationships, reparentedGroups } = this.lastUndo;
    this.lastUndo = null;
    for (const node of nodes) {
      if (!this.nodes.has(node.id)) {
        this.nodes.set(node.id, { ...node, tags: [...node.tags] });
      }
    }
    for (const edge of edges) {
      if (
        this.nodes.has(edge.from) &&
        this.nodes.has(edge.to) &&
        !this.edges.some((e) => e.from === edge.from && e.to === edge.to)
      ) {
        this.edges.push({ ...edge });
      }
    }
    for (const relationship of relationships) {
      if (!this.relationshipList.some((r) => r.id === relationship.id)) {
        this.relationshipList.push({ ...relationship });
      }
    }
    // A delete that re-parented family groups put their owner back
    // first — Undo restores the groups to that owner.
    for (const { groupId, parentId, addedCentreEdge } of reparentedGroups) {
      const group = this.nodes.get(groupId);
      if (group && group.kind === "branch" && this.nodes.has(parentId)) {
        group.parentId = parentId;
        if (addedCentreEdge) {
          const centre = this.centre();
          if (centre) {
            this.edges = this.edges.filter(
              (e) => !(e.from === centre.id && e.to === groupId),
            );
          }
        }
      }
    }
    this.changed();
    return label;
  }

  /**
   * Delete a node. What goes depends on what it is:
   * - A memory, event or reminder: the item itself and its links.
   *   A shared item is deleted for everyone — the confirmation in
   *   the UI must say so, and offer "remove for one person only"
   *   instead (see `unlinkItemFromOwner`).
   * - A person: the person, their relationships, and the items that
   *   belonged only to them. Items shared with anyone else stay —
   *   only that person's link to them is removed.
   * - An area: the area itself; people in it stay, they just lose
   *   that area.
   * The centre node cannot be deleted. Every delete can be undone
   * (see `undoLast`) — the removed pieces are kept until the next
   * delete. Returns a plain-words label for the Undo button.
   */
  deleteNode(id: string): string {
    const node = this.nodes.get(id);
    if (!node) {
      throw new Error("That item is not in the vault.");
    }
    if (node.kind === "centre") {
      throw new Error("The centre node cannot be deleted — it is you.");
    }
    const removedNodes: VaultNode[] = [node];
    let removedEdges = this.edges.filter((e) => e.from === id || e.to === id);
    let removedRelationships: Relationship[] = [];
    // Family groups this person owned are NOT deleted with them:
    // they are re-parented to the centre node as top-level areas,
    // with their members untouched. Undo puts the owner back.
    let reparentedGroups: {
      groupId: string;
      parentId: string;
      addedCentreEdge?: boolean;
    }[] = [];
    let label: string;
    if (node.kind === "person") {
      const ownedGroups = this.groupsOwnedBy(id);
      const centreNode = this.centre();
      reparentedGroups = ownedGroups.map((g) => ({
        groupId: g.id,
        parentId: id,
        addedCentreEdge:
          centreNode !== undefined &&
          !this.edges.some((e) => e.from === centreNode.id && e.to === g.id),
      }));
      for (const group of ownedGroups) {
        group.parentId = undefined;
        // A top-level area hangs off the centre node by an edge,
        // like every other area — add it, or the group is orphaned.
        if (
          centreNode &&
          !this.edges.some((e) => e.from === centreNode.id && e.to === group.id)
        ) {
          this.edges.push({ from: centreNode.id, to: group.id, label: "has" });
        }
      }
      // Items that belonged only to this person go too; shared
      // items stay for their other owners.
      const soleItems = this.childrenOf(id).filter(
        (child) =>
          (child.kind === "memory" ||
            child.kind === "event" ||
            child.kind === "reminder") &&
          this.itemOwners(child.id).length === 1,
      );
      removedNodes.push(...soleItems);
      const removedIds = new Set(removedNodes.map((n) => n.id));
      removedEdges = this.edges.filter(
        (e) => removedIds.has(e.from) || removedIds.has(e.to),
      );
      removedRelationships = this.relationshipList.filter(
        (r) => r.fromId === id || r.toId === id,
      );
      label = `Deleted ${node.title}${
        soleItems.length > 0
          ? ` and ${soleItems.length} ${soleItems.length === 1 ? "item" : "items"} that belonged only to them`
          : ""
      }${
        ownedGroups.length > 0
          ? ` — ${ownedGroups.map((g) => g.title).join(", ")} ${ownedGroups.length === 1 ? "is" : "are"} now top-level, not deleted`
          : ""
      }`;
    } else if (node.kind === "branch") {
      label = `Deleted the area ${node.title}`;
    } else {
      label = `Deleted ${node.title}`;
    }
    this.captureUndo(label, removedNodes, removedEdges, removedRelationships, reparentedGroups);
    const removedIds = new Set(removedNodes.map((n) => n.id));
    for (const removedId of removedIds) {
      this.nodes.delete(removedId);
    }
    this.edges = this.edges.filter(
      (e) => !removedIds.has(e.from) && !removedIds.has(e.to),
    );
    this.relationshipList = this.relationshipList.filter(
      (r) => !removedIds.has(r.fromId) && !removedIds.has(r.toId),
    );
    this.changed();
    return label;
  }

  /**
   * Remove one owner's link from a memory or an event — the "remove
   * for this person only" choice when deleting a shared item, so it
   * stays for everyone else. Reminders are single-owner and cannot
   * be unlinked; delete them instead. Removing the last owner is
   * refused, not silently saved: delete the item itself instead.
   * Can be undone (see `undoLast`).
   */
  unlinkItemFromOwner(itemId: string, ownerId: string): boolean {
    const item = this.nodes.get(itemId);
    if (!item || (item.kind !== "memory" && item.kind !== "event")) {
      throw new Error(
        "Only a memory or an event can be unlinked from a person — a thing to remember has one owner; delete it instead.",
      );
    }
    const owners = this.itemOwners(itemId);
    if (!owners.some((o) => o.id === ownerId)) {
      return false;
    }
    if (owners.length <= 1) {
      throw new Error(
        item.kind === "memory"
          ? "A memory needs at least one person — link someone else to it first."
          : "An event needs at least one person — delete the event itself instead.",
      );
    }
    const index = this.edges.findIndex(
      (e) => e.from === ownerId && e.to === itemId,
    );
    if (index === -1) return false;
    const [edge] = this.edges.splice(index, 1);
    const owner = owners.find((o) => o.id === ownerId);
    this.captureUndo(
      `Removed ${item.title} for ${owner ? owner.title : "that person"}`,
      [],
      [edge],
      [],
    );
    this.changed();
    return true;
  }

  /**
   * Pin a memory to the top of its owner's quick view. Rule: at
   * most one pinned memory per person — pinning another memory for
   * that person unpins the first. A shared memory pinned for one
   * owner is pinned for all of them, because it is one node.
   * Memories only.
   */
  pinMemory(memoryId: string): void {
    const memory = this.nodes.get(memoryId);
    if (!memory || memory.kind !== "memory") {
      throw new Error("Only a memory can be pinned.");
    }
    const owners = new Set(this.itemOwners(memoryId).map((o) => o.id));
    for (const node of this.nodes.values()) {
      if (
        node.kind === "memory" &&
        node.pinned &&
        node.id !== memoryId &&
        this.itemOwners(node.id).some((o) => owners.has(o.id))
      ) {
        node.pinned = false;
      }
    }
    memory.pinned = true;
    this.changed();
  }

  /** Unpin a memory. Memories only. */
  unpinMemory(memoryId: string): void {
    const memory = this.nodes.get(memoryId);
    if (!memory || memory.kind !== "memory") {
      throw new Error("Only a memory can be unpinned.");
    }
    memory.pinned = false;
    this.changed();
  }

  /** Clean a user-typed tag: trimmed, single spaces, 1–30 characters. */
  private cleanTag(tag: string): string {
    const clean = tag.trim().replace(/\s+/g, " ");
    if (clean === "") {
      throw new Error("Type a tag first — e.g. holiday.");
    }
    if (clean.length > 30) {
      throw new Error("Keep a tag to 30 characters or fewer.");
    }
    return clean;
  }

  /**
   * Add a tag to a memory. Memories only. The same tag twice (in
   * any casing) is refused — tags are matched without caring about
   * case, so "Holiday" and "holiday" are one tag.
   */
  addTag(memoryId: string, tag: string): void {
    const memory = this.nodes.get(memoryId);
    if (!memory || memory.kind !== "memory") {
      throw new Error("Only a memory can be tagged.");
    }
    const clean = this.cleanTag(tag);
    if (memory.tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      throw new Error(`"${clean}" is already on this memory.`);
    }
    memory.tags.push(clean);
    this.changed();
  }

  /** Remove a tag from a memory. Returns false when it was not there. */
  removeTag(memoryId: string, tag: string): boolean {
    const memory = this.nodes.get(memoryId);
    if (!memory || memory.kind !== "memory") {
      throw new Error("Only a memory can be tagged.");
    }
    const index = memory.tags.findIndex(
      (t) => t.toLowerCase() === tag.trim().toLowerCase(),
    );
    if (index === -1) return false;
    memory.tags.splice(index, 1);
    this.changed();
    return true;
  }

  /** Every tag in the vault, with how many memories carry it — most used first. Nothing is pre-filled. */
  allTags(): { tag: string; count: number }[] {
    const counts = new Map<string, { tag: string; count: number }>();
    for (const node of this.nodes.values()) {
      if (node.kind !== "memory") continue;
      for (const tag of node.tags) {
        const key = tag.toLowerCase();
        const entry = counts.get(key) ?? { tag, count: 0 };
        entry.count += 1;
        counts.set(key, entry);
      }
    }
    return [...counts.values()].sort(
      (a, b) => b.count - a.count || a.tag.localeCompare(b.tag),
    );
  }

  /** Every memory carrying a tag (any casing). Newest first. */
  memoriesWithTag(tag: string): VaultNode[] {
    const clean = tag.trim().toLowerCase();
    return this.allNodes()
      .filter(
        (n) =>
          n.kind === "memory" &&
          n.tags.some((t) => t.toLowerCase() === clean),
      )
      .sort((a, b) => numericId(b.id) - numericId(a.id));
  }

  /** Items saved through Quick capture that have not been tidied up yet. Newest first. */
  quickCaptures(): VaultNode[] {
    return this.allNodes()
      .filter((n) => n.quickCapture)
      .sort((a, b) => numericId(b.id) - numericId(a.id));
  }

  /**
   * Save something fast from Quick capture: one line of text, plus
   * who it is for, what kind it is and a date where the kind needs
   * one — all from the quick entry itself, without opening the full
   * Capture form. It lands in the Quick captures list on Today,
   * flagged so it can be tidied up later through the normal edit
   * flow. Text only: there is no voice recording (see the Quick
   * capture section on Today, which says so plainly).
   *
   * Defaults keep the old one-line call working: a memory, just for
   * me, no date. Memories take a happened date, events and reminders
   * take a date of their own; a notification needs a date, and a
   * thing to remember belongs to exactly one owner — centre or one
   * person — so picking more than one for a reminder is refused
   * instead of silently saving it for the first.
   */
  addQuickCapture(
    title: string,
    opts: {
      kind?: "memory" | "event" | "reminder";
      ownerIds?: string[];
      /** ISO date: the event/reminder date, or the memory's happened date. */
      date?: string;
      notify?: boolean;
    } = {},
  ): string {
    const centre = this.centre();
    if (!centre) {
      throw new Error("Set up your centre node first.");
    }
    const kind = opts.kind ?? "memory";
    const ownerIds = opts.ownerIds ?? [centre.id];
    if (ownerIds.length === 0) {
      throw new Error("Choose who this is for — Just for me, or a person.");
    }
    for (const ownerId of ownerIds) {
      const owner = this.nodes.get(ownerId);
      if (!owner || (owner.kind !== "centre" && owner.kind !== "person")) {
        throw new Error("That person is not in the vault.");
      }
    }
    const date = opts.date ?? "";
    if (kind === "reminder" && ownerIds.length !== 1) {
      throw new Error(
        "A thing to remember belongs to one person — pick just one.",
      );
    }
    if (opts.notify && date === "" && kind !== "memory") {
      throw new Error(
        "Pick a date to be notified on, or switch the notification off.",
      );
    }
    if (kind === "memory") {
      checkDates("", date);
      return this.addLinkedToOwners(ownerIds, "memory", title, "", "", "has", {
        happenedDate: date,
        quickCapture: true,
      });
    }
    checkDates(date, "");
    return this.addLinkedToOwners(
      ownerIds,
      kind,
      title,
      "",
      date,
      kind === "reminder" ? "remember" : "has",
      {
        notify: opts.notify ?? false,
        quickCapture: true,
      },
    );
  }

  /**
   * Search across titles, notes and tags — memories, events and
   * things to remember, plus people by name. Plain text, case
   * insensitive, on the phone, offline, over the vault as it is.
   * Each hit says who it belongs to (a person, or Just for me), so
   * a tap can open it where it lives.
   */
  search(query: string): { node: VaultNode; owners: VaultNode[]; groups: VaultNode[] }[] {
    const clean = query.trim().toLowerCase();
    if (clean === "") return [];
    const hits: { node: VaultNode; owners: VaultNode[]; groups: VaultNode[] }[] = [];
    for (const node of this.allNodes()) {
      if (
        node.kind !== "memory" &&
        node.kind !== "event" &&
        node.kind !== "reminder" &&
        node.kind !== "person" &&
        node.kind !== "branch"
      ) {
        continue;
      }
      const haystack = [
        node.title,
        node.note,
        ...(node.kind === "memory" ? node.tags : []),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(clean)) continue;
      // Groups the hit sits in, so a hit can say "In Josh's Family"
      // the way it already says which area it is in: a group hit is
      // itself, a person hit is the groups they belong to, an item
      // hit is the groups its owners belong to.
      const owners =
        node.kind === "person" || node.kind === "branch"
          ? []
          : this.itemOwners(node.id);
      const groups =
        node.kind === "branch"
          ? this.isFamilyGroup(node)
            ? [node]
            : []
          : node.kind === "person"
            ? this.groupsOfPerson(node.id)
            : this.groupsOfItem(node.id);
      hits.push({ node, owners, groups });
    }
    return hits;
  }

  /**
   * "On this day": memories whose happened date falls on today's
   * day and month in a past year, newest year first. Only memories
   * with a happened date can appear here — one with no happened
   * date has no day to match, and is left out (the Home section
   * says so). Each hit carries the year it happened.
   */
  onThisDay(today: string): { memory: VaultNode; year: number; owners: VaultNode[] }[] {
    const monthDay = today.slice(5);
    const year = Number(today.slice(0, 4));
    return this.allNodes()
      .filter(
        (n) =>
          n.kind === "memory" &&
          n.happenedDate !== "" &&
          n.happenedDate.slice(5) === monthDay &&
          Number(n.happenedDate.slice(0, 4)) < year,
      )
      .map((memory) => ({
        memory,
        year: Number(memory.happenedDate.slice(0, 4)),
        owners: this.itemOwners(memory.id),
      }))
      .sort((a, b) => b.year - a.year);
  }
}

/** The vault. One instance, starting empty. */
export const vaultStore = new VaultStore();
