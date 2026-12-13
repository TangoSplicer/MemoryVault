/**
 * Print / export the family tree (0.9.0) — the native half. What is
 * exported is decided in lib/tree-export.ts (pure, tested); this
 * module only writes the file to the cache folder and hands it to
 * the system share sheet, the same route a shared memory with a
 * photo takes. Nothing is uploaded by the app — the user chooses
 * where the file goes.
 */

import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import type { TreeExportPayload } from "./tree-export";

export async function shareTreeExport(
  payload: TreeExportPayload,
): Promise<void> {
  const file = new File(Paths.cache, payload.fileName);
  await file.write(payload.contents);
  await Sharing.shareAsync(file.uri, {
    dialogTitle: payload.title,
    mimeType: payload.mimeType,
  });
}
