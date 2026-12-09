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
 * Keys:
 * - `memoryvault.vault.v1` — the whole vault (nodes, edges,
 *   relationships, next ids), JSON, version 1.
 * - `memoryvault.settings.v1` — app settings (biometric gate).
 * - `memoryvault.exports.v1` — export history (dates and counts
 *   only, never the vault contents).
 *
 * Corrupt data: `loadVaultSnapshot` returns an Error instead of
 * throwing, so the caller can report it and — critically — leave the
 * saved value exactly as it is. A bad file must never be overwritten
 * by an empty vault, and must never crash the launch.
 */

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
    (value.birthDate === undefined || typeof value.birthDate === "string") &&
    (value.deathDate === undefined || typeof value.deathDate === "string");
  return (
    typeof value.id === "string" &&
    value.id !== "" &&
    typeof value.kind === "string" &&
    (NODE_KINDS as string[]).includes(value.kind) &&
    typeof value.title === "string" &&
    typeof value.note === "string" &&
    typeof value.date === "string" &&
    typeof value.happenedDate === "string" &&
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
      "That saved vault is from a newer version of MemoryVault and cannot be read here.",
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
        ids.has(r.fromId) &&
        ids.has(r.toId),
    )
  ) {
    throw new Error("That saved vault has a relationship to someone who is not in it.");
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
      !ids.has(node.parentId)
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

/** Write the vault snapshot to storage. */
export async function saveVaultSnapshot(
  storage: VaultStorage,
  snapshot: VaultSnapshot,
): Promise<void> {
  await storage.setItem(VAULT_KEY, snapshotToJson(snapshot));
}

/**
 * Read the saved vault. Returns null when nothing was ever saved
 * (a fresh install), the snapshot when it reads cleanly, or an
 * Error when the saved value is damaged or in a form this version
 * cannot read — the saved value is left untouched in that case.
 */
export async function loadVaultSnapshot(
  storage: VaultStorage,
): Promise<VaultSnapshot | null | Error> {
  const raw = await storage.getItem(VAULT_KEY);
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
export async function loadSettings(storage: VaultStorage): Promise<VaultSettings> {
  const raw = await storage.getItem(SETTINGS_KEY);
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
): Promise<void> {
  await storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

/** Export history, newest first. A missing or damaged history reads as empty — it is only a log, never vault data. */
export async function loadExportHistory(
  storage: VaultStorage,
): Promise<ExportRecord[]> {
  const raw = await storage.getItem(EXPORTS_KEY);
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
        typeof r.relationships === "number",
    );
  } catch {
    return [];
  }
}

export async function saveExportHistory(
  storage: VaultStorage,
  history: ExportRecord[],
): Promise<void> {
  await storage.setItem(EXPORTS_KEY, JSON.stringify(history));
}

/** One history entry from a snapshot and a file name. Counts only — never the contents. */
export function makeExportRecord(
  snapshot: VaultSnapshot,
  fileName: string,
): ExportRecord {
  const count = (kind: NodeKind): number =>
    snapshot.nodes.filter((n) => n.kind === kind).length;
  return {
    id: `e${Date.now()}`,
    exportedAt: new Date().toISOString(),
    fileName,
    people: count("person"),
    memories: count("memory"),
    events: count("event"),
    reminders: count("reminder"),
    relationships: snapshot.relationships.length,
  };
}
