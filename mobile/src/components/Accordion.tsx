import { useState, type ReactNode } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";

/**
 * Accordion — one collapsible section.
 *
 * Open by default only when it has something to show
 * (`hasSomething`); tapping the heading opens or closes it, and
 * that choice sticks until the screen is left. Used by Today,
 * People and the person quick view, so no screen grows a second
 * junk drawer of always-open sections.
 */
export function Accordion({
  title,
  hasSomething,
  children,
}: {
  title: string;
  hasSomething: boolean;
  children: ReactNode;
}) {
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? hasSomething;
  return (
    <View>
      <TouchableOpacity
        accessibilityLabel={open ? `Hide ${title}` : `Show ${title}`}
        accessibilityRole="button"
        onPress={() => setUserOpen(!open)}
        style={styles.sectionHeader}
      >
        <Text style={styles.section}>
          {open ? "▾" : "▸"} {title}
        </Text>
      </TouchableOpacity>
      {open ? children : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  sectionHeader: { marginTop: 20, minHeight: 44, justifyContent: "center" },
});
