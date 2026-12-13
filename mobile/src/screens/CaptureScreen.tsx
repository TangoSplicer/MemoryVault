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
import { PersonPicker } from "../components/PersonPicker";
import type { CaptureKind } from "../lib/types";

/**
 * Capture — saves a memory, event or reminder linked to a person,
 * through the vault store.
 *
 * The rule this screen exists to keep: it only reports "Saved" after the
 * store write has actually succeeded. If the write throws (no one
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
 * "Just for me": a memory, event or thing to remember can also be
 * saved with no person at all, attached directly to the centre node.
 * The picker offers a "Just for me" chip first; for memories and
 * events it can be combined with people (one shared item, linked to
 * the centre node and to each selected person), while a reminder is
 * single-owner — either Just for me, or one person.
 *
 * When opened from a person's quick view it is pre-targeted at that
 * person and kind. From Today ("+") the user picks the kind and who
 * it is for. If the vault has no people yet, it says so — but Just
 * for me still works, so something can be saved anyway.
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
  /** Opened from the centre node's own "Just for me" section. */
  forCentre?: boolean;
  onDone: () => void;
}

export function CaptureScreen({ personId, kind, forCentre, onDone }: Props) {
  const [captureKind, setCaptureKind] = useState<CaptureKind>(kind ?? "memory");
  const [selectedPersonIds, setSelectedPersonIds] = useState<string[]>(
    personId ? [personId] : [],
  );
  // "Just for me" — attached directly to the centre node, no person.
  const [centreSelected, setCentreSelected] = useState(forCentre ?? false);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  // Optional date for when it actually happened — blank by default.
  const [happenedDate, setHappenedDate] = useState("");
  // Optional notification on the date — off by default. Stored on
  // the item; since 0.8.0 it schedules a system notification for
  // 9am on the date when the phone allows it, and shows in Due
  // today in the app either way. The toggle says so below.
  const [notify, setNotify] = useState(false);
  // Yearly repeat — events only, e.g. a birthday. One event with a
  // rule, not a copy per year; with Notify on it shows in Due today
  // and pops up at 9am every year on that day.
  const [recursYearly, setRecursYearly] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  // Set once the item exists in the store: if the durable save
  // then fails, tapping Save again only retries the save, it
  // never adds a second copy.
  const [addedToStore, setAddedToStore] = useState(false);

  const people = vaultStore.people();
  const centre = vaultStore.centre();
  const selectedPeople = selectedPersonIds
    .map((id) => vaultStore.node(id))
    .filter((n): n is NonNullable<typeof n> => n !== undefined);

  function setKind(next: CaptureKind) {
    setCaptureKind(next);
    // A reminder is for one person: keep only the first selection.
    // It is single-owner, so Just for me and a person cannot both
    // be picked for it — keep whichever was picked first.
    if (!isMultiPerson(next)) {
      if (centreSelected) {
        setSelectedPersonIds([]);
      } else if (selectedPersonIds.length > 1) {
        setSelectedPersonIds(selectedPersonIds.slice(0, 1));
      }
    }
  }

  function toggleCentre() {
    if (isMultiPerson(captureKind)) {
      setCentreSelected((prev) => !prev);
    } else {
      // A reminder is single-owner: Just for me replaces any person.
      setCentreSelected((prev) => !prev);
      if (!centreSelected) setSelectedPersonIds([]);
    }
  }

  function togglePerson(id: string) {
    if (isMultiPerson(captureKind)) {
      setSelectedPersonIds((prev) =>
        prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
      );
    } else {
      // A reminder is single-owner: a person replaces Just for me.
      setCentreSelected(false);
      setSelectedPersonIds([id]);
    }
  }

  async function save() {
    setError("");
    try {
      if (addedToStore) {
        await vaultStore.saveNow();
        setSaved(true);
        return;
      }
      const hasOwner = centreSelected || selectedPersonIds.length > 0;
      if (!hasOwner) {
        throw new Error("Choose who this is for — Just for me, or a person.");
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
        if (centreSelected && selectedPersonIds.length > 0) {
          vaultStore.addMemoryForCentreAndPeople(selectedPersonIds, title, note, {
            happenedDate: isoHappened,
          });
        } else if (centreSelected) {
          vaultStore.addMemoryForCentre(title, note, {
            happenedDate: isoHappened,
          });
        } else {
          vaultStore.addMemoryForPeople(selectedPersonIds, title, note, {
            happenedDate: isoHappened,
          });
        }
      } else if (captureKind === "event") {
        const eventOptions = {
          happenedDate: isoHappened,
          notify,
          recursYearly,
        };
        if (centreSelected && selectedPersonIds.length > 0) {
          vaultStore.addEventForCentreAndPeople(selectedPersonIds, title, isoDate, note, eventOptions);
        } else if (centreSelected) {
          vaultStore.addEventForCentre(title, isoDate, note, eventOptions);
        } else {
          vaultStore.addEventForPeople(selectedPersonIds, title, isoDate, note, eventOptions);
        }
      } else if (centreSelected) {
        vaultStore.addReminderForCentre(title, note, {
          date: isoDate,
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
      setAddedToStore(true);
      // Only reached if every store write succeeded. "Saved." also
      // waits for the durable save to the phone — a save that only
      // lived in memory would be a false "Saved." if the app then
      // closed. If the durable save fails, the error is shown and
      // nothing is confirmed as saved.
      await vaultStore.saveNow();
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save that.");
    }
  }

  const savedFor =
    centreSelected && selectedPersonIds.length > 0
      ? `Just for me and ${selectedPeople.map((p) => p.title).join(", ")}`
      : centreSelected
        ? "Just for me"
        : selectedPeople.map((p) => p.title).join(", ") || "this person";

  if (saved) {
    return (
      <ScrollView
        style={styles.root}
        contentContainerStyle={styles.content}
      >
        <Text style={styles.title}>Saved.</Text>
        <Text style={styles.body}>
          {KIND_LABELS[captureKind]} saved for {savedFor}.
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
  // reachable — the old layout buried Save at the bottom of the
  // scroll, past every field, so a long form meant scrolling to
  // save. The fields scroll above the row instead.
  return (
    <View style={styles.root}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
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
          Your vault has no people yet. You can still save this just for
          you, or add a person from People first.
        </Text>
      ) : null}
      <Text style={styles.label}>
        {isMultiPerson(captureKind)
          ? `For — ${selectedPersonIds.length + (centreSelected ? 1 : 0)} selected, tap to add more people`
          : "For"}
      </Text>
      {isMultiPerson(captureKind) && personId ? (
        <Text style={styles.body}>
          Started from this person&apos;s quick view — tap other people
          below to include them too.
        </Text>
      ) : null}
      {forCentre ? (
        <Text style={styles.body}>
          Started from your “Just for me” list — saved for you unless
          you tap a person below too.
        </Text>
      ) : null}
      <TouchableOpacity
        accessibilityLabel={
          centreSelected
            ? "Just for me, selected"
            : "Save just for me, on the centre node"
        }
        accessibilityRole="button"
        onPress={toggleCentre}
        style={[
          styles.kindButton,
          centreSelected ? styles.kindButtonActive : undefined,
        ]}
      >
        <Text style={styles.kindText}>
          {centreSelected ? "✓ " : ""}Just for me
        </Text>
      </TouchableOpacity>
      <PersonPicker
        people={people}
        selectedIds={selectedPersonIds}
        multi={isMultiPerson(captureKind)}
        onToggle={togglePerson}
        centre={centre}
        label="Pick who this is for"
        placeholder="Pick who this is for…"
      />
      {captureKind === "reminder" && (centreSelected || selectedPersonIds.length > 0) ? (
        <Text style={styles.body}>
          A thing to remember has one owner —{" "}
          {centreSelected
            ? "just you."
            : `just ${selectedPeople.map((p) => p.title).join(", ")}.`}
        </Text>
      ) : null}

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
            Pops up at 9am on this date if notifications are allowed
            for MemoryVault, and shows in Due today in the app either
            way.
          </Text>
        </>
      ) : null}
      {captureKind === "event" ? (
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
              styles.kindButton,
              recursYearly ? styles.kindButtonActive : undefined,
              styles.notifyButton,
            ]}
          >
            <Text style={styles.kindText}>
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

      {error !== "" ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      </ScrollView>
      <View style={styles.actionRow}>
        <TouchableOpacity
          accessibilityLabel="Save"
          accessibilityRole="button"
          onPress={save}
          style={[styles.button, styles.actionButton]}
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
  scroll: { flex: 1 },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
});
