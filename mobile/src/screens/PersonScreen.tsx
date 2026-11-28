import { StyleSheet, Text, TouchableOpacity, View } from "react-native";

/**
 * Person quick-view — placeholder.
 *
 * This is the first real build target. It will show, for one person:
 * things to remember, upcoming events (with dates), and recent memories
 * together — driven by `Graph::person_quick_view` in rust-core.
 * Until then it shows the shape of the screen, with no invented data.
 */
interface Props {
  personId: string;
  onBack: () => void;
}

export function PersonScreen({ personId, onBack }: Props) {
  return (
    <View style={styles.root}>
      <TouchableOpacity
        accessibilityLabel="Back to home"
        accessibilityRole="button"
        onPress={onBack}
        style={styles.backButton}
      >
        <Text style={styles.backText}>‹ Back</Text>
      </TouchableOpacity>

      <Text style={styles.title}>What should I remember for {personId}?</Text>
      <Text style={styles.body}>
        Quick view lands first: reminders, next events, and recent memories
        for this person, in one screen.
      </Text>

      <Text style={styles.section}>Things to remember</Text>
      <Text style={styles.body}>Nothing saved yet.</Text>

      <Text style={styles.section}>Upcoming events</Text>
      <Text style={styles.body}>Nothing saved yet.</Text>

      <Text style={styles.section}>Recent memories together</Text>
      <Text style={styles.body}>Nothing saved yet.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backButton: { minHeight: 44, justifyContent: "center" },
  backText: { color: "#9AA7BD", fontSize: 16 },
  body: { color: "#9AA7BD", fontSize: 14, marginTop: 4 },
  root: { flex: 1, padding: 16 },
  section: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 20 },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
});
