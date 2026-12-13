import { useState } from "react";
import { Linking } from "react-native";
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
import {
  activeVault,
  vaultExportsKey,
  type VaultRegistry,
} from "../lib/vaults";
import {
  notificationPermissionMessage,
  type NotificationPermissionState,
} from "../lib/notifications";
import { formatBytes, photoUsage } from "../lib/photos";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import type { ExportRecord } from "../lib/types";

/**
 * Settings — the vault's own controls, in one place instead of at
 * the bottom of Home: which vault is open (0.8.0 multi-vault —
 * switch, create, rename, delete), notifications, backup and
 * export, the export history, the vault lock, the version in large
 * readable text, and what to do when the saved vault could not be
 * read. Export, history and the lock are all per vault: they apply
 * to the vault named at the top of this screen.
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
  /** Multi-vault registry (0.8.0), or null before it has loaded. */
  registry: VaultRegistry | null;
  onSwitchVault: (vaultId: string) => Promise<void>;
  onCreateVault: (name: string) => Promise<void>;
  onRenameVault: (vaultId: string, name: string) => Promise<void>;
  onDeleteVault: (vaultId: string) => Promise<void>;
  notificationState: NotificationPermissionState;
  plannedNotificationCount: number;
  onEnableNotifications: () => Promise<void>;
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
  registry,
  onSwitchVault,
  onCreateVault,
  onRenameVault,
  onDeleteVault,
  notificationState,
  plannedNotificationCount,
  onEnableNotifications,
}: Props) {
  // Protected export: the password is typed here, used once to lock
  // the ZIP, and never stored anywhere.
  const [exportPassword, setExportPassword] = useState("");
  const [exportConfirm, setExportConfirm] = useState("");
  const [exportStatus, setExportStatus] = useState("");
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [gateError, setGateError] = useState("");
  // Multi-vault controls.
  const [newVaultName, setNewVaultName] = useState("");
  const [vaultError, setVaultError] = useState("");
  const [vaultStatus, setVaultStatus] = useState("");
  const [confirmDeleteVault, setConfirmDeleteVault] = useState<string | null>(null);
  const [renamingVault, setRenamingVault] = useState<string | null>(null);
  const [renameVaultName, setRenameVaultName] = useState("");
  const openVault = registry ? activeVault(registry) : null;
  const photos = photoUsage(vaultStore.allNodes());

  async function doExport() {
    setExportError("");
    setExportStatus("");
    try {
      if (corruptError !== "") {
        throw new Error(
          "This vault's saved data could not be read, so there is nothing safe to export yet — sort that out below first. Exporting now would only export the empty in-memory copy.",
        );
      }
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
      const fileName = exportFileName(new Date(), openVault?.name);
      const file = new File(Paths.document, fileName);
      await file.write(zipBytes);
      // The share sheet is the user's choice of where the file goes
      // — Files, Drive, email, wherever. Nothing is uploaded by
      // the app itself.
      await Sharing.shareAsync(file.uri, {
        dialogTitle: "Save your MemoryVault backup",
      });
      const record = makeExportRecord(snapshot, fileName, openVault?.name);
      const next = [record, ...exportHistory];
      await saveExportHistory(
        appStorage,
        next,
        openVault ? vaultExportsKey(openVault.id) : undefined,
      );
      onExportHistory(next);
      setExportPassword("");
      setExportConfirm("");
      setExportStatus(
        `Export file ${fileName} created and the share sheet opened. The password is not stored anywhere — keep it safe, or the ZIP cannot be opened.`,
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

  async function runVaultAction(action: () => Promise<void>, done: string) {
    setVaultError("");
    setVaultStatus("");
    try {
      await action();
      setConfirmDeleteVault(null);
      setRenamingVault(null);
      setVaultStatus(done);
    } catch (e) {
      setVaultError(e instanceof Error ? e.message : "That did not work.");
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

      <Text style={styles.section}>Vaults</Text>
      {registry && openVault ? (
        <>
          <Text style={styles.body}>
            Open now: {openVault.name}. Each vault is completely
            separate — its own centre node, people, memories, lock
            and export history. Nothing is shared between vaults,
            and a new vault starts empty.
          </Text>
          {registry.vaults.map((vault) => {
            const isOpen = vault.id === openVault.id;
            const confirming = confirmDeleteVault === vault.id;
            const renaming = renamingVault === vault.id;
            return (
              <View key={vault.id} style={styles.personRow}>
                <Text style={styles.personName}>
                  {vault.name}
                  {isOpen ? " — open" : ""}
                </Text>
                <View style={styles.chipRow}>
                  {!isOpen ? (
                    <TouchableOpacity
                      accessibilityLabel={`Open the ${vault.name} vault`}
                      accessibilityRole="button"
                      onPress={() =>
                        runVaultAction(
                          () => onSwitchVault(vault.id),
                          `Now in ${vault.name}.`,
                        )
                      }
                      style={styles.smallButton}
                    >
                      <Text style={styles.smallButtonText}>Open</Text>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    accessibilityLabel={`Rename the ${vault.name} vault`}
                    accessibilityRole="button"
                    onPress={() => {
                      setRenamingVault(renaming ? null : vault.id);
                      setRenameVaultName(vault.name);
                    }}
                    style={styles.smallButton}
                  >
                    <Text style={styles.smallButtonText}>Rename</Text>
                  </TouchableOpacity>
                  {registry.vaults.length > 1 && !confirming ? (
                    <TouchableOpacity
                      accessibilityLabel={`Delete the ${vault.name} vault`}
                      accessibilityRole="button"
                      onPress={() => setConfirmDeleteVault(vault.id)}
                      style={styles.smallButton}
                    >
                      <Text style={styles.smallButtonText}>Delete…</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
                {renaming ? (
                  <>
                    <TextInput
                      accessibilityLabel={`New name for the ${vault.name} vault`}
                      onChangeText={setRenameVaultName}
                      placeholder="Vault name"
                      placeholderTextColor="#9AA7BD"
                      style={styles.input}
                      value={renameVaultName}
                    />
                    <TouchableOpacity
                      accessibilityLabel="Save the vault name"
                      accessibilityRole="button"
                      onPress={() =>
                        runVaultAction(
                          () => onRenameVault(vault.id, renameVaultName),
                          "Vault renamed.",
                        )
                      }
                      style={styles.smallButton}
                    >
                      <Text style={styles.smallButtonText}>Save name</Text>
                    </TouchableOpacity>
                  </>
                ) : null}
                {confirming ? (
                  <>
                    <Text style={styles.body}>
                      Delete {vault.name} and everything in it —
                      people, memories, photos, its lock and its
                      export history? This cannot be undone. Other
                      vaults are not touched.
                    </Text>
                    <View style={styles.chipRow}>
                      <TouchableOpacity
                        accessibilityLabel={`Yes, delete the ${vault.name} vault`}
                        accessibilityRole="button"
                        onPress={() =>
                          runVaultAction(
                            () => onDeleteVault(vault.id),
                            `${vault.name} deleted.`,
                          )
                        }
                        style={styles.smallButton}
                      >
                        <Text style={styles.smallButtonText}>
                          Yes, delete this vault
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        accessibilityLabel="Keep this vault"
                        accessibilityRole="button"
                        onPress={() => setConfirmDeleteVault(null)}
                        style={styles.smallButton}
                      >
                        <Text style={styles.smallButtonText}>Keep it</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                ) : null}
              </View>
            );
          })}
          {corruptError !== "" ? (
            <Text style={styles.body}>
              This vault&apos;s saved data could not be read (see
              below). Switching to another vault leaves it exactly
              as it is — nothing is saved over it.
            </Text>
          ) : null}
          {registry.vaults.length === 1 ? (
            <Text style={styles.body}>
              This is the only vault, so it cannot be deleted.
            </Text>
          ) : null}
          <TextInput
            accessibilityLabel="Name for a new vault"
            onChangeText={setNewVaultName}
            placeholder="Name for a new vault — e.g. Research"
            placeholderTextColor="#9AA7BD"
            style={styles.input}
            value={newVaultName}
          />
          <TouchableOpacity
            accessibilityLabel="Create a new empty vault and open it"
            accessibilityRole="button"
            onPress={() =>
              runVaultAction(async () => {
                await onCreateVault(newVaultName);
                setNewVaultName("");
              }, "New vault created and opened — it starts empty.")
            }
            style={styles.captureButton}
          >
            <Text style={styles.captureText}>Create new vault</Text>
          </TouchableOpacity>
          {vaultStatus !== "" ? (
            <Text style={styles.body}>{vaultStatus}</Text>
          ) : null}
          {vaultError !== "" ? (
            <Text style={styles.error} accessibilityRole="alert">
              {vaultError}
            </Text>
          ) : null}
        </>
      ) : (
        <Text style={styles.body}>Loading vaults…</Text>
      )}

      <Text style={styles.section}>Notifications</Text>
      <Text style={styles.body}>
        {notificationPermissionMessage(
          notificationState,
          plannedNotificationCount,
        )}
      </Text>
      <Text style={styles.body}>
        A notification fires at 9am on the date, for events and
        things to remember with Notify switched on, in every vault.
        Due today on the Today tab shows them in the app either way.
      </Text>
      {notificationState !== "granted" ? (
        <TouchableOpacity
          accessibilityLabel="Allow notifications for MemoryVault"
          accessibilityRole="button"
          onPress={onEnableNotifications}
          style={styles.captureButton}
        >
          <Text style={styles.captureText}>Allow notifications</Text>
        </TouchableOpacity>
      ) : null}
      {notificationState === "denied" ? (
        <TouchableOpacity
          accessibilityLabel="Open the phone settings"
          accessibilityRole="button"
          onPress={() => Linking.openSettings()}
          style={styles.captureButton}
        >
          <Text style={styles.captureText}>Open phone settings</Text>
        </TouchableOpacity>
      ) : null}

      <Text style={styles.section}>Backup &amp; export</Text>
      <Text style={styles.body}>
        Export this vault{openVault ? ` (${openVault.name})` : ""} as a
        password-protected ZIP you can
        back up yourself. The ZIP cannot be opened without the
        password, and the password is not stored anywhere — lose it
        and the ZIP cannot be opened. Nothing is uploaded by the
        app; you choose where the file goes.
      </Text>
      <Text style={styles.body}>
        The app cannot import a ZIP back in yet — keep the app
        itself as your working copy for now. Other vaults are not
        in this file.
      </Text>
      <Text style={styles.body}>
        {photos.count === 0
          ? "No photos in this vault yet."
          : `${photos.count} ${photos.count === 1 ? "photo" : "photos"} in this vault, about ${formatBytes(photos.bytes)} — photos are inside the ZIP, and stay on this phone otherwise.`}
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
        disabled={exporting}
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
                {new Date(record.exportedAt).toLocaleString("en-GB", {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}{" "}
                · {record.people}{" "}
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
          ? `On for this vault${openVault ? ` (${openVault.name})` : ""} — your fingerprint or face is asked for when the app opens on it, and when you switch to it.`
          : `Off for this vault${openVault ? ` (${openVault.name})` : ""} — it opens without asking. The lock is per vault; other vaults keep their own setting.`}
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
      <Text style={styles.body}>
        A scheduled notification still shows its title on the phone
        even when this vault is locked — switch Notify off for
        anything you do not want on the lock screen.
      </Text>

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
  chipRow: { flexDirection: "row", flexWrap: "wrap" },
  root: { flex: 1 },
  smallButton: {
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginRight: 8,
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  smallButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  section: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 20 },
  title: { color: "#FFFFFF", fontSize: 28, fontWeight: "700" },
  version: { color: "#FFFFFF", fontSize: 28, fontWeight: "700", marginTop: 8 },
});
