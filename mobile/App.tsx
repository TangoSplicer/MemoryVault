import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { CaptureScreen } from "./src/screens/CaptureScreen";
import { HomeScreen } from "./src/screens/HomeScreen";
import { PersonScreen } from "./src/screens/PersonScreen";
import type { CaptureKind, Screen } from "./src/lib/types";

/**
 * MemoryVault — three screens, no navigation library yet.
 * Home is the centre-node graph placeholder; tapping a person opens their
 * quick view; "+" opens capture. The store is a singleton (see
 * src/lib/store.ts), so screens re-read it on every render; `tick`
 * forces a re-render after a write (adding a person, saving a capture).
 * Real graph rendering, pinch zoom, focus mode and label modes land next.
 */
export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: "home" });
  const [, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);

  const openCapture = (personId?: string, kind?: CaptureKind) =>
    setScreen({ name: "capture", personId, kind });

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      {screen.name === "home" && (
        <HomeScreen
          onOpenPerson={(personId) => setScreen({ name: "person", personId })}
          onCapture={() => openCapture()}
          refresh={refresh}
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
          onDone={() => {
            refresh();
            setScreen({ name: "home" });
          }}
        />
      )}
      <View style={styles.tabBar}>
        <TouchableOpacity
          accessibilityLabel="Home"
          accessibilityRole="button"
          onPress={() => setScreen({ name: "home" })}
          style={styles.tabButton}
        >
          <Text style={styles.tabText}>Home</Text>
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
    </SafeAreaView>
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
