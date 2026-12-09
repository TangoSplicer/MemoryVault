import { useMemo, useRef, useState } from "react";
import {
  PanResponder,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { vaultStore } from "../lib/store";
import { isoToUK } from "../lib/dates";
import { PersonPicker } from "../components/PersonPicker";
import { SelectDropdown } from "../components/SelectDropdown";
import {
  AREA_SUGGESTIONS,
  EMPTY_FILTERS,
  NODE_SIZE,
  REL_LABEL_ZOOM,
  applyFilters,
  clampZoom,
  filtersActive,
  layoutGraph,
  relationshipEdgesFor,
  type GraphFilters,
} from "../lib/graph";
import type { NodeKind, VaultNode } from "../lib/types";

/**
 * Graph — a separate, fully explorable view of the vault.
 *
 * Pinch to zoom (0.3×–4.5×), drag with one finger to pan, Reset
 * returns the view to the central node. Filters live behind one
 * Filter button, collapsed by default to keep the screen tidy:
 * filter by area (secondary node), by person (tertiary), and by node
 * kind (memory / event / reminder / person / area). Tapping a person
 * node opens their quick view; tapping any other node selects it and
 * shows its full title and detail below the canvas.
 *
 * Layout is deterministic (see lib/graph.ts): centre in the middle,
 * areas ring it, people ring their area, items ring their person.
 * No demo data — an empty vault shows an empty state, not a sample.
 */

const CANVAS = 1800;
const CENTRE = CANVAS / 2;

const KIND_LABELS: Record<NodeKind, string> = {
  centre: "Centre node",
  branch: "Area",
  person: "Person",
  memory: "Memory",
  event: "Event",
  reminder: "Thing to remember",
};

const KIND_COLOURS: Record<NodeKind, string> = {
  centre: "#2A4A7F",
  branch: "#3A6EA5",
  person: "#2E7D5B",
  memory: "#8A6D3B",
  event: "#7B5EA7",
  reminder: "#B3541E",
};

const KIND_FILTERS: NodeKind[] = [
  "branch",
  "person",
  "memory",
  "event",
  "reminder",
];

interface Props {
  onOpenPerson: (personId: string) => void;
  onOpenHome: () => void;
  /** Filters to start with — e.g. one family group, when opened from the People tab. */
  initialFilters?: GraphFilters;
}

export function GraphScreen({ onOpenPerson, onOpenHome, initialFilters }: Props) {
  const { width } = useWindowDimensions();
  const [scale, setScale] = useState(1);
  const [translate, setTranslate] = useState({ x: 0, y: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<GraphFilters>(
    initialFilters ?? EMPTY_FILTERS,
  );
  const [labelsFull, setLabelsFull] = useState(false);

  // Gesture state, kept in a ref so the pan responder always sees
  // the values from when the gesture started.
  const gesture = useRef({
    mode: "none" as "none" | "pan" | "pinch",
    startScale: 1,
    startX: 0,
    startY: 0,
    startDist: 0,
    startMidX: 0,
    startMidY: 0,
  });
  const view = useRef({ scale, x: translate.x, y: translate.y });
  view.current = { scale, x: translate.x, y: translate.y };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        // Only take over once the finger actually moves, so taps on
        // nodes still reach them.
        onMoveShouldSetPanResponder: (_evt, gs) =>
          Math.abs(gs.dx) > 4 || Math.abs(gs.dy) > 4,
        onPanResponderGrant: (evt) => {
          const touches = touchList(evt);
          gesture.current = {
            mode: touches.length >= 2 ? "pinch" : "pan",
            startScale: view.current.scale,
            startX: view.current.x,
            startY: view.current.y,
            startDist:
              touches.length >= 2 ? distance(touches[0], touches[1]) : 0,
            startMidX:
              touches.length >= 2 ? (touches[0].pageX + touches[1].pageX) / 2 : 0,
            startMidY:
              touches.length >= 2 ? (touches[0].pageY + touches[1].pageY) / 2 : 0,
          };
        },
        onPanResponderMove: (evt, gs) => {
          const touches = touchList(evt);
          if (touches.length >= 2 && gesture.current.startDist > 0) {
            const dist = distance(touches[0], touches[1]);
            const nextScale = clampZoom(
              gesture.current.startScale * (dist / gesture.current.startDist),
            );
            const midX = (touches[0].pageX + touches[1].pageX) / 2;
            const midY = (touches[0].pageY + touches[1].pageY) / 2;
            setScale(nextScale);
            setTranslate({
              x: gesture.current.startX + (midX - gesture.current.startMidX),
              y: gesture.current.startY + (midY - gesture.current.startMidY),
            });
          } else if (touches.length === 1) {
            setTranslate({
              x: gesture.current.startX + gs.dx,
              y: gesture.current.startY + gs.dy,
            });
          }
        },
        onPanResponderRelease: () => {
          gesture.current.mode = "none";
        },
      }),
    [],
  );

  const centre = vaultStore.centre();
  const allNodes = vaultStore.allNodes();
  const allEdges = vaultStore.allEdges();
  const branches = vaultStore.topLevelBranches();
  const groups = vaultStore.familyGroups();
  const people = vaultStore.people();
  const filtered = applyFilters(allNodes, allEdges, filters);
  const placed = layoutGraph(
    filtered.nodes,
    filtered.edges,
    vaultStore.relationships(),
  );
  const placedById = new Map(placed.map((p) => [p.node.id, p]));
  // Relationship edges are drawn separately from the structural
  // edges: only when both ends are shown, so filtering one person
  // out takes their relationship lines with them. They never affect
  // layout or filter ancestors.
  const relEdges = relationshipEdgesFor(
    filtered.nodes,
    vaultStore.relationships(),
  );
  // Relationship labels, rendered after the nodes (see below) so a
  // node disc can never hide one: a label whose midpoint lands on a
  // node used to come out truncated, e.g. "Dr" for "Daughter".
  // Labels are hidden until zoomed to REL_LABEL_ZOOM (1.6×): at the
  // default zoom a dense web is a wall of pills piled on top of
  // each other. The selected node's detail below always shows its
  // relationship labels in full, at any zoom.
  const showRelLabels = scale >= REL_LABEL_ZOOM;
  const relLabels = showRelLabels
    ? relEdges.map((edge, i) => {
    const from = placedById.get(edge.from);
    const to = placedById.get(edge.to);
    if (!from || !to) return null;
    const midX = CENTRE + (from.x + to.x) / 2;
    const midY = CENTRE + (from.y + to.y) / 2;
    return (
      <View
        key={`rel-label-${edge.from}-${edge.to}-${i}`}
        style={[styles.relLabel, { left: midX - 44, top: midY - 11 }]}
      >
        <Text style={styles.relLabelText} numberOfLines={1}>
          {edge.label}
        </Text>
      </View>
    );
    })
    : [];
  const selected = selectedId ? vaultStore.node(selectedId) : undefined;
  const activeCount =
    filters.areas.length +
    filters.groups.length +
    filters.persons.length +
    filters.kinds.length +
    (filters.justForMe ? 1 : 0);

  function resetView() {
    setScale(1);
    setTranslate({ x: 0, y: 0 });
    setSelectedId(centre ? centre.id : null);
  }

  function zoomBy(delta: number) {
    setScale((s) => clampZoom(s + delta));
  }

  function focusSelected() {
    if (!selected) return;
    const p = placedById.get(selected.id);
    if (!p) return;
    // Centre the node on screen at 1.6×.
    const nextScale = 1.6;
    setScale(nextScale);
    setTranslate({ x: -p.x * nextScale, y: -p.y * nextScale });
  }

  function toggle<T>(list: T[], value: T): T[] {
    return list.includes(value)
      ? list.filter((v) => v !== value)
      : [...list, value];
  }

  function clearFilters() {
    setFilters(EMPTY_FILTERS);
  }

  function nodeDetail(node: VaultNode): string {
    if (node.kind === "centre") {
      const areaCount = branches.length;
      const groupCount = groups.length;
      const justForMe = vaultStore.centreItems().length;
      const rels = vaultStore.relationshipPhrases(node.id);
      const base = `${areaCount} ${areaCount === 1 ? "area" : "areas"} · ${people.length} ${people.length === 1 ? "person" : "people"} · ${justForMe} just for me${groupCount > 0 ? ` · ${groupCount} ${groupCount === 1 ? "family group" : "family groups"}` : ""}`;
      return rels.length > 0 ? `${base} · ${rels.join("; ")}` : base;
    }
    if (node.kind === "branch") {
      const count = vaultStore.peopleInBranch(node.id).length;
      const isGroup = vaultStore.isFamilyGroup(node);
      const owner = isGroup ? vaultStore.node(node.parentId ?? "") : undefined;
      return `${count} ${count === 1 ? "person" : "people"} in this ${isGroup ? "family group" : "area"}${owner ? ` · owned by ${owner.title}` : ""}`;
    }
    if (node.kind === "person") {
      const areas = vaultStore.branchesOfPerson(node.id);
      const areaText =
        areas.length > 0
          ? `In ${areas.map((a) => a.title).join(", ")} · `
          : "";
      const rels = vaultStore.relationshipPhrases(node.id);
      const base = `${areaText}${vaultStore.quickLine(node.id)}`;
      return rels.length > 0 ? `${base} · ${rels.join("; ")}` : base;
    }
    if (node.kind === "event") {
      const parts = [node.date !== "" ? isoToUK(node.date) : "No date yet"];
      if (node.happenedDate !== "") parts.push(`Happened ${isoToUK(node.happenedDate)}`);
      if (node.notify && node.date !== "") parts.push(`Notify on ${isoToUK(node.date)}`);
      if (node.recursYearly && node.date !== "") parts.push(`Every year on ${isoToUK(node.date)}`);
      return parts.join(" · ");
    }
    if (node.kind === "reminder") {
      const parts = [node.note];
      if (node.date !== "") parts.push(`Due ${isoToUK(node.date)}`);
      if (node.happenedDate !== "") parts.push(`Happened ${isoToUK(node.happenedDate)}`);
      if (node.notify && node.date !== "") parts.push(`Notify on ${isoToUK(node.date)}`);
      return parts.filter((p) => p !== "").join(" · ");
    }
    if (node.kind === "memory") {
      const parts = [node.note];
      if (node.pinned) parts.push("★ Pinned");
      if (node.tags.length > 0) parts.push(node.tags.join(", "));
      if (node.happenedDate !== "") parts.push(`Happened ${isoToUK(node.happenedDate)}`);
      // Who the memory is linked to — centre ("Just for me") and/or
      // people. A memory linked to someone after it was saved shows
      // them here, exactly as if they had been picked at creation.
      const owners = vaultStore.memoryOwners(node.id);
      const centreNode = vaultStore.centre();
      if (owners.length > 0) {
        parts.push(
          `With ${owners
            .map((o) =>
              centreNode && o.id === centreNode.id ? "Just for me" : o.title,
            )
            .join(", ")}`,
        );
      }
      return parts.filter((p) => p !== "").join(" · ");
    }
    return node.note;
  }

  if (!centre) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <Text style={styles.title}>Graph</Text>
        <Text style={styles.body}>
          Your vault is empty, so there is no graph to explore yet. Set
          yourself up as the centre node from Today first, then add areas
          and people — they will appear here.
        </Text>
        <TouchableOpacity
          accessibilityLabel="Go to home to set up the vault"
          accessibilityRole="button"
          onPress={onOpenHome}
          style={styles.button}
        >
          <Text style={styles.buttonText}>Go to Home</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.title}>Graph</Text>
        <Text style={styles.body}>
          {filtered.nodes.length} {filtered.nodes.length === 1 ? "node" : "nodes"}
          {filtersActive(filters) ? ` · ${activeCount} filter${activeCount === 1 ? "" : "s"} on` : ""}
        </Text>
        <Text style={styles.legend}>
          Amber line = relationship · Labels show from 1.6× zoom · Tap a person to open their quick view
        </Text>
      </View>

      {/* Filter — one button, collapsed by default, to keep it tidy. */}
      <View style={styles.filterBar}>
        <TouchableOpacity
          accessibilityLabel={
            filtersOpen ? "Hide filters" : "Show filters"
          }
          accessibilityRole="button"
          onPress={() => setFiltersOpen((o) => !o)}
          style={styles.filterButton}
        >
          <Text style={styles.filterButtonText}>
            {filtersOpen ? "▾ Filter" : "▸ Filter"}
            {activeCount > 0 ? ` (${activeCount})` : ""}
          </Text>
        </TouchableOpacity>
        {activeCount > 0 ? (
          <TouchableOpacity
            accessibilityLabel="Clear all filters"
            accessibilityRole="button"
            onPress={clearFilters}
            style={styles.clearButton}
          >
            <Text style={styles.clearText}>Clear</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {filtersOpen ? (
        <ScrollView
          style={styles.filterPanel}
          contentContainerStyle={styles.filterPanelContent}
        >
          <Text style={styles.filterHeading}>Area</Text>
          {branches.length === 0 ? (
            <Text style={styles.body}>
              No areas yet — add one from People, e.g. {AREA_SUGGESTIONS.slice(0, 2).join(" or ")}.
            </Text>
          ) : (
            <SelectDropdown
              placeholder="All areas"
              label="Filter by area"
              value=""
              onSelect={() => {}}
              searchable
              multi
              values={filters.areas}
              onToggle={(id) =>
                setFilters((f) => ({ ...f, areas: toggle(f.areas, id) }))
              }
              options={branches.map((b) => ({ value: b.id, label: b.title }))}
            />
          )}

          <Text style={styles.filterHeading}>Family group</Text>
          {groups.length === 0 ? (
            <Text style={styles.body}>
              No family groups yet — create one from a person&apos;s quick view, under Families.
            </Text>
          ) : (
            <SelectDropdown
              placeholder="All family groups"
              label="Filter by family group"
              value=""
              onSelect={() => {}}
              searchable
              multi
              values={filters.groups}
              onToggle={(id) =>
                setFilters((f) => ({ ...f, groups: toggle(f.groups, id) }))
              }
              options={groups.map((g) => ({ value: g.id, label: g.title }))}
            />
          )}

          <Text style={styles.filterHeading}>Person</Text>
          {people.length === 0 ? (
            <Text style={styles.body}>No people yet.</Text>
          ) : (
            <PersonPicker
              people={people}
              selectedIds={filters.persons}
              multi
              onToggle={(id) =>
                setFilters((f) => ({ ...f, persons: toggle(f.persons, id) }))
              }
              label="Filter by person"
              placeholder="All people"
            />
          )}

          <Text style={styles.filterHeading}>Kind</Text>
          <SelectDropdown
            placeholder="All kinds"
            label="Filter by kind"
            value=""
            onSelect={() => {}}
            multi
            values={filters.kinds}
            onToggle={(kind) =>
              setFilters((f) => ({
                ...f,
                kinds: toggle(f.kinds, kind as NodeKind),
              }))
            }
            options={KIND_FILTERS.map((kind) => ({
              value: kind,
              label: KIND_LABELS[kind],
            }))}
          />

          <Text style={styles.filterHeading}>Mine</Text>
          <View style={styles.chipRow}>
            <TouchableOpacity
              accessibilityLabel={
                filters.justForMe
                  ? "Just for me, filter on"
                  : "Filter to just for me, items on the centre node"
              }
              accessibilityRole="button"
              onPress={() =>
                setFilters((f) => ({ ...f, justForMe: !f.justForMe }))
              }
              style={[styles.chip, filters.justForMe ? styles.chipOn : undefined]}
            >
              <Text style={styles.chipText}>
                {filters.justForMe ? "✓ " : ""}
                Just for me
              </Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.filterHeading}>Labels</Text>
          <View style={styles.chipRow}>
            <TouchableOpacity
              accessibilityLabel="Show full node titles"
              accessibilityRole="button"
              onPress={() => setLabelsFull(true)}
              style={[styles.chip, labelsFull ? styles.chipOn : undefined]}
            >
              <Text style={styles.chipText}>Full titles</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityLabel="Show short node titles"
              accessibilityRole="button"
              onPress={() => setLabelsFull(false)}
              style={[styles.chip, !labelsFull ? styles.chipOn : undefined]}
            >
              <Text style={styles.chipText}>Short titles</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      ) : null}

      {/* Canvas: pinch to zoom, drag to pan. */}
      <View style={styles.canvasWrap} {...panResponder.panHandlers}>
        <View
          style={[
            styles.canvas,
            {
              transform: [
                { translateX: translate.x },
                { translateY: translate.y },
                { scale },
              ],
            },
          ]}
        >
          {filtered.edges.map((edge, i) => {
            const from = placedById.get(edge.from);
            const to = placedById.get(edge.to);
            if (!from || !to) return null;
            const x1 = CENTRE + from.x;
            const y1 = CENTRE + from.y;
            const x2 = CENTRE + to.x;
            const y2 = CENTRE + to.y;
            const length = Math.hypot(x2 - x1, y2 - y1);
            const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
            return (
              <View
                key={`${edge.from}-${edge.to}-${i}`}
                style={[
                  styles.edge,
                  {
                    left: (x1 + x2) / 2 - length / 2,
                    top: (y1 + y2) / 2 - 1,
                    width: length,
                    transform: [{ rotate: `${angle}deg` }],
                  },
                ]}
              />
            );
          })}
          {/* Relationship edges: thicker and amber, so they stand out
              from the structural edges. The lines are drawn here,
              under the nodes; the labels are drawn after the nodes
              (see relLabels below), so a node disc can never hide a
              label — a label whose midpoint lands on a node used to
              come out truncated, e.g. "Dr" for "Daughter". */}
          {relEdges.map((edge, i) => {
            const from = placedById.get(edge.from);
            const to = placedById.get(edge.to);
            if (!from || !to) return null;
            const x1 = CENTRE + from.x;
            const y1 = CENTRE + from.y;
            const x2 = CENTRE + to.x;
            const y2 = CENTRE + to.y;
            const length = Math.hypot(x2 - x1, y2 - y1);
            const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
            const midX = (x1 + x2) / 2;
            const midY = (y1 + y2) / 2;
            return (
              <View
                key={`rel-${edge.from}-${edge.to}-${i}`}
                style={[
                  styles.relEdge,
                  {
                    left: midX - length / 2,
                    top: midY - 1.5,
                    width: length,
                    transform: [{ rotate: `${angle}deg` }],
                  },
                ]}
              />
            );
          })}
          {placed.map(({ node, x, y }) => {
            const size = NODE_SIZE[node.kind];
            const isSelected = selectedId === node.id;
            const title = labelsFull
              ? node.title
              : node.title.length > 14
                ? `${node.title.slice(0, 14)}…`
                : node.title;
            return (
              <TouchableOpacity
                key={node.id}
                accessibilityLabel={`${KIND_LABELS[node.kind]}: ${node.title}`}
                accessibilityRole="button"
                onPress={() => setSelectedId(node.id)}
                style={[
                  styles.node,
                  {
                    backgroundColor: KIND_COLOURS[node.kind],
                    left: CENTRE + x - size / 2,
                    top: CENTRE + y - size / 2,
                    width: size,
                    height: size,
                    borderRadius: size / 2,
                    borderWidth: isSelected ? 3 : 0,
                  },
                ]}
              >
                <Text style={styles.nodeText} numberOfLines={labelsFull ? 3 : 2}>
                  {title}
                </Text>
                <Text style={styles.nodeKind}>{KIND_LABELS[node.kind]}</Text>
              </TouchableOpacity>
            );
          })}
          {/* Relationship labels on top of the nodes, so a node disc
              can never hide one. */}
          {relLabels}
        </View>

        {/* Zoom controls, overlaid on the canvas. */}
        <View style={styles.zoomControls}>
          <TouchableOpacity
            accessibilityLabel="Zoom in"
            accessibilityRole="button"
            onPress={() => zoomBy(0.25)}
            style={styles.zoomButton}
          >
            <Text style={styles.zoomText}>+</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="Zoom out"
            accessibilityRole="button"
            onPress={() => zoomBy(-0.25)}
            style={styles.zoomButton}
          >
            <Text style={styles.zoomText}>−</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="Reset view to the central node"
            accessibilityRole="button"
            onPress={resetView}
            style={styles.zoomButton}
          >
            <Text style={styles.zoomText}>Reset</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Selected node detail — full title, always. */}
      {selected ? (
        <View style={styles.detail}>
          <Text style={styles.detailTitle}>{selected.title}</Text>
          <Text style={styles.body}>
            {KIND_LABELS[selected.kind]} · {nodeDetail(selected)}
          </Text>
          <View style={styles.detailRow}>
            {selected.kind === "person" ? (
              <TouchableOpacity
                accessibilityLabel={`Open quick view for ${selected.title}`}
                accessibilityRole="button"
                onPress={() => onOpenPerson(selected.id)}
                style={styles.button}
              >
                <Text style={styles.buttonText}>Open quick view</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              accessibilityLabel="Focus on this node"
              accessibilityRole="button"
              onPress={focusSelected}
              style={styles.button}
            >
              <Text style={styles.buttonText}>Focus</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityLabel="Clear selection"
              accessibilityRole="button"
              onPress={() => setSelectedId(null)}
              style={styles.clearButton}
            >
              <Text style={styles.clearText}>Clear</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <Text style={[styles.body, styles.hint]}>
          Drag to pan, pinch to zoom. Tap a node to see it — tap a person
          to open their quick view. Relationship labels appear when you
          zoom in to 1.6× or more.
        </Text>
      )}
    </View>
  );
}

interface TouchPoint {
  pageX: number;
  pageY: number;
}

function touchList(evt: {
  nativeEvent: unknown;
}): TouchPoint[] {
  const native = evt.nativeEvent as {
    touches?: Array<{ pageX: number; pageY: number }>;
  };
  return (native.touches ?? []).map((t) => ({
    pageX: t.pageX,
    pageY: t.pageY,
  }));
}

function distance(a: TouchPoint, b: TouchPoint): number {
  return Math.hypot(b.pageX - a.pageX, b.pageY - a.pageY);
}

const styles = StyleSheet.create({
  body: { color: "#9AA7BD", fontSize: 14, marginTop: 4 },
  button: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginRight: 8,
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  buttonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  canvas: {
    height: CANVAS,
    left: "50%",
    marginLeft: -CANVAS / 2,
    marginTop: -CANVAS / 2,
    position: "absolute",
    top: "50%",
    width: CANVAS,
  },
  canvasWrap: {
    backgroundColor: "#0B1020",
    flex: 1,
    overflow: "hidden",
    position: "relative",
  },
  chip: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginRight: 8,
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  chipOn: { backgroundColor: "#2A4A7F" },
  chipRow: { flexDirection: "row", flexWrap: "wrap" },
  chipText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  clearButton: {
    alignItems: "center",
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  clearText: { color: "#9AA7BD", fontSize: 14 },
  content: { padding: 16, paddingBottom: 24 },
  detail: { padding: 16, paddingTop: 8 },
  detailRow: { flexDirection: "row", flexWrap: "wrap" },
  detailTitle: { color: "#FFFFFF", fontSize: 20, fontWeight: "700" },
  edge: { backgroundColor: "#2A4A7F", height: 2, position: "absolute" },
  relEdge: {
    backgroundColor: "#D9A441",
    height: 3,
    position: "absolute",
  },
  relLabel: {
    alignItems: "center",
    backgroundColor: "#D9A441",
    borderRadius: 8,
    minHeight: 22,
    justifyContent: "center",
    paddingHorizontal: 6,
    position: "absolute",
    width: 88,
  },
  relLabelText: { color: "#0B1020", fontSize: 11, fontWeight: "700" },
  filterBar: { flexDirection: "row", paddingHorizontal: 16, paddingTop: 8 },
  filterButton: {
    alignItems: "center",
    backgroundColor: "#10182A",
    borderRadius: 12,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  filterButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  filterHeading: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
    marginTop: 16,
  },
  filterPanel: { maxHeight: 260 },
  filterPanelContent: { paddingHorizontal: 16, paddingBottom: 16 },
  header: { paddingHorizontal: 16, paddingTop: 8 },
  hint: { padding: 16, paddingTop: 8 },
  legend: { color: "#9AA7BD", fontSize: 12, marginTop: 4 },
  node: {
    alignItems: "center",
    borderColor: "#FFFFFF",
    justifyContent: "center",
    padding: 6,
    position: "absolute",
  },
  nodeKind: { color: "#D5DEEC", fontSize: 10, marginTop: 2 },
  nodeText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
  },
  root: { flex: 1 },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "700" },
  zoomButton: {
    alignItems: "center",
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  zoomControls: { position: "absolute", right: 12, top: 12 },
  zoomText: { color: "#FFFFFF", fontSize: 16, fontWeight: "600" },
});
