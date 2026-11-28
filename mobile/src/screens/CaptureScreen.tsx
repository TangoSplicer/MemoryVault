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
import { ukToISO } from "../lib/dates";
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
  // Optional date for when it actually happened — blank by default.
  const [happenedDate, setHappenedDate] = useState("");
  // Optional notification on the date — off by default. Stored on
  // the item and shown in the app on the day; it is NOT a scheduled
  // system notification yet (no notification library is wired up),
  // and the toggle says so below.
  const [notify, setNotify] = useState(false);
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
      // Dates are typed DD/MM/YYYY (e.g. 28/11/2026) and converted
      // to ISO for the store here — a bad date throws a plain-words
      // error instead of saving something that can never match.
      const isoDate = ukToISO(date);
      const isoHappened = ukToISO(happenedDate);
      // A notification needs a date to fire on — otherwise it would
      // silently never happen. Say so instead of saving a dead toggle.
      // (The store enforces this too, so no entry path can skip it.)
      if (notify && isoDate === "" && captureKind !== "memory") {
        throw new Error(
          "Pick a date to be notified on, or switch the notification off.",
        );
      }
      if (captureKind === "memory") {
        vaultStore.addMemoryForPeople(selectedPersonIds, title, note, {
          happenedDate: isoHappened,
        });
      } else if (captureKind === "event") {
        vaultStore.addEventForPeople(selectedPersonIds, title, isoDate, note, {
          happenedDate: isoHappened,
          notify,
        });
      } else {
        vaultStore.addReminder(selectedPersonIds[0], title, note, {
          date: isoDate,
          happenedDate: isoHappened,
          notify,
        });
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

      <Text style={styles.label}>What are you adding?</Text>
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
              ? `For — ${selectedPersonIds.length} selected, tap to add more people`
              : "For"}
          </Text>
          {isMultiPerson(captureKind) && personId ? (
            <Text style={styles.body}>
              Started from this person&apos;s quick view — tap other people
              below to include them too. The saved{" "}
              {captureKind === "event" ? "event" : "memory"} will appear for
              everyone selected.
            </Text>
          ) : null}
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
          accessibilityLabel="Date, day month year"
          onChangeText={setDate}
          placeholder="Date — DD/MM/YYYY, or leave blank"
          placeholderTextColor="#9AA7BD"
          style={styles.input}
          value={date}
        />
      ) : null}
      {captureKind === "reminder" ? (
        <TextInput
          accessibilityLabel="Due date, day month year"
          onChangeText={setDate}
          placeholder="Due date — DD/MM/YYYY, or leave blank"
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
      {captureKind === "memory" ? (
        <Text style={styles.body}>
          Memories don&apos;t have a notification — switch to Event or
          Thing to remember above to set one on a date.
        </Text>
      ) : null}
      {captureKind !== "memory" ? (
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
              styles.kindButton,
              notify ? styles.kindButtonActive : undefined,
              styles.notifyButton,
            ]}
          >
            <Text style={styles.kindText}>
              {notify ? "✓ " : ""}Notify me on this date
            </Text>
          </TouchableOpacity>
          <Text style={styles.body}>
            Optional, off by default. Shown in the app on the day — it is
            not a system notification yet, so nothing will pop up while
            the app is closed.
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
  notifyButton: { alignSelf: "flex-start", marginTop: 16 },
  root: { flex: 1 },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
});
