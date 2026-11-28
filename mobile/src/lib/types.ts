/** Shared, intentionally tiny, types for the skeleton. */

export type Screen =
  | { name: "home" }
  | { name: "person"; personId: string }
  | { name: "capture" };

export interface PersonSummary {
  id: string;
  name: string;
  /** e.g. "2 things to remember · next: birthday, 2 Jan" */
  quickLine: string;
}
