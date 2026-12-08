import { useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { APP_VERSION } from "../lib/version";
import { vaultStore } from "../lib/store";
import { isoToUK, todayISO, ukToISO } from "../lib/dates";
import { AREA_SUGGESTIONS } from "../lib/graph";
import { appStorage } from "../lib/async-storage";
import {
  makeExportRecord,
  saveExportHistory,
} from "../lib/persistence";
import {
  buildProtectedZip,
  checkExportPassword,
  exportFileName,
} from "../lib/zip-export";
import { authenticate, checkBiometrics } from "../lib/biometrics";
import { gateDecision } from "../lib/gate";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { MemoryRow } from "./MemoryRow";
import type { CaptureKind, ExportRecord, VaultNode } from "../lib/types";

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
 * Home — centre-node setup, areas of life, people, and the way into
 * the graph.
 *
 * The vault starts EMPTY. No centre node, no branches, no people are
 * pre-filled — the user sets the centre node up himself and adds areas
 * and people himself. Area suggestions (Work, Home, …) are offered as
 * tappable chips that fill the input; tapping one never adds it.
 */
interface Props {
  onOpenPerson: (personId: string) => void;
  onOpenGraph: () => void;
  /** kind + whether it is for the centre node ("Just for me"). */
  onCapture: (kind?: CaptureKind, forCentre?: boolean) => void;
  /** Open the search screen. */
  onOpenSearch: () => void;
  /** Open the family-tree builder, optionally around one person. */
  onOpenFamily: (focalId?: string) => void;
  /** Open the pedigree view of the family tree. */
  onOpenTree: (focalId?: string) => void;
  /** Open the edit screen for an item, from the given owner's view. */
  onEdit: (nodeId: string, ownerId: string) => void;
  /** Called with the Undo label after a delete, so the app can offer Undo. */
  onDeleted: (label: string) => void;
  refresh: () => void;
  /** Plain-words error when the saved vault could not be read, or "" when it loaded fine. */
  corruptError: string;
  /** Re-read the saved vault (after a corrupt load). */
  onRetryLoad: () => void;
  /** Deliberately delete the corrupt saved vault and unblock saving. Only from the user's own choice. */
  onDiscardCorrupt: () => void;
  /** Note when the biometric gate is on but the phone cannot enforce it, or "" otherwise. */
  gateNote: string;
  gateOn: boolean;
  onGateChange: (next: boolean) => Promise<void>;
  exportHistory: ExportRecord[];
  onExportHistory: (history: ExportRecord[]) => void;
}

export function HomeScreen({
  onOpenPerson,
  onOpenGraph,
  onCapture,
  onOpenSearch,
  onOpenFamily,
  onOpenTree,
  onEdit,
  onDeleted,
  refresh,
  corruptError,
  onRetryLoad,
  onDiscardCorrupt,
  gateNote,
  gateOn,
  onGateChange,
  exportHistory,
  onExportHistory,
}: Props) {
  const [centreName, setCentreName] = useState("");
  const [areaName, setAreaName] = useState("");
  const [personName, setPersonName] = useState("");
  // Areas a new person belongs to — multi-select: a person can sit
  // under several areas at once (e.g. Home and Work). Empty = no area.
  const [personAreaIds, setPersonAreaIds] = useState<string[]>([]);
  // Areas section is collapsed by default: a long list of area rows
  // was something to scroll past every time. Collapsed, it is one
  // compact row of chips; tap the heading to expand and manage areas.
  const [areasOpen, setAreasOpen] = useState(false);
  const [confirmRemoveArea, setConfirmRemoveArea] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Quick capture: one line, saved fast, to tidy up later. Who it
  // is for, what kind it is and a date can all be picked here, in
  // the one entry — without opening the full Capture form.
  const [quickText, setQuickText] = useState("");
  const [quickKind, setQuickKind] = useState<CaptureKind>("memory");
  const [quickCentre, setQuickCentre] = useState(true);
  const [quickPersonIds, setQuickPersonIds] = useState<string[]>([]);
  const [quickDate, setQuickDate] = useState("");
  const [quickNotify, setQuickNotify] = useState(false);
  const [quickStatus, setQuickStatus] = useState("");
  // Protected export: the password is typed here, used once to lock
  // the ZIP, and never stored anywhere.
  const [exportPassword, setExportPassword] = useState("");
  const [exportConfirm, setExportConfirm] = useState("");
  const [exportStatus, setExportStatus] = useState("");
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [gateError, setGateError] = useState("");

  async function doExport() {
    setExportError("");
    setExportStatus("");
    try {
      if (exportPassword !== exportConfirm) {
        throw new Error(
          "The two passwords do not match — type the same password twice.",
        );
      }
      checkExportPassword(exportPassword);
      if (gateOn) {
        const ok = await authenticate(
          "Confirm it is you to export your vault",
        );
        if (!ok) {
          throw new Error("Export cancelled — that did not unlock.");
        }
      }
      setExporting(true);
      const snapshot = vaultStore.toSnapshot();
      const zipBytes = await buildProtectedZip(snapshot, exportPassword);
      const fileName = exportFileName();
      const file = new File(Paths.document, fileName);
      await file.write(zipBytes);
      // The share sheet is the user's choice of where the file goes
      // — Files, Drive, email, wherever. Nothing is uploaded by
      // the app itself.
      await Sharing.shareAsync(file.uri, {
        dialogTitle: "Save your MemoryVault backup",
      });
      const record = makeExportRecord(snapshot, fileName);
      const next = [record, ...exportHistory];
      await saveExportHistory(appStorage, next);
      onExportHistory(next);
      setExportPassword("");
      setExportConfirm("");
      setExportStatus(
        `Exported ${fileName}. The password is not stored anywhere — keep it safe, or the ZIP cannot be opened.`,
      );
    } catch (e) {
      setExportError(
        e instanceof Error ? e.message : "Could not export that.",
      );
    } finally {
      setExporting(false);
    }
  }

  async function toggleGate() {
    setGateError("");
    try {
      if (!gateOn) {
        const capability = await checkBiometrics();
        if (gateDecision(true, capability) !== "enforce") {
          setGateError(
            capability.hardware
              ? "No fingerprint or face is set up on this phone. Set one up in the phone settings first, then turn the lock on."
              : "This phone has no fingerprint or face unlock, so the vault lock cannot be turned on.",
          );
          return;
        }
        const ok = await authenticate("Turn on the vault lock");
        if (!ok) {
          setGateError("Vault lock was not turned on — that did not unlock.");
          return;
        }
        await onGateChange(true);
      } else {
        const ok = await authenticate("Turn off the vault lock");
        if (!ok) {
          setGateError("Vault lock is still on — that did not unlock.");
          return;
        }
        await onGateChange(false);
      }
    } catch (e) {
      setGateError(
        e instanceof Error ? e.message : "Could not change the vault lock.",
      );
    }
  }

  const centre = vaultStore.centre();
  const branches = vaultStore.branches();
  const people = vaultStore.people();
  // Your own items — memories, events and things to remember
  // attached directly to the centre node, with no person attached.
  // Grouped and ordered like a person quick view: things to
  // remember first, then upcoming events date-sorted, then recent
  // memories newest first (see centreQuickView in the store).
  const centreView = centre ? vaultStore.centreQuickView() : undefined;
  // Items with notifications switched on, due today. This is the
  // in-app reminder surface — shown when the app is opened. System
  // notifications are not wired up yet (see the note in the section).
  // Today is the phone's LOCAL date: the old UTC date could be a
  // different day from the date on the phone, so an item due today
  // would never match and the section never appeared.
  const today = todayISO();
  const dueToday = centre ? vaultStore.dueItems(today) : [];
  // Memories from this day in past years, by happened date.
  const onThisDay = centre ? vaultStore.onThisDay(today) : [];
  const quickCaptures = vaultStore.quickCaptures();

  function togglePersonArea(areaId: string) {
    setPersonAreaIds((prev) =>
      prev.includes(areaId)
        ? prev.filter((id) => id !== areaId)
        : [...prev, areaId],
    );
  }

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

  function addArea() {
    setError("");
    try {
      vaultStore.addBranch(areaName);
      setAreaName("");
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add that area.");
    }
  }

  function addPerson() {
    setError("");
    try {
      vaultStore.addPerson(personName, personAreaIds);
      setPersonName("");
      setPersonAreaIds([]);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add that person.");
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

  function removeArea(areaId: string) {
    const label = vaultStore.deleteNode(areaId);
    setConfirmRemoveArea(null);
    onDeleted(label);
    refresh();
  }

  // Scrollable so nothing is unreachable when the content is taller
  // than the screen: the top/bottom safe-area insets are applied by
  // App, this just lets the content scroll within them.
  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
    >
      <Text style={styles.title}>MemoryVault</Text>
      <Text style={styles.version}>Version {APP_VERSION}</Text>

      {centre ? (
        <>
          <Text style={styles.subtitle}>
            {centre.title} is the centre node.
          </Text>
          <TouchableOpacity
            accessibilityLabel="Open the graph"
            accessibilityRole="button"
            onPress={onOpenGraph}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>Open graph</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="Search your vault"
            accessibilityRole="button"
            onPress={onOpenSearch}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>Search your vault</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="Add family to the family tree"
            accessibilityRole="button"
            onPress={() => onOpenFamily()}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>Add family</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="Open the family tree"
            accessibilityRole="button"
            onPress={() => onOpenTree()}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>Family tree</Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityLabel={
              areasOpen ? "Hide areas of life" : "Show areas of life"
            }
            accessibilityRole="button"
            onPress={() => setAreasOpen((o) => !o)}
            style={styles.sectionHeader}
          >
            <Text style={styles.section}>
              {areasOpen ? "▾" : "▸"} Areas of life ({branches.length})
            </Text>
          </TouchableOpacity>
          {areasOpen ? (
            <>
              {branches.length === 0 ? (
                <Text style={styles.body}>
                  No areas yet. Add one below — Work, Home, or something of
                  your own. Areas sit under you as the centre node, and people
                  can sit under one or more areas.
                </Text>
              ) : (
                branches.map((branch) => (
                  <View key={branch.id} style={styles.personRow}>
                    <Text style={styles.personName}>{branch.title}</Text>
                    <Text style={styles.personLine}>
                      {vaultStore.peopleInBranch(branch.id).length}{" "}
                      {vaultStore.peopleInBranch(branch.id).length === 1
                        ? "person"
                        : "people"}
                    </Text>
                    {confirmRemoveArea === branch.id ? (
                      <>
                        <Text style={styles.body}>
                          Removing this area does not remove the people
                          in it — they just lose this area.
                        </Text>
                        <TouchableOpacity
                          accessibilityLabel={`Remove the area ${branch.title}`}
                          accessibilityRole="button"
                          onPress={() => removeArea(branch.id)}
                          style={styles.removeButton}
                        >
                          <Text style={styles.removeText}>
                            Remove {branch.title}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          accessibilityLabel="Keep this area"
                          accessibilityRole="button"
                          onPress={() => setConfirmRemoveArea(null)}
                          style={styles.removeButton}
                        >
                          <Text style={styles.editText}>Keep it</Text>
                        </TouchableOpacity>
                      </>
                    ) : (
                      <TouchableOpacity
                        accessibilityLabel={`Remove the area ${branch.title}`}
                        accessibilityRole="button"
                        onPress={() => setConfirmRemoveArea(branch.id)}
                        style={styles.removeButton}
                      >
                        <Text style={styles.removeText}>Remove…</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ))
              )}
              <Text style={styles.label}>Suggestions — tap to fill in</Text>
              <View style={styles.chipRow}>
                {AREA_SUGGESTIONS.map((suggestion) => (
                  <TouchableOpacity
                    key={suggestion}
                    accessibilityLabel={`Use ${suggestion} as the area name`}
                    accessibilityRole="button"
                    onPress={() => setAreaName(suggestion)}
                    style={styles.chip}
                  >
                    <Text style={styles.chipText}>{suggestion}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TextInput
                accessibilityLabel="Name of an area of life to add"
                onChangeText={setAreaName}
                placeholder="Add an area — Work, Home, or your own"
                placeholderTextColor="#9AA7BD"
                style={styles.input}
                value={areaName}
              />
              <TouchableOpacity
                accessibilityLabel="Add this area to the vault"
                accessibilityRole="button"
                onPress={addArea}
                style={styles.captureButton}
              >
                <Text style={styles.captureText}>+ Add area</Text>
              </TouchableOpacity>
            </>
          ) : branches.length === 0 ? (
            <Text style={styles.body}>
              No areas yet — tap the heading above to add one.
            </Text>
          ) : (
            // Collapsed: one compact row of area chips, no long list
            // to scroll past. Tap the heading to expand and manage.
            <View style={styles.chipRow}>
              {branches.map((branch) => (
                <View key={branch.id} style={styles.chip}>
                  <Text style={styles.chipText}>
                    {branch.title} ·{" "}
                    {vaultStore.peopleInBranch(branch.id).length}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {dueToday.length > 0 ? (
            <>
              <Text style={styles.section}>Due today — reminders</Text>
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
                These are shown here when you open the app. System
                notifications are not wired up yet — nothing will pop up
                while the app is closed.
              </Text>
            </>
          ) : null}

          {centreView ? (
            <>
              <Text style={styles.section}>Just for me</Text>
              <Text style={styles.body}>
                Memories, events and things to remember attached directly
                to you as the centre node — no person attached.
              </Text>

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
            </>
          ) : null}

          <Text style={styles.section}>Quick capture</Text>
          <Text style={styles.body}>
            One line, saved fast — pick who it is for, what it is,
            and a date if it needs one, then tidy it up below when
            you have a moment (link people, add a date). Text only — there is no voice recording.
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
            {people.map((person) => {
              const on = quickPersonIds.includes(person.id);
              return (
                <TouchableOpacity
                  key={person.id}
                  accessibilityLabel={
                    on
                      ? `${person.title}, selected for quick capture`
                      : `Quick capture for ${person.title}`
                  }
                  accessibilityRole="button"
                  onPress={() => toggleQuickPerson(person.id)}
                  style={[styles.chip, on ? styles.chipOn : undefined]}
                >
                  <Text style={styles.chipText}>
                    {on ? "✓ " : ""}
                    {person.title}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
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

          <Text style={styles.section}>On this day</Text>
          {onThisDay.length === 0 ? (
            <Text style={styles.body}>
              Nothing from this day in past years yet. Only memories
              with a happened date can appear here — add a happened
              date to a memory and it will show on its anniversary.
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
        </>
      ) : (
        <>
          <Text style={styles.subtitle}>
            Your vault is empty. Set yourself up as the centre node first.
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
      )}

      {centre ? (
        <>
          <Text style={styles.section}>People — quick view</Text>
          {people.length === 0 ? (
            <Text style={styles.body}>
              No people in your vault yet. Add the first person below — then
              you can save memories, events and things to remember for them.
            </Text>
          ) : (
            people.map((person) => {
              const areas = vaultStore.branchesOfPerson(person.id);
              return (
                <TouchableOpacity
                  key={person.id}
                  accessibilityLabel={`Open quick view for ${person.title}`}
                  accessibilityRole="button"
                  onPress={() => onOpenPerson(person.id)}
                  style={styles.personRow}
                >
                  <Text style={styles.personName}>{person.title}</Text>
                  <Text style={styles.personLine}>
                    {areas.length > 0
                      ? `${areas.map((a) => a.title).join(", ")} · `
                      : ""}
                    {vaultStore.isOnTree(person.id) ? "On the family tree · " : ""}
                    {vaultStore.quickLine(person.id)}
                  </Text>
                </TouchableOpacity>
              );
            })
          )}

          <TextInput
            accessibilityLabel="Name of a person to add"
            onChangeText={setPersonName}
            placeholder="Add a person — their name"
            placeholderTextColor="#9AA7BD"
            style={styles.input}
            value={personName}
          />
          {branches.length > 0 ? (
            <>
              <Text style={styles.label}>
                Under which areas? (optional — tap more than one)
              </Text>
              <View style={styles.chipRow}>
                <TouchableOpacity
                  accessibilityLabel="Add this person with no area"
                  accessibilityRole="button"
                  onPress={() => setPersonAreaIds([])}
                  style={[
                    styles.chip,
                    personAreaIds.length === 0 ? styles.chipOn : undefined,
                  ]}
                >
                  <Text style={styles.chipText}>
                    {personAreaIds.length === 0 ? "✓ " : ""}No area
                  </Text>
                </TouchableOpacity>
                {branches.map((branch) => {
                  const selected = personAreaIds.includes(branch.id);
                  return (
                    <TouchableOpacity
                      key={branch.id}
                      accessibilityLabel={
                        selected
                          ? `${branch.title}, selected for this person`
                          : `Add this person under ${branch.title}`
                      }
                      accessibilityRole="button"
                      onPress={() => togglePersonArea(branch.id)}
                      style={[
                        styles.chip,
                        selected ? styles.chipOn : undefined,
                      ]}
                    >
                      <Text style={styles.chipText}>
                        {selected ? "✓ " : ""}
                        {branch.title}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          ) : null}
          <TouchableOpacity
            accessibilityLabel="Add this person to the vault"
            accessibilityRole="button"
            onPress={addPerson}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>+ Add person</Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityLabel="Add a memory, event or reminder"
            accessibilityRole="button"
            onPress={() => onCapture()}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>+ Add a memory</Text>
          </TouchableOpacity>

          <Text style={styles.section}>Backup &amp; export</Text>
          <Text style={styles.body}>
            Export your whole vault as a password-protected ZIP you can
            back up yourself. The ZIP cannot be opened without the
            password, and the password is not stored anywhere — lose it
            and the ZIP cannot be opened. Nothing is uploaded by the
            app; you choose where the file goes.
          </Text>
          <Text style={styles.body}>
            The app cannot import a ZIP back in yet — keep the app
            itself as your working copy for now.
          </Text>
          <TextInput
            accessibilityLabel="Password for the export"
            onChangeText={setExportPassword}
            placeholder="Password for the ZIP (at least 4 characters)"
            placeholderTextColor="#9AA7BD"
            secureTextEntry
            style={styles.input}
            value={exportPassword}
          />
          <TextInput
            accessibilityLabel="Repeat the password for the export"
            onChangeText={setExportConfirm}
            placeholder="Repeat the password"
            placeholderTextColor="#9AA7BD"
            secureTextEntry
            style={styles.input}
            value={exportConfirm}
          />
          <TouchableOpacity
            accessibilityLabel="Export a protected ZIP of your vault"
            accessibilityRole="button"
            onPress={doExport}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>
              {exporting ? "Exporting…" : "Export protected ZIP"}
            </Text>
          </TouchableOpacity>
          {exportStatus !== "" ? (
            <Text style={styles.body}>{exportStatus}</Text>
          ) : null}
          {exportError !== "" ? (
            <Text style={styles.error} accessibilityRole="alert">
              {exportError}
            </Text>
          ) : null}
          {exportHistory.length > 0 ? (
            <>
              <Text style={styles.label}>Export history</Text>
              {exportHistory.map((record) => (
                <View key={record.id} style={styles.personRow}>
                  <Text style={styles.personName}>{record.fileName}</Text>
                  <Text style={styles.personLine}>
                    {isoToUK(record.exportedAt.slice(0, 10))}{" "}
                    {record.exportedAt.slice(11, 16)} · {record.people}{" "}
                    {record.people === 1 ? "person" : "people"},{" "}
                    {record.memories}{" "}
                    {record.memories === 1 ? "memory" : "memories"},{" "}
                    {record.events}{" "}
                    {record.events === 1 ? "event" : "events"},{" "}
                    {record.reminders}{" "}
                    {record.reminders === 1 ? "reminder" : "reminders"},{" "}
                    {record.relationships}{" "}
                    {record.relationships === 1 ? "relationship" : "relationships"}
                  </Text>
                </View>
              ))}
            </>
          ) : (
            <Text style={styles.body}>No exports yet.</Text>
          )}

          <Text style={styles.section}>Vault lock</Text>
          <Text style={styles.body}>
            {gateOn
              ? "On — your fingerprint or face is asked for when the app opens."
              : "Off — the app opens without asking. Your vault stays on this phone only."}
          </Text>
          {gateNote !== "" ? (
            <Text style={styles.body}>{gateNote}</Text>
          ) : null}
          <TouchableOpacity
            accessibilityLabel={
              gateOn ? "Turn the vault lock off" : "Turn the vault lock on"
            }
            accessibilityRole="button"
            onPress={toggleGate}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>
              {gateOn ? "Turn vault lock off" : "Turn vault lock on"}
            </Text>
          </TouchableOpacity>
          {gateError !== "" ? (
            <Text style={styles.error} accessibilityRole="alert">
              {gateError}
            </Text>
          ) : null}
        </>
      ) : null}

      {corruptError !== "" ? (
        <>
          <Text style={styles.section}>Your saved vault could not be read</Text>
          <Text style={styles.body}>
            {corruptError} Nothing was deleted, and nothing new is being
            saved over it. What you add now is only in memory until
            this is sorted.
          </Text>
          <TouchableOpacity
            accessibilityLabel="Try reading the saved vault again"
            accessibilityRole="button"
            onPress={onRetryLoad}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>Try again</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="Delete the saved vault and start fresh"
            accessibilityRole="button"
            onPress={onDiscardCorrupt}
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>
              Start fresh — delete the saved vault
            </Text>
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
  error: { color: "#FF9A9A", fontSize: 14, marginTop: 12 },
  editText: { color: "#9AA7BD", fontSize: 14 },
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
  removeText: { color: "#E8836B", fontSize: 14 },
  sectionHeader: { marginTop: 20, minHeight: 44, justifyContent: "center" },
  sectionHeaderRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 20,
  },
  root: { flex: 1 },
  content: { padding: 16, paddingBottom: 24 },
  section: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 20 },
  subtitle: { color: "#9AA7BD", fontSize: 14 },
  title: { color: "#FFFFFF", fontSize: 28, fontWeight: "700" },
  version: { color: "#66738C", fontSize: 12, marginTop: 2 },
});
