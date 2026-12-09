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
import { isoToUK } from "../lib/dates";
import { EMPTY_FILTERS, type GraphFilters } from "../lib/graph";
import { SelectDropdown } from "../components/SelectDropdown";
import type { VaultNode } from "../lib/types";

/**
 * Search — one place to find things in the vault.
 *
 * Plain text, case insensitive, on the phone, offline, over the
 * vault as it is: titles, notes and tags on memories, events and
 * things to remember, and people by name. Each hit says who it
 * belongs to, so a tap opens it where it lives — a person's quick
 * view, or Home for something that is just for you. Kind and
 * family-group filters narrow the hits, and a hit in a family
 * group says so ("In Josh's Family"), the way it already says
 * which area it is in. An area or family-group hit opens in the
 * Graph, focused on it.
 *
 * Tags are listed below the search box, most used first, with how
 * many memories carry each one. Tapping a tag searches for it.
 * Nothing is pre-filled: the tag list only shows tags the user has
 * actually added.
 */
interface Props {
  initialQuery?: string;
  onOpenPerson: (personId: string) => void;
  onOpenHome: () => void;
  /** Open the Graph with filters — for area and family-group hits. */
  onOpenGraph: (filters: GraphFilters) => void;
}

const KIND_LABELS: Record<string, string> = {
  memory: "Memory",
  event: "Event",
  reminder: "Thing to remember",
  person: "Person",
  branch: "Area / family group",
};

function ownersLabel(owners: VaultNode[]): string {
  if (owners.length === 0) return "Just for me";
  const centre = vaultStore.centre();
  return owners
    .map((o) => (centre && o.id === centre.id ? "Just for me" : o.title))
    .join(", ");
}

function groupsLabel(groups: VaultNode[]): string {
  if (groups.length === 0) return "";
  return `In ${groups.map((g) => g.title).join(", ")}`;
}

export function SearchScreen({ initialQuery, onOpenPerson, onOpenHome, onOpenGraph }: Props) {
  const [query, setQuery] = useState(initialQuery ?? "");
  const [kindFilter, setKindFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const allHits = vaultStore.search(query);
  const tags = vaultStore.allTags();
  const groups = vaultStore.familyGroups();
  // Kind and group filters narrow the text hits — they never add
  // anything the search itself did not find.
  const hits = allHits.filter((hit) => {
    if (kindFilter !== "" && hit.node.kind !== kindFilter) return false;
    if (
      groupFilter !== "" &&
      !hit.groups.some((g) => g.id === groupFilter)
    ) {
      return false;
    }
    return true;
  });

  function openHit(hit: { node: VaultNode; owners: VaultNode[]; groups: VaultNode[] }) {
    if (hit.node.kind === "person") {
      onOpenPerson(hit.node.id);
      return;
    }
    if (hit.node.kind === "branch") {
      // An area or a family group opens in the Graph, focused on it.
      if (vaultStore.isFamilyGroup(hit.node)) {
        onOpenGraph({ ...EMPTY_FILTERS, groups: [hit.node.id] });
      } else {
        onOpenGraph({ ...EMPTY_FILTERS, areas: [hit.node.id] });
      }
      return;
    }
    const person = hit.owners.find((o) => o.kind === "person");
    if (person) {
      onOpenPerson(person.id);
    } else {
      onOpenHome();
    }
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Search your vault</Text>
      <Text style={styles.body}>
        Titles, notes and tags — memories, events, things to remember,
        and people. Everything stays on this phone.
      </Text>
      <TextInput
        accessibilityLabel="Search your vault"
        onChangeText={setQuery}
        placeholder="Search — a word, a name, a tag"
        placeholderTextColor="#9AA7BD"
        style={styles.input}
        value={query}
      />

      <Text style={styles.label}>Kind</Text>
      <SelectDropdown
        placeholder="All kinds"
        label="Filter search by kind"
        value={kindFilter}
        onSelect={setKindFilter}
        options={[
          { value: "", label: "All kinds" },
          { value: "memory", label: "Memory" },
          { value: "event", label: "Event" },
          { value: "reminder", label: "Thing to remember" },
          { value: "person", label: "Person" },
          { value: "branch", label: "Area / family group" },
        ]}
      />
      {groups.length > 0 ? (
        <>
          <Text style={styles.label}>Family group</Text>
          <SelectDropdown
            placeholder="All family groups"
            label="Filter search by family group"
            value={groupFilter}
            onSelect={setGroupFilter}
            searchable
            options={[
              { value: "", label: "All family groups" },
              ...groups.map((g) => ({ value: g.id, label: g.title })),
            ]}
          />
        </>
      ) : null}

      {tags.length > 0 ? (
        <>
          <Text style={styles.label}>Tags</Text>
          <View style={styles.chipRow}>
            {tags.map(({ tag, count }) => (
              <TouchableOpacity
                key={tag.toLowerCase()}
                accessibilityLabel={`Search for tag ${tag}, ${count} ${count === 1 ? "memory" : "memories"}`}
                accessibilityRole="button"
                onPress={() => setQuery(tag)}
                style={[styles.chip, query.toLowerCase() === tag.toLowerCase() ? styles.chipOn : undefined]}
              >
                <Text style={styles.chipText}>
                  {tag} · {count}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </>
      ) : null}

      {query.trim() === "" ? (
        <Text style={styles.body}>
          Type above to search. Or tap a tag to see every memory with
          it.
        </Text>
      ) : hits.length === 0 ? (
        <Text style={styles.body}>Nothing matches “{query.trim()}”.</Text>
      ) : (
        <>
          <Text style={styles.label}>
            {hits.length} {hits.length === 1 ? "match" : "matches"}
          </Text>
          {hits.map(({ node, owners, groups: hitGroups }) => (
            <TouchableOpacity
              key={node.id}
              accessibilityLabel={`Open ${node.title}`}
              accessibilityRole="button"
              onPress={() => openHit({ node, owners, groups: hitGroups })}
              style={styles.hitRow}
            >
              <Text style={styles.hitTitle}>
                {node.kind === "memory" && node.pinned ? "★ " : ""}
                {node.title}
              </Text>
              <Text style={styles.hitDetail}>
                {KIND_LABELS[node.kind] ?? node.kind} ·{" "}
                {node.kind === "person"
                  ? vaultStore.quickLine(node.id)
                  : node.kind === "branch"
                    ? vaultStore.isFamilyGroup(node)
                      ? `Family group · owned by ${vaultStore.node(node.parentId ?? "")?.title ?? "someone"}`
                      : `${vaultStore.peopleInBranch(node.id).length} people in this area`
                    : ownersLabel(owners)}
                {node.date !== "" ? ` · ${isoToUK(node.date)}` : ""}
                {node.happenedDate !== "" ? ` · Happened ${isoToUK(node.happenedDate)}` : ""}
                {node.kind === "memory" && node.tags.length > 0
                  ? ` · ${node.tags.join(", ")}`
                  : ""}
              </Text>
              {hitGroups.length > 0 ? (
                <Text style={styles.hitDetail}>{groupsLabel(hitGroups)}</Text>
              ) : null}
              {node.note !== "" ? (
                <Text style={styles.hitDetail}>{node.note}</Text>
              ) : null}
            </TouchableOpacity>
          ))}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { color: "#9AA7BD", fontSize: 14, marginTop: 4 },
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
  content: { padding: 16, paddingBottom: 24 },
  hitDetail: { color: "#9AA7BD", fontSize: 13, marginTop: 2 },
  hitRow: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 8,
    padding: 12,
  },
  hitTitle: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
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
  root: { flex: 1 },
  title: { color: "#FFFFFF", fontSize: 28, fontWeight: "700" },
});
