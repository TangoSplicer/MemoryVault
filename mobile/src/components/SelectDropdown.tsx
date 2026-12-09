import { useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

/**
 * SelectDropdown — one collapsed line that opens into a list of
 * options, instead of a wall of chips.
 *
 * Used for the small fixed lists the review called out: the
 * relationship label (18 suggestions plus a custom input beside
 * it), the Graph filter panels (Area, Kind, Labels), the Tree
 * filter choices, the People add-person area picker, and the
 * Search kind/group filters. With `searchable` the list gains a
 * search box, for the longer lists (areas, groups). One open at a
 * time per screen is the screen's own job — this only opens and
 * closes itself.
 */

export interface DropdownOption {
  value: string;
  label: string;
}

interface Props {
  /** Text on the collapsed line when nothing is picked. */
  placeholder: string;
  /** Current value, "" when nothing is picked. Single-select only. */
  value: string;
  options: DropdownOption[];
  onSelect: (value: string) => void;
  /** Show a search box inside the open list. */
  searchable?: boolean;
  /** Accessibility label for the collapsed line. */
  label: string;
  /**
   * Multi-select: the button shows "N selected" and tapping an
   * option toggles it without closing, with a Done button to close.
   * `values` is the picked set and `onToggle` replaces `onSelect`.
   */
  multi?: boolean;
  values?: string[];
  onToggle?: (value: string) => void;
}

export function SelectDropdown({
  placeholder,
  value,
  options,
  onSelect,
  searchable,
  label,
  multi,
  values,
  onToggle,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const current = options.find((o) => o.value === value);
  const clean = query.trim().toLowerCase();
  const shown =
    searchable && clean !== ""
      ? options.filter((o) => o.label.toLowerCase().includes(clean))
      : options;
  const picked = multi ? (values ?? []) : [];
  const summary = multi
    ? picked.length === 0
      ? placeholder
      : `${picked.length} selected: ${picked
          .map((v) => options.find((o) => o.value === v)?.label ?? v)
          .join(", ")}`
    : (current?.label ?? placeholder);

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
          {searchable ? (
            <TextInput
              accessibilityLabel="Search options"
              onChangeText={setQuery}
              placeholder="Search…"
              placeholderTextColor="#9AA7BD"
              style={styles.search}
              value={query}
            />
          ) : null}
          {shown.length === 0 ? (
            <Text style={styles.body}>Nothing matches.</Text>
          ) : (
            <ScrollView style={styles.list} nestedScrollEnabled>
              {shown.map((option) => {
                const on = multi
                  ? picked.includes(option.value)
                  : option.value === value;
                return (
                  <TouchableOpacity
                    key={option.value}
                    accessibilityLabel={
                      on
                        ? `${option.label}, selected`
                        : `Pick ${option.label}`
                    }
                    accessibilityRole="button"
                    onPress={() => {
                      if (multi) {
                        onToggle?.(option.value);
                      } else {
                        onSelect(option.value);
                        setOpen(false);
                      }
                    }}
                    style={[styles.row, on ? styles.rowOn : undefined]}
                  >
                    <Text style={styles.rowText}>
                      {on ? "✓ " : ""}
                      {option.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}
          {multi ? (
            <TouchableOpacity
              accessibilityLabel="Done picking"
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
