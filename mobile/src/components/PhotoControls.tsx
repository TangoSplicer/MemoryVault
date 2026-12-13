import { useState } from "react";
import {
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { vaultStore } from "../lib/store";
import { pickPhoto, PHOTO_DENIED_MESSAGE } from "../lib/photo-picker";

/**
 * Add / change / remove the photo on a person or a memory (0.8.0).
 * One shared control so every screen behaves the same: pick from the
 * photo library, the photo is shrunk and stored in the vault on
 * this phone only, permission denied is said plainly. Removing a
 * photo removes only the photo — never the person or memory.
 */
export function PhotoControls({
  nodeId,
  kind,
  photo,
  label,
  onChanged,
}: {
  nodeId: string;
  kind: "person" | "memory";
  photo?: string;
  /** Whose/what photo this is, for accessibility labels. */
  label: string;
  onChanged: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [, setVersion] = useState(0);

  async function choose() {
    setError("");
    setBusy(true);
    try {
      const result = await pickPhoto(kind);
      if (result.status === "denied") {
        setError(PHOTO_DENIED_MESSAGE);
        return;
      }
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      if (result.status === "cancelled") return;
      vaultStore.setPhoto(nodeId, result.dataUri);
      await vaultStore.saveNow();
      setVersion((v) => v + 1);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That photo could not be added.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setError("");
    setBusy(true);
    try {
      vaultStore.setPhoto(nodeId, null);
      await vaultStore.saveNow();
      setVersion((v) => v + 1);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That photo could not be removed.");
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      {photo ? (
        <Image
          accessibilityLabel={`Photo for ${label}`}
          source={{ uri: photo }}
          style={kind === "person" ? styles.personPhoto : styles.memoryPhoto}
        />
      ) : null}
      <View style={styles.row}>
        <TouchableOpacity
          accessibilityLabel={
            photo ? `Change the photo for ${label}` : `Add a photo for ${label}`
          }
          accessibilityRole="button"
          onPress={choose}
          disabled={busy}
          style={styles.button}
        >
          <Text style={styles.buttonText}>
            {busy ? "Adding…" : photo ? "Change photo" : "Add photo"}
          </Text>
        </TouchableOpacity>
        {photo ? (
          <TouchableOpacity
            accessibilityLabel={`Remove the photo for ${label}`}
            accessibilityRole="button"
            onPress={remove}
            disabled={busy}
            style={styles.button}
          >
            <Text style={styles.buttonText}>Remove photo</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <Text style={styles.body}>
        Photos stay on this phone, inside this vault — nothing is
        uploaded. A photo is shrunk before it is stored.
      </Text>
      {error !== "" ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { color: "#9AA7BD", fontSize: 13, marginTop: 4 },
  button: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginRight: 8,
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  buttonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  error: { color: "#FF9A9A", fontSize: 14, marginTop: 8 },
  memoryPhoto: {
    borderRadius: 12,
    height: 180,
    marginTop: 8,
    width: "100%",
  },
  personPhoto: {
    borderRadius: 48,
    height: 96,
    marginTop: 8,
    width: 96,
  },
  row: { flexDirection: "row", flexWrap: "wrap" },
});
