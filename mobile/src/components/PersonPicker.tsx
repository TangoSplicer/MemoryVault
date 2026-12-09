import { useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import type { VaultNode } from "../lib/types";

/**
 * PersonPicker — the one shared searchable person picker.
 *
 * Every place the app used to repeat the full people list as a
 * chip wall now uses this: Capture "For", Quick capture "Who",
 * the relationship "Of who?", the builder's link-existing picker
 * and its focal picker, the Tree focal picker, and the Graph
 * Person filter. One collapsed line showing what is picked, tap
 * to open, type to search, tap a name to pick it.
 *
 * Multi-select where the screen needs several people (Capture,
 * relationships, Graph filter); single-select where it needs one
 * (focal pickers, builder link-existing). The centre node can be
 * offered as a candidate, labelled "(you)", where the screen
 * allows it. Nothing is pre-filled: with no people in the vault
 * the list is empty and says so.
 */

interface Props {
  /** Candidates to pick from — the screen filters these (e.g. never the person themselves). */
  people: VaultNode[];
  /** Currently picked ids. */
  selectedIds: string[];
  /** Multi-select: tap toggles. Single-select: tap picks and closes. */
  multi: boolean;
  onToggle: (id: string) => void;
  /** Offer the centre node as a candidate, labelled "(you)". */
  centre?: VaultNode | null;
  /** Text on the collapsed line when nothing is picked. */
  placeholder?: string;
  /** Accessibility label for the collapsed line. */
  label: string;
}

export function PersonPicker({
  people,
  selectedIds,
  multi,
  onToggle,
  centre,
  placeholder,
  label,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const candidates: { id: string; title: string }[] = [
    ...(centre ? [{ id: centre.id, title: `${centre.title} (you)` }] : []),
    ...people.map((p) => ({ id: p.id, title: p.title })),
  ];
  const clean = query.trim().toLowerCase();
  const shown =
    clean === ""
      ? candidates
      : candidates.filter((c) => c.title.toLowerCase().includes(clean));
  const selectedTitles = candidates
    .filter((c) => selectedIds.includes(c.id))
    .map((c) => c.title);

  const summary =
    selectedTitles.length === 0
      ? (placeholder ?? "Choose a person…")
      : multi
        ? `${selectedTitles.length} selected: ${selectedTitles.join(", ")}`
        : selectedTitles[0];

  return (
    <View>
      <TouchableOpacity
        accessibilityLabel={label}
        accessibilityRole="button"
        onPress={() => setOpen((o) => !o)}
        style={styles.button}
      >
        <Text style={styles.buttonText} numberOfLines={2}>
          {open ? "▾ " : "▸ "}
          {summary}
        </Text>
      </TouchableOpacity>
      {open ? (
        <View style={styles.panel}>
          <TextInput
            accessibilityLabel="Search people"
            onChangeText={setQuery}
            placeholder="Search people…"
            placeholderTextColor="#9AA7BD"
            style={styles.search}
            value={query}
          />
          {shown.length === 0 ? (
            <Text style={styles.body}>
              {candidates.length === 0
                ? "Nobody in the vault yet."
                : `Nobody matches “${query.trim()}”.`}
            </Text>
          ) : (
            <ScrollView style={styles.list} nestedScrollEnabled>
              {shown.map((candidate) => {
                const on = selectedIds.includes(candidate.id);
                return (
                  <TouchableOpacity
                    key={candidate.id}
                    accessibilityLabel={
                      on
                        ? `${candidate.title}, selected`
                        : `Pick ${candidate.title}`
                    }
                    accessibilityRole="button"
                    onPress={() => {
                      onToggle(candidate.id);
                      if (!multi) setOpen(false);
                    }}
                    style={[styles.row, on ? styles.rowOn : undefined]}
                  >
                    <Text style={styles.rowText}>
                      {on ? "✓ " : ""}
                      {candidate.title}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}
          {multi && selectedIds.length > 0 ? (
            <TouchableOpacity
              accessibilityLabel="Done picking people"
              accessibilityRole="button"
              onPress={() => setOpen(false)}
              style={styles.doneButton}
            >
              <Text style={styles.doneText}>Done</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { color: "#9AA7BD", fontSize: 14, marginTop: 4 },
  button: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  buttonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  doneButton: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
  },
  doneText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  list: { maxHeight: 220, marginTop: 4 },
  panel: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 8,
    padding: 12,
  },
  row: {
    borderRadius: 12,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  rowOn: { backgroundColor: "#2A4A7F" },
  rowText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  search: {
    backgroundColor: "#0B1020",
    borderRadius: 12,
    color: "#FFFFFF",
    fontSize: 16,
    minHeight: 44,
    paddingHorizontal: 12,
  },
});
