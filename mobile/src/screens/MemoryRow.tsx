import { useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { vaultStore } from "../lib/store";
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
 * the last one is refused, not silently saved.
 *
 * Used by the person quick view and by Home's "Just for me" list —
 * the same row wherever a memory is shown, so there is one place to
 * learn, not two.
 */
export function MemoryRow({
  memory,
  detail,
  onChanged,
}: {
  memory: VaultNode;
  detail: string;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  // Local bump, so the row re-reads its owners after a link or
  // unlink without leaving the screen.
  const [, setVersion] = useState(0);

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
    try {
      vaultStore.unlinkMemoryFromOwner(memory.id, ownerId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove them.");
      return;
    }
    setVersion((v) => v + 1);
    onChanged();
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
        <Text style={styles.itemTitle}>{memory.title}</Text>
        {detail !== "" ? (
          <Text style={styles.itemDetail}>{detail}</Text>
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
  errorText: { color: "#E8836B", fontSize: 14, marginTop: 8 },
  itemDetail: { color: "#9AA7BD", fontSize: 13, marginTop: 2 },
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
});
