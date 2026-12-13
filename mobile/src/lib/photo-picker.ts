/**
 * Picking a photo (0.8.0) — the thin native wrapper over
 * expo-image-picker + expo-image-manipulator. The storage rules
 * (data URI in the snapshot, size cap) live in lib/photos.ts.
 *
 * What happens: ask for photo-library permission, let the user pick
 * one image, downscale it (longest side 1024px for a memory, 512px
 * for a person) and recompress as JPEG quality 0.7, retrying
 * smaller if the result is still over the storage cap. The returned
 * data URI is what the store saves. The original photo is never
 * copied anywhere else and nothing is uploaded.
 *
 * Permission denied is reported as its own outcome so the screen can
 * say so plainly — never a silent nothing.
 */

import * as ImagePicker from "expo-image-picker";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import {
  MAX_PHOTO_DATA_URI_CHARS,
  MEMORY_PHOTO_MAX_PX,
  PERSON_PHOTO_MAX_PX,
  PHOTO_JPEG_QUALITY,
  photoAttemptWidths,
} from "./photos";

export type PickPhotoResult =
  | { status: "picked"; dataUri: string }
  | { status: "cancelled" }
  | { status: "denied" }
  | { status: "error"; message: string };

/** Plain words for a refused photo permission, shown wherever picking is offered. */
export const PHOTO_DENIED_MESSAGE =
  "Photo access is not allowed for MemoryVault on this phone, so no photo was added. Allow photo access in the phone settings to add one. Nothing was uploaded — photos stay on this phone.";

/**
 * Pick one photo for a person/centre ("person", 512px) or a memory
 * ("memory", 1024px) and return it ready to store.
 */
export async function pickPhoto(
  kind: "person" | "memory",
): Promise<PickPhotoResult> {
  try {
    const permission =
      await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) return { status: "denied" };
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: false,
      quality: 1,
    });
    if (result.canceled || result.assets.length === 0) {
      return { status: "cancelled" };
    }
    const asset = result.assets[0];
    const maxPx = kind === "person" ? PERSON_PHOTO_MAX_PX : MEMORY_PHOTO_MAX_PX;
    // Downscale the longest side to maxPx, keeping the shape. An
    // already-small photo is still recompressed to JPEG so the
    // stored form is always the same.
    let quality = PHOTO_JPEG_QUALITY;
    // Each retry halves the target width (see photoAttemptWidths),
    // so an over-cap photo really shrinks, not just recompresses.
    for (const targetWidth of photoAttemptWidths(asset.width, asset.height, maxPx)) {
      const shrunk = await manipulateAsync(
        asset.uri,
        targetWidth < asset.width ? [{ resize: { width: targetWidth } }] : [],
        { base64: true, compress: quality, format: SaveFormat.JPEG },
      );
      if (!shrunk.base64) {
        return {
          status: "error",
          message: "That photo could not be read — try another one.",
        };
      }
      const dataUri = `data:image/jpeg;base64,${shrunk.base64}`;
      if (dataUri.length <= MAX_PHOTO_DATA_URI_CHARS) {
        return { status: "picked", dataUri };
      }
      // Still too big to store: the next attempt is half the width
      // again, at a lower quality.
      quality = Math.max(0.4, quality - 0.15);
    }
    return {
      status: "error",
      message:
        "That photo is too large to store in the vault, even after shrinking it — try a smaller one.",
    };
  } catch (e) {
    return {
      status: "error",
      message:
        e instanceof Error ? e.message : "That photo could not be added.",
    };
  }
}
