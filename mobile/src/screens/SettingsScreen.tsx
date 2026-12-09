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
import { isoToUK } from "../lib/dates";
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
import type { ExportRecord } from "../lib/types";

/**
 * Settings — the vault's own controls, in one place instead of at
 * the bottom of Home: backup and export, the export history, the
 * vault lock, the version in large readable text, and what to do
 * when the saved vault could not be read.
 *
 * The version lives here only — not also on Today — so the build
 * on the phone can be told apart at a glance, without the small
 * grey line that used to read as "0.0.3".
 */
interface Props {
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

export function SettingsScreen({
  corruptError,
  onRetryLoad,
  onDiscardCorrupt,
  gateNote,
  gateOn,
  onGateChange,
  exportHistory,
  onExportHistory,
}: Props) {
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

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Settings</Text>
      <Text style={styles.version}>Version {APP_VERSION}</Text>
      <Text style={styles.body}>
        MemoryVault {APP_VERSION} — your vault stays on this phone
        only. Nothing is uploaded, and there is no account.
      </Text>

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
    </ScrollView>
  );
}

const styles = StyleSheet.create({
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
  label: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 20 },
  personLine: { color: "#9AA7BD", fontSize: 13 },
  personName: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  personRow: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 8,
    minHeight: 44,
    padding: 12,
  },
  root: { flex: 1 },
  section: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 20 },
  title: { color: "#FFFFFF", fontSize: 28, fontWeight: "700" },
  version: { color: "#FFFFFF", fontSize: 28, fontWeight: "700", marginTop: 8 },
});
