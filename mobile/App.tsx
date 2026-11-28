import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { CaptureScreen } from "./src/screens/CaptureScreen";
import { GraphScreen } from "./src/screens/GraphScreen";
import { HomeScreen } from "./src/screens/HomeScreen";
import { PersonScreen } from "./src/screens/PersonScreen";
import type { CaptureKind, Screen } from "./src/lib/types";

/**
 * MemoryVault — four screens, no navigation library yet.
 * Home is setup and the person list; Graph is the explorable canvas
 * (pinch zoom, pan, filters, reset); tapping a person opens their
 * quick view; "+" opens capture. The store is a singleton (see
 * src/lib/store.ts), so screens re-read it on every render; `tick`
 * forces a re-render after a write (adding a person, saving a capture).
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
 */
export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Shell />
    </SafeAreaProvider>
  );
}

function Shell() {
  const insets = useSafeAreaInsets();
  const [screen, setScreen] = useState<Screen>({ name: "home" });
  const [, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);

  const openCapture = (
    personId?: string,
    kind?: CaptureKind,
    forCentre?: boolean,
  ) => setScreen({ name: "capture", personId, kind, forCentre });

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {screen.name === "home" && (
        <HomeScreen
          onOpenPerson={(personId) => setScreen({ name: "person", personId })}
          onOpenGraph={() => setScreen({ name: "graph" })}
          onCapture={(kind, forCentre) =>
            openCapture(undefined, kind, forCentre)
          }
          refresh={refresh}
        />
      )}
      {screen.name === "graph" && (
        <GraphScreen
          onOpenPerson={(personId) => setScreen({ name: "person", personId })}
          onOpenHome={() => setScreen({ name: "home" })}
        />
      )}
      {screen.name === "person" && (
        <PersonScreen
          personId={screen.personId}
          onBack={() => setScreen({ name: "home" })}
          onCapture={(personId, kind) => openCapture(personId, kind)}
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
      <View
        style={[
          styles.tabBar,
          { paddingBottom: Math.max(insets.bottom, 12) },
        ]}
      >
        <TouchableOpacity
          accessibilityLabel="Home"
          accessibilityRole="button"
          onPress={() => setScreen({ name: "home" })}
          style={styles.tabButton}
        >
          <Text style={styles.tabText}>Home</Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityLabel="Graph"
          accessibilityRole="button"
          onPress={() => setScreen({ name: "graph" })}
          style={styles.tabButton}
        >
          <Text style={styles.tabText}>Graph</Text>
        </TouchableOpacity>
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
  root: { backgroundColor: "#0B1020", flex: 1 },
  tabBar: { flexDirection: "row", padding: 12 },
  tabButton: {
    alignItems: "center",
    backgroundColor: "#10182A",
    borderRadius: 12,
    flex: 1,
    marginHorizontal: 4,
    minHeight: 44,
    justifyContent: "center",
  },
  tabText: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
});
