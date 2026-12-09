import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { CaptureScreen } from "./src/screens/CaptureScreen";
import { EditScreen } from "./src/screens/EditScreen";
import { FamilyBuilderScreen } from "./src/screens/FamilyBuilderScreen";
import { GraphScreen } from "./src/screens/GraphScreen";
import { PeopleScreen } from "./src/screens/PeopleScreen";
import { PersonScreen } from "./src/screens/PersonScreen";
import { SearchScreen } from "./src/screens/SearchScreen";
import { SettingsScreen } from "./src/screens/SettingsScreen";
import { TodayScreen } from "./src/screens/TodayScreen";
import { TreeScreen } from "./src/screens/TreeScreen";
import { vaultStore } from "./src/lib/store";
import { appStorage } from "./src/lib/async-storage";
import { EMPTY_FILTERS, type GraphFilters } from "./src/lib/graph";
import {
  loadExportHistory,
  loadSettings,
  saveSettings,
} from "./src/lib/persistence";
import { authenticate, checkBiometrics } from "./src/lib/biometrics";
import { gateDecision, gateUnavailableMessage } from "./src/lib/gate";
import type {
  CaptureKind,
  ExportRecord,
  Screen,
  VaultSettings,
} from "./src/lib/types";

/**
 * MemoryVault — ten screens, no navigation library yet.
 * Today is the dashboard (Due today, quick capture, Just for me);
 * People is the people list and areas/groups management; Graph is
 * the explorable canvas (pinch zoom, pan, filters, reset); Tree is
 * the family-tree pedigree; Search finds things; Settings holds
 * backup and export, the vault lock and the version. Tapping a
 * person opens their quick view; "+" opens capture. The store is a
 * singleton (see src/lib/store.ts), so screens re-read it on every
 * render; `tick` forces a re-render after a write (adding a person,
 * saving a capture).
 *
 * The tab bar has seven buttons — Today, People, Graph, Tree,
 * Search, Settings and +. The active tab is highlighted (blue
 * background, bold text) so the user can tell at a glance which
 * tab they are on; sub-screens (a person's quick view, capture,
 * edit, the family builder) show no active tab. Tapping a group
 * in People, or an area or group hit in Search, opens the Graph
 * with that filter already on; tapping Graph in the tab bar clears
 * it.
 *
 * Safe area: Expo SDK 58 enables edge-to-edge on Android, so content
 * draws under the status bar and the system navigation bar unless the
 * insets are applied. React Native's built-in SafeAreaView does not
 * handle the Android navigation bar, so the app uses
 * react-native-safe-area-context instead: the top inset pads the
 * content, and the bottom inset pads the tab bar, so no button is ever
 * under the system navigation bar and no content is under the
 * notification bar. Every screen sits inside this layout, so they all
 * get the insets — no screen applies them itself.
 *
 * Launch: the saved vault is loaded from the phone before Today is
 * shown ("Loading your vault…"), so a restart never shows an empty
 * vault for a moment and then fills in. If the biometric gate is on
 * and the phone can do a check, a lock screen is shown until the
 * owner passes it; if the phone cannot do a check, the vault opens
 * with a plain note instead — the gate never locks the owner out
 * (see lib/gate.ts).
 */
export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Shell />
    </SafeAreaProvider>
  );
}

type Phase = "loading" | "locked" | "open";

function Shell() {
  const insets = useSafeAreaInsets();
  const [screen, setScreen] = useState<Screen>({ name: "home" });
  const [, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const [phase, setPhase] = useState<Phase>("loading");
  const [corruptError, setCorruptError] = useState("");
  const [gateNote, setGateNote] = useState("");
  const [lockError, setLockError] = useState("");
  const [settings, setSettings] = useState<VaultSettings>({
    biometricGate: false,
  });
  const [exportHistory, setExportHistory] = useState<ExportRecord[]>([]);
  // Filters the Graph opens with when reached from People or Search
  // (a group or an area, focused on it). Null means "no filters" —
  // what the Graph tab itself always opens with.
  const [graphFilters, setGraphFilters] = useState<GraphFilters | null>(null);
  // Undo banner after a delete: the label for what was removed, and
  // a 30-second window to put it back. The store holds the removed
  // pieces (one slot — a new delete replaces it), and Undo is only
  // offered in this session, never after a restart.
  const [undoNotice, setUndoNotice] = useState<string | null>(null);

  useEffect(() => {
    // Every mutation schedules a durable save in the store; this
    // re-render picks up the new state (and any save error).
    vaultStore.onChange = () => setTick((t) => t + 1);
    let cancelled = false;
    (async () => {
      const load = await vaultStore.attachStorage(appStorage);
      const loadedSettings = await loadSettings(appStorage);
      const history = await loadExportHistory(appStorage);
      if (cancelled) return;
      setSettings(loadedSettings);
      setExportHistory(history);
      if (load.status === "corrupt") {
        // The saved vault could not be read. It has NOT been
        // deleted and saving is blocked until the user chooses
        // "Start fresh" in Settings — the vault opens empty in memory.
        setCorruptError(load.error ?? "Your saved vault could not be read.");
      }
      if (!loadedSettings.biometricGate) {
        setPhase("open");
        return;
      }
      const capability = await checkBiometrics();
      if (cancelled) return;
      const decision = gateDecision(true, capability);
      if (decision === "enforce") {
        setPhase("locked");
      } else {
        setGateNote(gateUnavailableMessage(decision));
        setPhase("open");
      }
    })().catch(() => {
      // Loading must never crash the launch. If storage itself
      // failed, the vault opens empty in memory and the note on
      // Today says saving is not working.
      if (!cancelled) setPhase("open");
    });
    return () => {
      cancelled = true;
      vaultStore.onChange = null;
    };
  }, []);

  async function unlock() {
    setLockError("");
    const ok = await authenticate("Unlock MemoryVault");
    if (ok) {
      setPhase("open");
    } else {
      setLockError("That did not unlock. Try again.");
    }
  }

  async function changeGate(next: boolean) {
    const updated = { biometricGate: next };
    await saveSettings(appStorage, updated);
    setSettings(updated);
  }

  async function discardCorrupt() {
    await vaultStore.discardCorruptSavedVault();
    setCorruptError("");
    refresh();
  }

  /** A delete just happened: show the Undo banner for 30 seconds. */
  function showUndo(label: string) {
    setUndoNotice(label);
    setScreen({ name: "home" });
    refresh();
  }

  function doUndo() {
    vaultStore.undoLast();
    setUndoNotice(null);
    refresh();
  }

  // The Undo banner is a short window, not forever.
  useEffect(() => {
    if (undoNotice === null) return;
    const timer = setTimeout(() => setUndoNotice(null), 30000);
    return () => clearTimeout(timer);
  }, [undoNotice]);

  async function retryLoad() {
    const load = await vaultStore.loadFromStorage();
    if (load.status === "corrupt") {
      setCorruptError(load.error ?? "Your saved vault could not be read.");
    } else {
      setCorruptError("");
    }
    refresh();
  }

  const openCapture = (
    personId?: string,
    kind?: CaptureKind,
    forCentre?: boolean,
  ) => setScreen({ name: "capture", personId, kind, forCentre });

  const openGraph = (filters: GraphFilters | null) => {
    setGraphFilters(filters);
    setScreen({ name: "graph" });
  };

  if (phase === "loading") {
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.centred}>
          <Text style={styles.title}>MemoryVault</Text>
          <Text style={styles.body}>Loading your vault…</Text>
        </View>
      </View>
    );
  }

  if (phase === "locked") {
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.centred}>
          <Text style={styles.title}>MemoryVault is locked</Text>
          <Text style={styles.body}>
            Unlock with your fingerprint or face to open your vault.
          </Text>
          <TouchableOpacity
            accessibilityLabel="Unlock MemoryVault"
            accessibilityRole="button"
            onPress={unlock}
            style={styles.button}
          >
            <Text style={styles.buttonText}>Unlock</Text>
          </TouchableOpacity>
          {lockError !== "" ? (
            <Text style={styles.error} accessibilityRole="alert">
              {lockError}
            </Text>
          ) : null}
          <Text style={styles.body}>
            If your fingerprint or face does not work, use your device
            PIN or pattern when asked.
          </Text>
        </View>
      </View>
    );
  }

  // Which tab, if any, is active — sub-screens show no active tab.
  const activeTab =
    screen.name === "home"
      ? "today"
      : screen.name === "people"
        ? "people"
        : screen.name === "graph"
          ? "graph"
          : screen.name === "tree"
            ? "tree"
            : screen.name === "search"
              ? "search"
              : screen.name === "settings"
                ? "settings"
                : null;

  const tab = (
    label: string,
    tabId: string,
    onPress: () => void,
    accessibilityLabel: string,
  ) => {
    const active = activeTab === tabId;
    return (
      <TouchableOpacity
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        onPress={onPress}
        style={[styles.tabButton, active ? styles.tabButtonActive : undefined]}
      >
        <Text style={[styles.tabText, active ? styles.tabTextActive : undefined]}>
          {label}
        </Text>
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {screen.name === "home" && (
        <TodayScreen
          onCapture={(kind, forCentre) =>
            openCapture(undefined, kind, forCentre)
          }
          onEdit={(nodeId, ownerId) =>
            setScreen({ name: "edit", nodeId, ownerId })
          }
          onOpenSettings={() => setScreen({ name: "settings" })}
          refresh={refresh}
          corruptError={corruptError}
        />
      )}
      {screen.name === "people" && (
        <PeopleScreen
          onOpenPerson={(personId) => setScreen({ name: "person", personId })}
          onOpenGraph={(groupId) =>
            openGraph({ ...EMPTY_FILTERS, groups: [groupId] })
          }
          onDeleted={showUndo}
          refresh={refresh}
        />
      )}
      {screen.name === "settings" && (
        <SettingsScreen
          corruptError={corruptError}
          onRetryLoad={retryLoad}
          onDiscardCorrupt={discardCorrupt}
          gateNote={gateNote}
          gateOn={settings.biometricGate}
          onGateChange={changeGate}
          exportHistory={exportHistory}
          onExportHistory={setExportHistory}
        />
      )}
      {screen.name === "graph" && (
        <GraphScreen
          initialFilters={graphFilters ?? undefined}
          onOpenPerson={(personId) => setScreen({ name: "person", personId })}
          onOpenHome={() => setScreen({ name: "home" })}
        />
      )}
      {screen.name === "family" && (
        <FamilyBuilderScreen
          focalId={screen.focalId}
          onDone={() => setScreen({ name: "home" })}
          onOpenPerson={(personId) => setScreen({ name: "person", personId })}
        />
      )}
      {screen.name === "tree" && (
        <TreeScreen
          focalId={screen.focalId}
          onOpenPerson={(personId) => setScreen({ name: "person", personId })}
          onOpenHome={() => setScreen({ name: "home" })}
          onOpenBuilder={(focalId) => setScreen({ name: "family", focalId })}
        />
      )}
      {screen.name === "search" && (
        <SearchScreen
          initialQuery={screen.query}
          onOpenPerson={(personId) => setScreen({ name: "person", personId })}
          onOpenHome={() => setScreen({ name: "home" })}
          onOpenGraph={(filters) => openGraph(filters)}
        />
      )}
      {screen.name === "person" && (
        <PersonScreen
          personId={screen.personId}
          onBack={() => setScreen({ name: "home" })}
          onCapture={(personId, kind) => openCapture(personId, kind)}
          onEdit={(nodeId, ownerId) =>
            setScreen({ name: "edit", nodeId, ownerId })
          }
          onDeleted={showUndo}
        />
      )}
      {screen.name === "edit" && (
        <EditScreen
          nodeId={screen.nodeId}
          ownerId={screen.ownerId}
          onDone={() => {
            refresh();
            setScreen({ name: "home" });
          }}
          onDeleted={showUndo}
        />
      )}
      {screen.name === "capture" && (
        <CaptureScreen
          personId={screen.personId}
          kind={screen.kind}
          forCentre={screen.forCentre}
          onDone={() => {
            refresh();
            setScreen({ name: "home" });
          }}
        />
      )}
      {undoNotice !== null ? (
        <View style={styles.undoBanner}>
          <Text style={styles.undoText}>{undoNotice}.</Text>
          <TouchableOpacity
            accessibilityLabel="Undo the delete"
            accessibilityRole="button"
            onPress={doUndo}
            style={styles.undoButton}
          >
            <Text style={styles.buttonText}>Undo</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      <View
        style={[
          styles.tabBar,
          { paddingBottom: Math.max(insets.bottom, 12) },
        ]}
      >
        {tab("Today", "today", () => setScreen({ name: "home" }), "Today")}
        {tab("People", "people", () => setScreen({ name: "people" }), "People")}
        {tab("Graph", "graph", () => openGraph(null), "Graph")}
        {tab("Tree", "tree", () => setScreen({ name: "tree" }), "Family tree")}
        {tab("Search", "search", () => setScreen({ name: "search" }), "Search your vault")}
        {tab("Settings", "settings", () => setScreen({ name: "settings" }), "Settings")}
        <TouchableOpacity
          accessibilityLabel="Add a memory, event or reminder"
          accessibilityRole="button"
          onPress={() => openCapture()}
          style={[styles.tabButton, styles.addButton]}
        >
          <Text style={styles.tabText}>+</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  addButton: { backgroundColor: "#2A4A7F" },
  body: { color: "#9AA7BD", fontSize: 14, marginTop: 8 },
  button: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginTop: 16,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  buttonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
  centred: { flex: 1, justifyContent: "center", padding: 24 },
  error: { color: "#FF9A9A", fontSize: 14, marginTop: 12 },
  root: { backgroundColor: "#0B1020", flex: 1 },
  tabBar: { flexDirection: "row", padding: 12 },
  tabButton: {
    alignItems: "center",
    backgroundColor: "#10182A",
    borderRadius: 12,
    flex: 1,
    marginHorizontal: 2,
    minHeight: 44,
    justifyContent: "center",
  },
  tabButtonActive: { backgroundColor: "#2A4A7F" },
  tabText: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
  tabTextActive: { fontWeight: "800" },
  title: { color: "#FFFFFF", fontSize: 28, fontWeight: "700" },
  undoBanner: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    marginHorizontal: 12,
    marginTop: 8,
    padding: 12,
  },
  undoButton: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  undoText: { color: "#FFFFFF", fontSize: 14, flex: 1, marginRight: 8 },
});
