import { useEffect, useMemo, useRef, useState } from "react";
import {
  Image,
  PanResponder,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { vaultStore } from "../lib/store";
import {
  descendantIds,
  generationLabel,
  lifeDatesLabel,
  pedigreeGenerations,
} from "../lib/family";
import {
  TREE_CARD_H,
  TREE_CARD_W,
  TREE_DEFAULT_UP,
  centreViewOn,
  findInTree,
  fitTreeView,
  initialsFor,
  layoutTree,
  type TreeOrientation,
} from "../lib/tree-layout";
import { clampZoom } from "../lib/graph";
import { Minimap } from "../components/Minimap";
import { PersonPicker } from "../components/PersonPicker";
import { SelectDropdown } from "../components/SelectDropdown";
import {
  buildTreeHtmlExport,
  buildTreeSvgExport,
  type TreeExportInput,
} from "../lib/tree-export";
import { shareTreeExport } from "../lib/tree-export-service";

/**
 * Family tree — the Ancestry-style canvas (0.6.0).
 *
 * The old top-down list of generations is gone; the tree is a
 * pan/zoom canvas with the same interaction as the Graph (pinch
 * to zoom, drag to pan, + / − buttons, Reset, Fit, and the shared
 * minimap). Two orientations, switchable at the top:
 *
 * - Vertical (the default): the extended family — ancestors
 *   above, descendants below, everyone on the tree.
 * - Pedigree (horizontal): the focal person on the left, direct
 *   ancestors only, each earlier generation further right.
 *
 * Person cards show the name, birth/death years, family-group
 * badge and how the person relates to the focal person. The round
 * slot on the left of a card holds the person's photo when they
 * have one (0.8.0), and their initials when they do not. Tap a
 * card to open that person's quick view;
 * the ⌖ button on a card selects them instead, which offers
 * "View tree from here" (re-root), their quick view, and hiding
 * their descendants.
 *
 * Generations are worked out from the relationships alone (see
 * lib/family.ts) and placed by lib/tree-layout.ts. Only people on
 * the family tree are shown, plus the focal person. Upwards the
 * tree shows back to great-grandparents by default; a ▲ / ▶
 * grow-a-line arrow on a person whose parents are still hidden
 * grows that line one generation per tap, and "Show earlier
 * generations" in Options reveals them all. Downwards there is
 * no cap. Collapse by parent and by generation, the
 * ancestors/descendants filter and the spouses'-families toggle
 * all still work, in Options. "Find in tree" searches the tree
 * and jumps the view to that person, selected. Home re-roots the
 * tree on the centre node.
 *
 * Print / export (0.9.0): the Export button shares exactly the
 * cards currently shown — current focal person, orientation,
 * filters, collapses and generations — as an SVG image, or as one
 * printable HTML file to print or save as PDF from a browser. See
 * lib/tree-export.ts for the format and its limits.
 */

interface Props {
  focalId?: string;
  onOpenPerson: (personId: string) => void;
  onOpenHome: () => void;
  onOpenBuilder: (focalId?: string) => void;
}

type FilterMode = "all" | "ancestors" | "descendants";

const CANVAS = 4000;
const CENTRE = CANVAS / 2;

interface TouchPoint {
  pageX: number;
  pageY: number;
}

function touchList(evt: { nativeEvent: unknown }): TouchPoint[] {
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

export function TreeScreen({ focalId, onOpenPerson, onOpenHome, onOpenBuilder }: Props) {
  const centre = vaultStore.centre();
  const [focal, setFocal] = useState(focalId ?? (centre ? centre.id : ""));
  const [orientation, setOrientation] = useState<TreeOrientation>("vertical");
  const [upShown, setUpShown] = useState(TREE_DEFAULT_UP);
  const [grownLines, setGrownLines] = useState<Set<string>>(() => new Set());
  // Collapse by parent: person ids whose descendants are hidden.
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(
    () => new Set(),
  );
  // Collapse by generation: generation numbers whose whole row is hidden.
  const [collapsedGenerations, setCollapsedGenerations] = useState<Set<number>>(
    () => new Set(),
  );
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [filterPersonId, setFilterPersonId] = useState("");
  const [spousesFamilies, setSpousesFamilies] = useState(true);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportError, setExportError] = useState("");
  const [findQuery, setFindQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [translate, setTranslate] = useState({ x: 0, y: 0 });
  const [viewSize, setViewSize] = useState({ w: 0, h: 0 });
  // A person the view should jump to once the layout contains
  // them — set by Find, re-root and Home, whose layout change and
  // the jump land in different renders.
  const [pendingFocusId, setPendingFocusId] = useState<string | null>(null);
  const initialViewDone = useRef(false);

  // Gesture state, kept in a ref so the pan responder always sees
  // the values from when the gesture started (the Graph's pattern).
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
        // Only take over once the finger actually moves, so taps
        // on cards still reach them.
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

  const focalNode = focal !== "" ? vaultStore.node(focal) : undefined;
  const people = vaultStore.people();
  const relationships = vaultStore.relationships();
  const { generations, partners } = pedigreeGenerations(
    focal,
    vaultStore.allNodes(),
    relationships,
    {
      mode: filterMode,
      filterPersonId: filterPersonId !== "" ? filterPersonId : undefined,
      includeSpouseFamilies: spousesFamilies,
    },
  );
  const genNumbers = [...generations.keys()].sort((a, b) => a - b);
  const minGen = genNumbers.length > 0 ? genNumbers[0] : 0;
  const hasEarlier = minGen < -upShown;

  const layout = layoutTree({
    focalId: focal,
    generations,
    partners,
    relationships,
    orientation,
    upShown,
    grownLines,
    collapsedParents,
    collapsedGenerations,
  });
  const cardById = new Map(layout.cards.map((c) => [c.node.id, c]));
  const selected = selectedId ? vaultStore.node(selectedId) : undefined;

  // Everyone in the pedigree, for Find — including people beyond
  // the generations shown or under a collapse, who are revealed
  // when picked.
  // Find searches the whole tree, not just what the current
  // filter/spouses toggle happens to show.
  const pedigreePeople = [
    ...pedigreeGenerations(focal, vaultStore.allNodes(), relationships)
      .generations.values(),
  ].flat();
  const findResults = findInTree(pedigreePeople, findQuery).slice(0, 6);

  // Opening view, once the canvas size is known: fit the whole
  // tree on screen, as the Graph fits the whole vault.
  useEffect(() => {
    if (initialViewDone.current) return;
    if (viewSize.w === 0 || viewSize.h === 0) return;
    initialViewDone.current = true;
    const fit = fitTreeView(layout.cards, viewSize.w, viewSize.h);
    setScale(fit.scale);
    setTranslate(fit.translate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewSize]);

  // Jump to a person once they are in the layout (Find, re-root,
  // Home): centre them at a readable zoom and select them.
  useEffect(() => {
    if (!pendingFocusId) return;
    const card = cardById.get(pendingFocusId);
    if (!card) return;
    const target = centreViewOn(card.x, card.y, Math.max(scale, 1));
    setScale(target.scale);
    setTranslate(target.translate);
    setSelectedId(pendingFocusId);
    setPendingFocusId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingFocusId, layout.cards.length, orientation, focal]);

  function fitToView() {
    const fit = fitTreeView(layout.cards, viewSize.w, viewSize.h);
    setScale(fit.scale);
    setTranslate(fit.translate);
  }

  /** Reset: back to the focal person, centred at 1×. */
  function resetView() {
    const card = cardById.get(focal);
    const target = centreViewOn(card?.x ?? 0, card?.y ?? 0, 1);
    setScale(target.scale);
    setTranslate(target.translate);
    setSelectedId(focal);
  }

  function zoomBy(delta: number) {
    setScale((s) => clampZoom(s + delta));
  }

  /** Jump the view so a canvas point is centred, keeping the zoom (minimap tap). */
  function jumpTo(canvasX: number, canvasY: number) {
    setTranslate({ x: -canvasX * scale, y: -canvasY * scale });
  }

  function changeFocal(nextId: string) {
    setFocal(nextId);
    setUpShown(TREE_DEFAULT_UP);
    setGrownLines(new Set());
    setCollapsedParents(new Set());
    setCollapsedGenerations(new Set());
    // Filters are reset too: an old ancestors/descendants filter
    // around someone else could otherwise hide the new focal person.
    setFilterMode("all");
    setFilterPersonId("");
    setSpousesFamilies(true);
    setPendingFocusId(nextId);
  }

  /** Home: re-root the tree on the centre node. */
  function goHome() {
    if (!centre) return;
    changeFocal(centre.id);
  }

  function toggleParentCollapse(personId: string) {
    setCollapsedParents((prev) => {
      const next = new Set(prev);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });
  }

  function toggleGenerationCollapse(gen: number) {
    setCollapsedGenerations((prev) => {
      const next = new Set(prev);
      if (next.has(gen)) next.delete(gen);
      else next.add(gen);
      return next;
    });
  }

  /** Grow one line by one generation: reveal this person's parents. */
  function growLine(personId: string) {
    setGrownLines((prev) => new Set(prev).add(personId));
  }

  /**
   * Find in tree: jump the viewport to the person and select
   * them. Someone beyond the generations shown, or hidden under
   * a collapse, is revealed first — the search must never land
   * on empty canvas.
   */
  function findPerson(personId: string) {
    setFindQuery("");
    if (!cardById.has(personId)) {
      setUpShown(99);
      setCollapsedParents(new Set());
      setCollapsedGenerations(new Set());
      setFilterMode("all");
      setFilterPersonId("");
      setSpousesFamilies(true);
      if (orientation === "horizontal") setOrientation("vertical");
    }
    setPendingFocusId(personId);
  }

  /** How this person relates to the focal person, with the note on that relationship when one was written. */
  function relationToFocal(personId: string): string {
    if (personId === focal || !focalNode) return "";
    const views = vaultStore.relationshipsOf(personId);
    const view = views.find((v) => v.other.id === focal);
    if (!view) return "";
    const { relationship, fromMe } = view;
    const labelLower =
      relationship.label.charAt(0).toLowerCase() + relationship.label.slice(1);
    const phrase = fromMe
      ? `${relationship.label} of ${focalNode.title}`
      : `${focalNode.title} is the ${labelLower} of ${vaultStore.node(personId)?.title ?? "them"}`;
    return relationship.note ? `${phrase} — ${relationship.note}` : phrase;
  }

  /**
   * Share the tree exactly as shown (0.9.0): the current focal
   * person, orientation and cards, as an SVG image or a printable
   * HTML file, through the system share sheet.
   */
  async function exportTree(kind: "svg" | "html") {
    if (!focalNode) return;
    const input: TreeExportInput = {
      focalTitle: focalNode.title,
      orientation,
      cards: layout.cards.map((card) => ({
        node: card.node,
        x: card.x,
        y: card.y,
        isFocal: card.isFocal,
        relation: relationToFocal(card.node.id),
        badge: vaultStore
          .groupsOfPerson(card.node.id)
          .map((g) => g.title)
          .join(", "),
      })),
      connectors: layout.connectors,
    };
    try {
      await shareTreeExport(
        kind === "svg" ? buildTreeSvgExport(input) : buildTreeHtmlExport(input),
      );
      setExportError("");
    } catch (e) {
      setExportError(
        e instanceof Error ? e.message : "Could not share the tree.",
      );
    }
  }

  if (!centre || !focalNode) {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <Text style={styles.title}>Family tree</Text>
        <Text style={styles.body}>
          Your vault is empty, so there is no family tree yet. Set
          yourself up as the centre node from Today first, then add
          family — they will appear here.
        </Text>
        <TouchableOpacity
          accessibilityLabel="Go to Today to set up the vault"
          accessibilityRole="button"
          onPress={onOpenHome}
          style={styles.button}
        >
          <Text style={styles.buttonText}>Go to Today</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  const selectedDescendants = selected
    ? [...descendantIds(selected.id, relationships)].filter(
        (id) => id !== selected.id && cardById.has(id),
      )
    : [];
  const selectedCollapsed = selected
    ? collapsedParents.has(selected.id)
    : false;

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.title}>Family tree</Text>
        <View style={styles.headerRow}>
          <TouchableOpacity
            accessibilityLabel="Home — view the tree from yourself, the centre node"
            accessibilityRole="button"
            onPress={goHome}
            style={styles.smallButton}
          >
            <Text style={styles.buttonText}>Home</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="Add family around this person"
            accessibilityRole="button"
            onPress={() => onOpenBuilder(focal)}
            style={styles.smallButton}
          >
            <Text style={styles.buttonText}>Add family</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel={
              exportOpen ? "Hide tree export" : "Export or print this tree"
            }
            accessibilityRole="button"
            onPress={() => setExportOpen((o) => !o)}
            style={styles.smallButton}
          >
            <Text style={styles.buttonText}>Export</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel={optionsOpen ? "Hide tree options" : "Show tree options"}
            accessibilityRole="button"
            onPress={() => setOptionsOpen((o) => !o)}
            style={styles.smallButton}
          >
            <Text style={styles.buttonText}>Options</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.headerRow}>
          <TouchableOpacity
            accessibilityLabel="Vertical tree — ancestors above, descendants below, everyone on the tree"
            accessibilityRole="button"
            onPress={() => {
              setOrientation("vertical");
              setPendingFocusId(focal);
            }}
            style={[
              styles.chip,
              orientation === "vertical" ? styles.chipOn : undefined,
            ]}
          >
            <Text style={styles.chipText}>Vertical</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="Pedigree tree — focal person on the left, direct ancestors to the right"
            accessibilityRole="button"
            onPress={() => {
              setOrientation("horizontal");
              setPendingFocusId(focal);
            }}
            style={[
              styles.chip,
              orientation === "horizontal" ? styles.chipOn : undefined,
            ]}
          >
            <Text style={styles.chipText}>Pedigree</Text>
          </TouchableOpacity>
          <Text style={styles.body}>
            {orientation === "vertical"
              ? "Ancestors above, children below."
              : "Direct ancestors only, to the right."}
          </Text>
        </View>
        <TextInput
          accessibilityLabel="Find in tree"
          onChangeText={setFindQuery}
          placeholder="Find in tree…"
          placeholderTextColor="#9AA7BD"
          style={styles.findInput}
          value={findQuery}
        />
        {findQuery.trim() !== "" ? (
          findResults.length > 0 ? (
            findResults.map((person) => (
              <TouchableOpacity
                key={person.id}
                accessibilityLabel={`Find ${person.title} in the tree`}
                accessibilityRole="button"
                onPress={() => findPerson(person.id)}
                style={styles.findResult}
              >
                <Text style={styles.buttonText}>{person.title}</Text>
                {lifeDatesLabel(person) !== "" ? (
                  <Text style={styles.body}>{lifeDatesLabel(person)}</Text>
                ) : null}
              </TouchableOpacity>
            ))
          ) : (
            <Text style={styles.body}>Nobody on the tree matches that.</Text>
          )
        ) : null}
      </View>

      {exportOpen ? (
        <View style={styles.exportPanel}>
          <Text style={styles.body}>
            Share exactly the tree as shown now — {layout.cards.length}{" "}
            {layout.cards.length === 1 ? "person" : "people"},{" "}
            {orientation === "horizontal" ? "pedigree" : "vertical"} view
            from {focalNode.title}. People hidden by a filter or
            collapse are not in the file. The SVG is a sharp vector
            image (not a PNG or PDF); the HTML file is the print
            route — open it and print, or save as PDF, from a browser.
          </Text>
          <View style={styles.headerRow}>
            <TouchableOpacity
              accessibilityLabel="Share the tree as an SVG image"
              accessibilityRole="button"
              onPress={() => void exportTree("svg")}
              style={styles.smallButton}
            >
              <Text style={styles.buttonText}>Share SVG image</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityLabel="Share the tree as a printable HTML file"
              accessibilityRole="button"
              onPress={() => void exportTree("html")}
              style={styles.smallButton}
            >
              <Text style={styles.buttonText}>Share printable HTML</Text>
            </TouchableOpacity>
          </View>
          {exportError !== "" ? (
            <Text style={styles.exportError}>{exportError}</Text>
          ) : null}
        </View>
      ) : null}

      {optionsOpen ? (
        <ScrollView style={styles.options} contentContainerStyle={styles.optionsContent}>
          <Text style={styles.label}>View the tree from</Text>
          <PersonPicker
            people={people}
            selectedIds={[focal]}
            multi={false}
            onToggle={(id) => changeFocal(id)}
            centre={centre}
            label="Pick who to view the family tree from"
            placeholder="Pick who to view the tree from…"
          />

          <Text style={styles.label}>Show</Text>
          <SelectDropdown
            placeholder="The whole tree"
            label="Choose what the tree shows"
            value={filterMode}
            onSelect={(v) => setFilterMode(v as FilterMode)}
            options={[
              { value: "all", label: "The whole tree" },
              { value: "ancestors", label: "Ancestors of…" },
              { value: "descendants", label: "Descendants of…" },
            ]}
          />
          {filterMode !== "all" ? (
            <>
              <Text style={styles.label}>
                {filterMode === "ancestors" ? "Ancestors of" : "Descendants of"}
              </Text>
              <PersonPicker
                people={people}
                selectedIds={filterPersonId !== "" ? [filterPersonId] : [focal]}
                multi={false}
                onToggle={(id) => setFilterPersonId(id)}
                centre={centre}
                label={`Pick whose ${filterMode} to show`}
                placeholder="Pick a person…"
              />
            </>
          ) : null}
          <TouchableOpacity
            accessibilityLabel={
              spousesFamilies
                ? "Spouses' families shown — tap to hide them"
                : "Spouses' families hidden — tap to show them"
            }
            accessibilityRole="button"
            onPress={() => setSpousesFamilies((s) => !s)}
            style={[styles.chip, spousesFamilies ? styles.chipOn : undefined]}
          >
            <Text style={styles.chipText}>
              {spousesFamilies ? "✓ " : ""}Spouses&apos; families
            </Text>
          </TouchableOpacity>
          <Text style={styles.body}>
            {spousesFamilies
              ? "Spouses' families are shown — a partner's parents and siblings appear too."
              : "Spouses' families are hidden — only the bloodline and the partners beside them."}
          </Text>

          {hasEarlier ? (
            <TouchableOpacity
              accessibilityLabel="Show earlier generations of the family tree"
              accessibilityRole="button"
              onPress={() => setUpShown(99)}
              style={styles.button}
            >
              <Text style={styles.buttonText}>Show earlier generations</Text>
            </TouchableOpacity>
          ) : null}

          <Text style={styles.label}>Generations</Text>
          <Text style={styles.body}>
            Tap a generation to hide or show it whole. The ▲ / ▶
            arrow on a card grows that line one generation.
          </Text>
          <View style={styles.chipRow}>
            {genNumbers.map((gen) => {
              const genCollapsed = collapsedGenerations.has(gen);
              const count = (generations.get(gen) ?? []).filter(
                (n) => n.id !== focal && gen >= -upShown,
              ).length;
              return (
                <TouchableOpacity
                  key={gen}
                  accessibilityLabel={
                    genCollapsed
                      ? `Show ${generationLabel(gen, focalNode.title)}`
                      : `Hide ${generationLabel(gen, focalNode.title)}`
                  }
                  accessibilityRole="button"
                  onPress={() => toggleGenerationCollapse(gen)}
                  style={[styles.chip, !genCollapsed ? styles.chipOn : undefined]}
                >
                  <Text style={styles.chipText}>
                    {genCollapsed ? "▸" : "▾"}{" "}
                    {generationLabel(gen, focalNode.title)}
                    {genCollapsed ? ` (${count} hidden)` : ""}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </ScrollView>
      ) : null}

      {layout.cards.length <= 1 ? (
        <Text style={[styles.body, styles.emptyNote]}>
          Nobody else on the family tree yet. Add family around{" "}
          {focalNode.title} — everyone added there joins the tree —
          or put someone on the tree from their quick view.
        </Text>
      ) : null}

      {/* Canvas: pinch to zoom, drag to pan — the Graph's interaction. */}
      <View
        style={styles.canvasWrap}
        onLayout={(evt) =>
          setViewSize({
            w: evt.nativeEvent.layout.width,
            h: evt.nativeEvent.layout.height,
          })
        }
        {...panResponder.panHandlers}
      >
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
          {/* Elbow connectors, under the cards. */}
          {layout.connectors.flatMap((connector) =>
            connector.segments.map((segment, i) => {
              const left = CENTRE + Math.min(segment.x1, segment.x2);
              const top = CENTRE + Math.min(segment.y1, segment.y2);
              const width = Math.abs(segment.x2 - segment.x1);
              const height = Math.abs(segment.y2 - segment.y1);
              return (
                <View
                  key={`${connector.parentId}-${connector.childId}-${i}`}
                  style={[
                    styles.connector,
                    {
                      left: left - 1,
                      top: top - 1,
                      width: Math.max(width, 2),
                      height: Math.max(height, 2),
                    },
                  ]}
                />
              );
            }),
          )}

          {layout.cards.map((card) => {
            const person = card.node;
            const dates = lifeDatesLabel(person);
            const personGroups = vaultStore.groupsOfPerson(person.id);
            const relation = relationToFocal(person.id);
            const isSelected = selectedId === person.id;
            const isCollapsed = collapsedParents.has(person.id);
            const hiddenCount = isCollapsed
              ? [...descendantIds(person.id, relationships)].filter(
                  (id) =>
                    id !== person.id &&
                    id !== focal &&
                    pedigreePeople.some((p) => p.id === id),
                ).length
              : 0;
            return (
              <View
                key={person.id}
                style={[
                  styles.card,
                  card.isFocal ? styles.cardFocal : undefined,
                  isSelected ? styles.cardSelected : undefined,
                  {
                    left: CENTRE + card.x - TREE_CARD_W / 2,
                    top: CENTRE + card.y - TREE_CARD_H / 2,
                  },
                ]}
              >
                <TouchableOpacity
                  accessibilityLabel={`Open quick view for ${person.title}`}
                  accessibilityRole="button"
                  onPress={() =>
                    person.kind === "centre"
                      ? onOpenHome()
                      : onOpenPerson(person.id)
                  }
                  style={styles.cardMain}
                >
                  {/* Photo slot: their photo when they have one,
                      initials when they do not (0.8.0). */}
                  {person.photo ? (
                    <Image
                      accessibilityLabel={`Photo for ${person.title}`}
                      source={{ uri: person.photo }}
                      style={styles.photoImage}
                    />
                  ) : (
                    <View style={styles.photoSlot}>
                      <Text style={styles.photoInitials}>
                        {initialsFor(person.title)}
                      </Text>
                    </View>
                  )}
                  <View style={styles.cardText}>
                    <Text style={styles.cardName} numberOfLines={1}>
                      {person.title}
                    </Text>
                    {dates !== "" ? (
                      <Text style={styles.cardSub} numberOfLines={1}>
                        {dates}
                      </Text>
                    ) : null}
                    {personGroups.length > 0 ? (
                      <View style={styles.groupBadge}>
                        <Text style={styles.groupBadgeText} numberOfLines={1}>
                          {personGroups.map((g) => g.title).join(", ")}
                        </Text>
                      </View>
                    ) : null}
                    {relation !== "" ? (
                      <Text style={styles.cardSub} numberOfLines={2}>
                        {relation}
                      </Text>
                    ) : card.isFocal ? (
                      <Text style={styles.cardSub} numberOfLines={1}>
                        Viewing from here
                      </Text>
                    ) : null}
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityLabel={`Select ${person.title}`}
                  accessibilityRole="button"
                  onPress={() => setSelectedId(person.id)}
                  style={styles.selectButton}
                >
                  <Text style={styles.selectText}>⌖</Text>
                </TouchableOpacity>
                {isCollapsed ? (
                  <TouchableOpacity
                    accessibilityLabel={`Show ${person.title}'s descendants (${hiddenCount} hidden)`}
                    accessibilityRole="button"
                    onPress={() => toggleParentCollapse(person.id)}
                    style={styles.collapseBadge}
                  >
                    <Text style={styles.collapseBadgeText}>
                      ▸ {hiddenCount}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            );
          })}

          {/* Grow-a-line arrows, on top of the cards' edges. */}
          {layout.growArrows.map((arrow) => {
            const person = vaultStore.node(arrow.personId);
            return (
              <TouchableOpacity
                key={`grow-${arrow.personId}`}
                accessibilityLabel={`Grow this line — show ${person?.title ?? "their"}'s parents, one more generation`}
                accessibilityRole="button"
                onPress={() => growLine(arrow.personId)}
                style={[
                  styles.growArrow,
                  {
                    left: CENTRE + arrow.x - 20,
                    top: CENTRE + arrow.y - 20,
                  },
                ]}
              >
                <Text style={styles.growArrowText}>
                  {arrow.direction === "up" ? "▲" : "▶"}
                </Text>
              </TouchableOpacity>
            );
          })}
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
            accessibilityLabel="Reset view to the focal person"
            accessibilityRole="button"
            onPress={resetView}
            style={styles.zoomButton}
          >
            <Text style={styles.zoomText}>Reset</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel="Fit the whole tree on screen"
            accessibilityRole="button"
            onPress={fitToView}
            style={styles.zoomButton}
          >
            <Text style={styles.zoomText}>Fit</Text>
          </TouchableOpacity>
        </View>

        {/* Minimap — the Graph's shared component, tap to jump. */}
        {layout.cards.length > 1 && viewSize.w > 0 ? (
          <Minimap
            placed={layout.cards}
            viewWidth={viewSize.w}
            viewHeight={viewSize.h}
            scale={scale}
            translate={translate}
            onJump={jumpTo}
          />
        ) : null}
      </View>

      {/* Selected person: quick view, re-root, collapse. */}
      {selected ? (
        <View style={styles.detail}>
          <Text style={styles.detailTitle}>{selected.title}</Text>
          {relationToFocal(selected.id) !== "" ? (
            <Text style={styles.body}>{relationToFocal(selected.id)}</Text>
          ) : null}
          <View style={styles.detailRow}>
            <TouchableOpacity
              accessibilityLabel={`Open quick view for ${selected.title}`}
              accessibilityRole="button"
              onPress={() => selected.kind === "centre" ? onOpenHome() : onOpenPerson(selected.id)}
              style={styles.button}
            >
              <Text style={styles.buttonText}>{selected.kind === "centre" ? "Open Today" : "Open quick view"}</Text>
            </TouchableOpacity>
            {selected.id !== focal ? (
              <TouchableOpacity
                accessibilityLabel={`View tree from here — re-root the tree on ${selected.title}`}
                accessibilityRole="button"
                onPress={() => changeFocal(selected.id)}
                style={styles.button}
              >
                <Text style={styles.buttonText}>View tree from here</Text>
              </TouchableOpacity>
            ) : null}
            {selectedDescendants.length > 0 || selectedCollapsed ? (
              <TouchableOpacity
                accessibilityLabel={
                  selectedCollapsed
                    ? `Show ${selected.title}'s descendants`
                    : `Hide ${selected.title}'s descendants`
                }
                accessibilityRole="button"
                onPress={() => toggleParentCollapse(selected.id)}
                style={styles.button}
              >
                <Text style={styles.buttonText}>
                  {selectedCollapsed
                    ? "Show descendants"
                    : `Hide descendants (${selectedDescendants.length})`}
                </Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              accessibilityLabel="Clear selection"
              accessibilityRole="button"
              onPress={() => setSelectedId(null)}
              style={styles.button}
            >
              <Text style={styles.buttonText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
  );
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
  card: {
    backgroundColor: "#16233F",
    borderColor: "#2A4A7F",
    borderRadius: 12,
    borderWidth: 1,
    height: TREE_CARD_H,
    position: "absolute",
    width: TREE_CARD_W,
  },
  cardFocal: { backgroundColor: "#2A4A7F", borderColor: "#FFFFFF" },
  cardMain: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  cardName: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  cardSelected: { borderColor: "#D9A441", borderWidth: 3 },
  cardSub: { color: "#D5DEEC", fontSize: 11, marginTop: 2 },
  cardText: { flex: 1, marginLeft: 10 },
  chip: {
    alignSelf: "flex-start",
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
  collapseBadge: {
    alignItems: "center",
    backgroundColor: "#D9A441",
    borderRadius: 10,
    bottom: -10,
    justifyContent: "center",
    minHeight: 24,
    minWidth: 36,
    paddingHorizontal: 6,
    position: "absolute",
    right: 8,
  },
  collapseBadgeText: { color: "#0B1020", fontSize: 12, fontWeight: "700" },
  connector: { backgroundColor: "#3A6EA5", position: "absolute" },
  content: { padding: 16, paddingBottom: 24 },
  detail: { padding: 16, paddingTop: 8 },
  detailRow: { flexDirection: "row", flexWrap: "wrap" },
  detailTitle: { color: "#FFFFFF", fontSize: 20, fontWeight: "700" },
  emptyNote: { paddingHorizontal: 16, paddingBottom: 8 },
  findInput: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    color: "#FFFFFF",
    fontSize: 14,
    marginTop: 10,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  findResult: {
    backgroundColor: "#10182A",
    borderRadius: 12,
    marginTop: 6,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  groupBadge: {
    alignSelf: "flex-start",
    backgroundColor: "#2E7D5B",
    borderRadius: 8,
    marginTop: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  groupBadgeText: { color: "#FFFFFF", fontSize: 10, fontWeight: "700" },
  growArrow: {
    alignItems: "center",
    backgroundColor: "#D9A441",
    borderRadius: 20,
    height: 40,
    justifyContent: "center",
    position: "absolute",
    width: 40,
  },
  growArrowText: { color: "#0B1020", fontSize: 16, fontWeight: "700" },
  header: { paddingHorizontal: 16, paddingTop: 12 },
  headerRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap" },
  label: { color: "#FFFFFF", fontSize: 14, fontWeight: "600", marginTop: 16 },
  exportPanel: { paddingHorizontal: 16, paddingBottom: 8 },
  exportError: { color: "#E88A8A", fontSize: 14, marginTop: 8 },
  options: { maxHeight: 300 },
  optionsContent: { paddingHorizontal: 16, paddingBottom: 16 },
  photoImage: { borderRadius: 24, height: 48, width: 48 },
  photoInitials: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  photoSlot: {
    alignItems: "center",
    backgroundColor: "#2E7D5B",
    borderRadius: 24,
    height: 48,
    justifyContent: "center",
    width: 48,
  },
  root: { flex: 1 },
  selectButton: {
    alignItems: "center",
    height: 32,
    justifyContent: "center",
    position: "absolute",
    right: 2,
    top: 2,
    width: 32,
  },
  selectText: { color: "#9AA7BD", fontSize: 16 },
  smallButton: {
    alignItems: "center",
    backgroundColor: "#2A4A7F",
    borderRadius: 12,
    marginRight: 8,
    marginTop: 8,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 14,
  },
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
