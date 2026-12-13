/**
 * Protected ZIP export — the whole vault as a password-protected ZIP
 * the user can back up himself, offline.
 *
 * The ZIP is built by lib/zip-crypto.ts (pure TypeScript, no
 * dependency): stored entries, each encrypted with the traditional
 * ZipCrypto cipher under the password the user types at export time.
 * It is the standard format every unzip tool understands, and the
 * contents cannot be read without the password: extracting without
 * one is refused, and a wrong password fails the header check —
 * both verified in the tests, and independently with Python's
 * `zipfile` and the `unzip` tool, not just assumed.
 *
 * Why not a library: the obvious one (@zip.js/zip.js) cannot be
 * bundled for this app — its codec loader uses a dynamic `import()`
 * that Hermes, the JavaScript engine the Android build uses, cannot
 * compile, so `expo export` fails. See zip-crypto.ts for the honest
 * limit of ZipCrypto (widely compatible, but older and weaker than
 * AES-256).
 *
 * Inside the ZIP:
 * - `vault.json` — the vault snapshot (see persistence.ts), plain
 *   readable JSON, versioned. It is the same format the app saves
 *   on the phone, so it can be read back without any special tool.
 *   Photos (0.8.0) are inside it as data URIs on their nodes.
 * - `photos/<nodeId>.jpg` — each photo again as an ordinary image
 *   file, so it can be opened without digging through JSON. The
 *   same photo, not a second copy of anything else.
 * - `README.txt` — plain words: what the file is, the password
 *   the user chose is NOT in it, and the honest limit that the app
 *   cannot yet import a ZIP back in (export is a backup you can
 *   read; restore is not built yet).
 *
 * Since 0.8.0 multi-vault, an export is the OPEN vault only — other
 * vaults are not in the file — and the file name carries the
 * vault's name so backups of different vaults can be told apart.
 *
 * The password is never stored anywhere — not in the vault, not in
 * settings, not in the export history. Lose it and the ZIP cannot
 * be opened; the app says so on the export screen.
 *
 * The file is written to the app's documents folder and handed to
 * the system share sheet (see SettingsScreen), so the user chooses
 * where it goes — Files, Drive, email, wherever. Nothing is
 * uploaded by the app itself.
 */

import type { VaultSnapshot } from "./types";
import { snapshotToJson } from "./persistence.ts";
import { buildEncryptedZip, decryptZipEntry } from "./zip-crypto.ts";
import { isValidPhotoDataUri, photoBytes, photoExtension } from "./photos.ts";

/** Passwords must be at least 4 characters — long enough to be a real password, short enough to type on a phone. */
export const MIN_EXPORT_PASSWORD_LENGTH = 4;

export function checkExportPassword(password: string): void {
  if (password.trim().length < MIN_EXPORT_PASSWORD_LENGTH) {
    throw new Error(
      `Choose a password of at least ${MIN_EXPORT_PASSWORD_LENGTH} characters — you will need it to open the ZIP.`,
    );
  }
}

export function exportFileName(now = new Date(), vaultName?: string): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  const slug = (vaultName ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return (
    `memoryvault-backup-${slug === "" ? "" : `${slug}-`}${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}.zip`
  );
}

export const EXPORT_README = `MemoryVault backup
=================

This ZIP holds a copy of your MemoryVault vault, protected with
the password you chose when you exported it. The password is not
written anywhere in this file — without it, the contents cannot
be read.

Inside:
- vault.json — your whole vault (people, areas, memories, events,
  things to remember, relationships) as readable JSON. It is the
  same format the app saves on your phone. Photos are inside it.
- photos/ — each photo as an ordinary image file, when the vault
  has photos.

Keep this file somewhere safe — it is your backup. The app cannot
yet import a ZIP back in, so keep the app itself as your working
copy for now.
`;

/** Build the protected ZIP. Returns the raw ZIP bytes. */
export async function buildProtectedZip(
  snapshot: VaultSnapshot,
  password: string,
): Promise<Uint8Array> {
  checkExportPassword(password);
  const encoder = new TextEncoder();
  const usedNames = new Set<string>();
  const photoEntries = snapshot.nodes
    .filter((n) => n.photo !== undefined && isValidPhotoDataUri(n.photo))
    .map((n, i) => {
      // Entry names are built from a sanitised id only, so a node id
      // can never turn into a path outside photos/ when unzipped.
      const safeId = n.id.replace(/[^A-Za-z0-9_-]+/g, "-") || `photo-${i + 1}`;
      let name = `photos/${safeId}.${photoExtension(n.photo as string)}`;
      if (usedNames.has(name)) name = `photos/${safeId}-${i + 1}.${photoExtension(n.photo as string)}`;
      usedNames.add(name);
      return { name, data: photoBytes(n.photo as string) };
    });
  return buildEncryptedZip(
    [
      { name: "vault.json", data: encoder.encode(snapshotToJson(snapshot)) },
      ...photoEntries,
      { name: "README.txt", data: encoder.encode(EXPORT_README) },
    ],
    password,
  );
}

/**
 * Read a protected ZIP back — used by the tests to prove the export
 * is really protected. Returns the vault JSON text when the password
 * is right; throws when it is wrong or missing.
 */
export async function readProtectedZip(
  zipBytes: Uint8Array,
  password?: string,
): Promise<string> {
  if (password === undefined) {
    throw new Error("A password is needed to open this ZIP.");
  }
  return new TextDecoder().decode(
    decryptZipEntry(zipBytes, "vault.json", password),
  );
}
