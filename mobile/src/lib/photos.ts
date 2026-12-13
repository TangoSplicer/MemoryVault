/**
 * Photos on people and memories (0.8.0) — pure rules, no native code.
 *
 * Storage format, chosen deliberately: a photo is stored INSIDE the
 * vault snapshot as a JPEG data URI (`data:image/jpeg;base64,…`) on
 * the node itself (`photo` in lib/types.ts). That means:
 * - It survives app updates exactly like the rest of the vault
 *   (AsyncStorage, one versioned JSON snapshot per vault).
 * - The protected ZIP export carries it with no extra plumbing:
 *   `vault.json` holds the data URI, and the export also writes a
 *   decoded `photos/<nodeId>.jpg` entry so the picture can be opened
 *   as an ordinary image file (see lib/zip-export.ts).
 * - Sharing a single memory can embed it (see lib/share-memory.ts).
 * - Nothing is uploaded, ever. There is no cloud copy.
 *
 * The honest cost: base64 inflates a JPEG by about a third, and the
 * whole snapshot is one AsyncStorage value. Android's AsyncStorage
 * has practical size limits (a single value of a few MB can fail to
 * read back), so photos are downscaled and recompressed before they
 * are stored (lib/photo-picker.ts: longest side 1024px for a memory,
 * 512px for a person, JPEG quality 0.7, retrying smaller if needed)
 * and this module caps what the store will accept. Even so, a vault
 * with very many photos will grow large — Settings shows how much
 * space photos take so that is visible, not a surprise. File-URI
 * storage was rejected: the files would live outside the snapshot,
 * so export, vault deletion and Undo would all need separate file
 * bookkeeping, and a missed file would silently lose the photo.
 */

/** Longest side, in pixels, a memory photo is downscaled to before storing. */
export const MEMORY_PHOTO_MAX_PX = 1024;
/** Longest side, in pixels, a person (or centre) photo is downscaled to. */
export const PERSON_PHOTO_MAX_PX = 512;
/** JPEG quality used when a picked photo is recompressed for storage. */
export const PHOTO_JPEG_QUALITY = 0.7;
/**
 * Hard cap on the stored data URI length. ~400k characters is about
 * 300 KB of JPEG — plenty for a 1024px photo at quality 0.7, and a
 * guard so one huge image can never bloat the snapshot on its own.
 */
export const MAX_PHOTO_DATA_URI_CHARS = 400_000;

const DATA_URI_RE =
  /^data:image\/(jpeg|png);base64,((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4}))$/;

/** Is this string a photo this app will store? JPEG or PNG data URI, within the size cap. */
export function isValidPhotoDataUri(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_PHOTO_DATA_URI_CHARS &&
    DATA_URI_RE.test(value)
  );
}

/**
 * Check a photo before it is stored. Throws in plain words — a photo
 * that is too big or not an image is refused, never silently dropped
 * or silently stored in a form nothing can show.
 */
export function checkPhotoDataUri(value: string): void {
  if (!DATA_URI_RE.test(value)) {
    throw new Error("That photo could not be read as an image — try another one.");
  }
  if (value.length > MAX_PHOTO_DATA_URI_CHARS) {
    throw new Error(
      "That photo is too large to store in the vault, even after shrinking it — try a smaller one.",
    );
  }
}

/** The base64 payload of a photo data URI, or "" when it is not one. */
export function photoBase64(dataUri: string): string {
  const match = DATA_URI_RE.exec(dataUri);
  return match ? match[2] : "";
}

/** File extension for a photo data URI ("jpg" or "png"). */
export function photoExtension(dataUri: string): string {
  return dataUri.startsWith("data:image/png") ? "png" : "jpg";
}

/** Decode base64 to bytes without Buffer/atob, so it runs the same in Node tests and Hermes. */
export function base64ToBytes(base64: string): Uint8Array {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Map<string, number>();
  for (let i = 0; i < alphabet.length; i++) lookup.set(alphabet[i], i);
  if (
    base64.length === 0 ||
    base64.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/.test(base64)
  ) {
    throw new Error("That photo data is damaged and cannot be read.");
  }
  const clean = base64.replace(/=+$/, "");
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    const value = lookup.get(ch);
    if (value === undefined) {
      throw new Error("That photo data is damaged and cannot be read.");
    }
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

/** The raw image bytes of a stored photo, for the ZIP export and sharing. */
export function photoBytes(dataUri: string): Uint8Array {
  return base64ToBytes(photoBase64(dataUri));
}

/** Rough stored size of one photo, in bytes (the base64 payload decoded). */
export function photoApproxBytes(dataUri: string): number {
  const payload = photoBase64(dataUri);
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

/**
 * Target widths for the picker's shrink attempts: first the longest
 * side down to `maxPx`, then halving the width each retry, so a
 * photo that is still over the cap really does get smaller (not
 * just recompressed at the same size). Widths never go below 1.
 */
export function photoAttemptWidths(
  assetWidth: number,
  assetHeight: number,
  maxPx: number,
): number[] {
  const width = Math.max(1, Math.round(assetWidth) || 1);
  const height = Math.max(1, Math.round(assetHeight) || 1);
  const first = Math.max(
    1,
    Math.round(width * Math.min(1, maxPx / Math.max(width, height))),
  );
  return [first, Math.max(1, Math.round(first / 2)), Math.max(1, Math.round(first / 4))];
}

/** How much space photos take in a snapshot: count and approximate bytes. */
export function photoUsage(nodes: { photo?: string }[]): {
  count: number;
  bytes: number;
} {
  let count = 0;
  let bytes = 0;
  for (const node of nodes) {
    if (node.photo) {
      count += 1;
      bytes += photoApproxBytes(node.photo);
    }
  }
  return { count, bytes };
}

/** Plain-words size, e.g. "1.2 MB" / "340 KB" / "0 KB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}
