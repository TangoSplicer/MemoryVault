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
import { isoToUK, ukToISO } from "../lib/dates";
import { PhotoControls } from "../components/PhotoControls";
import type { VaultNode } from "../lib/types";

const KIND_LABELS: Record<string, string> = {
  memory: "memory",
  event: "event",
  reminder: "thing to remember",
};

/**
 * Edit an existing memory, event or reminder — fix a typo, change a
 * date, change the note, switch the notification or the yearly repeat
 * on or off, add or remove tags (memories only).
 *
 * Owners are not changed here: a memory's owners are managed from
 * its own row ("Who is in this memory?"), and an event's owners
 * cannot be changed after creation. What can be changed here is the
 * item itself. Saving waits for the durable write, like Capture —
 * "Saved." only appears after the store write and the save to the
 * phone both succeed.
 *
 * Delete is a two-step choice, and it is honest about shared items:
 * - "Remove for {owner} only" takes a shared memory or event off
 *   one person's list and leaves it for everyone else (refused when
 *   they are the last owner — delete the item itself instead).
 * - "Delete for everyone" deletes the one shared node for all its
 *   owners. It can be undone from the banner that appears after.
 * A single-owner item only offers "Delete this {kind}".
 * A quick capture edited here stops being a quick capture — once it
 * has been tidied, it is just a memory.
 */
interface Props {
  nodeId: string;
  /** Whose quick view this was opened from, for "remove for one person only". */
  ownerId?: string;
  onDone: () => void;
  /** Called with the Undo label after a delete, so the app can offer Undo. */
  onDeleted: (label: string) => void;
}

export function EditScreen({ nodeId, ownerId, onDone, onDeleted }: Props) {
  const node: VaultNode | undefined = vaultStore.node(nodeId);
  const [title, setTitle] = useState(node?.title ?? "");
  const [note, setNote] = useState(node?.note ?? "");
  const [date, setDate] = useState(node ? isoToUK(node.date) : "");
  const [happenedDate, setHappenedDate] = useState(
    node ? isoToUK(node.happenedDate) : "",
  );
  const [notify, setNotify] = useState(node?.notify ?? false);
  const [recursYearly, setRecursYearly] = useState(node?.recursYearly ?? false);
  const [tags, setTags] = useState<string[]>(node ? [...node.tags] : []);
  const [tagInput, setTagInput] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [unlinked, setUnlinked] = useState("");
  const [unlinkError, setUnlinkError] = useState("");
  const [, setVersion] = useState(0);

  if (!node || (node.kind !== "memory" && node.kind !== "event" && node.kind !== "reminder")) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <Text style={styles.title}>That item isn&apos;t in your vault any more.</Text>
        <Text style={styles.body}>It may have been deleted already.</Text>
        <TouchableOpacity
          accessibilityLabel="Done"
          accessibilityRole="button"
          onPress={onDone}
          style={styles.button}
        >
          <Text style={styles.buttonText}>Done</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  // Past the guard above, the node is a real memory, event or
  // reminder — bind it once so the type is known in every closure
  // below (TypeScript does not carry the guard's narrowing into
  // them).
  const item: VaultNode = node;
  const kindLabel = KIND_LABELS[item.kind] ?? "item";
  const owners = vaultStore.itemOwners(item.id);
  const owner =
    ownerId !== undefined
      ? owners.find((o) => o.id === ownerId)
      : undefined;
  const centre = vaultStore.centre();
  const ownerLabel =
    owner && centre && owner.id === centre.id ? "Just for me" : owner?.title;
  const shared = owners.length > 1;

  async function save() {
    setError("");
    try {
      const isoDate = ukToISO(date);
      const isoHappened = ukToISO(happenedDate);
      if (notify && isoDate === "" && item.kind !== "memory") {
        throw new Error(
          "Pick a date to be notified on, or switch the notification off.",
        );
      }
      vaultStore.updateNode(item.id, {
        title,
        note,
        date: item.kind === "memory" ? "" : isoDate,
        happenedDate: isoHappened,
        notify,
        recursYearly: item.kind === "event" ? recursYearly : undefined,
        tags: item.kind === "memory" ? tags : undefined,
        // A quick capture edited here has been tidied up.
        quickCapture: item.quickCapture ? false : undefined,
      });
      await vaultStore.saveNow();
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save that.");
    }
  }

  function addTag() {
    setError("");
    try {
      vaultStore.addTag(item.id, tagInput);
      setTags([...vaultStore.node(item.id)?.tags ?? []]);
      setTagInput("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add that tag.");
    }
  }

  function removeTag(tag: string) {
    vaultStore.removeTag(item.id, tag);
    setTags([...vaultStore.node(item.id)?.tags ?? []]);
  }

  function removeForOne() {
    setUnlinkError("");
    if (!owner) return;
    try {
      const ok = vaultStore.unlinkItemFromOwner(item.id, owner.id);
      if (!ok) {
        setUnlinkError("That person is not linked to this any more.");
        return;
      }
      setUnlinked(`Removed for ${ownerLabel}.`);
    } catch (e) {
      setUnlinkError(e instanceof Error ? e.message : "Could not remove them.");
    }
  }

  function undoUnlink() {
    vaultStore.undoLast();
    setUnlinked("");
  }

  function deleteForEveryone() {
    const label = vaultStore.deleteNode(item.id);
    onDeleted(label);
  }

  if (saved) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <Text style={styles.title}>Saved.</Text>
        <Text style={styles.body}>
          {kindLabel} saved.
        </Text>
        <TouchableOpacity
          accessibilityLabel="Done"
          accessibilityRole="button"
          onPress={onDone}
          style={styles.button}
        >
          <Text style={styles.buttonText}>Done</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  // Save and Cancel sit in a fixed row at the bottom, always
  // reachable — the old layout buried Save changes below the tags
  // and above the Delete section, so a long form meant scrolling
  // to save. The fields and the Delete section scroll above the
  // row instead.
  return (
    <View style={styles.root}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Edit {kindLabel}</Text>
      <Text style={styles.body}>
        {shared
          ? `Shared with ${owners
              .map((o) =>
                centre && o.id === centre.id ? "Just for me" : o.title,
              )
              .join(", ")} — editing changes it for everyone.`
          : ownerLabel
            ? `For ${ownerLabel}.`
            : ""}
      </Text>

      <TextInput
        accessibilityLabel="Title"
        onChangeText={setTitle}
        placeholder="Title"
        placeholderTextColor="#9AA7BD"
        style={styles.input}
        value={title}
      />
      {item.kind !== "memory" ? (
        <TextInput
          accessibilityLabel={
            item.kind === "event" ? "Date, day month year" : "Due date, day month year"
          }
          onChangeText={setDate}
          placeholder={
            item.kind === "event"
              ? "Date — DD/MM/YYYY, or leave blank"
              : "Due date — DD/MM/YYYY, or leave blank"
          }
          placeholderTextColor="#9AA7BD"
          style={styles.input}
          value={date}
        />
      ) : null}
      <TextInput
        accessibilityLabel="When it happened, day month year, optional"
        onChangeText={setHappenedDate}
        placeholder="When did it happen? DD/MM/YYYY (optional)"
        placeholderTextColor="#9AA7BD"
        style={styles.input}
        value={happenedDate}
      />
      {item.kind !== "memory" ? (
        <>
          <TouchableOpacity
            accessibilityLabel={
              notify
                ? "Notification on the date, on — tap to switch off"
                : "Notification on the date, off — tap to switch on"
            }
            accessibilityRole="button"
            onPress={() => setNotify((n) => !n)}
            style={[
              styles.chip,
              notify ? styles.chipOn : undefined,
              styles.toggle,
            ]}
          >
            <Text style={styles.chipText}>
              {notify ? "✓ " : ""}Notify me on this date
            </Text>
          </TouchableOpacity>
          <Text style={styles.body}>
            Pops up at 9am on this date if notifications are allowed
            for MemoryVault, and shows in Due today in the app either
            way.
          </Text>
        </>
      ) : null}
      {item.kind === "event" ? (
        <>
          <TouchableOpacity
            accessibilityLabel={
              recursYearly
                ? "Repeats every year, on — tap to switch off"
                : "Repeats every year, off — tap to switch on"
            }
            accessibilityRole="button"
            onPress={() => setRecursYearly((r) => !r)}
            style={[
              styles.chip,
              recursYearly ? styles.chipOn : undefined,
              styles.toggle,
            ]}
          >
            <Text style={styles.chipText}>
              {recursYearly ? "✓ " : ""}Repeats every year
            </Text>
          </TouchableOpacity>
          <Text style={styles.body}>
            One event, every year on this day.
          </Text>
        </>
      ) : null}
      <TextInput
        accessibilityLabel="Details"
        onChangeText={setNote}
        placeholder="Any details? (optional)"
        placeholderTextColor="#9AA7BD"
        style={styles.input}
        value={note}
      />

      {item.kind === "memory" ? (
        <>
          <Text style={styles.label}>Photo</Text>
          <PhotoControls
            nodeId={item.id}
            kind="memory"
            photo={vaultStore.node(item.id)?.photo}
            label={item.title}
            onChanged={() => setVersion((v) => v + 1)}
          />
          <Text style={styles.label}>Tags</Text>
          <Text style={styles.body}>
            A light way to group memories — tags are yours to type;
            nothing is pre-filled. Search picks them up.
          </Text>
          <View style={styles.chipRow}>
            {tags.length === 0 ? (
              <Text style={styles.body}>No tags yet.</Text>
            ) : (
              tags.map((tag) => (
                <View key={tag.toLowerCase()} style={styles.tagChip}>
                  <Text style={styles.chipText}>{tag}</Text>
                  <TouchableOpacity
                    accessibilityLabel={`Remove tag ${tag}`}
                    accessibilityRole="button"
                    onPress={() => removeTag(tag)}
                    style={styles.removeChip}
                  >
                    <Text style={styles.removeText}>×</Text>
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>
          <TextInput
            accessibilityLabel="Add a tag"
            onChangeText={setTagInput}
            placeholder="Add a tag — e.g. holiday"
            placeholderTextColor="#9AA7BD"
            style={styles.input}
            value={tagInput}
          />
          <TouchableOpacity
            accessibilityLabel="Add this tag"
            accessibilityRole="button"
            onPress={addTag}
            style={styles.button}
          >
            <Text style={styles.buttonText}>+ Add tag</Text>
          </TouchableOpacity>
        </>
      ) : null}

      {error !== "" ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      <Text style={styles.label}>Delete</Text>
      {unlinked !== "" ? (
        <View style={styles.undoRow}>
          <Text style={styles.body}>{unlinked}</Text>
          <TouchableOpacity
            accessibilityLabel="Undo the removal"
            accessibilityRole="button"
            onPress={undoUnlink}
            style={styles.undoButton}
          >
            <Text style={styles.buttonText}>Undo</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {unlinkError !== "" ? (
        <Text style={styles.error} accessibilityRole="alert">
          {unlinkError}
        </Text>
      ) : null}
      {!confirmDelete ? (
        <TouchableOpacity
          accessibilityLabel="Delete this item"
          accessibilityRole="button"
          onPress={() => setConfirmDelete(true)}
          style={styles.deleteButton}
        >
          <Text style={styles.deleteText}>Delete…</Text>
        </TouchableOpacity>
      ) : (
        <View>
          <Text style={styles.body}>
            {shared
              ? `This ${kindLabel} is shared with ${owners.length} people. Deleting it removes it for everyone.`
              : `Delete this ${kindLabel}?`}
          </Text>
          {shared && owner ? (
            <TouchableOpacity
              accessibilityLabel={`Remove this ${kindLabel} for ${ownerLabel} only`}
              accessibilityRole="button"
              onPress={removeForOne}
              style={styles.button}
            >
              <Text style={styles.buttonText}>
                Remove for {ownerLabel} only
              </Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            accessibilityLabel={
              shared
                ? `Delete this ${kindLabel} for everyone`
                : `Delete this ${kindLabel}`
            }
            accessibilityRole="button"
            onPress={deleteForEveryone}
            style={styles.deleteButton}
          >
            <Text style={styles.deleteText}>
              {shared ? "Delete for everyone" : "Delete"}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="Keep this item, don't delete it"
            accessibilityRole="button"
            onPress={() => setConfirmDelete(false)}
            style={styles.cancelButton}
          >
            <Text style={styles.cancelText}>Keep it</Text>
          </TouchableOpacity>
        </View>
      )}
      </ScrollView>
      <View style={styles.actionRow}>
        <TouchableOpacity
          accessibilityLabel="Save changes"
          accessibilityRole="button"
          onPress={save}
          style={[styles.button, styles.actionButton]}
        >
          <Text style={styles.buttonText}>Save changes</Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityLabel="Cancel, don't save changes"
          accessibilityRole="button"
          onPress={onDone}
          style={styles.cancelButton}
        >
          <Text style={styles.cancelText}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  actionButton: { flex: 1, marginRight: 8, marginTop: 0 },
  actionRow: {
    flexDirection: "row",
    padding: 16,
    paddingTop: 8,
  },
  body: { color: "#9AA7BD", fontSize: 14, marginTop: 4 },
  button: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginTop: 16,
    minHeight: 44,
    justifyContent: "center",
  },
  buttonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  cancelButton: {
    alignItems: "center",
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
  },
  cancelText: { color: "#9AA7BD", fontSize: 16 },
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
  deleteButton: {
    alignItems: "center",
    backgroundColor: "#3A1620",
    borderRadius: 12,
    marginTop: 16,
    minHeight: 44,
    justifyContent: "center",
  },
  deleteText: { color: "#FF9A9A", fontSize: 16, fontWeight: "600" },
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
  removeChip: {
    alignItems: "center",
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  removeText: { color: "#FFFFFF", fontSize: 18, fontWeight: "700" },
  root: { flex: 1 },
  scroll: { flex: 1 },
  tagChip: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    flexDirection: "row",
    marginRight: 8,
    marginTop: 8,
    minHeight: 44,
    paddingLeft: 12,
  },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
  toggle: { alignSelf: "flex-start", marginTop: 16 },
  undoButton: {
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  undoRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 12,
  },
});
