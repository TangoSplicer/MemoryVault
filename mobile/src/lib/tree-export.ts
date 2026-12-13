/**
 * Print / export the family tree (0.9.0) — pure payload building,
 * no React Native imports, so it is testable in Node. The native
 * hand-off to the system share sheet is tree-export-service.ts.
 *
 * Format, chosen deliberately: a self-contained SVG image generated
 * from the same tree layout the screen draws (lib/tree-layout.ts),
 * plus the same drawing inside one printable HTML file. No new
 * dependency: the SVG is a string, photos ride inside it as the
 * data URIs they already are, and expo-sharing / expo-file-system
 * (already dependencies) hand the file to the share sheet.
 *
 * Honest limits, stated in the UI too:
 * - SVG is a vector image: it opens in a browser and most image
 *   viewers and stays sharp at any size, but it is not a PNG and
 *   not a PDF. The HTML file is the print route — open it, then
 *   print or save as PDF from there.
 * - Exactly the cards currently shown are exported: the current
 *   focal person, orientation, filters, collapses and generations
 *   shown. Grow-a-line arrows and screen controls are not part of
 *   the picture. People hidden on screen are not in the file.
 * - Long names and relation lines are shortened to fit a card, the
 *   same way the screen shortens them.
 */

import { lifeDatesLabel } from "./family.ts";
import {
  TREE_CARD_H,
  TREE_CARD_W,
  initialsFor,
  type TreeConnector,
  type TreeOrientation,
} from "./tree-layout.ts";
import { isValidPhotoDataUri } from "./photos.ts";
import type { VaultNode } from "./types";

/** One card to draw, enriched by the screen (relation line, group badge). */
export interface TreeExportCard {
  node: VaultNode;
  x: number;
  y: number;
  isFocal: boolean;
  /** How they relate to the focal person, "" when none / the focal person. */
  relation: string;
  /** Family-group names joined, "" when none. */
  badge: string;
}

export interface TreeExportInput {
  focalTitle: string;
  orientation: TreeOrientation;
  cards: TreeExportCard[];
  connectors: TreeConnector[];
}

export interface TreeExportPayload {
  title: string;
  fileName: string;
  mimeType: string;
  contents: string;
  cardCount: number;
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** A plain file-name piece from a person's name — letters, numbers, dashes. */
export function fileSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return slug === "" ? "tree" : slug;
}

export function orientationLabel(orientation: TreeOrientation): string {
  return orientation === "horizontal"
    ? "Pedigree — direct ancestors"
    : "Vertical — ancestors above, children below";
}

const MARGIN = 32;
const TITLE_H = 64;

/**
 * The tree as one SVG document: white page, title, elbow
 * connectors, and a card per person (photo when they have one,
 * initials when they do not, name, birth/death years, group badge,
 * relation to the focal person). The focal card is outlined.
 */
export function buildTreeSvg(input: TreeExportInput): string {
  const { focalTitle, orientation, cards, connectors } = input;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const card of cards) {
    minX = Math.min(minX, card.x - TREE_CARD_W / 2);
    maxX = Math.max(maxX, card.x + TREE_CARD_W / 2);
    minY = Math.min(minY, card.y - TREE_CARD_H / 2);
    maxY = Math.max(maxY, card.y + TREE_CARD_H / 2);
  }
  // Connectors count towards the page bounds too, so a segment
  // between cards at the edge is never clipped out of the picture.
  for (const connector of connectors) {
    for (const segment of connector.segments) {
      minX = Math.min(minX, segment.x1, segment.x2);
      maxX = Math.max(maxX, segment.x1, segment.x2);
      minY = Math.min(minY, segment.y1, segment.y2);
      maxY = Math.max(maxY, segment.y1, segment.y2);
    }
  }
  if (cards.length === 0) {
    minX = 0;
    maxX = TREE_CARD_W;
    minY = 0;
    maxY = TREE_CARD_H;
  }
  const width = Math.ceil(maxX - minX) + MARGIN * 2;
  const height = Math.ceil(maxY - minY) + MARGIN * 2 + TITLE_H;
  // Shift layout coordinates onto the page, below the title.
  const px = (x: number) => Math.round(x - minX + MARGIN);
  const py = (y: number) => Math.round(y - minY + MARGIN + TITLE_H);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">`,
  );
  parts.push(
    `<title>Family tree — ${escapeXml(focalTitle)} (${escapeXml(orientationLabel(orientation))})</title>`,
  );
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#FFFFFF"/>`);
  parts.push(
    `<text x="${MARGIN}" y="${MARGIN + 6}" font-family="sans-serif" font-size="24" font-weight="700" fill="#14213D">Family tree — ${escapeXml(focalTitle)}</text>`,
  );
  parts.push(
    `<text x="${MARGIN}" y="${MARGIN + 32}" font-family="sans-serif" font-size="14" fill="#4A5A75">${escapeXml(orientationLabel(orientation))} · ${cards.length} ${cards.length === 1 ? "person" : "people"} shown</text>`,
  );

  // Elbow connectors first, under the cards.
  for (const connector of connectors) {
    for (const segment of connector.segments) {
      parts.push(
        `<line x1="${px(segment.x1)}" y1="${py(segment.y1)}" x2="${px(segment.x2)}" y2="${py(segment.y2)}" stroke="#7A8CA8" stroke-width="2"/>`,
      );
    }
  }

  cards.forEach((card, index) => {
    const left = px(card.x - TREE_CARD_W / 2);
    const top = py(card.y - TREE_CARD_H / 2);
    const person = card.node;
    const dates = lifeDatesLabel(person);
    const relation = card.isFocal
      ? "Viewing from here"
      : shorten(card.relation, 34);
    parts.push(`<g>`);
    parts.push(
      `<rect x="${left}" y="${top}" width="${TREE_CARD_W}" height="${TREE_CARD_H}" rx="12" fill="${card.isFocal ? "#EAF0FA" : "#F4F6FB"}" stroke="${card.isFocal ? "#2A4A7F" : "#B9C4D8"}" stroke-width="${card.isFocal ? 3 : 1.5}"/>`,
    );
    // Photo slot: the photo itself (embedded data URI), or initials.
    const slotCx = left + 32;
    const slotCy = top + TREE_CARD_H / 2;
    // Only a real stored photo is embedded (see share-memory.ts):
    // anything else falls back to initials, never into the file.
    if (person.photo && isValidPhotoDataUri(person.photo)) {
      parts.push(
        `<clipPath id="photo-${index}"><circle cx="${slotCx}" cy="${slotCy}" r="24"/></clipPath>`,
      );
      parts.push(
        `<image href="${escapeXml(person.photo)}" x="${slotCx - 24}" y="${slotCy - 24}" width="48" height="48" preserveAspectRatio="xMidYMid slice" clip-path="url(#photo-${index})"/>`,
      );
    } else {
      parts.push(
        `<circle cx="${slotCx}" cy="${slotCy}" r="24" fill="#2E7D5B"/>`,
      );
      parts.push(
        `<text x="${slotCx}" y="${slotCy + 6}" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">${escapeXml(initialsFor(person.title))}</text>`,
      );
    }
    const textX = left + 64;
    parts.push(
      `<text x="${textX}" y="${top + 26}" font-family="sans-serif" font-size="15" font-weight="700" fill="#14213D">${escapeXml(shorten(person.title, 20))}</text>`,
    );
    let lineY = top + 44;
    if (dates !== "") {
      parts.push(
        `<text x="${textX}" y="${lineY}" font-family="sans-serif" font-size="12" fill="#4A5A75">${escapeXml(dates)}</text>`,
      );
      lineY += 16;
    }
    if (card.badge !== "") {
      parts.push(
        `<text x="${textX}" y="${lineY}" font-family="sans-serif" font-size="11" fill="#2A4A7F">${escapeXml(shorten(card.badge, 26))}</text>`,
      );
      lineY += 16;
    }
    if (relation !== "" && lineY <= top + TREE_CARD_H - 8) {
      parts.push(
        `<text x="${textX}" y="${lineY}" font-family="sans-serif" font-size="11" fill="#4A5A75">${escapeXml(relation)}</text>`,
      );
    }
    parts.push(`</g>`);
  });

  parts.push(`</svg>`);
  return parts.join("\n");
}

/** The SVG tree image, ready for the share sheet. */
export function buildTreeSvgExport(input: TreeExportInput): TreeExportPayload {
  return {
    title: `Family tree — ${input.focalTitle}`,
    fileName: `family-tree-${fileSlug(input.focalTitle)}-${input.orientation}.svg`,
    mimeType: "image/svg+xml",
    contents: buildTreeSvg(input),
    cardCount: input.cards.length,
  };
}

/**
 * The same drawing inside one self-contained HTML file — the print
 * route: open it in a browser and print, or save as PDF from there.
 * The SVG scales to the page width when printed.
 */
export function buildTreeHtmlExport(
  input: TreeExportInput,
): TreeExportPayload {
  const svg = buildTreeSvg(input);
  const title = `Family tree — ${input.focalTitle}`;
  const contents = [
    `<!DOCTYPE html>`,
    `<html lang="en">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<title>${escapeXml(title)}</title>`,
    `<style>`,
    `body { font-family: sans-serif; margin: 16px; color: #14213D; }`,
    `svg { max-width: 100%; height: auto; }`,
    `@media print { body { margin: 0; } .hint { display: none; } }`,
    `</style>`,
    `</head>`,
    `<body>`,
    `<p class="hint">Print this page, or save it as a PDF, from your browser. The tree below is exactly the view that was exported — ${escapeXml(orientationLabel(input.orientation).toLowerCase())}, viewed from ${escapeXml(input.focalTitle)}.</p>`,
    svg,
    `</body>`,
    `</html>`,
  ].join("\n");
  return {
    title,
    fileName: `family-tree-${fileSlug(input.focalTitle)}-${input.orientation}.html`,
    mimeType: "text/html",
    contents,
    cardCount: input.cards.length,
  };
}
