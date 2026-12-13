/**
 * Persistence — the durable side of the vault.
 *
 * The vault itself lives in `store.ts` (in memory, synchronous).
 * This module is the only place that knows how the vault is written
 * to storage: one versioned JSON snapshot under one key, plus the
 * settings and the export history under their own keys. Storage is
 * injected as a tiny key/value adapter (see `VaultStorage` in
 * types.ts) — the app passes AsyncStorage, tests pass an in-memory
 * adapter. Nothing here touches the network or any cloud.
 *
 * Keys (0.8.0 multi-vault — see lib/vaults.ts):
 * - `memoryvault.vaults.v1` — the vault registry (which vaults
 *   exist, which is open). The registry itself holds no vault data.
 * - `memoryvault.vault.<vaultId>.v1` — one vault's whole snapshot
 *   (nodes, edges, relationships, next ids), JSON, version 1.
 * - `memoryvault.settings.<vaultId>.v1` — that vault's settings
 *   (biometric gate), per vault.
 * - `memoryvault.exports.<vaultId>.v1` — that vault's export
 *   history (dates and counts only, never the vault contents).
 * Before 0.8.0 there was one vault under `memoryvault.vault.v1`
 * (with settings/exports alongside); those keys below are the
 * pre-0.8.0 defaults and the migration source — lib/vaults.ts
 * copies them verbatim into the first vault.
 *
 * Corrupt data: `loadVaultSnapshot` returns an Error instead of
 * throwing, so the caller can report it and — critically — leave the
 * saved value exactly as it is. A bad file must never be overwritten
 * by an empty vault, and must never crash the launch.
 */

import { isSavedView } from "./saved-views.ts";
import { isValidPhotoDataUri } from "./photos.ts";
import type {
  ExportRecord,
  NodeKind,
  VaultNode,
  VaultSettings,
  VaultSnapshot,
  VaultStorage,
} from "./types";

export const VAULT_KEY = "memoryvault.vault.v1";
export const SETTINGS_KEY = "memoryvault.settings.v1";
export const EXPORTS_KEY = "memoryvault.exports.v1";

const NODE_KINDS: NodeKind[] = [
  "centre",
  "branch",
  "person",
  "memory",
  "event",
  "reminder",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRealISODate(value: unknown): boolean {
  if (value === "") return true;
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function isNode(value: unknown): value is VaultNode {
  if (!isRecord(value)) return false;
  // The Batch 2 fields (pinned, tags, recursYearly, quickCapture)
  // and the family-tree field (onTree) are optional here: a vault
  // saved before them has none of them, and it must still load —
  // restoreSnapshot fills in the defaults. When they are present
  // they must be the right shape. The 0.4.0 fields are the same:
  // parentId (tertiary family owner, branches only), birthDate and
  // deathDate (people only) are optional ISO date strings.
  const newFieldsOk =
    (value.pinned === undefined || typeof value.pinned === "boolean") &&
    (value.tags === undefined ||
      (Array.isArray(value.tags) &&
        value.tags.every((t) => typeof t === "string"))) &&
    (value.recursYearly === undefined ||
      typeof value.recursYearly === "boolean") &&
    (value.quickCapture === undefined ||
      typeof value.quickCapture === "boolean") &&
    (value.onTree === undefined || typeof value.onTree === "boolean") &&
    (value.parentId === undefined || typeof value.parentId === "string") &&
    (value.birthDate === undefined || isRealISODate(value.birthDate)) &&
    (value.deathDate === undefined || isRealISODate(value.deathDate)) &&
    // 0.8.0 photo: a JPEG/PNG data URI inside the snapshot (see
    // lib/photos.ts). Optional — older vaults have none and load
    // with no photo. When present it must be a valid, in-cap data
    // URI, exactly as the store enforces when one is set — anything
    // else is a damaged snapshot, never embedded in a share/export.
    (value.photo === undefined || isValidPhotoDataUri(value.photo));
  return (
    typeof value.id === "string" &&
    value.id !== "" &&
    typeof value.kind === "string" &&
    (NODE_KINDS as string[]).includes(value.kind) &&
    typeof value.title === "string" &&
    value.title.trim() !== "" &&
    typeof value.note === "string" &&
    isRealISODate(value.date) &&
    isRealISODate(value.happenedDate) &&
    typeof value.notify === "boolean" &&
    newFieldsOk
  );
}

/**
 * Check a parsed snapshot is really a vault. Throws a plain-words
 * error on the first problem found, and leaves the caller's store
 * untouched — validation always happens before anything is applied.
 * Unknown extra fields are tolerated (a future version may add
 * some); a wrong version, a bad node kind, an edge or relationship
 * pointing at a node that is not in the snapshot, or a bad id
 * counter is refused.
 */
export function validateSnapshot(value: unknown): asserts value is VaultSnapshot {
  if (!isRecord(value)) {
    throw new Error("That saved vault is not in a form this app can read.");
  }
  if (value.version !== 1) {
    throw new Error(
      typeof value.version === "number" && value.version > 1
        ? "That saved vault is from a newer version of MemoryVault and cannot be read here."
        : "That saved vault is not in a form this app can read.",
    );
  }
  if (!Array.isArray(value.nodes) || !value.nodes.every(isNode)) {
    throw new Error("That saved vault has people or memories this app cannot read.");
  }
  const nodes = value.nodes as VaultNode[];
  const ids = new Set(nodes.map((n) => n.id));
  if (ids.size !== nodes.length) {
    throw new Error("That saved vault has two things with the same id.");
  }
  if (nodes.filter((n) => n.kind === "centre").length > 1) {
    throw new Error("That saved vault has more than one centre node.");
  }
  const kindOf = new Map(nodes.map((n) => [n.id, n.kind]));
  if (
    !Array.isArray(value.edges) ||
    !value.edges.every(
      (e) =>
        isRecord(e) &&
        typeof e.from === "string" &&
        typeof e.to === "string" &&
        typeof e.label === "string" &&
        ids.has(e.from) &&
        ids.has(e.to),
    )
  ) {
    throw new Error("That saved vault has a link to something that is not in it.");
  }
  if (
    !Array.isArray(value.relationships) ||
    !value.relationships.every(
      (r) =>
        isRecord(r) &&
        typeof r.id === "string" &&
        typeof r.fromId === "string" &&
        typeof r.toId === "string" &&
        typeof r.label === "string" &&
        (r.note === undefined || typeof r.note === "string") &&
        r.label.trim() !== "" &&
        r.fromId !== r.toId &&
        ids.has(r.fromId) &&
        ids.has(r.toId) &&
        (kindOf.get(r.fromId) === "person" || kindOf.get(r.fromId) === "centre") &&
        (kindOf.get(r.toId) === "person" || kindOf.get(r.toId) === "centre"),
    )
  ) {
    throw new Error("That saved vault has a relationship to someone who is not in it.");
  }
  const relIds = (value.relationships as { id: string }[]).map((r) => r.id);
  if (new Set(relIds).size !== relIds.length) {
    throw new Error("That saved vault has two relationships with the same id.");
  }
  // Saved views (0.9.0) live inside the snapshot, per vault. A
  // vault saved before 0.9.0 has none and loads with an empty list;
  // when present every view must be the right shape, ids unique.
  // A view pointing at a since-deleted area/person is NOT refused
  // here — the stale id is pruned when the view is opened.
  if (value.savedViews !== undefined) {
    if (
      !Array.isArray(value.savedViews) ||
      !value.savedViews.every(isSavedView)
    ) {
      throw new Error("That saved vault has a saved view this app cannot read.");
    }
    const viewIds = value.savedViews.map((v) => v.id);
    if (new Set(viewIds).size !== viewIds.length) {
      throw new Error("That saved vault has two saved views with the same id.");
    }
    const viewNames = value.savedViews.map((v) => v.name.trim().toLowerCase());
    if (new Set(viewNames).size !== viewNames.length) {
      throw new Error("That saved vault has two saved views with the same name.");
    }
  }
  if (
    value.nextViewId !== undefined &&
    (typeof value.nextViewId !== "number" ||
      value.nextViewId < 0 ||
      !Number.isInteger(value.nextViewId))
  ) {
    throw new Error("That saved vault has a broken id counter.");
  }
  if (
    typeof value.nextId !== "number" ||
    typeof value.nextRelId !== "number" ||
    value.nextId < 0 ||
    value.nextRelId < 0 ||
    !Number.isInteger(value.nextId) ||
    !Number.isInteger(value.nextRelId)
  ) {
    throw new Error("That saved vault has a broken id counter.");
  }
  // A tertiary family group's owner must be a node in the snapshot.
  for (const node of nodes) {
    if (
      node.kind === "branch" &&
      node.parentId !== undefined &&
      kindOf.get(node.parentId) !== "person" &&
      kindOf.get(node.parentId) !== "centre"
    ) {
      throw new Error(
        "That saved vault has a family group whose owner is not in it.",
      );
    }
  }
  // Id counters must be at least as high as the highest id in use,
  // or restoring would reuse an id and overwrite a node.
  for (const node of nodes) {
    const n = Number(node.id.replace(/^n/, ""));
    if (Number.isInteger(n) && n > value.nextId) {
      throw new Error("That saved vault has a broken id counter.");
    }
  }
  for (const rel of value.relationships as { id: string }[]) {
    const n = Number(rel.id.replace(/^r/, ""));
    if (Number.isInteger(n) && n > value.nextRelId) {
      throw new Error("That saved vault has a broken id counter.");
    }
  }
  if (value.nextViewId !== undefined && Array.isArray(value.savedViews)) {
    for (const view of value.savedViews as { id: string }[]) {
      const n = Number(view.id.replace(/^v/, ""));
      if (Number.isInteger(n) && n > value.nextViewId) {
        throw new Error("That saved vault has a broken id counter.");
      }
    }
  }
}

export function snapshotToJson(snapshot: VaultSnapshot): string {
  return JSON.stringify(snapshot);
}

export function snapshotFromJson(text: string): VaultSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That saved vault is damaged and cannot be read.");
  }
  validateSnapshot(parsed);
  return parsed;
}

/** Write the vault snapshot to storage, under `key` (the open vault's key since 0.8.0). */
export async function saveVaultSnapshot(
  storage: VaultStorage,
  snapshot: VaultSnapshot,
  key: string = VAULT_KEY,
): Promise<void> {
  await storage.setItem(key, snapshotToJson(snapshot));
}

/**
 * Read the saved vault. Returns null when nothing was ever saved
 * (a fresh install), the snapshot when it reads cleanly, or an
 * Error when the saved value is damaged or in a form this version
 * cannot read — the saved value is left untouched in that case.
 */
export async function loadVaultSnapshot(
  storage: VaultStorage,
  key: string = VAULT_KEY,
): Promise<VaultSnapshot | null | Error> {
  const raw = await storage.getItem(key);
  if (raw === null) return null;
  try {
    return snapshotFromJson(raw);
  } catch (e) {
    return e instanceof Error
      ? e
      : new Error("That saved vault is damaged and cannot be read.");
  }
}

/** Settings: the biometric gate, off by default. A missing or damaged settings value means off — never locked. */
export async function loadSettings(
  storage: VaultStorage,
  key: string = SETTINGS_KEY,
): Promise<VaultSettings> {
  const raw = await storage.getItem(key);
  if (raw === null) return { biometricGate: false };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed) && typeof parsed.biometricGate === "boolean") {
      return { biometricGate: parsed.biometricGate };
    }
  } catch {
    // Damaged settings fall back to off, below.
  }
  return { biometricGate: false };
}

export async function saveSettings(
  storage: VaultStorage,
  settings: VaultSettings,
  key: string = SETTINGS_KEY,
): Promise<void> {
  await storage.setItem(key, JSON.stringify(settings));
}

/** Export history, newest first. A missing or damaged history reads as empty — it is only a log, never vault data. */
export async function loadExportHistory(
  storage: VaultStorage,
  key: string = EXPORTS_KEY,
): Promise<ExportRecord[]> {
  const raw = await storage.getItem(key);
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is ExportRecord =>
        isRecord(r) &&
        typeof r.id === "string" &&
        typeof r.exportedAt === "string" &&
        typeof r.fileName === "string" &&
        typeof r.people === "number" &&
        typeof r.memories === "number" &&
        typeof r.events === "number" &&
        typeof r.reminders === "number" &&
        typeof r.relationships === "number" &&
        (r.vaultName === undefined || typeof r.vaultName === "string"),
    );
  } catch {
    return [];
  }
}

export async function saveExportHistory(
  storage: VaultStorage,
  history: ExportRecord[],
  key: string = EXPORTS_KEY,
): Promise<void> {
  await storage.setItem(key, JSON.stringify(history));
}

/** One history entry from a snapshot and a file name. Counts only — never the contents. `vaultName` says which vault was exported (0.8.0 multi-vault). */
export function makeExportRecord(
  snapshot: VaultSnapshot,
  fileName: string,
  vaultName?: string,
): ExportRecord {
  const count = (kind: NodeKind): number =>
    snapshot.nodes.filter((n) => n.kind === kind).length;
  return {
    id: `e${Date.now()}-${Math.floor(Math.random() * 1e9)}`,
    exportedAt: new Date().toISOString(),
    fileName,
    people: count("person"),
    memories: count("memory"),
    events: count("event"),
    reminders: count("reminder"),
    relationships: snapshot.relationships.length,
    ...(vaultName !== undefined ? { vaultName } : {}),
  };
}
