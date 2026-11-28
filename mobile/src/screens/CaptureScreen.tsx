import { useState } from "react";
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";

/**
 * Capture — placeholder.
 *
 * Next step: save a memory / event / reminder linked to a person, through
 * the vault store. This screen currently collects the text and confirms
 * nothing is saved yet, so it can never show a false "saved" message.
 */
interface Props {
  onDone: () => void;
}

export function CaptureScreen({ onDone }: Props) {
  const [text, setText] = useState("");

  return (
    <View style={styles.root}>
      <Text style={styles.title}>Add a memory</Text>
      <Text style={styles.body}>
        Capture is a placeholder in this scaffold — saving lands with the
        person quick-view build.
      </Text>
      <TextInput
        accessibilityLabel="What do you want to remember?"
        onChangeText={setText}
        placeholder="What do you want to remember?"
        placeholderTextColor="#9AA7BD"
        style={styles.input}
        value={text}
      />
      <TouchableOpacity
        accessibilityLabel="Done"
        accessibilityRole="button"
        onPress={onDone}
        style={styles.button}
      >
        <Text style={styles.buttonText}>Done</Text>
      </TouchableOpacity>
    </View>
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
  input: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    color: "#FFFFFF",
    fontSize: 16,
    marginTop: 16,
    minHeight: 44,
    padding: 12,
  },
  root: { flex: 1, padding: 16 },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
});
