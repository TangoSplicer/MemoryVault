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
import type { CaptureKind } from "../lib/types";

/**
 * Capture — saves a memory, event or reminder linked to a person,
 * through the vault store.
 *
 * The rule this screen exists to keep: it only reports "Saved" after the
 * store write has actually succeeded. If the write throws (no person
 * chosen, empty title, bad date), it shows the error and confirms
 * nothing. That was the old app's failure — a "Saved locally" alert
 * with nothing saved — and it must not happen here.
 *
 * People: a memory or an event can belong to more than one person — a
 * memory shared between family members is one memory, linked to each
 * of them — so those kinds use a multi-select picker. A reminder is
 * for one person only, so it stays single-select. The saved message
 * only appears after every link has been written.
 *
 * When opened from a person's quick view it is pre-targeted at that
 * person and kind. From Home ("+") the user picks the kind and the
 * person. If the vault has no people yet, it says so and saves nothing.
 *
 * Scrollable, so Save and Cancel stay reachable when the content is
 * taller than the screen or the keyboard is up; the safe-area insets
 * themselves are applied by App.
 */
const KIND_LABELS: Record<CaptureKind, string> = {
  memory: "Memory",
  event: "Event",
  reminder: "Thing to remember",
};

function isMultiPerson(kind: CaptureKind): boolean {
  // Memories and events can be shared; a reminder is for one person.
  return kind === "memory" || kind === "event";
}

interface Props {
  personId?: string;
  kind?: CaptureKind;
  onDone: () => void;
}

export function CaptureScreen({ personId, kind, onDone }: Props) {
  const [captureKind, setCaptureKind] = useState<CaptureKind>(kind ?? "memory");
  const [selectedPersonIds, setSelectedPersonIds] = useState<string[]>(
    personId ? [personId] : [],
  );
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const people = vaultStore.people();
  const selectedPeople = selectedPersonIds
    .map((id) => vaultStore.node(id))
    .filter((n): n is NonNullable<typeof n> => n !== undefined);

  function setKind(next: CaptureKind) {
    setCaptureKind(next);
    // A reminder is for one person: keep only the first selection.
    if (!isMultiPerson(next) && selectedPersonIds.length > 1) {
      setSelectedPersonIds(selectedPersonIds.slice(0, 1));
    }
  }

  function togglePerson(id: string) {
    if (isMultiPerson(captureKind)) {
      setSelectedPersonIds((prev) =>
        prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
      );
    } else {
      setSelectedPersonIds([id]);
    }
  }

  function save() {
    setError("");
    try {
      if (selectedPersonIds.length === 0) {
        throw new Error("Choose a person first.");
      }
      if (captureKind === "memory") {
        vaultStore.addMemoryForPeople(selectedPersonIds, title, note);
      } else if (captureKind === "event") {
        vaultStore.addEventForPeople(selectedPersonIds, title, date, note);
      } else {
        vaultStore.addReminder(selectedPersonIds[0], title, note);
      }
      // Only reached if every store write succeeded.
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save that.");
    }
  }

  if (saved) {
    return (
      <ScrollView
        style={styles.root}
        contentContainerStyle={styles.content}
      >
        <Text style={styles.title}>Saved.</Text>
        <Text style={styles.body}>
          {KIND_LABELS[captureKind]} saved for{" "}
          {selectedPeople.map((p) => p.title).join(", ") || "this person"}.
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

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Add {KIND_LABELS[captureKind].toLowerCase()}</Text>

      <View style={styles.kindRow}>
        {(Object.keys(KIND_LABELS) as CaptureKind[]).map((k) => (
          <TouchableOpacity
            key={k}
            accessibilityLabel={`Add a ${KIND_LABELS[k].toLowerCase()}`}
            accessibilityRole="button"
            onPress={() => setKind(k)}
            style={[
              styles.kindButton,
              captureKind === k ? styles.kindButtonActive : undefined,
            ]}
          >
            <Text style={styles.kindText}>{KIND_LABELS[k]}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {people.length === 0 ? (
        <Text style={styles.body}>
          Your vault has no people yet. Add a person from Home first, then
          you can save memories, events and things to remember for them.
        </Text>
      ) : (
        <>
          <Text style={styles.label}>
            {isMultiPerson(captureKind)
              ? "For — tap to select more than one"
              : "For"}
          </Text>
          <View style={styles.kindRow}>
            {people.map((person) => {
              const selected = selectedPersonIds.includes(person.id);
              return (
                <TouchableOpacity
                  key={person.id}
                  accessibilityLabel={
                    selected
                      ? `${person.title}, selected`
                      : `Save for ${person.title}`
                  }
                  accessibilityRole="button"
                  onPress={() => togglePerson(person.id)}
                  style={[
                    styles.kindButton,
                    selected ? styles.kindButtonActive : undefined,
                  ]}
                >
                  <Text style={styles.kindText}>
                    {selected && isMultiPerson(captureKind) ? "✓ " : ""}
                    {person.title}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </>
      )}

      <TextInput
        accessibilityLabel="Title"
        onChangeText={setTitle}
        placeholder={
          captureKind === "reminder"
            ? "What should you remember?"
            : captureKind === "event"
              ? "What is happening?"
              : "What happened?"
        }
        placeholderTextColor="#9AA7BD"
        style={styles.input}
        value={title}
      />
      {captureKind === "event" ? (
        <TextInput
          accessibilityLabel="Date, YYYY-MM-DD"
          onChangeText={setDate}
          placeholder="Date — YYYY-MM-DD, or leave blank"
          placeholderTextColor="#9AA7BD"
          style={styles.input}
          value={date}
        />
      ) : null}
      <TextInput
        accessibilityLabel="Details"
        onChangeText={setNote}
        placeholder="Any details? (optional)"
        placeholderTextColor="#9AA7BD"
        style={styles.input}
        value={note}
      />

      {error !== "" ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      <TouchableOpacity
        accessibilityLabel="Save"
        accessibilityRole="button"
        onPress={save}
        style={styles.button}
      >
        <Text style={styles.buttonText}>Save</Text>
      </TouchableOpacity>
      <TouchableOpacity
        accessibilityLabel="Cancel, don't save"
        accessibilityRole="button"
        onPress={onDone}
        style={styles.cancelButton}
      >
        <Text style={styles.cancelText}>Cancel</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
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
  content: { padding: 16, paddingBottom: 24 },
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
  kindButton: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginRight: 8,
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  kindButtonActive: { backgroundColor: "#2A4A7F" },
  kindRow: { flexDirection: "row", flexWrap: "wrap" },
  kindText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  label: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 20 },
  root: { flex: 1 },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
});
