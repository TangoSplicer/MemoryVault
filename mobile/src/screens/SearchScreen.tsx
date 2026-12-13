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
import { Accordion } from "../components/Accordion";
import { buildTimeline, type TimelineEntry } from "../lib/timeline";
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
 *
 * The timeline of family events (0.9.0) lives here too, as a
 * collapsed section under the search — no new tab for one list.
 * Births, deaths, dated events and memories with a happened date,
 * in date order, narrowable to one area or family group. Undated
 * items are excluded and the section says so; relationships
 * (marriages included) carry no date in the app, so none are
 * placed and no marriage date is invented.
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
  if (owners.length === 0) return "No owner recorded";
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
  const [timelineBranch, setTimelineBranch] = useState("");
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

  const branches = [
    ...vaultStore.topLevelBranches(),
    ...vaultStore.familyGroups(),
  ];
  const timeline = buildTimeline(
    vaultStore.allNodes(),
    vaultStore.allEdges(),
    vaultStore.relationships().length,
    { branchId: timelineBranch },
  );
  const timelineYears: { year: string; entries: TimelineEntry[] }[] = [];
  for (const entry of timeline.entries) {
    const year = entry.date.slice(0, 4);
    const last = timelineYears[timelineYears.length - 1];
    if (last && last.year === year) last.entries.push(entry);
    else timelineYears.push({ year, entries: [entry] });
  }

  function openTimelineEntry(entry: TimelineEntry) {
    const personId = entry.personIds[0];
    if (personId) onOpenPerson(personId);
    else onOpenHome();
  }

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


      <Accordion
        title={`Timeline of family events (${timeline.entries.length})`}
        hasSomething={false}
      >
        <Text style={styles.body}>
          Births, deaths, dated events and memories with a happened
          date, oldest first. Anything with no date is left out —
          {timeline.undated.memories > 0
            ? ` ${timeline.undated.memories} ${timeline.undated.memories === 1 ? "memory has" : "memories have"} no happened date`
            : ""}
          {timeline.undated.events > 0
            ? `${timeline.undated.memories > 0 ? " and" : ""} ${timeline.undated.events} ${timeline.undated.events === 1 ? "event has" : "events have"} no date`
            : ""}
          {timeline.undated.memories === 0 && timeline.undated.events === 0
            ? " nothing dated is missing"
            : ""}
          . Relationships, marriages included, have no date in the
          app, so they cannot be placed here and no date is guessed
          for them. A yearly event appears once, on its saved date.
          {timelineBranch !== ""
            ? " The undated counts above are for the whole vault, not just this area or group."
            : ""}
        </Text>
        {branches.length > 0 ? (
          <>
            <Text style={styles.label}>Area or family group</Text>
            <SelectDropdown
              placeholder="The whole vault"
              label="Filter the timeline by area or family group"
              value={timelineBranch}
              onSelect={setTimelineBranch}
              searchable
              options={[
                { value: "", label: "The whole vault" },
                ...branches.map((b) => ({ value: b.id, label: b.title })),
              ]}
            />
          </>
        ) : null}
        {timeline.entries.length === 0 ? (
          <Text style={styles.body}>
            Nothing dated to show yet. Add a birth date to a person,
            a date to an event, or a happened date to a memory, and
            it will appear here in date order.
          </Text>
        ) : (
          timelineYears.map(({ year, entries }) => (
            <View key={year}>
              <Text style={styles.timelineYear}>{year}</Text>
              {entries.map((entry) => (
                <TouchableOpacity
                  key={entry.id}
                  accessibilityLabel={`${entry.title}, ${isoToUK(entry.date)}`}
                  accessibilityRole="button"
                  onPress={() => openTimelineEntry(entry)}
                  style={styles.hitRow}
                >
                  <Text style={styles.hitTitle}>{entry.title}</Text>
                  <Text style={styles.hitDetail}>
                    {isoToUK(entry.date)} ·{" "}
                    {entry.kind === "birth"
                      ? "Born"
                      : entry.kind === "death"
                        ? "Died"
                        : entry.kind === "event"
                          ? entry.recursYearly
                            ? "Event, every year"
                            : "Event"
                          : "Memory"}{" "}
                    · {entry.detail}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          ))
        )}
      </Accordion>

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
  timelineYear: {
    color: "#FFD166",
    fontSize: 18,
    fontWeight: "700",
    marginTop: 16,
  },
  root: { flex: 1 },
  title: { color: "#FFFFFF", fontSize: 28, fontWeight: "700" },
});
