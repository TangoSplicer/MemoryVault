import { useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { vaultStore } from "../lib/store";

/**
 * Home — centre-node graph placeholder, plus the way into the vault.
 *
 * The vault starts EMPTY. No centre node, no branches, no people are
 * pre-filled — the user sets the centre node up himself and adds people
 * himself. The graph canvas (pinch zoom, focus mode, label modes) replaces
 * the placeholder box later; the person list below it is the way to reach
 * a quick view, and stays as a fallback even once the canvas lands.
 */
interface Props {
  onOpenPerson: (personId: string) => void;
  onCapture: () => void;
  refresh: () => void;
}

export function HomeScreen({ onOpenPerson, onCapture, refresh }: Props) {
  const [centreName, setCentreName] = useState("");
  const [personName, setPersonName] = useState("");
  const [error, setError] = useState("");

  const centre = vaultStore.centre();
  const people = vaultStore.people();

  function setupCentre() {
    setError("");
    try {
      vaultStore.addCentre(centreName);
      setCentreName("");
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not set that up.");
    }
  }

  function addPerson() {
    setError("");
    try {
      vaultStore.addPerson(personName);
      setPersonName("");
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add that person.");
    }
  }

  // Scrollable so nothing is unreachable when the content is taller
  // than the screen: the top/bottom safe-area insets are applied by
  // App, this just lets the content scroll within them.
  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
    >
      <Text style={styles.title}>MemoryVault</Text>

      {centre ? (
        <>
          <Text style={styles.subtitle}>
            {centre.title} is the centre node.
          </Text>
          <View
            accessibilityLabel="Graph placeholder. Centre node set up, with branches and people to add."
            style={styles.graphPlaceholder}
          >
            <Text style={styles.graphText}>{centre.title}</Text>
            <Text style={styles.graphHint}>
              Graph canvas lands next: pinch zoom, focus mode, label modes.
            </Text>
          </View>
        </>
      ) : (
        <>
          <Text style={styles.subtitle}>
            Your vault is empty. Set yourself up as the centre node first.
          </Text>
          <TextInput
            accessibilityLabel="Your name, for the centre node"
            onChangeText={setCentreName}
            placeholder="Your name"
            placeholderTextColor="#9AA7BD"
            style={styles.input}
            value={centreName}
          />
          <TouchableOpacity
            accessibilityLabel="Set up my centre node"
            accessibilityRole="button"
            onPress={setupCentre}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>Set up my centre node</Text>
          </TouchableOpacity>
        </>
      )}

      {centre ? (
        <>
          <Text style={styles.section}>People — quick view</Text>
          {people.length === 0 ? (
            <Text style={styles.body}>
              No people in your vault yet. Add the first person below — then
              you can save memories, events and things to remember for them.
            </Text>
          ) : (
            people.map((person) => (
              <TouchableOpacity
                key={person.id}
                accessibilityLabel={`Open quick view for ${person.title}`}
                accessibilityRole="button"
                onPress={() => onOpenPerson(person.id)}
                style={styles.personRow}
              >
                <Text style={styles.personName}>{person.title}</Text>
                <Text style={styles.personLine}>
                  {vaultStore.quickLine(person.id)}
                </Text>
              </TouchableOpacity>
            ))
          )}

          <TextInput
            accessibilityLabel="Name of a person to add"
            onChangeText={setPersonName}
            placeholder="Add a person — their name"
            placeholderTextColor="#9AA7BD"
            style={styles.input}
            value={personName}
          />
          <TouchableOpacity
            accessibilityLabel="Add this person to the vault"
            accessibilityRole="button"
            onPress={addPerson}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>+ Add person</Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityLabel="Add a memory, event or reminder"
            accessibilityRole="button"
            onPress={onCapture}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>+ Add a memory</Text>
          </TouchableOpacity>
        </>
      ) : null}

      {error !== "" ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { color: "#9AA7BD", fontSize: 14, marginTop: 4 },
  captureButton: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginTop: 16,
    minHeight: 44,
    justifyContent: "center",
  },
  captureText: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  error: { color: "#FF9A9A", fontSize: 14, marginTop: 12 },
  graphHint: { color: "#9AA7BD", fontSize: 13, marginTop: 8 },
  graphPlaceholder: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 16,
    padding: 16,
  },
  graphText: { color: "#FFFFFF", fontSize: 16 },
  input: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    color: "#FFFFFF",
    fontSize: 16,
    marginTop: 16,
    minHeight: 44,
    padding: 12,
  },
  personLine: { color: "#9AA7BD", fontSize: 13 },
  personName: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  personRow: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 8,
    minHeight: 44,
    padding: 12,
  },
  root: { flex: 1 },
  content: { padding: 16, paddingBottom: 24 },
  section: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 20 },
  subtitle: { color: "#9AA7BD", fontSize: 14 },
  title: { color: "#FFFFFF", fontSize: 28, fontWeight: "700" },
});
