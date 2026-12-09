import { useState, type ReactNode } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { RELATIONSHIP_SUGGESTIONS, vaultStore } from "../lib/store";
import {
  familyGroupName,
  treePromptForRelationship,
  type TreePrompt,
} from "../lib/family";
import { isoToUK, ukToISO } from "../lib/dates";
import { MemoryRow } from "./MemoryRow";
import { Accordion } from "../components/Accordion";
import { PersonPicker } from "../components/PersonPicker";
import { SelectDropdown } from "../components/SelectDropdown";
import type { CaptureKind, VaultNode } from "../lib/types";

/**
 * Person quick-view — the real screen.
 *
 * One screen answering: "what should I remember for this person?"
 * In order, because reminders are the point of the vault:
 *   1. Things to remember
 *   2. Upcoming events, with dates
 *   3. Recent memories together
 *
 * Everything comes from the vault store. The vault starts empty and no
 * person is ever pre-filled, so every section has an empty state that
 * invites adding something — never fake data.
 */
interface Props {
  personId: string;
  onBack: () => void;
  onCapture: (personId: string, kind: CaptureKind) => void;
  /** Open the edit screen for an item, from this person's quick view. */
  onEdit: (nodeId: string, ownerId: string) => void;
  /** Called with the Undo label after a delete, so the app can offer Undo. */
  onDeleted: (label: string) => void;
}

function Section({
  title,
  items,
  emptyText,
  addLabel,
  onAdd,
  renderItem,
  renderRow,
  onEditItem,
}: {
  title: string;
  items: VaultNode[];
  emptyText: string;
  addLabel: string;
  onAdd: () => void;
  renderItem: (item: VaultNode) => { title: string; detail: string };
  /**
   * Optional per-item row, replacing the plain title/detail row.
   * Memories use it: a memory row is tappable to show who is in
   * the memory and link or unlink people (see MemoryRow).
   */
  renderRow?: (item: VaultNode) => ReactNode;
  /** Optional Edit button on plain rows (events and reminders). */
  onEditItem?: (item: VaultNode) => void;
}) {
  return (
    <View>
      <View style={styles.sectionHeader}>
        <Text style={styles.section}>{title}</Text>
        <TouchableOpacity
          accessibilityLabel={addLabel}
          accessibilityRole="button"
          onPress={onAdd}
          style={styles.addButton}
        >
          <Text style={styles.addButtonText}>+ Add</Text>
        </TouchableOpacity>
      </View>
      {items.length === 0 ? (
        <Text style={styles.body}>{emptyText}</Text>
      ) : (
        items.map((item) => {
          if (renderRow) {
            return <View key={item.id}>{renderRow(item)}</View>;
          }
          const { title: itemTitle, detail } = renderItem(item);
          return (
            <View key={item.id} style={styles.itemRow}>
              <Text style={styles.itemTitle}>{itemTitle}</Text>
              {detail !== "" ? (
                <Text style={styles.itemDetail}>{detail}</Text>
              ) : null}
              {onEditItem ? (
                <TouchableOpacity
                  accessibilityLabel={`Edit ${itemTitle}`}
                  accessibilityRole="button"
                  onPress={() => onEditItem(item)}
                  style={styles.editButton}
                >
                  <Text style={styles.editText}>Edit</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          );
        })
      )}
    </View>
  );
}

function itemDetail(item: VaultNode, base: string): string {
  const parts = [base].filter((p) => p !== "");
  if (item.happenedDate !== "") {
    parts.push(`Happened ${isoToUK(item.happenedDate)}`);
  }
  if (item.notify && item.date !== "") {
    parts.push(`Notify on ${isoToUK(item.date)}`);
  }
  if (item.kind === "event" && item.recursYearly && item.date !== "") {
    parts.push(`Every year on ${isoToUK(item.date)}`);
  }
  return parts.join(" · ");
}

export function PersonScreen({ personId, onBack, onCapture, onEdit, onDeleted }: Props) {
  const view = vaultStore.personQuickView(personId);
  // Local state only — the store is a singleton the screen re-reads
  // on every render, and these bumps re-render after a relationship
  // is added or removed, so the list updates without leaving the
  // quick view.
  const [, setVersion] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [otherIds, setOtherIds] = useState<string[]>([]);
  const [pickedLabel, setPickedLabel] = useState("");
  const [customLabel, setCustomLabel] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [formError, setFormError] = useState("");
  const [areaError, setAreaError] = useState("");
  // Edit the note on one saved relationship, inline.
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteText, setEditingNoteText] = useState("");
  const [confirmRemovePerson, setConfirmRemovePerson] = useState(false);
  // Birth and death dates for this person, DD/MM/YYYY as typed.
  const [birthInput, setBirthInput] = useState(
    view ? isoToUK(view.person.birthDate ?? "") : "",
  );
  const [deathInput, setDeathInput] = useState(
    view ? isoToUK(view.person.deathDate ?? "") : "",
  );
  const [datesError, setDatesError] = useState("");
  const [datesSaved, setDatesSaved] = useState(false);
  // A new family group owned by this person, pre-filled with the
  // auto-name "{Person}'s Family" — editable before it is created.
  const [newFamilyName, setNewFamilyName] = useState("");
  const [familyError, setFamilyError] = useState("");
  const [confirmRemoveGroup, setConfirmRemoveGroup] = useState<string | null>(null);
  const [renameGroupId, setRenameGroupId] = useState<string | null>(null);
  const [renameGroupName, setRenameGroupName] = useState("");
  // A tree prompt, shown once when a relationship just saved would
  // bring someone onto the family tree (marriage/partnership, or a
  // parent/child link to someone already on it). It only ever asks
  // — saying "Not now" leaves everything exactly as it is.
  const [treePrompt, setTreePrompt] = useState<TreePrompt | null>(null);

  if (!view) {
    return (
      <ScrollView
        style={styles.root}
        contentContainerStyle={styles.content}
      >
        <TouchableOpacity
          accessibilityLabel="Back to home"
          accessibilityRole="button"
          onPress={onBack}
          style={styles.backButton}
        >
          <Text style={styles.backText}>‹ Back</Text>
        </TouchableOpacity>
        <Text style={styles.title}>That person isn&apos;t in your vault yet.</Text>
        <Text style={styles.body}>
          Add them from People first, then their quick view will show here.
        </Text>
      </ScrollView>
    );
  }

  const { person, reminders, events, memories } = view;
  const areas = vaultStore.branchesOfPerson(personId);
  const topAreas = areas.filter((a) => !vaultStore.isFamilyGroup(a));
  const ownedGroups = vaultStore.groupsOwnedBy(personId);
  const memberGroups = vaultStore.groupsOfPerson(personId);
  const relationships = vaultStore.relationshipsOf(personId);
  const centre = vaultStore.centre();
  // Everyone a relationship can point at: the centre node (you) and
  // every other person in the vault — never this person themselves.
  const others: VaultNode[] = [
    ...(centre ? [centre] : []),
    ...vaultStore.people().filter((p) => p.id !== personId),
  ];

  function saveRelationship() {
    const label = customLabel.trim() !== "" ? customLabel.trim() : pickedLabel;
    if (otherIds.length === 0) {
      setFormError("Pick who this is about first.");
      return;
    }
    if (label === "") {
      setFormError("Pick a label — or type your own — first.");
      return;
    }
    try {
      // One label, several people at once: a mother of two
      // children, entered once. A duplicate for one person
      // is skipped and the others are still saved. The note, when
      // typed, rides on every relationship saved here.
      const { saved, skipped } = vaultStore.addRelationships(
        personId,
        otherIds,
        label,
        noteInput,
      );
      // A relationship just saved may bring someone onto the
      // family tree — a partner, or a parent/child link to
      // someone already on it. Ask once, here, instead of
      // adding anyone silently.
      const nodesById = new Map(
        vaultStore.allNodes().map((n) => [n.id, n]),
      );
      for (const relId of saved) {
        const rel = vaultStore
          .relationships()
          .find((r) => r.id === relId);
        if (!rel) continue;
        const prompt = treePromptForRelationship(rel, nodesById);
        if (prompt) {
          setTreePrompt(prompt);
          break;
        }
      }
      if (saved.length === 0) {
        setFormError(
          skipped[0]?.reason ?? "Could not save that.",
        );
        return;
      }
      if (skipped.length > 0) {
        const skippedIds = new Set(skipped.map((s) => s.toId));
        const savedNames = otherIds
          .filter((id) => !skippedIds.has(id))
          .map((id) => others.find((o) => o.id === id)?.title ?? "someone")
          .join(", ");
        const skippedNames = skipped
          .map((s) => others.find((o) => o.id === s.toId)?.title ?? "someone")
          .join(", ");
        setFormError(
          `Saved for ${savedNames}. Not saved for ${skippedNames} — that relationship is already saved.`,
        );
        setOtherIds(skipped.map((s) => s.toId));
        setVersion((v) => v + 1);
        return;
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save that.");
      return;
    }
    setFormOpen(false);
    setOtherIds([]);
    setPickedLabel("");
    setCustomLabel("");
    setNoteInput("");
    setFormError("");
    setVersion((v) => v + 1);
  }

  function saveDates() {
    setDatesError("");
    setDatesSaved(false);
    try {
      vaultStore.updatePerson(personId, {
        birthDate: ukToISO(birthInput),
        deathDate: ukToISO(deathInput),
      });
      setDatesSaved(true);
      setVersion((v) => v + 1);
    } catch (err) {
      setDatesError(err instanceof Error ? err.message : "Could not save those dates.");
    }
  }

  function addFamily() {
    setFamilyError("");
    try {
      vaultStore.addFamilyGroup(personId, newFamilyName);
      setNewFamilyName("");
      setVersion((v) => v + 1);
    } catch (err) {
      setFamilyError(err instanceof Error ? err.message : "Could not add that family.");
    }
  }

  function removeGroup(groupId: string) {
    const label = vaultStore.deleteNode(groupId);
    setConfirmRemoveGroup(null);
    onDeleted(label);
    setVersion((v) => v + 1);
  }

  function saveGroupRename(groupId: string) {
    setFamilyError("");
    try {
      vaultStore.renameBranch(groupId, renameGroupName);
      setRenameGroupId(null);
      setRenameGroupName("");
      setVersion((v) => v + 1);
    } catch (err) {
      setFamilyError(err instanceof Error ? err.message : "Could not rename that.");
    }
  }

  function saveNoteEdit(relationshipId: string) {
    vaultStore.updateRelationshipNote(relationshipId, editingNoteText);
    setEditingNoteId(null);
    setEditingNoteText("");
    setVersion((v) => v + 1);
  }

  function togglePersonArea(areaId: string) {
    setAreaError("");
    try {
      if (areas.some((a) => a.id === areaId)) {
        vaultStore.removePersonFromArea(personId, areaId);
      } else {
        vaultStore.addPersonToArea(personId, areaId);
      }
    } catch (err) {
      setAreaError(err instanceof Error ? err.message : "Could not change that.");
      return;
    }
    setVersion((v) => v + 1);
  }

  function removeRelationship(id: string) {
    vaultStore.removeRelationship(id);
    setVersion((v) => v + 1);
  }

  function removePerson() {
    const label = vaultStore.deleteNode(personId);
    onDeleted(label);
    onBack();
  }

  // Items that belong only to this person go with them when they
  // are removed; shared memories and events stay for their other
  // owners. Counted here so the confirmation can say so plainly.
  const soleItems = [...reminders, ...events, ...memories].filter(
    (item) => vaultStore.itemOwners(item.id).length === 1,
  );

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
    >
      <TouchableOpacity
        accessibilityLabel="Back to home"
        accessibilityRole="button"
        onPress={onBack}
        style={styles.backButton}
      >
        <Text style={styles.backText}>‹ Back</Text>
      </TouchableOpacity>

      <Text style={styles.title}>
        What should I remember for {person.title}?
      </Text>
      {topAreas.length > 0 ? (
        <Text style={styles.body}>
          In {topAreas.map((a) => a.title).join(", ")}
        </Text>
      ) : null}
      {memberGroups.length > 0 ? (
        <Text style={styles.body}>
          In {memberGroups.map((g) => g.title).join(", ")}
        </Text>
      ) : null}
      <Text style={styles.body}>{vaultStore.quickLine(personId)}</Text>

      {/* Birth and death dates — shown on the family tree as
          years ("b. 1990", "d. 2020") and used to order siblings
          by age. Either can be left blank. */}
      <Text style={styles.section}>Born and died</Text>
      <Text style={styles.body}>
        {person.birthDate
          ? `Born ${isoToUK(person.birthDate ?? "")}`
          : "No birth date recorded"}
        {person.deathDate
          ? ` · Died ${isoToUK(person.deathDate ?? "")}`
          : ""}
      </Text>
      <TextInput
        accessibilityLabel="Birth date, day month year"
        onChangeText={(text) => {
          setBirthInput(text);
          setDatesSaved(false);
        }}
        placeholder="Born — DD/MM/YYYY (optional)"
        placeholderTextColor="#9AA7BD"
        style={styles.input}
        value={birthInput}
      />
      <TextInput
        accessibilityLabel="Death date, day month year"
        onChangeText={(text) => {
          setDeathInput(text);
          setDatesSaved(false);
        }}
        placeholder="Died — DD/MM/YYYY (optional)"
        placeholderTextColor="#9AA7BD"
        style={styles.input}
        value={deathInput}
      />
      <TouchableOpacity
        accessibilityLabel="Save birth and death dates"
        accessibilityRole="button"
        onPress={saveDates}
        style={styles.saveButton}
      >
        <Text style={styles.addButtonText}>Save dates</Text>
      </TouchableOpacity>
      {datesError !== "" ? (
        <Text style={styles.errorText}>{datesError}</Text>
      ) : null}
      {datesSaved ? (
        <Text style={styles.body}>Dates saved.</Text>
      ) : null}

      {/* Areas — add this person to an area after they were created,
          or take them out of one. The area picker at creation is not
          the only way in any more. Taking them out of their last
          area leaves them with no area; they stay in the vault. */}
      <Text style={styles.section}>Areas</Text>
      {vaultStore.topLevelBranches().length === 0 ? (
        <Text style={styles.body}>
          No areas yet — add one from People first, then tap it here to
          put {person.title} under it.
        </Text>
      ) : (
        <>
          <Text style={styles.body}>
            Tap an area to add or remove {person.title} from it.
          </Text>
          <View style={styles.chipRow}>
            {vaultStore.topLevelBranches().map((branch) => {
              const on = areas.some((a) => a.id === branch.id);
              return (
                <TouchableOpacity
                  key={branch.id}
                  accessibilityLabel={
                    on
                      ? `Remove ${person.title} from ${branch.title}`
                      : `Add ${person.title} to ${branch.title}`
                  }
                  accessibilityRole="button"
                  onPress={() => togglePersonArea(branch.id)}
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
          {areaError !== "" ? (
            <Text style={styles.errorText}>{areaError}</Text>
          ) : null}
        </>
      )}

      {/* Families — the tertiary family groups (households) this
          person owns, and the ones they belong to. A group is a
          separate household: "Joshua's Family" is owned by Joshua,
          and its members are his household. Create one here — the
          name starts as "{person}'s Family" and can be edited —
          or join or leave a group by tapping it. Deleting a group
          mirrors deleting an area: its members keep their other
          groups, and nobody is deleted with it. Deleting the owner
          does not delete the group either — it becomes a top-level
          area instead. */}
      <Text style={styles.section}>Families</Text>
      {ownedGroups.length === 0 ? (
        <Text style={styles.body}>
          {person.title} does not own a family group yet.
        </Text>
      ) : (
        ownedGroups.map((group) => {
          const count = vaultStore.peopleInBranch(group.id).length;
          const renaming = renameGroupId === group.id;
          const confirming = confirmRemoveGroup === group.id;
          return (
            <View key={group.id} style={styles.itemRow}>
              <Text style={styles.itemTitle}>{group.title}</Text>
              <Text style={styles.itemDetail}>
                {count} {count === 1 ? "person" : "people"} in this family
                {count === 0 ? " — no people yet" : ""}
              </Text>
              {renaming ? (
                <>
                  <TextInput
                    accessibilityLabel={`New name for ${group.title}`}
                    onChangeText={setRenameGroupName}
                    placeholder="New name"
                    placeholderTextColor="#9AA7BD"
                    style={styles.input}
                    value={renameGroupName}
                  />
                  <TouchableOpacity
                    accessibilityLabel={`Save the new name for ${group.title}`}
                    accessibilityRole="button"
                    onPress={() => saveGroupRename(group.id)}
                    style={styles.saveButton}
                  >
                    <Text style={styles.addButtonText}>Save name</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <TouchableOpacity
                  accessibilityLabel={`Rename ${group.title}`}
                  accessibilityRole="button"
                  onPress={() => {
                    setRenameGroupId(group.id);
                    setRenameGroupName(group.title);
                  }}
                  style={styles.editButton}
                >
                  <Text style={styles.editText}>Rename</Text>
                </TouchableOpacity>
              )}
              {confirming ? (
                <>
                  <Text style={styles.body}>
                    Removing this group does not remove the people in
                    it — they just lose this group.
                  </Text>
                  <TouchableOpacity
                    accessibilityLabel={`Remove the family group ${group.title}`}
                    accessibilityRole="button"
                    onPress={() => removeGroup(group.id)}
                    style={styles.removeButton}
                  >
                    <Text style={styles.removeText}>
                      Remove {group.title}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityLabel="Keep this group"
                    accessibilityRole="button"
                    onPress={() => setConfirmRemoveGroup(null)}
                    style={styles.editButton}
                  >
                    <Text style={styles.editText}>Keep it</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <TouchableOpacity
                  accessibilityLabel={`Remove the family group ${group.title}`}
                  accessibilityRole="button"
                  onPress={() => setConfirmRemoveGroup(group.id)}
                  style={styles.removeButton}
                >
                  <Text style={styles.removeText}>Remove…</Text>
                </TouchableOpacity>
              )}
            </View>
          );
        })
      )}
      {vaultStore.familyGroups().length > 0 ? (
        <>
          <Text style={styles.body}>
            Tap a family group to add or remove {person.title} from it.
          </Text>
          <View style={styles.chipRow}>
            {vaultStore.familyGroups().map((group) => {
              const on = memberGroups.some((g) => g.id === group.id);
              return (
                <TouchableOpacity
                  key={group.id}
                  accessibilityLabel={
                    on
                      ? `Remove ${person.title} from ${group.title}`
                      : `Add ${person.title} to ${group.title}`
                  }
                  accessibilityRole="button"
                  onPress={() => togglePersonArea(group.id)}
                  style={[styles.chip, on ? styles.chipOn : undefined]}
                >
                  <Text style={styles.chipText}>
                    {on ? "✓ " : ""}
                    {group.title}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </>
      ) : null}
      <TextInput
        accessibilityLabel="Name of a new family group for this person"
        onChangeText={setNewFamilyName}
        placeholder={familyGroupName(person.title)}
        placeholderTextColor="#9AA7BD"
        style={styles.input}
        value={newFamilyName}
      />
      <TouchableOpacity
        accessibilityLabel={`Create a new family group for ${person.title}`}
        accessibilityRole="button"
        onPress={addFamily}
        style={styles.saveButton}
      >
        <Text style={styles.addButtonText}>+ New family</Text>
      </TouchableOpacity>
      <Text style={styles.body}>
        The name starts as {familyGroupName(person.title)} — type a
        different one above first if you want it called something else.
      </Text>
      {familyError !== "" ? (
        <Text style={styles.errorText}>{familyError}</Text>
      ) : null}

      {/* Family tree — one row: is this person on it, or not? A
          person can be connected by relationships and memories
          without being on the tree, and can join it later. Taking
          someone off the tree never deletes them or anything of
          theirs — it only takes them out of the pedigree view. */}
      <View style={styles.treeRow}>
        <Text style={styles.treeStatus}>
          Family tree —{" "}
          {vaultStore.isOnTree(personId)
            ? `${person.title} is on the tree`
            : `${person.title} is not on the tree`}
        </Text>
        <TouchableOpacity
          accessibilityLabel={
            vaultStore.isOnTree(personId)
              ? `Take ${person.title} off the family tree`
              : `Put ${person.title} on the family tree`
          }
          accessibilityRole="button"
          onPress={() => {
            vaultStore.setOnTree(personId, !vaultStore.isOnTree(personId));
            setVersion((v) => v + 1);
          }}
          style={styles.treeToggle}
        >
          <Text style={styles.addButtonText}>
            {vaultStore.isOnTree(personId) ? "Take off" : "Put on"}
          </Text>
        </TouchableOpacity>
      </View>
      {treePrompt ? (
        <View style={styles.itemRow}>
          <Text style={styles.itemTitle}>{treePrompt.question}</Text>
          <Text style={styles.itemDetail}>{treePrompt.reason}</Text>
          <TouchableOpacity
            accessibilityLabel={`Add ${treePrompt.personName} to the family tree`}
            accessibilityRole="button"
            onPress={() => {
              vaultStore.setOnTree(treePrompt.personId, true);
              setTreePrompt(null);
              setVersion((v) => v + 1);
            }}
            style={styles.saveButton}
          >
            <Text style={styles.addButtonText}>Yes, add to the tree</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="Not now — do not add to the family tree"
            accessibilityRole="button"
            onPress={() => setTreePrompt(null)}
            style={styles.cancelButton}
          >
            <Text style={styles.cancelText}>Not now</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Relationships — who this person is to the people around them.
          One place to add and manage them: here, on the quick view.
          The label says how this person relates to the other person,
          e.g. "{person} is the wife of …". Nothing is ever inferred
          or pre-filled — every relationship here was added by hand. */}
      <View style={styles.sectionHeader}>
        <Text style={styles.section}>Relationships</Text>
        <TouchableOpacity
          accessibilityLabel={
            formOpen
              ? "Close the add relationship form"
              : `Add a relationship for ${person.title}`
          }
          accessibilityRole="button"
          onPress={() => {
            setFormOpen((o) => !o);
            setFormError("");
          }}
          style={styles.addButton}
        >
          <Text style={styles.addButtonText}>
            {formOpen ? "Cancel" : "+ Add"}
          </Text>
        </TouchableOpacity>
      </View>
      {relationships.length === 0 && !formOpen ? (
        <Text style={styles.body}>
          No relationships saved yet. Add one — wife, daughter, friend —
          so the graph can show how this person connects to the people
          around them.
        </Text>
      ) : (
        relationships.map(({ relationship }, i) => {
          const phrase = vaultStore.relationshipPhrases(personId)[i];
          const editing = editingNoteId === relationship.id;
          return (
            <View key={relationship.id} style={styles.itemRow}>
              <Text style={styles.itemTitle}>{phrase}</Text>
              {editing ? (
                <>
                  <TextInput
                    accessibilityLabel="Edit the note on this relationship"
                    placeholder="A note about this relationship"
                    placeholderTextColor="#9AA7BD"
                    value={editingNoteText}
                    onChangeText={setEditingNoteText}
                    style={styles.input}
                  />
                  <TouchableOpacity
                    accessibilityLabel="Save the note on this relationship"
                    accessibilityRole="button"
                    onPress={() => saveNoteEdit(relationship.id)}
                    style={styles.saveButton}
                  >
                    <Text style={styles.addButtonText}>Save note</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityLabel="Cancel editing the note"
                    accessibilityRole="button"
                    onPress={() => {
                      setEditingNoteId(null);
                      setEditingNoteText("");
                    }}
                    style={styles.editButton}
                  >
                    <Text style={styles.editText}>Cancel</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <TouchableOpacity
                  accessibilityLabel={`Edit the note on: ${phrase}`}
                  accessibilityRole="button"
                  onPress={() => {
                    setEditingNoteId(relationship.id);
                    setEditingNoteText(relationship.note ?? "");
                  }}
                  style={styles.editButton}
                >
                  <Text style={styles.editText}>
                    {relationship.note ? "Edit note" : "Add note"}
                  </Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                accessibilityLabel={`Remove relationship: ${phrase}`}
                accessibilityRole="button"
                onPress={() => removeRelationship(relationship.id)}
                style={styles.removeButton}
              >
                <Text style={styles.removeText}>Remove</Text>
              </TouchableOpacity>
            </View>
          );
        })
      )}
      {formOpen ? (
        <View>
          <Text style={styles.body}>
            {person.title} is the ___ of ___
          </Text>
          <Text style={styles.label}>How are they related?</Text>
          <SelectDropdown
            placeholder="Pick a label…"
            label="Pick how they are related"
            value={pickedLabel}
            onSelect={(value) => {
              setPickedLabel(value);
              setCustomLabel("");
              setFormError("");
            }}
            searchable
            options={RELATIONSHIP_SUGGESTIONS.map((s) => ({
              value: s,
              label: s,
            }))}
          />
          <TextInput
            accessibilityLabel="Or type your own relationship label"
            placeholder="Or type your own, e.g. Godmother"
            placeholderTextColor="#9AA7BD"
            value={customLabel}
            onChangeText={(text) => {
              setCustomLabel(text);
              if (text.trim() !== "") setPickedLabel("");
              setFormError("");
            }}
            style={styles.input}
          />
          <Text style={styles.body}>Of who? (tap more than one)</Text>
          {others.length === 0 ? (
            <Text style={styles.body}>
              Nobody else in the vault yet — add another person from
              People first.
            </Text>
          ) : (
            <PersonPicker
              people={others}
              selectedIds={otherIds}
              multi
              onToggle={(id) => {
                setOtherIds((prev) =>
                  prev.includes(id)
                    ? prev.filter((x) => x !== id)
                    : [...prev, id],
                );
                setFormError("");
              }}
              centre={centre}
              label="Pick who they are related to"
              placeholder="Pick who they are related to…"
            />
          )}
          <Text style={styles.label}>Note (optional)</Text>
          <TextInput
            accessibilityLabel="Note about this relationship"
            placeholder="A note about this relationship — shown here and in the family tree"
            placeholderTextColor="#9AA7BD"
            value={noteInput}
            onChangeText={setNoteInput}
            style={styles.input}
          />
          {formError !== "" ? (
            <Text style={styles.errorText}>{formError}</Text>
          ) : null}
          <TouchableOpacity
            accessibilityLabel="Save relationship"
            accessibilityRole="button"
            onPress={saveRelationship}
            style={styles.saveButton}
          >
            <Text style={styles.addButtonText}>Save relationship</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <Accordion
        title={`Things to remember (${reminders.length})`}
        hasSomething={reminders.length > 0}
      >
      <Section
        title="Things to remember"
        items={reminders}
        emptyText="Nothing to remember for this person yet. Add the first thing — a preference, a detail, something not to forget."
        addLabel={`Add a thing to remember for ${person.title}`}
        onAdd={() => onCapture(personId, "reminder")}
        onEditItem={(item) => onEdit(item.id, personId)}
        renderItem={(item) => ({
          title: item.title,
          detail: itemDetail(
            item,
            [
              item.note,
              item.date !== "" ? `Due ${isoToUK(item.date)}` : "",
            ]
              .filter((p) => p !== "")
              .join(" · "),
          ),
        })}
      />
      </Accordion>

      <Accordion
        title={`Upcoming events (${events.length})`}
        hasSomething={events.length > 0}
      >
      <Section
        title="Upcoming events"
        items={events}
        emptyText="No events saved yet. Add a birthday, anniversary or visit, with its date."
        addLabel={`Add an event for ${person.title}`}
        onAdd={() => onCapture(personId, "event")}
        onEditItem={(item) => onEdit(item.id, personId)}
        renderItem={(item) => ({
          title: item.title,
          detail: itemDetail(item, item.date !== "" ? isoToUK(item.date) : "No date yet"),
        })}
      />
      </Accordion>

      <Accordion
        title={`Recent memories together (${memories.length})`}
        hasSomething={memories.length > 0}
      >
      <Section
        title="Recent memories together"
        items={memories}
        emptyText="No memories together yet. Add the first one — something you did, or a moment worth keeping."
        addLabel={`Add a memory with ${person.title}`}
        onAdd={() => onCapture(personId, "memory")}
        renderItem={(item) => ({
          title: item.title,
          detail: itemDetail(item, item.note),
        })}
        renderRow={(item) => (
          <MemoryRow
            memory={item}
            detail={itemDetail(item, item.note)}
            onChanged={() => setVersion((v) => v + 1)}
            onEdit={(id) => onEdit(id, personId)}
          />
        )}
      />
      </Accordion>

      <Text style={styles.section}>Remove this person</Text>
      {!confirmRemovePerson ? (
        <TouchableOpacity
          accessibilityLabel={`Remove ${person.title} from the vault`}
          accessibilityRole="button"
          onPress={() => setConfirmRemovePerson(true)}
          style={styles.deleteButton}
        >
          <Text style={styles.deleteText}>Remove {person.title}…</Text>
        </TouchableOpacity>
      ) : (
        <View>
          <Text style={styles.body}>
            This removes {person.title} and their relationships
            {soleItems.length > 0
              ? `, and ${soleItems.length} ${soleItems.length === 1 ? "item" : "items"} that belonged only to them`
              : ""}
            . Memories and events shared with anyone else stay for the
            other people. It can be undone from the banner that appears
            after.
          </Text>
          <TouchableOpacity
            accessibilityLabel={`Remove ${person.title} from the vault`}
            accessibilityRole="button"
            onPress={removePerson}
            style={styles.deleteButton}
          >
            <Text style={styles.deleteText}>Remove {person.title}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="Keep this person"
            accessibilityRole="button"
            onPress={() => setConfirmRemovePerson(false)}
            style={styles.cancelButton}
          >
            <Text style={styles.cancelText}>Keep them</Text>
          </TouchableOpacity>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  addButton: {
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  addButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  backButton: { minHeight: 44, justifyContent: "center" },
  backText: { color: "#9AA7BD", fontSize: 16 },
  body: { color: "#9AA7BD", fontSize: 14, marginTop: 4 },
  cancelButton: {
    alignItems: "center",
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
  },
  cancelText: { color: "#9AA7BD", fontSize: 16 },
  deleteButton: {
    alignItems: "center",
    backgroundColor: "#3A1620",
    borderRadius: 12,
    marginTop: 12,
    minHeight: 44,
    justifyContent: "center",
  },
  deleteText: { color: "#FF9A9A", fontSize: 16, fontWeight: "600" },
  editButton: { minHeight: 44, justifyContent: "center", marginTop: 4 },
  editText: { color: "#9AA7BD", fontSize: 14 },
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
  label: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 8 },
  removeButton: { minHeight: 44, justifyContent: "center", marginTop: 4 },
  removeText: { color: "#E8836B", fontSize: 14 },
  root: { flex: 1 },
  content: { padding: 16, paddingBottom: 24 },
  saveButton: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginTop: 12,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  section: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  sectionHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 20,
  },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
  treeRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 20,
  },
  treeStatus: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", flex: 1 },
  treeToggle: {
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
});
