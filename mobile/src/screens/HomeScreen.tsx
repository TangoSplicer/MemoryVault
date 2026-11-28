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
import { todayISO } from "../lib/dates";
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
  // Areas a new person belongs to — multi-select: a person can sit
  // under several areas at once (e.g. Home and Work). Empty = no area.
  const [personAreaIds, setPersonAreaIds] = useState<string[]>([]);
  // Areas section is collapsed by default: a long list of area rows
  // was something to scroll past every time. Collapsed, it is one
  // compact row of chips; tap the heading to expand and manage areas.
  const [areasOpen, setAreasOpen] = useState(false);
  const [error, setError] = useState("");

  const centre = vaultStore.centre();
  const branches = vaultStore.branches();
  const people = vaultStore.people();
  // Items with notifications switched on, due today. This is the
  // in-app reminder surface — shown when the app is opened. System
  // notifications are not wired up yet (see the note in the section).
  // Today is the phone's LOCAL date: the old UTC date could be a
  // different day from the date on the phone, so an item due today
  // would never match and the section never appeared.
  const today = todayISO();
  const dueToday = centre ? vaultStore.dueItems(today) : [];

  function togglePersonArea(areaId: string) {
    setPersonAreaIds((prev) =>
      prev.includes(areaId)
        ? prev.filter((id) => id !== areaId)
        : [...prev, areaId],
    );
  }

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
      vaultStore.addPerson(personName, personAreaIds);
      setPersonName("");
      setPersonAreaIds([]);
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

          <TouchableOpacity
            accessibilityLabel={
              areasOpen ? "Hide areas of life" : "Show areas of life"
            }
            accessibilityRole="button"
            onPress={() => setAreasOpen((o) => !o)}
            style={styles.sectionHeader}
          >
            <Text style={styles.section}>
              {areasOpen ? "▾" : "▸"} Areas of life ({branches.length})
            </Text>
          </TouchableOpacity>
          {areasOpen ? (
            <>
              {branches.length === 0 ? (
                <Text style={styles.body}>
                  No areas yet. Add one below — Work, Home, or something of
                  your own. Areas sit under you as the centre node, and people
                  can sit under one or more areas.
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
          ) : branches.length === 0 ? (
            <Text style={styles.body}>
              No areas yet — tap the heading above to add one.
            </Text>
          ) : (
            // Collapsed: one compact row of area chips, no long list
            // to scroll past. Tap the heading to expand and manage.
            <View style={styles.chipRow}>
              {branches.map((branch) => (
                <View key={branch.id} style={styles.chip}>
                  <Text style={styles.chipText}>
                    {branch.title} ·{" "}
                    {vaultStore.peopleInBranch(branch.id).length}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {dueToday.length > 0 ? (
            <>
              <Text style={styles.section}>Due today — reminders</Text>
              {dueToday.map(({ item, people: itemPeople }) => (
                <View key={item.id} style={styles.personRow}>
                  <Text style={styles.personName}>{item.title}</Text>
                  <Text style={styles.personLine}>
                    {item.kind === "event" ? "Event" : "Thing to remember"} ·{" "}
                    {itemPeople.map((p) => p.title).join(", ")}
                  </Text>
                </View>
              ))}
              <Text style={styles.body}>
                These are shown here when you open the app. System
                notifications are not wired up yet — nothing will pop up
                while the app is closed.
              </Text>
            </>
          ) : null}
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
            people.map((person) => {
              const areas = vaultStore.branchesOfPerson(person.id);
              return (
                <TouchableOpacity
                  key={person.id}
                  accessibilityLabel={`Open quick view for ${person.title}`}
                  accessibilityRole="button"
                  onPress={() => onOpenPerson(person.id)}
                  style={styles.personRow}
                >
                  <Text style={styles.personName}>{person.title}</Text>
                  <Text style={styles.personLine}>
                    {areas.length > 0
                      ? `${areas.map((a) => a.title).join(", ")} · `
                      : ""}
                    {vaultStore.quickLine(person.id)}
                  </Text>
                </TouchableOpacity>
              );
            })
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
                Under which areas? (optional — tap more than one)
              </Text>
              <View style={styles.chipRow}>
                <TouchableOpacity
                  accessibilityLabel="Add this person with no area"
                  accessibilityRole="button"
                  onPress={() => setPersonAreaIds([])}
                  style={[
                    styles.chip,
                    personAreaIds.length === 0 ? styles.chipOn : undefined,
                  ]}
                >
                  <Text style={styles.chipText}>
                    {personAreaIds.length === 0 ? "✓ " : ""}No area
                  </Text>
                </TouchableOpacity>
                {branches.map((branch) => {
                  const selected = personAreaIds.includes(branch.id);
                  return (
                    <TouchableOpacity
                      key={branch.id}
                      accessibilityLabel={
                        selected
                          ? `${branch.title}, selected for this person`
                          : `Add this person under ${branch.title}`
                      }
                      accessibilityRole="button"
                      onPress={() => togglePersonArea(branch.id)}
                      style={[
                        styles.chip,
                        selected ? styles.chipOn : undefined,
                      ]}
                    >
                      <Text style={styles.chipText}>
                        {selected ? "✓ " : ""}
                        {branch.title}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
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
  sectionHeader: { marginTop: 20, minHeight: 44, justifyContent: "center" },
  root: { flex: 1 },
  content: { padding: 16, paddingBottom: 24 },
  section: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 20 },
  subtitle: { color: "#9AA7BD", fontSize: 14 },
  title: { color: "#FFFFFF", fontSize: 28, fontWeight: "700" },
});
