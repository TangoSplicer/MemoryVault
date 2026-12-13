import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(root, "..");

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) {
      if (entry === "node_modules") continue;
      walk(p, out);
    } else if (/\.(ts|tsx|rs|md)$/.test(entry)) {
      out.push(p);
    }
  }
  return out;
}

test("app entry and screens exist", () => {
  for (const file of [
    "App.tsx",
    "app.json",
    "package.json",
    "src/lib/store.ts",
    "src/lib/types.ts",
    "src/lib/graph.ts",
    "src/lib/dates.ts",
    "src/lib/persistence.ts",
    "src/lib/zip-export.ts",
    "src/lib/zip-crypto.ts",
    "src/lib/gate.ts",
    "src/lib/biometrics.ts",
    "src/lib/async-storage.ts",
    "src/screens/TodayScreen.tsx",
    "src/screens/PeopleScreen.tsx",
    "src/screens/SettingsScreen.tsx",
    "src/screens/PersonScreen.tsx",
    "src/screens/CaptureScreen.tsx",
    "src/screens/GraphScreen.tsx",
    "src/screens/MemoryRow.tsx",
    "src/screens/EditScreen.tsx",
    "src/screens/SearchScreen.tsx",
  ]) {
    const text = read(file);
    assert.ok(text.length > 0, file);
  }
});

test("batch 2: edit, delete with Undo, search, quick capture, on this day, pins, tags, recurring", () => {
  const store = read("src/lib/store.ts");
  assert.ok(store.includes("updateNode("), "items must be editable in place");
  assert.ok(store.includes("deleteNode("), "nodes must be deletable");
  assert.ok(store.includes("undoLast("), "a delete must be undoable");
  assert.ok(store.includes("pinMemory("), "a memory must be pinnable");
  assert.ok(store.includes("addTag("), "a memory must be taggable");
  assert.ok(store.includes("search("), "the vault must be searchable");
  assert.ok(store.includes("onThisDay("), "On this day must read happened dates");
  assert.ok(store.includes("addQuickCapture("), "quick capture must save just for me");
  assert.ok(store.includes("recursYearly"), "events must be able to repeat yearly");
  assert.ok(
    store.includes("one pinned memory per person"),
    "pinning must be one per person, stated as a rule",
  );
  // Old saved vaults (before Batch 2) must still load — the new
  // fields are defaulted on restore, not required.
  assert.ok(
    store.includes("A vault saved before Batch 2"),
    "restore must fill in Batch 2 defaults for old snapshots",
  );
  const app = read("App.tsx");
  assert.ok(app.includes("SearchScreen"), "App must render the search screen");
  assert.ok(app.includes("EditScreen"), "App must render the edit screen");
  assert.ok(app.includes("undoLast"), "App must offer Undo after a delete");
  assert.ok(
    app.includes('tab("Search", "search"'),
    "the tab bar must have a Search tab",
  );
  const today = read("src/screens/TodayScreen.tsx");
  assert.ok(today.includes("Quick capture"), "Today must offer quick capture");
  assert.ok(today.includes("On this day"), "Today must show On this day");
  assert.ok(
    today.includes("Text only — there is no voice"),
    "quick capture must say plainly it is text only, not voice",
  );
  // Voice recording is deliberately not built: no audio library.
  const pkg = JSON.parse(read("package.json"));
  assert.ok(!pkg.dependencies["expo-av"], "no voice recording library must be added");
  // 0.8.0: real scheduled notifications are built, so the library
  // is now a dependency (local notifications only, no push).
  assert.ok(
    pkg.dependencies["expo-notifications"],
    "expo-notifications must be a dependency from 0.8.0",
  );
  const edit = read("src/screens/EditScreen.tsx");
  assert.ok(edit.includes("Delete for everyone"), "a shared delete must say it is for everyone");
  assert.ok(edit.includes("Remove for"), "a shared delete must offer remove-for-one-only");
  const search = read("src/screens/SearchScreen.tsx");
  assert.ok(search.includes("allTags"), "search must list tags");
  assert.ok(search.includes("Search your vault"), "search must be one plain entry point");
});

test("batch 1 libraries are installed: AsyncStorage, local auth, file system, sharing", () => {
  const pkg = JSON.parse(read("package.json"));
  for (const dep of [
    "@react-native-async-storage/async-storage",
    "expo-local-authentication",
    "expo-file-system",
    "expo-sharing",
  ]) {
    assert.ok(pkg.dependencies[dep], `${dep} must be a dependency`);
  }
  // The protected ZIP is hand-rolled in lib/zip-crypto.ts (pure
  // TypeScript) — @zip.js/zip.js cannot be bundled: its codec loader
  // uses a dynamic import() that Hermes cannot compile.
  assert.ok(!pkg.dependencies["@zip.js/zip.js"], "zip.js must not be a dependency");
});

test("package pins Expo SDK 58 / React Native 0.88", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.dependencies.expo, /58/);
  assert.equal(pkg.dependencies["react-native"], "0.88.1");
});

test("entry point registers the root component", () => {
  // The Metro entry must be Expo's AppEntry, which imports App and calls
  // registerRootComponent. Pointing "main" at App.tsx directly builds a
  // bundle that never registers anything, so the installed APK crashes
  // on launch with "Application has not been registered".
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.main, "node_modules/expo/AppEntry.js");
});

test("vault starts empty: no pre-filled names anywhere in the app or docs", () => {
  // The user sets the centre node and people up himself. No real or demo
  // names may be seeded in code, docs, or test fixtures.
  const forbidden = ["Jen", "Emilia", "Jack", "Jason"];
  const files = [
    ...walk(join(root, "src")),
    join(root, "App.tsx"),
    join(repoRoot, "README.md"),
    join(repoRoot, "rust-core", "src", "graph.rs"),
  ];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const name of forbidden) {
      assert.ok(
        !text.includes(name),
        `${file} must not contain the pre-filled name "${name}"`,
      );
    }
  }
});

test("store starts empty: nothing is added at module scope", () => {
  const store = read("src/lib/store.ts");
  assert.match(store, /export const vaultStore = new VaultStore\(\)/);
  // No addNode/addPerson/addCentre call outside the class body.
  const afterClass = store.slice(store.indexOf("export const vaultStore"));
  assert.ok(!afterClass.includes("addNode("), "no seeded nodes");
  assert.ok(!afterClass.includes("addPerson("), "no seeded people");
});

test("PersonScreen order: reminders, then events, then memories", () => {
  const screen = read("src/screens/PersonScreen.tsx");
  const reminders = screen.indexOf('"Things to remember"');
  const events = screen.indexOf('"Upcoming events"');
  const memories = screen.indexOf('"Recent memories together"');
  assert.ok(reminders > 0 && events > 0 && memories > 0);
  assert.ok(reminders < events, "reminders first");
  assert.ok(events < memories, "events before memories");
  assert.ok(screen.includes("vaultStore.personQuickView"));
});

test("safe area: App uses SafeAreaProvider and real insets, not RN SafeAreaView", () => {
  // Expo SDK 58 enables edge-to-edge on Android, so content draws under
  // the status bar and the system navigation bar unless the insets are
  // applied. React Native's built-in SafeAreaView does not handle the
  // Android navigation bar — that is what put the bottom tab bar under
  // the system navigation, unreachable, on Jason's Pixel.
  const pkg = JSON.parse(read("package.json"));
  assert.ok(
    pkg.dependencies["react-native-safe-area-context"],
    "safe-area-context must be installed",
  );
  const app = read("App.tsx");
  assert.ok(app.includes("SafeAreaProvider"), "App must wrap in SafeAreaProvider");
  assert.ok(app.includes("useSafeAreaInsets"), "App must read the insets");
  assert.ok(app.includes("insets.top"), "top inset must pad the content");
  assert.ok(app.includes("insets.bottom"), "bottom inset must pad the tab bar");
  assert.ok(
    !app.includes("<SafeAreaView") &&
      !/import[^;]*SafeAreaView[^;]*from "react-native"/.test(app),
    "must not import or render RN's SafeAreaView — it ignores the Android nav bar",
  );
});

test("screens are scrollable so bottom buttons stay reachable", () => {
  // Today and Capture were plain Views: when their content was taller
  // than the screen, the Save/Cancel buttons at the bottom could not
  // be reached at all. All three screens scroll within the safe area.
  for (const file of [
    "src/screens/TodayScreen.tsx",
    "src/screens/PersonScreen.tsx",
    "src/screens/CaptureScreen.tsx",
  ]) {
    const screen = read(file);
    assert.ok(screen.includes("<ScrollView"), `${file} must scroll`);
    assert.ok(
      screen.includes("contentContainerStyle"),
      `${file} must pad its scroll content`,
    );
  }
});

test("Capture supports multi-person memories and events, single-person reminders", () => {
  const store = read("src/lib/store.ts");
  assert.ok(
    store.includes("addMemoryForPeople"),
    "store must save one memory linked to several people",
  );
  assert.ok(
    store.includes("addEventForPeople"),
    "store must save one event linked to several people",
  );
  // One shared node, not a copy per person.
  assert.ok(
    store.includes("One shared node, linked to each person"),
    "shared memory must be one node with an edge per person",
  );
  const capture = read("src/screens/CaptureScreen.tsx");
  assert.ok(capture.includes("selectedPersonIds"), "Capture must track several people");
  assert.ok(
    capture.includes("vaultStore.addMemoryForPeople"),
    "memories must use the multi-person save",
  );
  assert.ok(
    capture.includes("vaultStore.addEventForPeople"),
    "events must use the multi-person save",
  );
  assert.ok(
    capture.includes("vaultStore.addReminder(selectedPersonIds[0]"),
    "reminders stay single-person",
  );
});

test("Capture only confirms after the store write succeeds", () => {
  const capture = read("src/screens/CaptureScreen.tsx");
  const saveCall = Math.max(
    capture.indexOf("vaultStore.addMemoryForPeople"),
    capture.indexOf("vaultStore.addEventForPeople"),
    capture.indexOf("vaultStore.addReminder"),
  );
  const confirmed = capture.lastIndexOf("setSaved(true)");
  assert.ok(saveCall > 0 && confirmed > saveCall, "saved only after write");
  assert.ok(capture.includes("catch"), "write failures are caught, not confirmed");
});

test("secondary nodes: areas are added by the user, never pre-filled", () => {
  const store = read("src/lib/store.ts");
  assert.ok(store.includes("addBranch("), "store must add areas");
  assert.ok(store.includes("branches()"), "store must list areas");
  assert.ok(
    store.includes("addPersonUnder("),
    "store must add a person under an area",
  );
  assert.ok(store.includes("peopleInBranch("), "areas must list their people");
  assert.ok(store.includes("branchOfPerson("), "a person must know its area");
  assert.ok(store.includes("allNodes()"), "graph must read all nodes");
  assert.ok(store.includes("allEdges()"), "graph must read all edges");
  // No area is ever added at module scope.
  const afterClass = store.slice(store.indexOf("export const vaultStore"));
  assert.ok(!afterClass.includes("addBranch("), "no seeded areas");
  assert.ok(!afterClass.includes("addCentre("), "no seeded centre");

  const graph = read("src/lib/graph.ts");
  // Suggestions are offered, not added: Work and Home must be in the
  // suggestion list, and the list must not be used to seed the store.
  assert.ok(graph.includes('"Work"'), "Work must be an area suggestion");
  assert.ok(graph.includes('"Home"'), "Home must be an area suggestion");
  assert.ok(graph.includes("AREA_SUGGESTIONS"), "suggestions must be a named list");
  assert.ok(!store.includes("AREA_SUGGESTIONS"), "suggestions must not seed the store");

  const people = read("src/screens/PeopleScreen.tsx");
  assert.ok(people.includes("Add area"), "People must let the user add an area");
  assert.ok(
    people.includes("Suggestions — tap to fill in"),
    "suggestions must only fill the input, never add",
  );
  assert.ok(people.includes("onOpenGraph"), "People must open the graph");
});

test("person in more than one area: multi-area store, graph and picker", () => {
  const store = read("src/lib/store.ts");
  assert.ok(
    store.includes("addPerson(name: string, areaIds"),
    "addPerson must take a list of areas, not one area id",
  );
  assert.ok(store.includes("branchesOfPerson("), "a person must list all its areas");
  assert.ok(
    store.includes("addPersonToArea("),
    "an existing person must be addable to another area",
  );
  assert.ok(
    store.includes("A person can belong to more than one secondary node"),
    "multi-area must be a stated store rule",
  );
  // A person in two areas counts in both.
  assert.ok(
    store.includes("A person in two areas counts in both"),
    "area counts must include multi-area people in each area",
  );

  const people = read("src/screens/PeopleScreen.tsx");
  assert.ok(people.includes("personBranchIds"), "People must track several areas per person");
  assert.ok(
    people.includes("Under which areas or families? (optional — tap more than one)"),
    "the area picker on person creation must be multi-select",
  );
  assert.ok(people.includes("togglePersonBranch"), "area chips must toggle, not replace");
  assert.ok(people.includes("branchesOfPerson"), "people list must show all their areas");

  const lib = read("src/lib/graph.ts");
  assert.ok(
    lib.includes("average"),
    "the layout must place a multi-area person at the average angle of their areas",
  );
  assert.ok(
    lib.includes("edge drawn to each area"),
    "a multi-area person must stay connected to every area",
  );

  const graph = read("src/screens/GraphScreen.tsx");
  assert.ok(
    graph.includes("branchesOfPerson"),
    "graph detail must show all of a person's areas",
  );
});

test("areas section is collapsed by default, not a long list to scroll past", () => {
  // Areas of life now live on the People tab, as a collapsible
  // Accordion — closed when there is nothing in it, so it is one
  // heading with a count, not rows to scroll past.
  const people = read("src/screens/PeopleScreen.tsx");
  assert.ok(people.includes("Accordion"), "Areas section must be collapsible");
  assert.ok(
    people.includes("Areas of life ("),
    "the collapsed heading must show how many areas there are",
  );
  assert.ok(
    people.includes("hasSomething={topBranches.length > 0}"),
    "the areas section must start closed when there is nothing in it",
  );
});

test("optional happened date and optional notification on the date", () => {
  const types = read("src/lib/types.ts");
  assert.ok(types.includes("happenedDate"), "nodes must carry an optional happened date");
  assert.ok(types.includes("notify"), "nodes must carry an optional notification preference");

  const store = read("src/lib/store.ts");
  assert.ok(store.includes("dueItems("), "store must surface items due on a date");
  assert.ok(
    store.includes("scheduled as a system notification for 9am"),
    "the store must state the 9am scheduled-notification rule (0.8.0)",
  );
  assert.ok(store.includes("ItemOptions"), "item creation must take date options");

  const capture = read("src/screens/CaptureScreen.tsx");
  assert.ok(
    capture.includes("When did it happen?"),
    "Capture must offer an optional happened date",
  );
  assert.ok(
    capture.includes("Notify me on this date"),
    "Capture must offer an optional notification on the date",
  );
  assert.ok(
    capture.includes("Pops up at 9am"),
    "Capture must state the 9am pop-up and the Due today fallback",
  );
  assert.ok(
    capture.includes("Pick a date to be notified on"),
    "a notification with no date must be refused, not silently saved",
  );

  const today = read("src/screens/TodayScreen.tsx");
  assert.ok(today.includes("Due today"), "Today must show items due today");
  assert.ok(
    today.includes("notificationState"),
    "Today must reflect whether notifications are allowed (0.8.0)",
  );

  const person = read("src/screens/PersonScreen.tsx");
  assert.ok(person.includes("happenedDate"), "quick view must show the happened date");
  assert.ok(person.includes("Notify on"), "quick view must show the notification flag");
});

test("quick view capture: multi-select from a person's quick view, starting person pre-selected", () => {
  const capture = read("src/screens/CaptureScreen.tsx");
  // The picker was already multi-select for memories/events, but the
  // quick-view entry point must make that obvious and keep the
  // starting person selected while other people can be added.
  assert.ok(
    capture.includes("tap to add more people"),
    "the picker must say more people can be added",
  );
  assert.ok(
    capture.includes("Started from this person"),
    "a quick-view capture must say other people can be included too",
  );
  assert.ok(
    capture.includes("selectedPersonIds"),
    "Capture must track several people",
  );
  assert.ok(
    capture.includes("personId ? [personId] : []"),
    "the quick-view person must start selected",
  );
  const person = read("src/screens/PersonScreen.tsx");
  assert.ok(
    person.includes('onCapture(personId, "memory")'),
    "quick view must open capture for a memory",
  );
  assert.ok(
    person.includes('onCapture(personId, "event")'),
    "quick view must open capture for an event",
  );
});

test("dates are DD/MM/YYYY for the user, ISO in the store, and Due today uses the local date", () => {
  // The user types and sees 28/11/2026, never YYYY-MM-DD.
  const dates = read("src/lib/dates.ts");
  assert.ok(dates.includes("ukToISO"), "dates must convert DD/MM/YYYY to ISO");
  assert.ok(dates.includes("isoToUK"), "dates must convert ISO back for display");
  assert.ok(dates.includes("todayISO"), "today must come from the local date");
  assert.ok(
    dates.includes("getFullYear"),
    "todayISO must build the date from local parts, not UTC",
  );

  const capture = read("src/screens/CaptureScreen.tsx");
  assert.ok(capture.includes("ukToISO"), "Capture must convert typed dates to ISO");
  assert.ok(
    capture.includes("DD/MM/YYYY"),
    "Capture must label dates DD/MM/YYYY, not YYYY-MM-DD",
  );
  assert.ok(
    !capture.includes("YYYY-MM-DD"),
    "no YYYY-MM-DD text may be shown to the user in Capture",
  );
  // The notification option was effectively invisible: Capture opens
  // as Memory, which has no toggle and no date field, and nothing
  // said so. A memory must now say so, and the toggle must be there
  // for events and reminders from every entry path.
  assert.ok(
    capture.includes("Memories don"),
    "a memory must explain it has no notification, and where to find one",
  );
  assert.ok(
    capture.includes("Notify me on this date"),
    "the notification toggle must be offered for events and reminders",
  );

  const today = read("src/screens/TodayScreen.tsx");
  assert.ok(today.includes("todayISO"), "Today must use the local today");
  assert.ok(
    !today.includes("toISOString"),
    "Today must not use the UTC date for Due today",
  );

  const store = read("src/lib/store.ts");
  assert.ok(
    store.includes("Pick a date to be notified on"),
    "the store itself must refuse a notification with no date",
  );

  for (const file of [
    "src/screens/PersonScreen.tsx",
    "src/screens/GraphScreen.tsx",
  ]) {
    const screen = read(file);
    assert.ok(screen.includes("isoToUK"), `${file} must show dates as DD/MM/YYYY`);
    assert.ok(
      screen.includes("Happened ${isoToUK"),
      `${file} must show the happened date as DD/MM/YYYY`,
    );
  }
});

test("centre-node items: Just for me in Capture, Home and the graph", () => {
  const store = read("src/lib/store.ts");
  assert.ok(store.includes("addMemoryForCentre("), "store must save a memory on the centre node");
  assert.ok(store.includes("addEventForCentre("), "store must save an event on the centre node");
  assert.ok(
    store.includes("addReminderForCentre("),
    "store must save a thing to remember on the centre node",
  );
  assert.ok(
    store.includes("addMemoryForCentreAndPeople("),
    "a memory can be shared between the centre node and people",
  );
  assert.ok(
    store.includes("addEventForCentreAndPeople("),
    "an event can be shared between the centre node and people",
  );
  assert.ok(store.includes("centreQuickView("), "the centre node must have a quick view");
  assert.ok(store.includes("centreItems("), "the centre node must list its own items");
  assert.ok(
    store.includes("Just for me, or a person"),
    "saving with no owner at all must be refused, not silently saved",
  );

  const capture = read("src/screens/CaptureScreen.tsx");
  assert.ok(capture.includes("Just for me"), "Capture must offer Just for me");
  assert.ok(
    capture.includes("centreSelected"),
    "Capture must track whether Just for me is selected",
  );
  assert.ok(
    capture.includes("addMemoryForCentre"),
    "Capture must save centre memories through the store",
  );
  assert.ok(
    capture.includes("addReminderForCentre"),
    "Capture must save centre reminders through the store",
  );
  assert.ok(
    capture.includes("forCentre"),
    "Capture must be openable pre-targeted at the centre node",
  );

  const today = read("src/screens/TodayScreen.tsx");
  assert.ok(today.includes("Just for me"), "Today must show the centre node's own items");
  assert.ok(
    today.includes("centreQuickView"),
    "Today must read the centre quick view",
  );
  assert.ok(
    today.includes('onCapture("reminder", true)'),
    "Just for me must have its own Add for things to remember",
  );
  assert.ok(
    today.includes('onCapture("event", true)'),
    "Just for me must have its own Add for events",
  );
  assert.ok(
    today.includes('onCapture("memory", true)'),
    "Just for me must have its own Add for memories",
  );

  const lib = read("src/lib/graph.ts");
  assert.ok(lib.includes("justForMe"), "the graph filters must include Just for me");
  assert.ok(
    lib.includes("radius of 170"),
    "centre items must ring the centre inside the areas ring",
  );
  const graph = read("src/screens/GraphScreen.tsx");
  assert.ok(
    graph.includes("Just for me"),
    "the graph filter panel must offer Just for me",
  );
  assert.ok(
    graph.includes("just for me"),
    "the centre node detail must count its own items",
  );

  const types = read("src/lib/types.ts");
  assert.ok(types.includes("CentreQuickView"), "types must define the centre quick view");
  assert.ok(types.includes("forCentre"), "the capture screen must accept forCentre");
});

test("relationships between people: a label, quick view, and graph edge", () => {
  const store = read("src/lib/store.ts");
  assert.ok(
    store.includes("addRelationship("),
    "store must add a relationship between two people",
  );
  assert.ok(
    store.includes("removeRelationship("),
    "a relationship must be removable",
  );
  assert.ok(
    store.includes("relationshipsOf("),
    "a person must list their relationships",
  );
  assert.ok(
    store.includes("relationshipPhrases("),
    "relationships must be phrased plainly, from the right end",
  );
  assert.ok(
    store.includes("RELATIONSHIP_SUGGESTIONS"),
    "relationship labels must be offered as suggestions, never pre-filled",
  );
  assert.ok(
    store.includes("That relationship is already saved"),
    "the same relationship twice must be refused",
  );
  // Relationships are links, not structural edges: they must never
  // move anyone on the graph or pull nodes into a filtered view.
  assert.ok(
    store.includes("kept apart from the structural"),
    "relationships must be kept apart from structural edges",
  );

  const person = read("src/screens/PersonScreen.tsx");
  assert.ok(person.includes("Relationships"), "quick view must show relationships");
  assert.ok(
    person.includes("Add a relationship"),
    "quick view must be the one place to add a relationship",
  );
  assert.ok(
    person.includes("Or type your own"),
    "a custom relationship label must be typeable",
  );
  assert.ok(
    person.includes("Remove relationship"),
    "a relationship must be removable from the quick view",
  );

  const lib = read("src/lib/graph.ts");
  assert.ok(
    lib.includes("relationshipEdgesFor"),
    "the graph must draw a relationship only when both ends are shown",
  );
  const graph = read("src/screens/GraphScreen.tsx");
  assert.ok(
    graph.includes("relationshipEdgesFor"),
    "the graph screen must use the relationship edges",
  );
  assert.ok(
    graph.includes("relEdge"),
    "relationship edges must look different from structural edges",
  );
  assert.ok(
    graph.includes("relationshipPhrases"),
    "graph detail must show a person's relationships",
  );
});

test("link a person to an existing memory after it is saved — memories only", () => {
  const store = read("src/lib/store.ts");
  assert.ok(
    store.includes("linkMemoryToOwner("),
    "store must link a person to a memory that already exists",
  );
  assert.ok(
    store.includes("unlinkMemoryFromOwner("),
    "a memory link must be removable",
  );
  assert.ok(
    store.includes("memoryOwners("),
    "a memory must list who it is linked to",
  );
  assert.ok(
    store.includes("at least one person"),
    "removing the last owner of a memory must be refused",
  );
  assert.ok(
    store.includes("already linked to this memory"),
    "linking the same person twice must be refused",
  );
  assert.ok(
    store.includes("only memories can be linked"),
    "linking after creation must be memories only",
  );
  // Scope guard: events are deliberately not extended — only
  // memories can be linked to a person after they are saved.
  assert.ok(
    !store.includes("linkEventToOwner"),
    "events must not gain a link-after-creation method",
  );
  assert.ok(
    !store.includes("linkReminderToOwner"),
    "reminders stay single-owner and must not gain one either",
  );

  // The one place to do it is the memory's own row, in both lists
  // where memories are shown — a person's quick view and Home's
  // "Just for me" list — worded as who is in the memory, never as
  // a relationship, and with no label on the link.
  assert.ok(
    read("src/screens/MemoryRow.tsx").length > 0,
    "there must be one shared memory row component",
  );
  const row = read("src/screens/MemoryRow.tsx");
  assert.ok(
    row.includes("Who is in this memory?"),
    "the memory row must ask who is in the memory",
  );
  assert.ok(
    row.includes("linkMemoryToOwner"),
    "the row must link through the store",
  );
  assert.ok(
    row.includes("unlinkMemoryFromOwner"),
    "the row must unlink through the store",
  );
  const person = read("src/screens/PersonScreen.tsx");
  assert.ok(
    person.includes("MemoryRow"),
    "the person quick view must use the memory row for its memories",
  );
  const today = read("src/screens/TodayScreen.tsx");
  assert.ok(
    today.includes("MemoryRow"),
    "Today's Just for me memories must use the same memory row",
  );
  const graph = read("src/screens/GraphScreen.tsx");
  assert.ok(
    graph.includes("memoryOwners"),
    "the graph detail must show who a memory is linked to",
  );
});

test("graph screen: pinch zoom, pan, reset, expandable filters, tap to open", () => {
  const graph = read("src/screens/GraphScreen.tsx");
  assert.ok(graph.includes("PanResponder"), "graph must handle pinch and pan gestures");
  assert.ok(graph.includes("clampZoom"), "zoom must be clamped");
  assert.ok(graph.includes("Reset"), "graph must have a Reset button");
  assert.ok(graph.includes("resetView"), "Reset must return to the central node");
  assert.ok(graph.includes("zoomBy"), "graph must have zoom in/out controls");
  // Filters collapsed by default, behind one Filter button.
  assert.ok(graph.includes("filtersOpen"), "filters must be expandable");
  assert.ok(
    graph.includes("useState(false)"),
    "filter list must start collapsed",
  );
  assert.ok(graph.includes("Filter"), "graph must have a Filter button");
  assert.ok(graph.includes("Area"), "filters must cover areas");
  assert.ok(graph.includes("Person"), "filters must cover people");
  assert.ok(graph.includes("Kind"), "filters must cover node kinds");
  assert.ok(graph.includes("Clear"), "filters must be clearable");
  assert.ok(graph.includes("Focus"), "graph must offer focus on a node");
  assert.ok(
    graph.includes("onOpenPerson"),
    "tapping a person node must open their quick view",
  );
  assert.ok(graph.includes("layoutGraph"), "graph must use the deterministic layout");
  assert.ok(graph.includes("applyFilters"), "graph must apply the filters");

  const lib = read("src/lib/graph.ts");
  assert.ok(lib.includes("export function layoutGraph"), "layout must be exported");
  assert.ok(lib.includes("export function applyFilters"), "filtering must be exported");
  assert.ok(lib.includes("export function clampZoom"), "zoom clamp must be exported");
  assert.ok(lib.includes("MAX_ZOOM = 4.5"), "zoom must reach 4.5×");
  assert.ok(lib.includes("MIN_ZOOM = 0.3"), "zoom must go down to 0.3×");
  assert.ok(
    lib.includes("ancestors of every shown node"),
    "filtered items must keep their ancestors so the graph stays connected",
  );

  const app = read("App.tsx");
  assert.ok(app.includes('"graph"'), "App must have a graph screen");
  assert.ok(app.includes("GraphScreen"), "App must render the graph screen");
  assert.ok(
    app.includes('tab("Graph", "graph"'),
    "the tab bar must have a Graph tab",
  );
});

test("graph fixes: areas after creation, multi-person relationships, connected groups, richer quick capture", () => {
  const store = read("src/lib/store.ts");
  assert.ok(
    store.includes("removePersonFromArea("),
    "a person must be removable from an area after creation",
  );
  assert.ok(
    store.includes("addPersonToArea("),
    "a person must be addable to an area after creation",
  );
  assert.ok(
    store.includes("addRelationships("),
    "one relationship label must be saveable for several people at once",
  );
  const graph = read("src/lib/graph.ts");
  assert.ok(
    graph.includes("personClusterOrder"),
    "the graph must order people by their connected groups",
  );
  assert.ok(
    graph.includes("chooseBranchAngles"),
    "areas must be placed in the gaps between people",
  );
  const person = read("src/screens/PersonScreen.tsx");
  assert.ok(
    person.includes("Areas"),
    "a person's quick view must show their areas",
  );
  assert.ok(
    person.includes("tap more than one"),
    "the relationship form must offer more than one person",
  );
  const today = read("src/screens/TodayScreen.tsx");
  assert.ok(
    today.includes("What is it?"),
    "quick capture must offer what kind of item it is",
  );
  assert.ok(
    today.includes("Who is it for?"),
    "quick capture must offer who it is for",
  );
  assert.ok(
    today.includes("Text only — there is no voice recording."),
    "quick capture must still say plainly it is text only, not voice",
  );
});

test("graph repulsion: nodes repel so two can never sit on top of each other", () => {
  const graph = read("src/lib/graph.ts");
  assert.ok(
    graph.includes("export function repelNodes"),
    "the layout must have a deterministic repulsion pass",
  );
  assert.ok(
    graph.includes("export function minNodeDistance"),
    "the layout must know how far apart two nodes must sit",
  );
  assert.ok(
    graph.includes("export const NODE_SIZE"),
    "node sizes must be the single source of truth for drawing and layout",
  );
  assert.ok(
    graph.includes("repelNodes("),
    "layoutGraph must run the repulsion pass",
  );
  // The spread must grow with the number of children: a fixed
  // ±0.45 rad spread is what piled thirteen people in one area
  // on top of each other.
  assert.ok(
    !graph.includes("(indexInArea / (siblings.length - 1) - 0.5) * 0.9"),
    "people in one area must not be squeezed into a fixed 0.9 rad spread",
  );
  const screen = read("src/screens/GraphScreen.tsx");
  assert.ok(
    screen.includes("NODE_SIZE"),
    "the graph screen must draw nodes at the layout's sizes",
  );
  assert.ok(
    !screen.includes("const NODE_SIZE"),
    "the graph screen must not keep its own copy of the node sizes",
  );
  const tests = read("test/repulsion.test.mjs");
  assert.ok(
    tests.includes("thirteen people in one area"),
    "repulsion must be tested on the crowded-area shape",
  );
  // The 8-unit clearance stopped discs overlapping but left them
  // 8 units apart — about six screen pixels — so two nodes at the
  // minimum distance still looked like one blob. The clearance
  // must be a gap you can actually see.
  assert.ok(
    graph.includes("export const NODE_CLEARANCE = 40"),
    "the clearance between nodes must be a visible gap, not just anti-touch",
  );
  assert.ok(
    tests.includes("Jason's vault shape"),
    "repulsion must be tested on the reported vault shape, with a visible gap",
  );
  // Relationship labels used to render before the nodes, so a node
  // disc could hide a label — a label whose midpoint landed on a
  // node came out truncated, e.g. "Dr" for "Daughter". Labels must
  // render after the nodes.
  assert.ok(
    screen.includes("relLabels"),
    "relationship labels must be rendered separately from the lines",
  );
  assert.ok(
    screen.indexOf("{relLabels}") > screen.indexOf("placed.map"),
    "relationship labels must render after the nodes, never under them",
  );
  // The version in Settings must agree with app.json and package.json,
  // so the build on the phone can always be told apart from the last.
  const version = read("src/lib/version.ts");
  const appJson = JSON.parse(read("app.json"));
  const packageJson = JSON.parse(read("package.json"));
  const match = version.match(/APP_VERSION = "([^"]+)"/);
  assert.ok(match, "the app version must be declared in one place");
  assert.equal(
    appJson.expo.version,
    match[1],
    "app.json version must match the version shown in Settings",
  );
  assert.equal(
    packageJson.version,
    match[1],
    "package.json version must match the version shown in Settings",
  );
  const settings = read("src/screens/SettingsScreen.tsx");
  assert.ok(
    settings.includes("Version {APP_VERSION}"),
    "Settings must show the app version so the build on the phone can be identified",
  );
});
