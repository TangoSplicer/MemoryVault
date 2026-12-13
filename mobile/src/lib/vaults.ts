/**
 * Multi-vault (0.8.0) — several fully separate vaults on one phone.
 *
 * Each vault is its own world: its own centre node, people, areas,
 * memories, settings (vault lock) and export history, stored under
 * its own keys. Nothing is shared between vaults and nothing is
 * pre-filled — a new vault starts completely empty, exactly like a
 * fresh install, and the user sets its centre node up himself.
 *
 * Storage layout:
 * - `memoryvault.vaults.v1` — the registry: which vaults exist
 *   (id + the name the user gave it), which one is open, and the id
 *   counter. The registry holds no vault contents.
 * - `memoryvault.vault.<id>.v1` — that vault's snapshot (the same
 *   versioned JSON as before; see lib/persistence.ts).
 * - `memoryvault.settings.<id>.v1` — that vault's settings. The
 *   biometric lock is PER VAULT: locking one vault does not lock
 *   another, and opening a locked vault asks for the check.
 * - `memoryvault.exports.<id>.v1` — that vault's export history.
 *   Exporting exports the open vault only, into its own history.
 *
 * Anything per-vault added later (saved views, 0.9.0) belongs inside
 * the vault's snapshot, so it is separate per vault by construction.
 *
 * Migration from the single-vault layout (before 0.8.0 the vault
 * lived at `memoryvault.vault.v1`, settings and exports alongside):
 * the old values are copied VERBATIM — byte for byte, not parsed and
 * re-written — into the first vault's keys, the registry is written,
 * and only then are the old keys removed. If the app dies halfway,
 * the old keys are still there and migration simply runs again. A
 * corrupt old vault migrates corrupt, untouched, and the existing
 * corrupt handling (banner, saves blocked, "Start fresh" as the only
 * clearing path) applies to that vault exactly as before.
 *
 * Deleting a vault is two-step in the UI and refused here for the
 * last remaining vault — there is always at least one vault, and it
 * is never deleted silently.
 */

import type { VaultStorage } from "./types";
import { EXPORTS_KEY, SETTINGS_KEY, VAULT_KEY } from "./persistence.ts";

export const VAULTS_REGISTRY_KEY = "memoryvault.vaults.v1";

export interface VaultInfo {
  /** Stable id, e.g. "v1". Never reused, even after a vault is deleted. */
  id: string;
  /** The name the user gave this vault, e.g. "Personal" or "Research". */
  name: string;
  /** ISO date-time the vault was created (or migrated). */
  createdAt: string;
}

export interface VaultRegistry {
  version: 1;
  vaults: VaultInfo[];
  activeVaultId: string;
  /** Next vault id number (vaults are v1, v2, …). */
  nextVaultNumber: number;
}

export function vaultSnapshotKey(vaultId: string): string {
  return `memoryvault.vault.${vaultId}.v1`;
}
export function vaultSettingsKey(vaultId: string): string {
  return `memoryvault.settings.${vaultId}.v1`;
}
export function vaultExportsKey(vaultId: string): string {
  return `memoryvault.exports.${vaultId}.v1`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Check a parsed registry is really a registry. Throws in plain words otherwise. */
export function validateRegistry(value: unknown): asserts value is VaultRegistry {
  if (!isRecord(value) || value.version !== 1) {
    throw new Error("The list of vaults could not be read.");
  }
  if (
    !Array.isArray(value.vaults) ||
    value.vaults.length === 0 ||
    !value.vaults.every(
      (v) =>
        isRecord(v) &&
        typeof v.id === "string" &&
        /^v[1-9]\d*$/.test(v.id) &&
        typeof v.name === "string" &&
        v.name.trim() !== "" &&
        typeof v.createdAt === "string",
    )
  ) {
    throw new Error("The list of vaults could not be read.");
  }
  const ids = new Set((value.vaults as VaultInfo[]).map((v) => v.id));
  if (ids.size !== value.vaults.length) {
    throw new Error("The list of vaults could not be read.");
  }
  if (
    typeof value.activeVaultId !== "string" ||
    !ids.has(value.activeVaultId) ||
    typeof value.nextVaultNumber !== "number" ||
    !Number.isInteger(value.nextVaultNumber) ||
    value.nextVaultNumber < 1
  ) {
    throw new Error("The list of vaults could not be read.");
  }
  // The id counter must be past every vault id in use, or creating
  // a vault would reuse an id and collide with an existing vault.
  const highest = Math.max(
    ...(value.vaults as VaultInfo[]).map((v) => Number(v.id.slice(1)) || 0),
  );
  if (value.nextVaultNumber <= highest) {
    throw new Error("The list of vaults could not be read.");
  }
}

export async function saveRegistry(
  storage: VaultStorage,
  registry: VaultRegistry,
): Promise<void> {
  await storage.setItem(VAULTS_REGISTRY_KEY, JSON.stringify(registry));
}

/**
 * Load the registry, migrating the pre-0.8.0 single vault on first
 * run. Returns the registry plus whether this run migrated an old
 * vault or created the very first one, so the app can say so plainly
 * if it wants to. The existing vault's data is never parsed here —
 * it is copied verbatim, so migration cannot alter or lose it.
 */
export async function loadOrMigrateRegistry(
  storage: VaultStorage,
): Promise<{ registry: VaultRegistry; migrated: boolean; fresh: boolean }> {
  const raw = await storage.getItem(VAULTS_REGISTRY_KEY);
  if (raw !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("The list of vaults could not be read.");
    }
    validateRegistry(parsed);
    // Finish an interrupted migration: the old single-vault keys
    // were copied before the registry was written, so any left
    // behind now are stale copies — remove them rather than keep
    // a second copy of the vault nobody reads.
    await storage.removeItem(VAULT_KEY);
    await storage.removeItem(SETTINGS_KEY);
    await storage.removeItem(EXPORTS_KEY);
    return { registry: parsed, migrated: false, fresh: false };
  }

  const [oldVault, oldSettings, oldExports] = await Promise.all([
    storage.getItem(VAULT_KEY),
    storage.getItem(SETTINGS_KEY),
    storage.getItem(EXPORTS_KEY),
  ]);
  const first: VaultInfo = {
    id: "v1",
    // A plain label for the vault itself — not a person's name, and
    // renameable in Settings. The vault's contents are untouched.
    name: "Vault 1",
    createdAt: new Date().toISOString(),
  };
  const registry: VaultRegistry = {
    version: 1,
    vaults: [first],
    activeVaultId: first.id,
    nextVaultNumber: 2,
  };
  const migrated = oldVault !== null || oldSettings !== null || oldExports !== null;
  // Copy verbatim first, registry second, remove the old keys last:
  // dying at any point leaves a state the next launch can finish.
  if (oldVault !== null) {
    await storage.setItem(vaultSnapshotKey(first.id), oldVault);
  }
  if (oldSettings !== null) {
    await storage.setItem(vaultSettingsKey(first.id), oldSettings);
  }
  if (oldExports !== null) {
    await storage.setItem(vaultExportsKey(first.id), oldExports);
  }
  await saveRegistry(storage, registry);
  if (oldVault !== null) await storage.removeItem(VAULT_KEY);
  if (oldSettings !== null) await storage.removeItem(SETTINGS_KEY);
  if (oldExports !== null) await storage.removeItem(EXPORTS_KEY);
  return { registry, migrated, fresh: !migrated };
}

/** The open vault's info. */
export function activeVault(registry: VaultRegistry): VaultInfo {
  return (
    registry.vaults.find((v) => v.id === registry.activeVaultId) ??
    registry.vaults[0]
  );
}

/**
 * Create a new, completely empty vault and switch to it. The name is
 * the user's own words; blank becomes "Vault N". Nothing is copied
 * from any other vault and nothing is pre-filled — no centre node,
 * no people, lock off.
 */
export async function createVault(
  storage: VaultStorage,
  registry: VaultRegistry,
  name: string,
): Promise<{ registry: VaultRegistry; vault: VaultInfo }> {
  const number = registry.nextVaultNumber;
  if (registry.vaults.some((v) => v.id === `v${number}`)) {
    throw new Error("The list of vaults could not be read.");
  }
  let cleanName = name.trim();
  if (cleanName === "") {
    cleanName = `Vault ${number}`;
    let suffix = 2;
    while (
      registry.vaults.some((v) => v.name.toLowerCase() === cleanName.toLowerCase())
    ) {
      cleanName = `Vault ${number} (${suffix})`;
      suffix += 1;
    }
  } else if (
    registry.vaults.some((v) => v.name.toLowerCase() === cleanName.toLowerCase())
  ) {
    throw new Error(
      `There is already a vault called "${cleanName}". Pick another name so the two are never confused.`,
    );
  }
  const vault: VaultInfo = {
    id: `v${number}`,
    name: cleanName,
    createdAt: new Date().toISOString(),
  };
  const next: VaultRegistry = {
    ...registry,
    vaults: [...registry.vaults, vault],
    activeVaultId: vault.id,
    nextVaultNumber: number + 1,
  };
  await saveRegistry(storage, next);
  return { registry: next, vault };
}

/** Switch the open vault. The caller saves the old vault and loads the new one. */
export async function setActiveVault(
  storage: VaultStorage,
  registry: VaultRegistry,
  vaultId: string,
): Promise<VaultRegistry> {
  if (!registry.vaults.some((v) => v.id === vaultId)) {
    throw new Error("That vault is not on this phone.");
  }
  const next = { ...registry, activeVaultId: vaultId };
  await saveRegistry(storage, next);
  return next;
}

/** Rename a vault. The name must not be blank. Contents are untouched. */
export async function renameVault(
  storage: VaultStorage,
  registry: VaultRegistry,
  vaultId: string,
  name: string,
): Promise<VaultRegistry> {
  const clean = name.trim();
  if (clean === "") {
    throw new Error("A vault needs a name.");
  }
  if (!registry.vaults.some((v) => v.id === vaultId)) {
    throw new Error("That vault is not on this phone.");
  }
  if (
    registry.vaults.some(
      (v) => v.id !== vaultId && v.name.toLowerCase() === clean.toLowerCase(),
    )
  ) {
    throw new Error(
      `There is already a vault called "${clean}". Pick another name so the two are never confused.`,
    );
  }
  const next: VaultRegistry = {
    ...registry,
    vaults: registry.vaults.map((v) =>
      v.id === vaultId ? { ...v, name: clean } : v,
    ),
  };
  await saveRegistry(storage, next);
  return next;
}

/**
 * Delete a vault and everything in it — its snapshot, settings and
 * export history. Refused for the last remaining vault: there is
 * always at least one, and it is never deleted silently. The UI
 * asks twice before calling this. Deleting the open vault switches
 * to the first remaining one; the caller loads it.
 */
export async function deleteVault(
  storage: VaultStorage,
  registry: VaultRegistry,
  vaultId: string,
): Promise<VaultRegistry> {
  if (registry.vaults.length <= 1) {
    throw new Error(
      "This is the only vault on the phone, so it cannot be deleted. Create another vault first if you want to start again.",
    );
  }
  if (!registry.vaults.some((v) => v.id === vaultId)) {
    throw new Error("That vault is not on this phone.");
  }
  const remaining = registry.vaults.filter((v) => v.id !== vaultId);
  const next: VaultRegistry = {
    ...registry,
    vaults: remaining,
    activeVaultId:
      registry.activeVaultId === vaultId
        ? remaining[0].id
        : registry.activeVaultId,
  };
  // Registry first, then the vault's own keys: dying in between
  // leaves orphaned keys nobody reads, never a registry pointing
  // at a vault whose data is gone.
  await saveRegistry(storage, next);
  await storage.removeItem(vaultSnapshotKey(vaultId));
  await storage.removeItem(vaultSettingsKey(vaultId));
  await storage.removeItem(vaultExportsKey(vaultId));
  return next;
}
