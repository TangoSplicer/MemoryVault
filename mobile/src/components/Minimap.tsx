import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { PlacedNode } from "../lib/graph";

/**
 * Minimap (0.5.0) — a small overview of the whole graph in a
 * corner of the canvas, shared with the Tree in 0.6.0. One dot per
 * placed node, scaled to fit a 120×90 box, and a rectangle showing
 * where the current view is. Tap it to jump: the tapped point
 * becomes the centre of the view, at the current zoom.
 *
 * It is deliberately non-interactive except for tap-to-jump: no
 * dragging the viewport rectangle, no zooming from here. It answers
 * "where am I in this graph" and nothing more.
 */
interface Props {
  placed: PlacedNode[];
  viewWidth: number;
  viewHeight: number;
  scale: number;
  translate: { x: number; y: number };
  onJump: (canvasX: number, canvasY: number) => void;
}

const MAP_W = 120;
const MAP_H = 90;

const DOT_COLOURS: Record<string, string> = {
  centre: "#FFFFFF",
  branch: "#3A6EA5",
  person: "#2E7D5B",
  memory: "#8A6D3B",
  event: "#7B5EA7",
  reminder: "#B3541E",
};

export function Minimap({
  placed,
  viewWidth,
  viewHeight,
  scale,
  translate,
  onJump,
}: Props) {
  if (placed.length === 0) return null;
  const margin = 60;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of placed) {
    minX = Math.min(minX, p.x - margin);
    maxX = Math.max(maxX, p.x + margin);
    minY = Math.min(minY, p.y - margin);
    maxY = Math.max(maxY, p.y + margin);
  }
  const boxW = Math.max(maxX - minX, 1);
  const boxH = Math.max(maxY - minY, 1);
  const s = Math.min(MAP_W / boxW, MAP_H / boxH);
  const toMap = (x: number, y: number) => ({
    x: (x - minX) * s,
    y: (y - minY) * s,
  });
  // Where the current view is, in canvas coordinates: the screen
  // centre maps to (-translate.x / scale, -translate.y / scale),
  // and the viewport is viewWidth / scale wide in canvas units.
  const viewCX = -translate.x / scale;
  const viewCY = -translate.y / scale;
  const viewW = viewWidth / scale;
  const viewH = viewHeight / scale;
  const rectTopLeft = toMap(viewCX - viewW / 2, viewCY - viewH / 2);
  const rectW = Math.min(viewW * s, MAP_W);
  const rectH = Math.min(viewH * s, MAP_H);

  return (
    <TouchableOpacity
      accessibilityLabel="Minimap — tap to jump to that part of the graph"
      accessibilityRole="button"
      activeOpacity={0.8}
      onPress={(evt) => {
        const { locationX, locationY } = evt.nativeEvent;
        // The tap is relative to the whole button; the inner map
        // starts after the button's 6-unit padding.
        const canvasX = minX + (locationX - 6) / s;
        const canvasY = minY + (locationY - 6) / s;
        onJump(canvasX, canvasY);
      }}
      style={styles.map}
    >
      <View
        style={[
          styles.inner,
          { width: boxW * s, height: boxH * s },
        ]}
      >
        {placed.map((p) => {
          const pos = toMap(p.x, p.y);
          return (
            <View
              key={p.node.id}
              style={[
                styles.dot,
                {
                  backgroundColor:
                    DOT_COLOURS[p.node.kind] ?? "#9AA7BD",
                  left: pos.x - 3,
                  top: pos.y - 3,
                },
              ]}
            />
          );
        })}
        <View
          style={[
            styles.viewport,
            {
              left: Math.max(0, Math.min(rectTopLeft.x, MAP_W - rectW)),
              top: Math.max(0, Math.min(rectTopLeft.y, MAP_H - rectH)),
              width: Math.max(rectW, 8),
              height: Math.max(rectH, 8),
            },
          ]}
        />
      </View>
      <Text style={styles.label}>Map</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  dot: {
    borderRadius: 3,
    height: 6,
    position: "absolute",
    width: 6,
  },
  inner: { alignSelf: "center" },
  label: { color: "#9AA7BD", fontSize: 10, marginTop: 2, textAlign: "center" },
  map: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    bottom: 12,
    left: 12,
    padding: 6,
    position: "absolute",
  },
  viewport: {
    borderColor: "#FFFFFF",
    borderRadius: 4,
    borderWidth: 1.5,
    position: "absolute",
  },
});
