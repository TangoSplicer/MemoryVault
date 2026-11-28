import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { vaultStore } from "../lib/store";
import { isoToUK } from "../lib/dates";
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
}

function Section({
  title,
  items,
  emptyText,
  addLabel,
  onAdd,
  renderItem,
}: {
  title: string;
  items: VaultNode[];
  emptyText: string;
  addLabel: string;
  onAdd: () => void;
  renderItem: (item: VaultNode) => { title: string; detail: string };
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
          const { title: itemTitle, detail } = renderItem(item);
          return (
            <View key={item.id} style={styles.itemRow}>
              <Text style={styles.itemTitle}>{itemTitle}</Text>
              {detail !== "" ? (
                <Text style={styles.itemDetail}>{detail}</Text>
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
  return parts.join(" · ");
}

export function PersonScreen({ personId, onBack, onCapture }: Props) {
  const view = vaultStore.personQuickView(personId);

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
          Add them from Home first, then their quick view will show here.
        </Text>
      </ScrollView>
    );
  }

  const { person, reminders, events, memories } = view;
  const areas = vaultStore.branchesOfPerson(personId);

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
      {areas.length > 0 ? (
        <Text style={styles.body}>
          In {areas.map((a) => a.title).join(", ")}
        </Text>
      ) : null}
      <Text style={styles.body}>{vaultStore.quickLine(personId)}</Text>

      <Section
        title="Things to remember"
        items={reminders}
        emptyText="Nothing to remember for this person yet. Add the first thing — a preference, a detail, something not to forget."
        addLabel={`Add a thing to remember for ${person.title}`}
        onAdd={() => onCapture(personId, "reminder")}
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

      <Section
        title="Upcoming events"
        items={events}
        emptyText="No events saved yet. Add a birthday, anniversary or visit, with its date."
        addLabel={`Add an event for ${person.title}`}
        onAdd={() => onCapture(personId, "event")}
        renderItem={(item) => ({
          title: item.title,
          detail: itemDetail(item, item.date !== "" ? isoToUK(item.date) : "No date yet"),
        })}
      />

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
      />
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
  itemDetail: { color: "#9AA7BD", fontSize: 13, marginTop: 2 },
  itemRow: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 8,
    padding: 12,
  },
  itemTitle: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  root: { flex: 1 },
  content: { padding: 16, paddingBottom: 24 },
  section: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  sectionHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 20,
  },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
});
