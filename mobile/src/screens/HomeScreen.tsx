import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { PersonSummary } from "../lib/types";

/**
 * Home — centre-node graph placeholder.
 *
 * The real graph canvas (pinch zoom, focus mode, label modes) replaces the
 * placeholder box. The person list below it is the temporary way to reach a
 * quick view; it stays as a fallback even once the canvas lands.
 */
const PEOPLE: PersonSummary[] = [
  { id: "jen", name: "Jen", quickLine: "Birthday 2 January · phone at bedtime" },
  { id: "emilia", name: "Emilia", quickLine: "No reminders yet" },
  { id: "jack", name: "Jack", quickLine: "No reminders yet" },
];

interface Props {
  onOpenPerson: (personId: string) => void;
  onCapture: () => void;
}

export function HomeScreen({ onOpenPerson, onCapture }: Props) {
  return (
    <View style={styles.root}>
      <Text style={styles.title}>MemoryVault</Text>
      <Text style={styles.subtitle}>You are the centre node.</Text>

      <View
        accessibilityLabel="Graph placeholder. Centre node: you, with Home and Work branches."
        style={styles.graphPlaceholder}
      >
        <Text style={styles.graphText}>You</Text>
        <Text style={styles.graphText}>├── Home → Jen · Emilia · Jack</Text>
        <Text style={styles.graphText}>└── Work</Text>
        <Text style={styles.graphHint}>
          Graph canvas lands with the person quick-view build: pinch zoom,
          focus mode, label modes.
        </Text>
      </View>

      <Text style={styles.section}>People — quick view</Text>
      {PEOPLE.map((person) => (
        <TouchableOpacity
          key={person.id}
          accessibilityLabel={`Open quick view for ${person.name}`}
          accessibilityRole="button"
          onPress={() => onOpenPerson(person.id)}
          style={styles.personRow}
        >
          <Text style={styles.personName}>{person.name}</Text>
          <Text style={styles.personLine}>{person.quickLine}</Text>
        </TouchableOpacity>
      ))}

      <TouchableOpacity
        accessibilityLabel="Add a memory, event or reminder"
        accessibilityRole="button"
        onPress={onCapture}
        style={styles.captureButton}
      >
        <Text style={styles.captureText}>+ Add a memory</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  captureButton: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginTop: 16,
    minHeight: 44,
    justifyContent: "center",
  },
  captureText: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  graphHint: { color: "#9AA7BD", fontSize: 13, marginTop: 8 },
  graphPlaceholder: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 16,
    padding: 16,
  },
  graphText: { color: "#FFFFFF", fontSize: 16 },
  personLine: { color: "#9AA7BD", fontSize: 13 },
  personName: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  personRow: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 8,
    minHeight: 44,
    padding: 12,
  },
  root: { flex: 1, padding: 16 },
  section: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 20 },
  subtitle: { color: "#9AA7BD", fontSize: 14 },
  title: { color: "#FFFFFF", fontSize: 28, fontWeight: "700" },
});
