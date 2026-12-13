/**
 * Saved graph views (0.9.0) — pure rules, no React Native imports.
 *
 * A saved view is a named graph state the user chose to keep: the
 * filters, the layout (Radial / Hierarchy / Cluster), the zoom, the
 * pan, and whether node titles were full or short. One tap reopens
 * it exactly as it was left.
 *
 * Storage: saved views live INSIDE the vault snapshot (see
 * VaultSnapshot in types.ts), so they are per-vault by construction
 * — a view saved in one vault can never appear in another, and
 * switching vaults swaps the list with everything else. A vault
 * saved before 0.9.0 has no savedViews field and loads with an
 * empty list. Nothing is pre-filled: the list starts empty and only
 * holds views the user saved and named themselves.
 *
 * A view may point at an area, group or person that has since been
 * deleted. That is not corruption — the stale id is pruned when the
 * view is opened (pruneSavedView), so the rest of the view still
 * opens instead of the whole thing being refused.
 */

import type { NodeKind, SavedView } from "./types";

export type { SavedView };

/** The graph state a saved view captures, without its name/id. */
export interface SavedViewState {
  filters: SavedView["filters"];
  layout: SavedView["layout"];
  scale: number;
  translate: { x: number; y: number };
  labelsFull: boolean;
}

const LAYOUTS: SavedView["layout"][] = ["radial", "hierarchy", "cluster"];
const KINDS: NodeKind[] = [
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

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Shape check for one saved view read back from a snapshot. */
export function isSavedView(value: unknown): value is SavedView {
  if (!isRecord(value)) return false;
  const filters = value.filters;
  return (
    typeof value.id === "string" &&
    value.id !== "" &&
    typeof value.name === "string" &&
    value.name.trim() !== "" &&
    isRecord(filters) &&
    isStringList(filters.areas) &&
    isStringList(filters.groups) &&
    isStringList(filters.persons) &&
    Array.isArray(filters.kinds) &&
    filters.kinds.every(
      (k) => typeof k === "string" && (KINDS as string[]).includes(k),
    ) &&
    typeof filters.justForMe === "boolean" &&
    typeof value.layout === "string" &&
    (LAYOUTS as string[]).includes(value.layout) &&
    isFiniteNumber(value.scale) &&
    value.scale >= 0.3 &&
    value.scale <= 4.5 &&
    isRecord(value.translate) &&
    isFiniteNumber(value.translate.x) &&
    isFiniteNumber(value.translate.y) &&
    typeof value.labelsFull === "boolean"
  );
}

/** A deep copy, so a saved view never shares arrays with the live graph state. */
export function copySavedView(view: SavedView): SavedView {
  return {
    id: view.id,
    name: view.name,
    filters: {
      areas: [...view.filters.areas],
      groups: [...view.filters.groups],
      persons: [...view.filters.persons],
      kinds: [...view.filters.kinds],
      justForMe: view.filters.justForMe,
    },
    layout: view.layout,
    scale: view.scale,
    translate: { x: view.translate.x, y: view.translate.y },
    labelsFull: view.labelsFull,
  };
}

/**
 * The view as it should open now: filter ids that no longer exist
 * in the vault (the area, group or person was deleted after the
 * view was saved) are dropped, everything else is kept as saved.
 */
export function pruneSavedView(
  view: SavedView,
  existing: ReadonlySet<string> | ReadonlyMap<string, string>,
): SavedView {
  const copy = copySavedView(view);
  const keep = (ids: string[], kind?: string): string[] => [
    ...new Set(
      ids.filter((id) => {
        if (existing instanceof Map) {
          const actual = existing.get(id);
          return actual !== undefined && (kind === undefined || actual === kind);
        }
        return existing.has(id);
      }),
    ),
  ];
  copy.filters.areas = keep(copy.filters.areas, "branch");
  copy.filters.groups = keep(copy.filters.groups, "branch");
  copy.filters.persons = keep(copy.filters.persons, "person");
  copy.filters.kinds = [...new Set(copy.filters.kinds)];
  return copy;
}

/**
 * Check a name the user typed for a saved view. Returns the cleaned
 * name, or throws in plain words. Names must be unique in the vault
 * (ignoring case) so two views are never confused for each other;
 * `exceptId` is the view being renamed, which may keep its name.
 */
export function checkSavedViewName(
  name: string,
  existing: SavedView[],
  exceptId?: string,
): string {
  const clean = name.trim();
  if (clean === "") {
    throw new Error("Give the view a name first — e.g. Work.");
  }
  const clash = existing.some(
    (v) =>
      v.id !== exceptId && v.name.toLowerCase() === clean.toLowerCase(),
  );
  if (clash) {
    throw new Error(
      `There is already a saved view called “${clean}”. Pick another name, or rename that one first.`,
    );
  }
  return clean;
}
