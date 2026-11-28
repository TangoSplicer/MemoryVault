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
import { AREA_SUGGESTIONS } from "../lib/graph";

/**
 * Home — centre-node setup, areas of life, people, and the way into
 * the graph.
 *
 * The vault starts EMPTY. No centre node, no branches, no people are
 * pre-filled — the user sets the centre node up himself and adds areas
 * and people himself. Area suggestions (Work, Home, …) are offered as
 * tappable chips that fill the input; tapping one never adds it.
 */
interface Props {
  onOpenPerson: (personId: string) => void;
  onOpenGraph: () => void;
  onCapture: () => void;
  refresh: () => void;
}

export function HomeScreen({
  onOpenPerson,
  onOpenGraph,
  onCapture,
  refresh,
}: Props) {
  const [centreName, setCentreName] = useState("");
  const [areaName, setAreaName] = useState("");
  const [personName, setPersonName] = useState("");
  const [personAreaId, setPersonAreaId] = useState<string | undefined>(
    undefined,
  );
  const [error, setError] = useState("");

  const centre = vaultStore.centre();
  const branches = vaultStore.branches();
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

  function addArea() {
    setError("");
    try {
      vaultStore.addBranch(areaName);
      setAreaName("");
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add that area.");
    }
  }

  function addPerson() {
    setError("");
    try {
      vaultStore.addPerson(personName, personAreaId);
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
          <TouchableOpacity
            accessibilityLabel="Open the graph"
            accessibilityRole="button"
            onPress={onOpenGraph}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>Open graph</Text>
          </TouchableOpacity>

          <Text style={styles.section}>Areas of life</Text>
          {branches.length === 0 ? (
            <Text style={styles.body}>
              No areas yet. Add one below — Work, Home, or something of
              your own. Areas sit under you as the centre node, and people
              sit under an area.
            </Text>
          ) : (
            branches.map((branch) => (
              <View key={branch.id} style={styles.personRow}>
                <Text style={styles.personName}>{branch.title}</Text>
                <Text style={styles.personLine}>
                  {vaultStore.peopleInBranch(branch.id).length}{" "}
                  {vaultStore.peopleInBranch(branch.id).length === 1
                    ? "person"
                    : "people"}
                </Text>
              </View>
            ))
          )}
          <Text style={styles.label}>Suggestions — tap to fill in</Text>
          <View style={styles.chipRow}>
            {AREA_SUGGESTIONS.map((suggestion) => (
              <TouchableOpacity
                key={suggestion}
                accessibilityLabel={`Use ${suggestion} as the area name`}
                accessibilityRole="button"
                onPress={() => setAreaName(suggestion)}
                style={styles.chip}
              >
                <Text style={styles.chipText}>{suggestion}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput
            accessibilityLabel="Name of an area of life to add"
            onChangeText={setAreaName}
            placeholder="Add an area — Work, Home, or your own"
            placeholderTextColor="#9AA7BD"
            style={styles.input}
            value={areaName}
          />
          <TouchableOpacity
            accessibilityLabel="Add this area to the vault"
            accessibilityRole="button"
            onPress={addArea}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>+ Add area</Text>
          </TouchableOpacity>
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
          {branches.length > 0 ? (
            <>
              <Text style={styles.label}>
                Under which area? (optional)
              </Text>
              <View style={styles.chipRow}>
                <TouchableOpacity
                  accessibilityLabel="Add this person with no area"
                  accessibilityRole="button"
                  onPress={() => setPersonAreaId(undefined)}
                  style={[
                    styles.chip,
                    personAreaId === undefined ? styles.chipOn : undefined,
                  ]}
                >
                  <Text style={styles.chipText}>No area</Text>
                </TouchableOpacity>
                {branches.map((branch) => (
                  <TouchableOpacity
                    key={branch.id}
                    accessibilityLabel={`Add this person under ${branch.title}`}
                    accessibilityRole="button"
                    onPress={() => setPersonAreaId(branch.id)}
                    style={[
                      styles.chip,
                      personAreaId === branch.id ? styles.chipOn : undefined,
                    ]}
                  >
                    <Text style={styles.chipText}>{branch.title}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          ) : null}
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
  chip: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginRight: 8,
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  chipOn: { backgroundColor: "#2A4A7F" },
  chipRow: { flexDirection: "row", flexWrap: "wrap" },
  chipText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  error: { color: "#FF9A9A", fontSize: 14, marginTop: 12 },
  input: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    color: "#FFFFFF",
    fontSize: 16,
    marginTop: 16,
    minHeight: 44,
    padding: 12,
  },
  label: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 20 },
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
