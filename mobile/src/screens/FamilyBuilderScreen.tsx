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
import {
  FAMILY_SLOTS,
  builderRelationship,
  type FamilySlot,
} from "../lib/family";

/**
 * Add family — the family-tree builder.
 *
 * A dedicated screen for entering a family tree by hand, around a
 * focal person (you, the centre node, by default — or anyone else
 * in the vault). Each slot is a group of relatives — Partner,
 * Parents, Children, Brothers and sisters, Grandparents, Aunts
 * and uncles, Nephews and nieces, Cousins — and typing a name and
 * confirming creates the person AND the relationship in one
 * action, instead of one person per round trip and then a separate
 * relationship form per person. Someone already in the vault can
 * be linked instead of typed again, so they are never duplicated.
 *
 * Everyone added here joins the family tree — that is what this
 * screen is for, and it says so on screen. Anything created is
 * ordinary vault data (a person, an area link, a directed labelled
 * relationship), so the graph, search, quick views, persistence,
 * ZIP export and Undo all work unchanged. Nothing is imported from
 * anywhere: the tree is entered locally, by hand.
 */

interface Props {
  /** Build around this person — the centre node when not given. */
  focalId?: string;
  onDone: () => void;
  onOpenPerson: (personId: string) => void;
}

interface SessionEntry {
  personId: string;
  name: string;
  label: string;
  relationshipIds: string[];
  isNew: boolean;
}

export function FamilyBuilderScreen({ focalId: initialFocalId, onDone, onOpenPerson }: Props) {
  const centre = vaultStore.centre();
  const [focalId, setFocalId] = useState(
    initialFocalId ?? (centre ? centre.id : ""),
  );
  const [pickedLabels, setPickedLabels] = useState<Record<string, string>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [slotErrors, setSlotErrors] = useState<Record<string, string>>({});
  const [sessionAreaIds, setSessionAreaIds] = useState<string[]>(() => {
    if (!centre) return [];
    return vaultStore.branchesOfPerson(centre.id).map((a) => a.id);
  });
  const [session, setSession] = useState<SessionEntry[]>([]);

  const focal = focalId !== "" ? vaultStore.node(focalId) : undefined;
  const people = vaultStore.people();
  const branches = vaultStore.branches();
  // Everyone a relationship can point at: the centre node and every
  // other person — never the focal person themselves.
  const others = [
    ...(centre && centre.id !== focalId ? [centre] : []),
    ...people.filter((p) => p.id !== focalId),
  ];

  function labelFor(slot: FamilySlot): string {
    return pickedLabels[slot.id] ?? slot.labels[0];
  }

  function setSlotError(slotId: string, message: string) {
    setSlotErrors((prev) => ({ ...prev, [slotId]: message }));
  }

  function sameNameWarning(name: string): string {
    const clean = name.trim().toLowerCase();
    if (clean === "") return "";
    const match = people.find((p) => p.title.toLowerCase() === clean);
    if (!match) return "";
    return `There is already a ${match.title} in the vault — tap them below to link them instead, or add as a new person anyway.`;
  }

  function addSlotPerson(slot: FamilySlot) {
    const name = (names[slot.id] ?? "").trim();
    if (!focal) {
      setSlotError(slot.id, "Pick who this family is around first.");
      return;
    }
    if (name === "") {
      setSlotError(slot.id, "Type a name first.");
      return;
    }
    const label = labelFor(slot);
    try {
      const personId = vaultStore.addPerson(name, sessionAreaIds);
      const rel = builderRelationship(focal.id, personId, label);
      const relId = vaultStore.addRelationship(rel.fromId, rel.toId, rel.label);
      vaultStore.setOnTree(personId, true);
      setSession((prev) => [
        ...prev,
        { personId, name, label, relationshipIds: [relId], isNew: true },
      ]);
      setNames((prev) => ({ ...prev, [slot.id]: "" }));
      setSlotError(slot.id, "");
    } catch (e) {
      setSlotError(
        slot.id,
        e instanceof Error ? e.message : "Could not add that person.",
      );
    }
  }

  function linkExisting(slot: FamilySlot, personId: string) {
    if (!focal) return;
    const label = labelFor(slot);
    const person = vaultStore.node(personId);
    if (!person) return;
    try {
      const rel = builderRelationship(focal.id, personId, label);
      const relId = vaultStore.addRelationship(rel.fromId, rel.toId, rel.label);
      vaultStore.setOnTree(personId, true);
      setSession((prev) => [
        ...prev,
        {
          personId,
          name: person.title,
          label,
          relationshipIds: [relId],
          isNew: false,
        },
      ]);
      setSlotError(slot.id, "");
    } catch (e) {
      setSlotError(
        slot.id,
        e instanceof Error ? e.message : "Could not link that person.",
      );
    }
  }

  function removeSessionEntry(entry: SessionEntry) {
    if (entry.isNew) {
      // A person created in this session goes with their session
      // relationships — they had nothing of their own yet.
      vaultStore.deleteNode(entry.personId);
    } else {
      for (const relId of entry.relationshipIds) {
        vaultStore.removeRelationship(relId);
      }
    }
    setSession((prev) => prev.filter((s) => s !== entry));
  }

  function changeFocal(nextId: string) {
    setFocalId(nextId);
    setSession([]);
    setNames({});
    setSlotErrors({});
    setSessionAreaIds(vaultStore.branchesOfPerson(nextId).map((a) => a.id));
  }

  function toggleSessionArea(areaId: string) {
    setSessionAreaIds((prev) =>
      prev.includes(areaId)
        ? prev.filter((id) => id !== areaId)
        : [...prev, areaId],
    );
  }

  if (!centre || !focal) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <Text style={styles.title}>Add family</Text>
        <Text style={styles.body}>
          Set yourself up as the centre node from Home first — the
          family tree grows out from you.
        </Text>
        <TouchableOpacity
          accessibilityLabel="Done adding family"
          accessibilityRole="button"
          onPress={onDone}
          style={styles.doneButton}
        >
          <Text style={styles.doneText}>Done</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Add family</Text>
      <Text style={styles.body}>
        Add the people around someone, with their relationships, in
        one place — instead of one person at a time and then a
        separate relationship for each. Everyone you add here joins
        the family tree.
      </Text>

      <Text style={styles.section}>Around who?</Text>
      <Text style={styles.body}>
        The family is built out from this person. It starts with you
        as the centre node, but you can build around anyone.
      </Text>
      <View style={styles.chipRow}>
        {[centre, ...people.filter((p) => p.id !== centre.id)].map((person) => {
          const on = person.id === focalId;
          const label =
            person.id === centre.id ? `${person.title} (you)` : person.title;
          return (
            <TouchableOpacity
              key={person.id}
              accessibilityLabel={
                on ? `${label}, building around them` : `Build family around ${label}`
              }
              accessibilityRole="button"
              onPress={() => changeFocal(person.id)}
              style={[styles.chip, on ? styles.chipOn : undefined]}
            >
              <Text style={styles.chipText}>
                {on ? "✓ " : ""}
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {branches.length > 0 ? (
        <>
          <Text style={styles.section}>Into which areas?</Text>
          <Text style={styles.body}>
            People you add here go into these areas — starting with
            {focal.title}&apos;s own areas. Tap to change them for this
            session.
          </Text>
          <View style={styles.chipRow}>
            {branches.map((branch) => {
              const on = sessionAreaIds.includes(branch.id);
              return (
                <TouchableOpacity
                  key={branch.id}
                  accessibilityLabel={
                    on
                      ? `${branch.title}, selected for this session`
                      : `Add new family to ${branch.title}`
                  }
                  accessibilityRole="button"
                  onPress={() => toggleSessionArea(branch.id)}
                  style={[styles.chip, on ? styles.chipOn : undefined]}
                >
                  <Text style={styles.chipText}>
                    {on ? "✓ " : ""}
                    {branch.title}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </>
      ) : null}

      {FAMILY_SLOTS.map((slot) => {
        const name = names[slot.id] ?? "";
        const warning = sameNameWarning(name);
        return (
          <View key={slot.id}>
            <Text style={styles.section}>{slot.title}</Text>
            <Text style={styles.body}>
              {slot.labels.length > 1
                ? `Pick how they relate to ${focal.title}, then type their name.`
                : `Type their name — they will be added as ${slot.labels[0]} of ${focal.title}.`}
            </Text>
            <View style={styles.chipRow}>
              {slot.labels.map((label) => {
                const on = labelFor(slot) === label;
                return (
                  <TouchableOpacity
                    key={label}
                    accessibilityLabel={
                      on ? `${label}, selected` : `Add as ${label}`
                    }
                    accessibilityRole="button"
                    onPress={() =>
                      setPickedLabels((prev) => ({ ...prev, [slot.id]: label }))
                    }
                    style={[styles.chip, on ? styles.chipOn : undefined]}
                  >
                    <Text style={styles.chipText}>
                      {on ? "✓ " : ""}
                      {label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <TextInput
              accessibilityLabel={`Name of a ${slot.title.toLowerCase()} to add`}
              onChangeText={(text) =>
                setNames((prev) => ({ ...prev, [slot.id]: text }))
              }
              placeholder={`Their name`}
              placeholderTextColor="#9AA7BD"
              style={styles.input}
              value={name}
            />
            {warning !== "" ? (
              <Text style={styles.warning}>{warning}</Text>
            ) : null}
            <TouchableOpacity
              accessibilityLabel={`Add this ${slot.title.toLowerCase()} to the family`}
              accessibilityRole="button"
              onPress={() => addSlotPerson(slot)}
              style={styles.addButton}
            >
              <Text style={styles.addButtonText}>
                + Add {labelFor(slot)}
              </Text>
            </TouchableOpacity>
            {others.length > 0 ? (
              <>
                <Text style={styles.body}>
                  Or link someone already in the vault:
                </Text>
                <View style={styles.chipRow}>
                  {others.map((other) => (
                    <TouchableOpacity
                      key={other.id}
                      accessibilityLabel={`Link ${other.title} as ${labelFor(slot)} of ${focal.title}`}
                      accessibilityRole="button"
                      onPress={() => linkExisting(slot, other.id)}
                      style={styles.chip}
                    >
                      <Text style={styles.chipText}>{other.title}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            ) : null}
            {slotErrors[slot.id] ? (
              <Text style={styles.errorText}>{slotErrors[slot.id]}</Text>
            ) : null}
          </View>
        );
      })}

      {session.length > 0 ? (
        <>
          <Text style={styles.section}>Added in this session</Text>
          {session.map((entry) => (
            <View key={`${entry.personId}-${entry.label}`} style={styles.itemRow}>
              <TouchableOpacity
                accessibilityLabel={`Open quick view for ${entry.name}`}
                accessibilityRole="button"
                onPress={() => onOpenPerson(entry.personId)}
              >
                <Text style={styles.itemTitle}>{entry.name}</Text>
              </TouchableOpacity>
              <Text style={styles.itemDetail}>
                {entry.label} of {focal.title} · On the family tree
                {entry.isNew ? "" : " · Already in the vault"}
              </Text>
              <TouchableOpacity
                accessibilityLabel={`Remove ${entry.name} from this session`}
                accessibilityRole="button"
                onPress={() => removeSessionEntry(entry)}
                style={styles.removeButton}
              >
                <Text style={styles.removeText}>Remove</Text>
              </TouchableOpacity>
            </View>
          ))}
        </>
      ) : null}

      <TouchableOpacity
        accessibilityLabel="Done adding family"
        accessibilityRole="button"
        onPress={onDone}
        style={styles.doneButton}
      >
        <Text style={styles.doneText}>Done</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  addButton: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  addButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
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
  doneButton: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginTop: 24,
    minHeight: 44,
    justifyContent: "center",
  },
  doneText: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  errorText: { color: "#E8836B", fontSize: 14, marginTop: 8 },
  input: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    color: "#FFFFFF",
    fontSize: 16,
    marginTop: 8,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  itemDetail: { color: "#9AA7BD", fontSize: 13, marginTop: 2 },
  itemRow: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 8,
    padding: 12,
  },
  itemTitle: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  removeButton: { minHeight: 44, justifyContent: "center", marginTop: 4 },
  removeText: { color: "#E8836B", fontSize: 14 },
  root: { flex: 1 },
  section: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 20 },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
  warning: { color: "#D9A441", fontSize: 14, marginTop: 8 },
});
