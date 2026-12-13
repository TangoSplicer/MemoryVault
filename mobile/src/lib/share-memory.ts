/**
 * Share a single memory (0.8.0) — pure payload building.
 *
 * Exactly what is shared, and nothing else: the memory's title, its
 * happened date when it has one, who it is with, its note when it
 * has one, its tags when it has any, and its photo when it has one.
 * Never the whole vault, never anyone's other memories, never
 * relationships. The user picks where it goes in the system share
 * sheet; the app uploads nothing.
 *
 * Format: with no photo, plain text through the system share sheet.
 * With a photo, one self-contained HTML file (the words plus the
 * photo embedded in the file) through the share sheet — Android's
 * share sheet takes either text or a file, not both together, and
 * one file keeps the words and the picture together instead of
 * silently dropping one of them. The screen says which of the two
 * is about to happen before the share sheet opens.
 */

import { isoToUK } from "./dates.ts";
import { isValidPhotoDataUri } from "./photos.ts";
import type { VaultNode } from "./types";

export interface MemorySharePayload {
  /** Share-sheet title: the memory's title. */
  title: string;
  /** Plain-text form: title, date, people, note, tags — one per line. */
  message: string;
  /** The memory's photo data URI, when it has one. */
  photo?: string;
  /** File name used when the photo form (one HTML file) is shared. */
  fileName: string;
  /** The self-contained HTML form, present only when there is a photo. */
  html?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** A safe file name from a memory title: letters, numbers and dashes. */
export function shareFileName(title: string): string {
  const slug = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return `${slug === "" ? "memory" : slug}.html`;
}

/**
 * Build what sharing this memory sends. `owners` is who the memory
 * is linked to (centre node first, as `memoryOwners` returns); the
 * centre node is named as themselves, not "Just for me", because the
 * person receiving it is not the owner.
 */
export function buildMemoryShare(
  memory: VaultNode,
  owners: VaultNode[],
): MemorySharePayload {
  if (memory.kind !== "memory") {
    throw new Error("Only a memory can be shared like this.");
  }
  const uniqueOwners = [...new Map(owners.map((o) => [o.id, o])).values()];
  const lines: string[] = [memory.title];
  if (memory.happenedDate !== "") {
    lines.push(`Happened ${isoToUK(memory.happenedDate)}`);
  }
  if (uniqueOwners.length > 0) {
    lines.push(`With ${uniqueOwners.map((o) => o.title).join(", ")}`);
  }
  if (memory.note.trim() !== "") {
    lines.push("", memory.note.trim());
  }
  if (memory.tags.length > 0) {
    lines.push("", `Tags: ${memory.tags.join(", ")}`);
  }
  const message = lines.join("\n");
  const payload: MemorySharePayload = {
    title: memory.title,
    message,
    fileName: shareFileName(memory.title),
  };
  // Only a real stored photo (a valid data URI) is embedded. Any
  // other string in the photo field is never written into the HTML,
  // where it could break out of the src attribute or load a remote
  // file — the memory then shares as plain text instead.
  if (memory.photo && isValidPhotoDataUri(memory.photo)) {
    payload.photo = memory.photo;
    const meta = lines
      .slice(1)
      .filter((line) => line !== "")
      .map((line) => `<p>${escapeHtml(line).replace(/\n/g, "<br>")}</p>`)
      .join("\n");
    payload.html = [
      "<!DOCTYPE html>",
      '<html lang="en">',
      "<head>",
      '<meta charset="utf-8">',
      `<title>${escapeHtml(memory.title)}</title>`,
      "</head>",
      "<body>",
      `<h1>${escapeHtml(memory.title)}</h1>`,
      meta,
      `<p><img alt="${escapeHtml(memory.title)}" src="${escapeHtml(memory.photo)}" style="max-width:100%"></p>`,
      "<p>Shared from MemoryVault.</p>",
      "</body>",
      "</html>",
      "",
    ].join("\n");
  }
  return payload;
}
