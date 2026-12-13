/**
 * Sharing a single memory (0.8.0) — the native half. What is shared
 * is decided in lib/share-memory.ts (pure, tested); this module only
 * hands it to the system share sheet.
 *
 * No photo: plain text through React Native's Share sheet.
 * With a photo: one self-contained HTML file (words + embedded
 * photo) written to the cache folder and shared as a file, because
 * Android's share sheet takes text or a file, not both — one file
 * keeps them together instead of dropping one silently.
 */

import { Share } from "react-native";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import type { MemorySharePayload } from "./share-memory";

export async function shareMemoryPayload(
  payload: MemorySharePayload,
): Promise<void> {
  if (payload.html !== undefined) {
    const file = new File(Paths.cache, payload.fileName);
    await file.write(payload.html);
    await Sharing.shareAsync(file.uri, {
      dialogTitle: `Share ${payload.title}`,
      mimeType: "text/html",
    });
    return;
  }
  await Share.share({ title: payload.title, message: payload.message });
}
