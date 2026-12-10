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
import { Accordion } from "../components/Accordion";
import { SelectDropdown } from "../components/SelectDropdown";
import type { VaultNode } from "../lib/types";

/**
 * People — the people list, areas of life, and family groups.
 *
 * Search at the top filters the list by name. Each row shows the
 * person's areas, the family groups they belong to, whether they
 * are on the family tree, and the quick line (things to remember,
 * next event); tap a row to open their quick view. "+ Add person"
 * takes a name and an area picker as a dropdown — areas and family
 * groups together, tap more than one, or none.
 *
 * Areas of life live here as a collapsible section: add (from
 * suggestions or your own name), rename, or remove (two-step —
 * removing an area never removes its people, they just lose it).
 * Family groups live here too, with their owner and member count;
 * tapping a group opens the Graph focused on it. Removing a group
 * mirrors removing an area; renaming works the same way.
 *
 * The vault starts EMPTY. No people or areas are pre-filled.
 */
interface Props {
  onOpenPerson: (personId: string) => void;
  /** Open the Graph focused on one family group. */
  onOpenGraph: (groupId: string) => void;
  /** Called with the Undo label after a delete, so the app can offer Undo. */
  onDeleted: (label: string) => void;
  refresh: () => void;
}

export function PeopleScreen({
  onOpenPerson,
  onOpenGraph,
  onDeleted,
  refresh,
}: Props) {
  const [query, setQuery] = useState("");
  const [personName, setPersonName] = useState("");
  // Areas and groups a new person belongs to — multi-select, empty
  // means no area and no group.
  const [personBranchIds, setPersonBranchIds] = useState<string[]>([]);
  const [areaName, setAreaName] = useState("");
  const [error, setError] = useState("");
  const [confirmRemoveBranch, setConfirmRemoveBranch] = useState<string | null>(null);
  const [renameBranchId, setRenameBranchId] = useState<string | null>(null);
  const [renameBranchName, setRenameBranchName] = useState("");

  const centre = vaultStore.centre();
  const branches = vaultStore.branches();
  const topBranches = vaultStore.topLevelBranches();
  const groups = vaultStore.familyGroups();
  const people = vaultStore.people();
  const cleanQuery = query.trim().toLowerCase();
  const shownPeople =
    cleanQuery === ""
      ? people
      : people.filter((p) => p.title.toLowerCase().includes(cleanQuery));

  function togglePersonBranch(branchId: string) {
    setPersonBranchIds((prev) =>
      prev.includes(branchId)
        ? prev.filter((id) => id !== branchId)
        : [...prev, branchId],
    );
  }

  function addPerson() {
    setError("");
    try {
      vaultStore.addPerson(personName, personBranchIds);
      setPersonName("");
      setPersonBranchIds([]);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add that person.");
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

  function removeBranch(branchId: string) {
    const label = vaultStore.deleteNode(branchId);
    setConfirmRemoveBranch(null);
    onDeleted(label);
    refresh();
  }

  function saveRename(branchId: string) {
    setError("");
    try {
      vaultStore.renameBranch(branchId, renameBranchName);
      setRenameBranchId(null);
      setRenameBranchName("");
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not rename that.");
    }
  }

  function branchRow(branch: VaultNode, opts: { isGroup: boolean }) {
    const count = vaultStore.peopleInBranch(branch.id).length;
    const owner = opts.isGroup
      ? vaultStore.node(branch.parentId ?? "")
      : undefined;
    const renaming = renameBranchId === branch.id;
    const confirming = confirmRemoveBranch === branch.id;
    return (
      <View key={branch.id} style={styles.personRow}>
        <Text style={styles.personName}>{branch.title}</Text>
        <Text style={styles.personLine}>
          {count} {count === 1 ? "person" : "people"}
          {owner ? ` · owned by ${owner.title}` : ""}
          {opts.isGroup ? " · family group" : ""}
        </Text>
        {opts.isGroup ? (
          <TouchableOpacity
            accessibilityLabel={`Open the graph focused on ${branch.title}`}
            accessibilityRole="button"
            onPress={() => onOpenGraph(branch.id)}
            style={styles.removeButton}
          >
            <Text style={styles.editText}>Open in graph</Text>
          </TouchableOpacity>
        ) : null}
        {renaming ? (
          <>
            <TextInput
              accessibilityLabel={`New name for ${branch.title}`}
              onChangeText={setRenameBranchName}
              placeholder="New name"
              placeholderTextColor="#9AA7BD"
              style={styles.input}
              value={renameBranchName}
            />
            <TouchableOpacity
              accessibilityLabel={`Save the new name for ${branch.title}`}
              accessibilityRole="button"
              onPress={() => saveRename(branch.id)}
              style={styles.captureButton}
            >
              <Text style={styles.captureText}>Save name</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityLabel="Keep the old name"
              accessibilityRole="button"
              onPress={() => {
                setRenameBranchId(null);
                setRenameBranchName("");
              }}
              style={styles.removeButton}
            >
              <Text style={styles.editText}>Cancel</Text>
            </TouchableOpacity>
          </>
        ) : (
          <TouchableOpacity
            accessibilityLabel={`Rename ${branch.title}`}
            accessibilityRole="button"
            onPress={() => {
              setRenameBranchId(branch.id);
              setRenameBranchName(branch.title);
            }}
            style={styles.removeButton}
          >
            <Text style={styles.editText}>Rename</Text>
          </TouchableOpacity>
        )}
        {confirming ? (
          <>
            <Text style={styles.body}>
              Removing this {opts.isGroup ? "group" : "area"} does not
              remove the people in it — they just lose this{" "}
              {opts.isGroup ? "group" : "area"}.
            </Text>
            <TouchableOpacity
              accessibilityLabel={`Remove ${branch.title}`}
              accessibilityRole="button"
              onPress={() => removeBranch(branch.id)}
              style={styles.removeButton}
            >
              <Text style={styles.removeText}>Remove {branch.title}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityLabel="Keep it"
              accessibilityRole="button"
              onPress={() => setConfirmRemoveBranch(null)}
              style={styles.removeButton}
            >
              <Text style={styles.editText}>Keep it</Text>
            </TouchableOpacity>
          </>
        ) : (
          <TouchableOpacity
            accessibilityLabel={`Remove ${branch.title}`}
            accessibilityRole="button"
            onPress={() => setConfirmRemoveBranch(branch.id)}
            style={styles.removeButton}
          >
            <Text style={styles.removeText}>Remove…</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  }

  if (!centre) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <Text style={styles.title}>People</Text>
        <Text style={styles.body}>
          Your vault is empty. Set yourself up as the centre node from
          Today first, then add people here.
        </Text>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>People</Text>

      <TextInput
        accessibilityLabel="Search people by name"
        onChangeText={setQuery}
        placeholder="Search people…"
        placeholderTextColor="#9AA7BD"
        style={styles.input}
        value={query}
      />

      {/* Add a person sits above the list, not below it: with
          twenty people in the vault the old position meant
          scrolling past all of them to add one. */}
      <Text style={styles.label}>Add a person</Text>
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
            Under which areas or families? (optional — tap more than one)
          </Text>
          <SelectDropdown
            placeholder="No area — pick areas or families…"
            label="Pick areas or families for this person"
            value=""
            onSelect={() => {}}
            searchable
            multi
            values={personBranchIds}
            onToggle={togglePersonBranch}
            options={branches.map((b) => ({
              value: b.id,
              label: vaultStore.isFamilyGroup(b)
                ? `${b.title} (family)`
                : b.title,
            }))}
          />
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

      {shownPeople.length === 0 ? (
        <Text style={styles.body}>
          {people.length === 0
            ? "No people in your vault yet. Add the first person above — then you can save memories, events and things to remember for them."
            : `Nobody matches “${query.trim()}”.`}
        </Text>
      ) : (
        shownPeople.map((person) => {
          const areas = vaultStore.branchesOfPerson(person.id);
          const personGroups = vaultStore.groupsOfPerson(person.id);
          const topAreas = areas.filter((a) => !vaultStore.isFamilyGroup(a));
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
                {topAreas.length > 0
                  ? `${topAreas.map((a) => a.title).join(", ")} · `
                  : ""}
                {personGroups.length > 0
                  ? `In ${personGroups.map((g) => g.title).join(", ")} · `
                  : ""}
                {vaultStore.isOnTree(person.id) ? "On the family tree · " : ""}
                {vaultStore.quickLine(person.id)}
              </Text>
            </TouchableOpacity>
          );
        })
      )}

      <Accordion
        title={`Areas of life (${topBranches.length})`}
        hasSomething={topBranches.length > 0}
      >
        {topBranches.length === 0 ? (
          <Text style={styles.body}>
            No areas yet. Add one below — Work, Home, or something of
            your own. Areas sit under you as the centre node, and people
            can sit under one or more areas.
          </Text>
        ) : (
          topBranches.map((branch) => branchRow(branch, { isGroup: false }))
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
      </Accordion>

      <Accordion
        title={`Family groups (${groups.length})`}
        hasSomething={groups.length > 0}
      >
        {groups.length === 0 ? (
          <Text style={styles.body}>
            No family groups yet. A group is a separate household
            owned by one person — "Joshua&apos;s Family", for example.
            Create one from that person&apos;s quick view, under
            Families.
          </Text>
        ) : (
          groups.map((group) => branchRow(group, { isGroup: true }))
        )}
      </Accordion>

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
  chipRow: { flexDirection: "row", flexWrap: "wrap" },
  chipText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  content: { padding: 16, paddingBottom: 24 },
  editText: { color: "#9AA7BD", fontSize: 14 },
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
  removeButton: { minHeight: 44, justifyContent: "center", marginTop: 4 },
  removeText: { color: "#E8836B", fontSize: 14 },
  root: { flex: 1 },
  title: { color: "#FFFFFF", fontSize: 28, fontWeight: "700" },
});
