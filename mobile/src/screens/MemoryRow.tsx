import { useState } from "react";
import {
  Image,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { vaultStore } from "../lib/store";
import { buildMemoryShare } from "../lib/share-memory";
import { shareMemoryPayload } from "../lib/share-service";
import { PhotoControls } from "../components/PhotoControls";
import type { VaultNode } from "../lib/types";

/**
 * One memory row, tappable to show who it is linked to.
 *
 * This is the one place a person is linked to a memory that already
 * exists. At creation a memory can only be linked to people through
 * Capture's picker; afterwards, someone else may turn out to have
 * been there too. Tap the row to open "Who is in this memory?":
 * the people (and "Just for me") already linked, each with a Remove,
 * and chips for everyone else in the vault to add. Tap a chip and
 * the link is saved at once — the memory stays one shared node, so
 * it then appears in that person's quick view and under them in the
 * graph, exactly as if they had been picked at creation.
 *
 * This is a plain link, not a relationship: it carries no label, and
 * it is worded differently on purpose ("Who is in this memory?",
 * never "Relationship"). Reminders and events are not linked here —
 * memories only. A memory must keep at least one owner, so removing
 * the last one is refused, not silently saved. Removing someone
 * can be undone from the Undo button shown right after.
 *
 * The expanded row is also where a memory is pinned (at most one
 * pinned memory per person — pinning another unpins the first),
 * tagged, edited, given a photo (0.8.0 — shown as a thumbnail on
 * the row and larger when expanded), and shared on its own (title,
 * happened date, who it is with, note, tags and photo — never the
 * whole vault; see lib/share-memory.ts).
 *
 * Used by the person quick view and by Home's "Just for me" list —
 * the same row wherever a memory is shown, so there is one place to
 * learn, not two.
 */
export function MemoryRow({
  memory,
  detail,
  onChanged,
  onEdit,
}: {
  memory: VaultNode;
  detail: string;
  onChanged: () => void;
  onEdit?: (memoryId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  // Local bump, so the row re-reads its owners after a link or
  // unlink without leaving the screen.
  const [, setVersion] = useState(0);
  const [tagInput, setTagInput] = useState("");
  const [unlinked, setUnlinked] = useState("");
  const [shareStatus, setShareStatus] = useState("");

  const owners = vaultStore.memoryOwners(memory.id);
  const centre = vaultStore.centre();
  const ownerIds = new Set(owners.map((o) => o.id));
  // Everyone who could be linked and is not already: the centre
  // node ("Just for me") and every person in the vault.
  const candidates: VaultNode[] = [
    ...(centre && !ownerIds.has(centre.id) ? [centre] : []),
    ...vaultStore
      .people()
      .filter((p) => !ownerIds.has(p.id)),
  ];

  function link(ownerId: string) {
    setError("");
    try {
      vaultStore.linkMemoryToOwner(memory.id, ownerId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not link them.");
      return;
    }
    setVersion((v) => v + 1);
    onChanged();
  }

  function unlink(ownerId: string) {
    setError("");
    const owner = owners.find((o) => o.id === ownerId);
    try {
      vaultStore.unlinkMemoryFromOwner(memory.id, ownerId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove them.");
      return;
    }
    setUnlinked(
      `Removed ${owner && centre && owner.id === centre.id ? "Just for me" : owner?.title ?? "them"}.`,
    );
    setVersion((v) => v + 1);
    onChanged();
  }

  function undoUnlink() {
    vaultStore.undoLast();
    setUnlinked("");
    setVersion((v) => v + 1);
    onChanged();
  }

  function togglePin() {
    setError("");
    try {
      if (memory.pinned) {
        vaultStore.unpinMemory(memory.id);
      } else {
        vaultStore.pinMemory(memory.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not pin that.");
      return;
    }
    setVersion((v) => v + 1);
    onChanged();
  }

  function addTag() {
    setError("");
    try {
      vaultStore.addTag(memory.id, tagInput);
      setTagInput("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add that tag.");
      return;
    }
    setVersion((v) => v + 1);
    onChanged();
  }

  function removeTag(tag: string) {
    vaultStore.removeTag(memory.id, tag);
    setVersion((v) => v + 1);
    onChanged();
  }

  async function shareThisMemory() {
    setError("");
    setShareStatus("");
    try {
      const payload = buildMemoryShare(
        vaultStore.node(memory.id) ?? memory,
        owners,
      );
      await shareMemoryPayload(payload);
      setShareStatus(
        payload.html !== undefined
          ? "Share sheet opened with one file — the photo and words together."
          : "Share sheet opened with the text — title, date, who it is with, note and tags.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not share that.");
    }
  }

  return (
    <View style={styles.itemRow}>
      <TouchableOpacity
        accessibilityLabel={
          open
            ? `Hide who is in this memory: ${memory.title}`
            : `Show who is in this memory: ${memory.title}`
        }
        accessibilityRole="button"
        onPress={() => {
          setOpen((o) => !o);
          setError("");
        }}
      >
        <View style={styles.titleRow}>
          {memory.photo ? (
            <Image
              accessibilityLabel={`Photo for ${memory.title}`}
              source={{ uri: memory.photo }}
              style={styles.thumbnail}
            />
          ) : null}
          <Text style={[styles.itemTitle, styles.titleFlex]}>
            {memory.pinned ? "★ " : ""}
            {memory.title}
          </Text>
        </View>
        {detail !== "" ? (
          <Text style={styles.itemDetail}>{detail}</Text>
        ) : null}
        {memory.tags.length > 0 ? (
          <Text style={styles.itemDetail}>{memory.tags.join(", ")}</Text>
        ) : null}
        <Text style={styles.itemDetail}>
          {open ? "▾ " : "▸ "}In this memory:{" "}
          {owners
            .map((o) =>
              centre && o.id === centre.id ? "Just for me" : o.title,
            )
            .join(", ")}
        </Text>
      </TouchableOpacity>
      {open ? (
        <View>
          <Text style={styles.body}>Who is in this memory?</Text>
          <View style={styles.chipRow}>
            {owners.map((owner) => {
              const label =
                centre && owner.id === centre.id
                  ? "Just for me"
                  : owner.title;
              return (
                <View key={owner.id} style={styles.ownerChip}>
                  <Text style={styles.chipText}>✓ {label}</Text>
                  <TouchableOpacity
                    accessibilityLabel={`Remove ${label} from this memory`}
                    accessibilityRole="button"
                    onPress={() => unlink(owner.id)}
                    style={styles.removeChip}
                  >
                    <Text style={styles.removeText}>×</Text>
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>
          {unlinked !== "" ? (
            <View style={styles.undoRow}>
              <Text style={styles.body}>{unlinked}</Text>
              <TouchableOpacity
                accessibilityLabel="Undo the removal"
                accessibilityRole="button"
                onPress={undoUnlink}
                style={styles.undoButton}
              >
                <Text style={styles.chipText}>Undo</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          <Text style={styles.body}>Add someone:</Text>
          {candidates.length === 0 ? (
            <Text style={styles.body}>
              Everyone in the vault is already in this memory.
            </Text>
          ) : (
            <View style={styles.chipRow}>
              {candidates.map((candidate) => {
                const label =
                  centre && candidate.id === centre.id
                    ? `${candidate.title} (you)`
                    : candidate.title;
                return (
                  <TouchableOpacity
                    key={candidate.id}
                    accessibilityLabel={`Link ${label} to this memory`}
                    accessibilityRole="button"
                    onPress={() => link(candidate.id)}
                    style={styles.chip}
                  >
                    <Text style={styles.chipText}>+ {label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
          <Text style={styles.body}>Pin &amp; tags</Text>
          <View style={styles.chipRow}>
            <TouchableOpacity
              accessibilityLabel={
                memory.pinned
                  ? "Unpin this memory"
                  : "Pin this memory to the top"
              }
              accessibilityRole="button"
              onPress={togglePin}
              style={[styles.chip, memory.pinned ? styles.chipOn : undefined]}
            >
              <Text style={styles.chipText}>
                {memory.pinned ? "★ Pinned" : "☆ Pin to top"}
              </Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.body}>
            One pinned memory per person — pinning another unpins this
            one.
          </Text>
          <View style={styles.chipRow}>
            {memory.tags.length === 0 ? (
              <Text style={styles.body}>No tags yet.</Text>
            ) : (
              memory.tags.map((tag) => (
                <View key={tag.toLowerCase()} style={styles.ownerChip}>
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
            accessibilityLabel="Add a tag to this memory"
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
            style={styles.chip}
          >
            <Text style={styles.chipText}>+ Add tag</Text>
          </TouchableOpacity>
          <Text style={styles.body}>Photo</Text>
          <PhotoControls
            nodeId={memory.id}
            kind="memory"
            photo={memory.photo}
            label={memory.title}
            onChanged={() => {
              setVersion((v) => v + 1);
              onChanged();
            }}
          />
          <Text style={styles.body}>Share this memory</Text>
          <Text style={styles.body}>
            {memory.photo
              ? "Shares one file with the title, happened date, who it is with, the note, tags and the photo together — not the whole vault."
              : "Shares the title, happened date, who it is with, the note and tags as text — not the whole vault."}
          </Text>
          <TouchableOpacity
            accessibilityLabel={`Share this memory: ${memory.title}`}
            accessibilityRole="button"
            onPress={shareThisMemory}
            style={styles.chip}
          >
            <Text style={styles.chipText}>Share this memory</Text>
          </TouchableOpacity>
          {shareStatus !== "" ? (
            <Text style={styles.body}>{shareStatus}</Text>
          ) : null}
          {onEdit ? (
            <TouchableOpacity
              accessibilityLabel={`Edit ${memory.title}`}
              accessibilityRole="button"
              onPress={() => onEdit(memory.id)}
              style={styles.chip}
            >
              <Text style={styles.chipText}>Edit this memory</Text>
            </TouchableOpacity>
          ) : null}
          {error !== "" ? (
            <Text style={styles.errorText}>{error}</Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { color: "#9AA7BD", fontSize: 14, marginTop: 8 },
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
  chipOn: { backgroundColor: "#2A4A7F" },
  errorText: { color: "#E8836B", fontSize: 14, marginTop: 8 },
  input: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    color: "#FFFFFF",
    fontSize: 14,
    marginTop: 8,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  itemDetail: { color: "#9AA7BD", fontSize: 13, marginTop: 2 },
  thumbnail: {
    borderRadius: 8,
    height: 48,
    marginRight: 10,
    width: 48,
  },
  titleFlex: { flex: 1 },
  titleRow: { alignItems: "center", flexDirection: "row" },
  itemRow: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 8,
    padding: 12,
  },
  itemTitle: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  ownerChip: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    flexDirection: "row",
    marginRight: 8,
    marginTop: 8,
    minHeight: 44,
    paddingLeft: 12,
  },
  removeChip: {
    alignItems: "center",
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  removeText: { color: "#FFFFFF", fontSize: 18, fontWeight: "700" },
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
    marginTop: 8,
  },
});
