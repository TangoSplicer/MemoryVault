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
import { isoToUK, todayISO, ukToISO } from "../lib/dates";
import { MemoryRow } from "./MemoryRow";
import { PersonPicker } from "../components/PersonPicker";
import { Accordion } from "../components/Accordion";
import type { CaptureKind, VaultNode } from "../lib/types";
import type { NotificationPermissionState } from "../lib/notifications";

/** Detail line for an item: note / date, happened date, notify flag. */
function centreItemDetail(item: VaultNode, base: string): string {
  const parts = [base].filter((p) => p !== "");
  if (item.happenedDate !== "") {
    parts.push(`Happened ${isoToUK(item.happenedDate)}`);
  }
  if (item.notify && item.date !== "") {
    parts.push(`Notify on ${isoToUK(item.date)}`);
  }
  return parts.join(" · ");
}

/**
 * Today — the dashboard, and only the dashboard.
 *
 * In order: Due today, Quick capture as one collapsed line that
 * expands into the form, Just for me as a summary (counts plus
 * next event) that expands into the three subsections, and On this
 * day. Everything else that used to live on Home has moved: people
 * and areas to the People tab, backup/export, the vault lock and
 * the version to Settings. The tab bar gets you there; nothing on
 * this screen duplicates it.
 *
 * The vault starts EMPTY. No centre node, no branches, no people
 * are pre-filled — the user sets the centre node up himself.
 */
interface Props {
  /** kind + whether it is for the centre node ("Just for me"). */
  onCapture: (kind?: CaptureKind, forCentre?: boolean) => void;
  /** Open the edit screen for an item, from the centre node's view. */
  onEdit: (nodeId: string, ownerId: string) => void;
  /** Open Settings — where a corrupt saved vault is handled. */
  onOpenSettings: () => void;
  refresh: () => void;
  /** Plain-words error when the saved vault could not be read, or "" when it loaded fine. */
  corruptError: string;
  /** The open vault's name (0.8.0 multi-vault), shown in the header when there are several. */
  vaultName: string;
  vaultCount: number;
  /** Whether system notifications are allowed on this phone. */
  notificationState: NotificationPermissionState;
}

export function TodayScreen({
  onCapture,
  onEdit,
  onOpenSettings,
  refresh,
  corruptError,
  vaultName,
  vaultCount,
  notificationState,
}: Props) {
  const [centreName, setCentreName] = useState("");
  const [error, setError] = useState("");
  // Quick capture: one line, saved fast, to tidy up later. Who it
  // is for, what kind it is and a date can all be picked here, in
  // the one entry — without opening the full Capture form.
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickText, setQuickText] = useState("");
  const [quickKind, setQuickKind] = useState<CaptureKind>("memory");
  const [quickCentre, setQuickCentre] = useState(true);
  const [quickPersonIds, setQuickPersonIds] = useState<string[]>([]);
  const [quickDate, setQuickDate] = useState("");
  const [quickNotify, setQuickNotify] = useState(false);
  const [quickStatus, setQuickStatus] = useState("");

  const centre = vaultStore.centre();
  const people = vaultStore.people();
  // Your own items — memories, events and things to remember
  // attached directly to the centre node, with no person attached.
  // Grouped and ordered like a person quick view: things to
  // remember first, then upcoming events date-sorted, then recent
  // memories newest first (see centreQuickView in the store).
  const centreView = centre ? vaultStore.centreQuickView() : undefined;
  // Items with notifications switched on, due today. This is the
  // in-app reminder surface — shown when the app is opened. Since
  // 0.8.0 the same items also get a scheduled system notification
  // for 9am when the phone allows it; Due today stays either way.
  // Today is the phone's LOCAL date: the old UTC date could be a
  // different day from the date on the phone, so an item due today
  // would never match and the section never appeared.
  const today = todayISO();
  const dueToday = centre ? vaultStore.dueItems(today) : [];
  // Memories from this day in past years, by happened date.
  const onThisDay = centre ? vaultStore.onThisDay(today) : [];
  const quickCaptures = vaultStore.quickCaptures();

  function setupCentre() {
    setError("");
    try {
      vaultStore.addCentre(centreName);
      setCentreName("");
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not set that up.");
    }
  }

  function toggleQuickPerson(personId: string) {
    if (quickKind === "reminder") {
      // A thing to remember belongs to one person: picking one
      // replaces the current owner; tapping it again goes back to
      // Just for me.
      if (quickPersonIds.includes(personId)) {
        setQuickPersonIds([]);
        setQuickCentre(true);
      } else {
        setQuickPersonIds([personId]);
        setQuickCentre(false);
      }
      return;
    }
    setQuickPersonIds((prev) =>
      prev.includes(personId)
        ? prev.filter((id) => id !== personId)
        : [...prev, personId],
    );
  }

  function toggleQuickCentre() {
    if (quickKind === "reminder") {
      setQuickCentre(true);
      setQuickPersonIds([]);
      return;
    }
    setQuickCentre((c) => !c);
  }

  function saveQuickCapture() {
    setError("");
    setQuickStatus("");
    try {
      if (!centre) {
        throw new Error("Set up your centre node first.");
      }
      // Dates are typed DD/MM/YYYY and converted to ISO here — a
      // bad date throws a plain-words error instead of saving
      // something that can never match. For a memory the date is
      // the happened date; for an event or a reminder it is the
      // date itself.
      const isoDate = ukToISO(quickDate);
      const ownerIds = [
        ...(quickCentre ? [centre.id] : []),
        ...quickPersonIds,
      ];
      vaultStore.addQuickCapture(quickText, {
        kind: quickKind,
        ownerIds,
        date: isoDate,
        notify: quickKind === "memory" ? false : quickNotify,
      });
      setQuickText("");
      setQuickDate("");
      setQuickNotify(false);
      setQuickStatus("Saved — tidy it up below when you have a moment.");
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save that.");
    }
  }

  // Scrollable so nothing is unreachable when the content is taller
  // than the screen: the top/bottom safe-area insets are applied by
  // App, this just lets the content scroll within them.
  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Today</Text>
      {vaultCount > 1 ? (
        <Text style={styles.subtitle}>
          Vault: {vaultName} — switch vaults in Settings.
        </Text>
      ) : null}

      {!centre ? (
        <>
          <Text style={styles.subtitle}>
            This vault is empty. Set yourself up as the centre node
            first — each vault has its own centre node.
          </Text>
          <TextInput
            accessibilityLabel="Your name, for the centre node"
            onChangeText={setCentreName}
            placeholder="Your name"
            placeholderTextColor="#9AA7BD"
            style={styles.input}
            value={centreName}
          />
          <TouchableOpacity
            accessibilityLabel="Set up my centre node"
            accessibilityRole="button"
            onPress={setupCentre}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>Set up my centre node</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          <Text style={styles.subtitle}>
            {centre.title} is the centre node.
          </Text>

          <Accordion
            title={`Due today — reminders (${dueToday.length})`}
            hasSomething={dueToday.length > 0}
          >
            {dueToday.length === 0 ? (
              <Text style={styles.body}>Nothing due today.</Text>
            ) : (
              <>
                {dueToday.map(({ item, people: itemPeople, centre: forCentre }) => (
                  <View key={item.id} style={styles.personRow}>
                    <Text style={styles.personName}>{item.title}</Text>
                    <Text style={styles.personLine}>
                      {item.kind === "event" ? "Event" : "Thing to remember"} ·{" "}
                      {[
                        ...(forCentre ? ["Just for me"] : []),
                        ...itemPeople.map((p) => p.title),
                      ].join(", ")}
                    </Text>
                  </View>
                ))}
                <Text style={styles.body}>
                  {notificationState === "granted"
                    ? "Also scheduled as a system notification for 9am today, even while the app is closed."
                    : "Shown here when you open the app — notifications are not allowed for MemoryVault, so nothing pops up while the app is closed. Allow them in Settings."}
                </Text>
              </>
            )}
          </Accordion>

          <View>
            <TouchableOpacity
              accessibilityLabel={
                quickOpen ? "Hide quick capture" : "Show quick capture"
              }
              accessibilityRole="button"
              onPress={() => setQuickOpen((o) => !o)}
              style={styles.sectionHeader}
            >
              <Text style={styles.section}>
                {quickOpen ? "▾" : "▸"} Quick capture
                {quickCaptures.length > 0
                  ? ` (${quickCaptures.length} to tidy up)`
                  : ""}
              </Text>
            </TouchableOpacity>
            {quickOpen ? (
              <>
                <Text style={styles.body}>
                  One line, saved fast — tidy it up below when you have
                  a moment. Text only — there is no voice recording.
                </Text>
                <TextInput
                  accessibilityLabel="Quick capture — one line about a memory"
                  onChangeText={setQuickText}
                  placeholder="Quick capture — what just happened?"
                  placeholderTextColor="#9AA7BD"
                  style={styles.input}
                  value={quickText}
                />
                <Text style={styles.label}>What is it?</Text>
                <View style={styles.chipRow}>
                  {(
                    [
                      ["memory", "Memory"],
                      ["event", "Event"],
                      ["reminder", "Thing to remember"],
                    ] as [CaptureKind, string][]
                  ).map(([kind, label]) => (
                    <TouchableOpacity
                      key={kind}
                      accessibilityLabel={
                        quickKind === kind
                          ? `${label}, selected for quick capture`
                          : `Quick capture as ${label}`
                      }
                      accessibilityRole="button"
                      onPress={() => {
                        setQuickKind(kind);
                        // A reminder is single-owner: if more than one
                        // person was picked, keep Just for me only.
                        if (
                          kind === "reminder" &&
                          quickPersonIds.length + (quickCentre ? 1 : 0) > 1
                        ) {
                          setQuickPersonIds([]);
                          setQuickCentre(true);
                        }
                        setQuickNotify(false);
                      }}
                      style={[
                        styles.chip,
                        quickKind === kind ? styles.chipOn : undefined,
                      ]}
                    >
                      <Text style={styles.chipText}>
                        {quickKind === kind ? "✓ " : ""}
                        {label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={styles.label}>
                  Who is it for?
                  {quickKind === "reminder"
                    ? " (one person only)"
                    : " (tap more than one)"}
                </Text>
                <View style={styles.chipRow}>
                  <TouchableOpacity
                    accessibilityLabel={
                      quickCentre
                        ? "Just for me, selected for quick capture"
                        : "Quick capture just for me"
                    }
                    accessibilityRole="button"
                    onPress={toggleQuickCentre}
                    style={[
                      styles.chip,
                      quickCentre ? styles.chipOn : undefined,
                    ]}
                  >
                    <Text style={styles.chipText}>
                      {quickCentre ? "✓ " : ""}
                      Just for me
                    </Text>
                  </TouchableOpacity>
                </View>
                <PersonPicker
                  people={people}
                  selectedIds={quickPersonIds}
                  multi={quickKind !== "reminder"}
                  onToggle={toggleQuickPerson}
                  label="Pick who this quick capture is for"
                  placeholder="Pick who it is for…"
                />
                <Text style={styles.label}>
                  {quickKind === "memory"
                    ? "Happened on (optional, DD/MM/YYYY)"
                    : quickKind === "event"
                      ? "Date (optional, DD/MM/YYYY)"
                      : "Due on (optional, DD/MM/YYYY)"}
                </Text>
                <TextInput
                  accessibilityLabel="Quick capture date, DD/MM/YYYY"
                  onChangeText={setQuickDate}
                  placeholder="DD/MM/YYYY"
                  placeholderTextColor="#9AA7BD"
                  style={styles.input}
                  value={quickDate}
                />
                {quickKind !== "memory" ? (
                  <TouchableOpacity
                    accessibilityLabel="Notify me on this date, for quick capture"
                    accessibilityRole="button"
                    onPress={() => setQuickNotify((n) => !n)}
                    style={styles.notifyButton}
                  >
                    <Text style={styles.body}>
                      {quickNotify ? "✓ " : ""}Notify me on this date
                    </Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                  accessibilityLabel="Save this quick capture"
                  accessibilityRole="button"
                  onPress={saveQuickCapture}
                  style={styles.captureButton}
                >
                  <Text style={styles.captureText}>Save quick capture</Text>
                </TouchableOpacity>
                {quickStatus !== "" ? (
                  <Text style={styles.body}>{quickStatus}</Text>
                ) : null}
                {quickCaptures.length > 0 ? (
                  <>
                    <Text style={styles.label}>To tidy up</Text>
                    {quickCaptures.map((item) => (
                      <View key={item.id} style={styles.personRow}>
                        <Text style={styles.personName}>{item.title}</Text>
                        <Text style={styles.personLine}>
                          {item.kind === "event"
                            ? "Event"
                            : item.kind === "reminder"
                              ? "Thing to remember"
                              : "Memory"}
                          {" · "}Quick capture — not tidied up yet
                        </Text>
                        <TouchableOpacity
                          accessibilityLabel={`Tidy up ${item.title}`}
                          accessibilityRole="button"
                          onPress={() => onEdit(item.id, centre.id)}
                          style={styles.removeButton}
                        >
                          <Text style={styles.editText}>Tidy up — edit</Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </>
                ) : null}
              </>
            ) : (
              <Text style={styles.body}>
                One line, saved fast — tap to open it.
              </Text>
            )}
          </View>

          {centreView ? (
            <Accordion
              title={`Just for me — ${centreView.reminders.length} to remember · next: ${centreView.events[0] ? centreView.events[0].title : "no events"} · ${centreView.memories.length} memories`}
              hasSomething={
                centreView.reminders.length +
                  centreView.events.length +
                  centreView.memories.length >
                0
              }
            >
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.section}>Things to remember</Text>
                <TouchableOpacity
                  accessibilityLabel="Add a thing to remember just for me"
                  accessibilityRole="button"
                  onPress={() => onCapture("reminder", true)}
                  style={styles.addButton}
                >
                  <Text style={styles.addButtonText}>+ Add</Text>
                </TouchableOpacity>
              </View>
              {centreView.reminders.length === 0 ? (
                <Text style={styles.body}>
                  Nothing to remember just for you yet.
                </Text>
              ) : (
                centreView.reminders.map((item) => (
                  <View key={item.id} style={styles.personRow}>
                    <Text style={styles.personName}>{item.title}</Text>
                    <Text style={styles.personLine}>
                      {centreItemDetail(
                        item,
                        [
                          item.note,
                          item.date !== "" ? `Due ${isoToUK(item.date)}` : "",
                        ]
                          .filter((p) => p !== "")
                          .join(" · "),
                      )}
                    </Text>
                    <TouchableOpacity
                      accessibilityLabel={`Edit ${item.title}`}
                      accessibilityRole="button"
                      onPress={() => onEdit(item.id, centre.id)}
                      style={styles.removeButton}
                    >
                      <Text style={styles.editText}>Edit</Text>
                    </TouchableOpacity>
                  </View>
                ))
              )}

              <View style={styles.sectionHeaderRow}>
                <Text style={styles.section}>Upcoming events</Text>
                <TouchableOpacity
                  accessibilityLabel="Add an event just for me"
                  accessibilityRole="button"
                  onPress={() => onCapture("event", true)}
                  style={styles.addButton}
                >
                  <Text style={styles.addButtonText}>+ Add</Text>
                </TouchableOpacity>
              </View>
              {centreView.events.length === 0 ? (
                <Text style={styles.body}>No events just for you yet.</Text>
              ) : (
                centreView.events.map((item) => (
                  <View key={item.id} style={styles.personRow}>
                    <Text style={styles.personName}>{item.title}</Text>
                    <Text style={styles.personLine}>
                      {centreItemDetail(
                        item,
                        item.date !== "" ? isoToUK(item.date) : "No date yet",
                      )}
                      {item.recursYearly && item.date !== ""
                        ? ` · Every year on ${isoToUK(item.date)}`
                        : ""}
                    </Text>
                    <TouchableOpacity
                      accessibilityLabel={`Edit ${item.title}`}
                      accessibilityRole="button"
                      onPress={() => onEdit(item.id, centre.id)}
                      style={styles.removeButton}
                    >
                      <Text style={styles.editText}>Edit</Text>
                    </TouchableOpacity>
                  </View>
                ))
              )}

              <View style={styles.sectionHeaderRow}>
                <Text style={styles.section}>Recent memories</Text>
                <TouchableOpacity
                  accessibilityLabel="Add a memory just for me"
                  accessibilityRole="button"
                  onPress={() => onCapture("memory", true)}
                  style={styles.addButton}
                >
                  <Text style={styles.addButtonText}>+ Add</Text>
                </TouchableOpacity>
              </View>
              {centreView.memories.length === 0 ? (
                <Text style={styles.body}>No memories just for you yet.</Text>
              ) : (
                centreView.memories.map((item) => (
                  <MemoryRow
                    key={item.id}
                    memory={item}
                    detail={centreItemDetail(item, item.note)}
                    onChanged={refresh}
                    onEdit={(id) => onEdit(id, centre.id)}
                  />
                ))
              )}
            </Accordion>
          ) : null}

          <Accordion
            title={`On this day (${onThisDay.length})`}
            hasSomething={onThisDay.length > 0}
          >
            {onThisDay.length === 0 ? (
              <Text style={styles.body}>
                Nothing from this day in past years yet — only memories
                with a happened date appear here.
              </Text>
            ) : (
              onThisDay.map(({ memory, year, owners }) => (
                <View key={memory.id} style={styles.personRow}>
                  <Text style={styles.personName}>
                    {year} — {memory.title}
                  </Text>
                  <Text style={styles.personLine}>
                    {memory.note !== "" ? `${memory.note} · ` : ""}
                    {owners
                      .map((o) =>
                        centre && o.id === centre.id ? "Just for me" : o.title,
                      )
                      .join(", ")}
                  </Text>
                </View>
              ))
            )}
          </Accordion>
        </>
      )}

      {corruptError !== "" ? (
        <>
          <Text style={styles.section}>Your saved vault could not be read</Text>
          <Text style={styles.body}>
            {corruptError} Nothing was deleted. Sort it out in
            Settings — nothing new is being saved over it until then.
          </Text>
          <TouchableOpacity
            accessibilityLabel="Open Settings to sort out the saved vault"
            accessibilityRole="button"
            onPress={onOpenSettings}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>Open Settings</Text>
          </TouchableOpacity>
        </>
      ) : null}

      {vaultStore.lastSaveError !== "" ? (
        <Text style={styles.error} accessibilityRole="alert">
          Saving is not working: {vaultStore.lastSaveError} Your changes
          are only in memory until it works again.
        </Text>
      ) : null}

      {error !== "" ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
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
  body: { color: "#9AA7BD", fontSize: 14, marginTop: 4 },
  captureButton: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginTop: 16,
    minHeight: 44,
    justifyContent: "center",
  },
  captureText: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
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
  editText: { color: "#9AA7BD", fontSize: 14 },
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
  notifyButton: { alignSelf: "flex-start", marginTop: 16 },
  personLine: { color: "#9AA7BD", fontSize: 13 },
  personName: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  personRow: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 8,
    minHeight: 44,
    padding: 12,
  },
  removeButton: { minHeight: 44, justifyContent: "center", marginTop: 4 },
  root: { flex: 1 },
  section: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  sectionHeader: { marginTop: 20, minHeight: 44, justifyContent: "center" },
  sectionHeaderRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 20,
  },
  subtitle: { color: "#9AA7BD", fontSize: 14 },
  title: { color: "#FFFFFF", fontSize: 28, fontWeight: "700" },
});
