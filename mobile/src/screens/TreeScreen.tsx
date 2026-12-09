import { useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { vaultStore } from "../lib/store";
import {
  descendantIds,
  generationLabel,
  lifeDatesLabel,
  pedigreeGenerations,
} from "../lib/family";
import { PersonPicker } from "../components/PersonPicker";
import { SelectDropdown } from "../components/SelectDropdown";

/**
 * Family tree — the pedigree view.
 *
 * A normal family tree: generations top-down — great-grandparents
 * at the top, then grandparents, parents, the focal person's own
 * generation, children, grandchildren and beyond as they are
 * added. Partners sit beside the person they are partnered to, on
 * the same generation row. Only people on the family tree are
 * shown (plus the focal person, who the tree is viewed from).
 * Tap a person to open their quick view.
 *
 * Generations are worked out from the relationships alone (see
 * lib/family.ts): a mother sits one generation above her child, a
 * grandmother two above, a daughter one below. Nothing is
 * invented — someone with no parents recorded simply has no row
 * above them. By default the view shows back to great-grandparents
 * (three generations up); if earlier generations exist, "Show
 * earlier generations" reveals them. Downwards there is no cap:
 * children, grandchildren and beyond appear as they are added.
 *
 * Collapse, two ways: tap the ▾ beside a parent to hide or show
 * their descendants, or tap a generation heading to hide or show
 * that whole generation. Birth and death years show on each node
 * ("b. 1990", "d. 2020"), and siblings sit in age order — earliest
 * birth first, no birth date recorded sorts last. Filters narrow
 * the tree to one person's ancestors or descendants, and a toggle
 * leaves spouses' families out (bloodline plus partners only).
 * Each node also shows the family groups the person belongs to,
 * and how they relate to the focal person — with the note on that
 * relationship, when one was written.
 */

interface Props {
  focalId?: string;
  onOpenPerson: (personId: string) => void;
  onOpenHome: () => void;
  onOpenBuilder: (focalId?: string) => void;
}

/** Generations up shown by default: back to great-grandparents. */
const DEFAULT_UP = 3;

type FilterMode = "all" | "ancestors" | "descendants";

export function TreeScreen({ focalId, onOpenPerson, onOpenHome, onOpenBuilder }: Props) {
  const centre = vaultStore.centre();
  const [focal, setFocal] = useState(focalId ?? (centre ? centre.id : ""));
  const [upShown, setUpShown] = useState(DEFAULT_UP);
  // Collapse by parent: person ids whose descendants are hidden.
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(
    () => new Set(),
  );
  // Collapse by generation: generation numbers whose whole row is hidden.
  const [collapsedGenerations, setCollapsedGenerations] = useState<Set<number>>(
    () => new Set(),
  );
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [filterPersonId, setFilterPersonId] = useState("");
  const [spousesFamilies, setSpousesFamilies] = useState(true);

  const focalNode = focal !== "" ? vaultStore.node(focal) : undefined;
  const people = vaultStore.people();
  const relationships = vaultStore.relationships();
  const { generations, partners } = pedigreeGenerations(
    focal,
    vaultStore.allNodes(),
    relationships,
    {
      mode: filterMode,
      filterPersonId: filterPersonId !== "" ? filterPersonId : undefined,
      includeSpouseFamilies: spousesFamilies,
    },
  );
  const genNumbers = [...generations.keys()].sort((a, b) => a - b);
  const minGen = genNumbers.length > 0 ? genNumbers[0] : 0;
  const visibleGens = genNumbers.filter((g) => g >= -upShown);
  const hasEarlier = minGen < -upShown;

  // Everyone shown, for the collapse counts.
  const shownIds = new Set<string>();
  for (const list of generations.values()) {
    for (const n of list) shownIds.add(n.id);
  }
  // Descendants hidden by the parent collapse: anyone who is a
  // descendant of a collapsed parent (not the parent themselves).
  const hiddenByParent = new Set<string>();
  for (const parentId of collapsedParents) {
    for (const id of descendantIds(parentId, relationships)) {
      if (id !== parentId) hiddenByParent.add(id);
    }
  }

  function toggleParentCollapse(personId: string) {
    setCollapsedParents((prev) => {
      const next = new Set(prev);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });
  }

  function toggleGenerationCollapse(gen: number) {
    setCollapsedGenerations((prev) => {
      const next = new Set(prev);
      if (next.has(gen)) next.delete(gen);
      else next.add(gen);
      return next;
    });
  }

  function changeFocal(nextId: string) {
    setFocal(nextId);
    setUpShown(DEFAULT_UP);
    setCollapsedParents(new Set());
    setCollapsedGenerations(new Set());
  }

  /** How this person relates to the focal person, with the note on that relationship when one was written. */
  function relationToFocal(personId: string): string {
    if (personId === focal || !focalNode) return "";
    const views = vaultStore.relationshipsOf(personId);
    const view = views.find((v) => v.other.id === focal);
    if (!view) return "";
    const { relationship, fromMe } = view;
    const labelLower =
      relationship.label.charAt(0).toLowerCase() + relationship.label.slice(1);
    const phrase = fromMe
      ? `${relationship.label} of ${focalNode.title}`
      : `${focalNode.title} is the ${labelLower} of ${vaultStore.node(personId)?.title ?? "them"}`;
    return relationship.note ? `${phrase} — ${relationship.note}` : phrase;
  }

  if (!centre || !focalNode) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <Text style={styles.title}>Family tree</Text>
        <Text style={styles.body}>
          Your vault is empty, so there is no family tree yet. Set
          yourself up as the centre node from Today first, then add
          family — they will appear here.
        </Text>
        <TouchableOpacity
          accessibilityLabel="Go to Today to set up the vault"
          accessibilityRole="button"
          onPress={onOpenHome}
          style={styles.button}
        >
          <Text style={styles.buttonText}>Go to Today</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Family tree</Text>
      <Text style={styles.body}>
        Generations top-down, as a normal family tree: parents above,
        children below, partners beside their person. Only people on
        the family tree are shown.
      </Text>

      <Text style={styles.label}>View the tree from</Text>
      <PersonPicker
        people={people}
        selectedIds={[focal]}
        multi={false}
        onToggle={(id) => changeFocal(id)}
        centre={centre}
        label="Pick who to view the family tree from"
        placeholder="Pick who to view the tree from…"
      />

      <TouchableOpacity
        accessibilityLabel="Add family around this person"
        accessibilityRole="button"
        onPress={() => onOpenBuilder(focal)}
        style={styles.button}
      >
        <Text style={styles.buttonText}>Add family</Text>
      </TouchableOpacity>

      <Text style={styles.label}>Show</Text>
      <SelectDropdown
        placeholder="The whole tree"
        label="Choose what the tree shows"
        value={filterMode}
        onSelect={(v) => setFilterMode(v as FilterMode)}
        options={[
          { value: "all", label: "The whole tree" },
          { value: "ancestors", label: "Ancestors of…" },
          { value: "descendants", label: "Descendants of…" },
        ]}
      />
      {filterMode !== "all" ? (
        <>
          <Text style={styles.label}>
            {filterMode === "ancestors" ? "Ancestors of" : "Descendants of"}
          </Text>
          <PersonPicker
            people={people}
            selectedIds={filterPersonId !== "" ? [filterPersonId] : [focal]}
            multi={false}
            onToggle={(id) => setFilterPersonId(id)}
            centre={centre}
            label={`Pick whose ${filterMode} to show`}
            placeholder="Pick a person…"
          />
        </>
      ) : null}
      <TouchableOpacity
        accessibilityLabel={
          spousesFamilies
            ? "Spouses' families shown — tap to hide them"
            : "Spouses' families hidden — tap to show them"
        }
        accessibilityRole="button"
        onPress={() => setSpousesFamilies((s) => !s)}
        style={[styles.chip, spousesFamilies ? styles.chipOn : undefined]}
      >
        <Text style={styles.chipText}>
          {spousesFamilies ? "✓ " : ""}Spouses&apos; families
        </Text>
      </TouchableOpacity>
      <Text style={styles.body}>
        {spousesFamilies
          ? "Spouses' families are shown — a partner's parents and siblings appear too."
          : "Spouses' families are hidden — only the bloodline and the partners beside them."}
      </Text>

      {hasEarlier ? (
        <TouchableOpacity
          accessibilityLabel="Show earlier generations of the family tree"
          accessibilityRole="button"
          onPress={() => setUpShown(99)}
          style={styles.button}
        >
          <Text style={styles.buttonText}>Show earlier generations</Text>
        </TouchableOpacity>
      ) : null}

      {visibleGens.length === 0 ? (
        <Text style={styles.body}>
          Nobody on the family tree yet. Add family around{" "}
          {focalNode.title} — everyone added there joins the tree —
          or put someone on the tree from their quick view.
        </Text>
      ) : (
        visibleGens.map((gen) => {
          const row = (generations.get(gen) ?? []).filter(
            (n) => !hiddenByParent.has(n.id),
          );
          const genCollapsed = collapsedGenerations.has(gen);
          const fullRow = generations.get(gen) ?? [];
          return (
            <View key={gen}>
              <TouchableOpacity
                accessibilityLabel={
                  genCollapsed
                    ? `Show ${generationLabel(gen, focalNode.title)}`
                    : `Hide ${generationLabel(gen, focalNode.title)}`
                }
                accessibilityRole="button"
                onPress={() => toggleGenerationCollapse(gen)}
              >
                <Text style={styles.genLabel}>
                  {genCollapsed ? "▸" : "▾"}{" "}
                  {generationLabel(gen, focalNode.title)}
                  {genCollapsed ? ` (${fullRow.length} hidden)` : ""}
                </Text>
              </TouchableOpacity>
              {genCollapsed ? null : (
                <View style={styles.row}>
                  {(() => {
                    // Partners sit beside their person: render each
                    // pair once, as one joined box, instead of two
                    // separate chips.
                    const rendered = new Set<string>();
                    const cells: { key: string; ids: string[] }[] = [];
                    for (const person of row) {
                      if (rendered.has(person.id)) continue;
                      const partnerId = partners.get(person.id);
                      const partner =
                        partnerId !== undefined
                          ? row.find((p) => p.id === partnerId)
                          : undefined;
                      if (partner) {
                        rendered.add(person.id);
                        rendered.add(partner.id);
                        cells.push({ key: `${person.id}+${partner.id}`, ids: [person.id, partner.id] });
                      } else {
                        rendered.add(person.id);
                        cells.push({ key: person.id, ids: [person.id] });
                      }
                    }
                    return cells.map((cell) => (
                      <View
                        key={cell.key}
                        style={cell.ids.length > 1 ? styles.pair : styles.single}
                      >
                        {cell.ids.map((id) => {
                          const person = vaultStore.node(id);
                          if (!person) return null;
                          const dates = lifeDatesLabel(person);
                          const personGroups = vaultStore.groupsOfPerson(id);
                          const relation = relationToFocal(id);
                          const descendants = [...descendantIds(id, relationships)].filter(
                            (d) => d !== id && shownIds.has(d) && !hiddenByParent.has(d),
                          );
                          const isCollapsed = collapsedParents.has(id);
                          const hiddenCount = isCollapsed
                            ? [...descendantIds(id, relationships)].filter(
                                (d) => d !== id && shownIds.has(d),
                              ).length
                            : 0;
                          return (
                            <View key={id} style={styles.personCell}>
                              <TouchableOpacity
                                accessibilityLabel={`Open quick view for ${person.title}`}
                                accessibilityRole="button"
                                onPress={() => onOpenPerson(id)}
                                style={styles.personChip}
                              >
                                <Text style={styles.personText}>{person.title}</Text>
                                {dates !== "" ? (
                                  <Text style={styles.personSub}>{dates}</Text>
                                ) : null}
                                {personGroups.length > 0 ? (
                                  <Text style={styles.personSub}>
                                    {personGroups.map((g) => g.title).join(", ")}
                                  </Text>
                                ) : null}
                                {relation !== "" ? (
                                  <Text style={styles.personSub}>{relation}</Text>
                                ) : null}
                              </TouchableOpacity>
                              {descendants.length > 0 || isCollapsed ? (
                                <TouchableOpacity
                                  accessibilityLabel={
                                    isCollapsed
                                      ? `Show ${person.title}'s descendants`
                                      : `Hide ${person.title}'s descendants`
                                  }
                                  accessibilityRole="button"
                                  onPress={() => toggleParentCollapse(id)}
                                  style={styles.collapseButton}
                                >
                                  <Text style={styles.collapseText}>
                                    {isCollapsed
                                      ? `▸ ${hiddenCount} descendant${hiddenCount === 1 ? "" : "s"} hidden`
                                      : `▾ Hide descendants (${descendants.length})`}
                                  </Text>
                                </TouchableOpacity>
                              ) : null}
                            </View>
                          );
                        })}
                      </View>
                    ));
                  })()}
                </View>
              )}
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { color: "#9AA7BD", fontSize: 14, marginTop: 4 },
  button: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginTop: 12,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  buttonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  chip: {
    alignSelf: "flex-start",
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  chipOn: { backgroundColor: "#2A4A7F" },
  chipText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  collapseButton: {
    alignItems: "center",
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  collapseText: { color: "#9AA7BD", fontSize: 12 },
  content: { padding: 16, paddingBottom: 24 },
  genLabel: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
    marginTop: 20,
  },
  label: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 20 },
  pair: {
    borderColor: "#2A4A7F",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    marginRight: 8,
    marginTop: 8,
    padding: 4,
  },
  personCell: { margin: 4 },
  personChip: {
    alignItems: "center",
    backgroundColor: "#2E7D5B",
    borderRadius: 12,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  personSub: { color: "#D5DEEC", fontSize: 11, textAlign: "center" },
  personText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  root: { flex: 1 },
  row: { flexDirection: "row", flexWrap: "wrap" },
  single: { marginRight: 0, marginTop: 0 },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
});
