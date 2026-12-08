# MemoryVault

A local-first memory vault. You are the centre node.

## The idea

Most notes apps are a flat list. MemoryVault is a small graph, built around
people you actually need to remember things for:

```
You
├── Home
│   ├── A family member
│   │   ├── Memories together
│   │   ├── Events (birthdays, anniversaries)
│   │   └── Things to remember for them
│   └── Another family member
└── Work
    ├── People
    └── Projects
```

The vault starts **empty** — no centre node, no people, no demo data.
You set the centre node up yourself and add people yourself in the app.
Nothing is ever pre-filled with names.

Every person gets a **quick view** — one screen answering:
*“What should I remember for this person?”*
Key dates, things to remember, recent memories together, and upcoming events.

## Principles

- **Local-first.** Your memories live on your device. No account, no cloud
  sync required.
- **Small on purpose.** This is a fresh start, not a port of an old project.
  If a feature does not help you remember something about a person, it does
  not belong here.
- **Protected by default.** Exports are protected ZIP archives, gated by
  biometrics / device passcode. A lost passphrase cannot be recovered — the
  app never stores it.

## Stack

| Part | Technology |
|---|---|
| Graph core, export | Rust (`rust-core/`) — no other languages, no FFI bridges |
| Mobile app | Expo SDK 58 / React Native 0.88.1 / React 19.3.0 / TypeScript (`mobile/`) |

Versions checked 28 November 2026: Expo SDK 58 is the current stable SDK
(React Native 0.88.1, React 19.3.0); Rust 1.100.1 is the current stable
toolchain. The scaffold deliberately uses SDK 58, not an older SDK, because
Expo Go only supports the latest SDK.

## Layout

```
rust-core/     Rust graph core: nodes, relationships, person quick-view
mobile/        Expo app: Home (empty-vault setup, areas of life), person
               quick-view, graph screen (pinch zoom, pan, filters, reset),
               capture saving through the store, saved durably on the phone
               (src/lib/store.ts mirrors the Rust graph model;
                src/lib/graph.ts is the deterministic layout + filters)
.github/       CI: cargo test + fmt, mobile typecheck, and an Android
               release APK build (see "Getting the APK" below)
```

## Features — planned, in order

1. Person quick-view ✅ — reminders first, then events, then memories; capture saves through the store and only confirms after the write succeeds
2. Capture a memory / event / reminder, linked to a person ✅ (lands with the quick view)
3. Centre-node graph ✅ — separate Graph screen: pinch zoom (0.3×–4.5×), drag to pan, Reset returns to the central node, filters by area / person / kind behind one expandable Filter button (collapsed by default), tap a person node to open their quick view, Focus centres a selected node, full/short label modes. Areas of life (secondary nodes) are added by the user — Work and Home offered as suggestions, never pre-added — and a person can sit under more than one area (e.g. Home and Work): the graph places them between their areas, with an edge to each, and each area counts them. A person can also be added to (or removed from) an area after they were created, from the Areas section in their quick view — removing their last area just leaves them with no area. The Areas section on Home is collapsed by default — one compact row of chips — so it is not a long list to scroll past. Connected groups stay together on the graph: people linked by relationships, or by a shared memory or event, are ordered next to each other around the ring instead of in creation order, so relationship lines are short chords instead of long lines crossing the centre; areas are placed in the gaps between people, so adding an area after people exist never drops it on top of a node or a connection. Nodes also repel each other: after the ring placement, a deterministic repulsion pass pushes any two nodes apart until they are at least their combined radii plus a visible 40-unit clearance apart, so two nodes can never sit on top of each other — or so close they look like one blob — and people sharing one area spread wider as more of them are added, instead of piling up. Relationship labels render on top of the nodes, so a node disc can never hide a label. A node may leave its exact ring radius to avoid an overlap, but it stays anchored near its placed position and the centre node never moves. When an area gets crowded, its people wrap the full circle around their area node instead of bunching into an arc, and the circle grows with headcount so the spacing stays the same; the area node moves out to the centre of that circle. Relationship labels are hidden until the graph is zoomed to 1.6× or more, so a dense web is not a wall of label pills at the default zoom — the selected node's detail always shows its labels in full. Home shows the app version (0.3.0) under the title, so the build on the phone can always be told apart from the last.
4. Optional dates and notifications ✅ — dates are typed and shown as DD/MM/YYYY (e.g. 28/11/2026), validated as real calendar dates, and stored as ISO internally. A memory, event or thing to remember can carry an optional happened date (when it actually happened, blank by default, shown in the quick view and graph detail as e.g. "Happened 25/12/2026"). Reminders and events can carry an optional notification on their date, off by default — the toggle is shown when adding an Event or a Thing to remember from Home or from a person's quick view (memories have no notification, and Capture says so), and a notification with no date is refused. Honest limit: the notification is a stored preference surfaced in the app on the day (a "Due today" section on Home, using the phone's local date) — it is **not** a scheduled system notification yet, so nothing pops up while the app is closed. System notifications need a notification library, which is not built yet (persistence, which they also need, is built — see item 8).
5. Just for me — items on the centre node ✅ — a memory, event or thing to remember can be saved with no person attached, directly on the centre node. Capture offers a "Just for me" chip first; Home shows a "Just for me" section in the same order as a person quick view (things to remember, then events, then memories), each with its own + Add. The graph rings centre items around the centre node (radius 170, inside the areas ring), with a "Just for me" filter, and "Due today" includes centre items dated today with the notification on. A memory or event can also be shared between the centre node and one or more people as one shared item, appearing in both quick views; reminders stay single-owner — either Just for me, or one person.
6. Relationships between people ✅ — a relationship links two people (either end may be the centre node) with a label such as Wife, Daughter, Son, Mother, Father, Brother, Sister, Partner, Friend or Colleague, or a custom label typed by the user. Added from a person's quick view ("… is the ___ of …"), shown there in plain words ("Wife of …", "… is the daughter of …") and removable from the same place. One label can be given to several people at once — pick the label once, tap more than one person, and one relationship is saved per person (a mother of two children, entered once); if the relationship already exists for one of them, that one is skipped and the others are still saved. Nothing is ever inferred or pre-filled. On the graph a relationship is a thicker amber line between the two people, labelled on the line (readable when zoomed in) and always in the selected-node detail; it is drawn only when both ends are shown, and it affects the order of people around the ring (linked people sit next to each other); a node may leave its exact ring radius to avoid an overlap, as item 3 says.
7. Link a person to an existing memory ✅ — a memory can only be linked to several people at creation, through Capture's picker; afterwards, tap the memory itself — in a person's quick view or in Home's "Just for me" list — to open "Who is in this memory?": the people (and "Just for me") already linked, each removable, and chips for everyone else in the vault to add. The memory stays one shared node, so it then appears in that person's quick view and under them in the graph, exactly as if they had been picked at creation, and the graph detail shows who it is with ("With …"). This is a plain link, not a relationship — no label on it, and worded differently on purpose. Linking the same person twice is refused, and a memory must keep at least one owner, so removing the last one is refused. Memories only: events are not extended, and reminders stay single-owner.
8. Persistence, protected ZIP export + export history, biometric gates ✅ — **Persistence:** the vault is saved durably on the phone (AsyncStorage, offline, no cloud) after every change, and loaded again when the app opens, so it survives restarts, reboots and app updates. The vault still starts empty on a genuinely fresh install — nothing is seeded. Capture only says "Saved." after the durable write succeeds. If the saved vault cannot be read, the app says so on Home, deletes nothing, and blocks saving over it until the user deliberately chooses "Start fresh". **Protected ZIP export:** from Home's "Backup & export" section, type a password (twice, at least 4 characters) and export the whole vault as a password-protected ZIP (`memoryvault-backup-YYYYMMDD-HHmm.zip`) containing `vault.json` (the whole vault as readable JSON) and a README. The password is never stored anywhere. The ZIP is handed to the system share sheet, so the user chooses where it goes — nothing is uploaded by the app. Honest limit: the ZIP uses the traditional ZipCrypto format, which every unzip tool can open with the password but is older and weaker than AES-256; and the app cannot import a ZIP back in yet — export is a backup you can read, restore is not built. **Export history:** every export is logged on Home with its date and time and counts of what was in the vault (people, memories, events, reminders, relationships) — counts only, never the contents. **Biometric gates:** the "Vault lock" section on Home turns fingerprint / face unlock on or off. Off by default. When on, the app asks for a fingerprint or face (or the device PIN / pattern as fallback) when it opens, and again before an export. If the phone has no biometrics set up, the gate is not enforced and the app says so plainly — the lock must never lock the owner out of his own data.
9. Edit and delete, with Undo ✅ — any memory, event or reminder has an Edit button: fix a typo, change a date (DD/MM/YYYY, validated as before), change the notification, or add tags. Saving says "Saved." only after the durable write succeeds. Deleting asks first, and for a shared memory or event offers two named choices — "Remove for {person} only" (the item stays for everyone else) or "Delete for everyone". Deleting a person is a two-step confirm (their own items go, shared items stay for their other owners); deleting an area removes only the area. After a delete or an unlink, a blue Undo banner above the tab bar offers 30 seconds to put it back exactly as it was. The last-owner rule still holds — a memory cannot lose its last owner — and reminders stay single-owner.
10. Search ✅ — a Search tab on the tab bar: one plain-text box, searched offline over the persisted vault. It matches titles, notes and tags of memories, events and reminders, and people by name. Tag chips underneath (most used first) search by tag when tapped. Each result shows what it is, who it belongs to ("Just for me", a person, or several names for a shared item), its date and its tags; tapping one opens the owner's quick view.
11. Quick capture ✅ — a one-line text entry on Home ("Quick capture"): type a line, pick who it is for (Just for me and/or one or more people), what it is (Memory, Event, or Thing to remember — a reminder belongs to one person only), and a date if it needs one (happened date for a memory, date for an event, due date for a reminder, all DD/MM/YYYY), plus the notification toggle for events and reminders; tap "Save" and it is saved at once, listed under "To tidy up" until you open it in the Edit screen and tidy it — link people, add a date or tags — which clears the flag. It persists like everything else. Text only — there is no voice recording in this version, and the app says so plainly.
12. "On this day" ✅ — on Home, memories whose happened date falls on today's day and month in a past year, newest year first, each labelled with how many years ago. Memories with no happened date have no day to match, so they never appear here — they are still findable by search and in quick views.
13. Favourites / pinned ✅ — pin one memory per person to the top of their quick view (pinning another for the same person unpins the first). A shared memory pinned for one owner is pinned for all of them, because it is one node. Pinned memories show "★ Pinned" in their row and in the graph detail, and can be unpinned. Pinning persists.
14. Tags ✅ — a light way to group memories across people without a new area or person: type a tag (e.g. "holiday", "firsts", "funny") on a memory, from its row or the Edit screen. Tags show in the memory row, in search results and in the graph detail; search finds them; the Search screen lists every tag in the vault, most used first. Nothing is pre-filled — suggestions come only from tags already in the vault.
15. Birthdays and recurring dates ✅ — an event can repeat every year ("Repeats every year" in Capture and in the Edit screen). It is stored as one node with a recurrence rule, not a copy per year, and shows as "Every year on DD/MM" in the quick view and graph detail. When its notification is on, it appears in Home's "Due today" every year on the day; with the notification off it never does. It sorts in the quick view by its next occurrence. In-app only, like the existing notification toggle — real scheduled notifications that pop up while the app is closed are planned for later, not built yet.
16. Full-circle crowded areas, growing circle, labels hidden until zoomed ✅ — see item 3.
17. Family tree builder ✅ — a dedicated "Add family" screen from Home (or from the family tree): pick who the family is built around — you as the centre node by default, or anyone else — then add relatives by slot (Partner, Parents, Children, Brothers and sisters, Grandparents, Aunts and uncles, Nephews and nieces, Cousins). Typing a name and confirming creates the person AND the relationship in one action; someone already in the vault can be linked instead, so they are never duplicated, and a same-name warning appears when a typed name matches someone already there. Labels come from the slot (Mother/Father, Son/Daughter, Brother/Sister, Grandmother/Grandfather, Auntie/Uncle, Nephew/Niece, Cousin, Wife/Husband/Partner) — there are no plain "Child" or "Sibling" labels. People added in a session go into the focal person's areas by default, changeable per session, and the session list lets each added person be removed again. Everyone added here joins the family tree. Everything created is ordinary vault data, so the graph, search, quick views, persistence, ZIP export and Undo all work unchanged. The tree is entered locally, by hand — no import of any kind.
18. Family tree membership and pedigree view ✅ — each person is either on the family tree or not, shown in their quick view with a toggle; the centre node is always on it. A person can be connected by relationships and memories without being on the tree, and can join it later. Taking someone off the tree never deletes them or anything of theirs. When a relationship is added that would bring someone onto the tree — marrying or partnering someone on the tree, or a parent/child link to someone on the tree — the app asks first ("Add {name} to the family tree?") and never adds anyone silently. The pedigree view (a "Tree" tab) shows generations top-down as a normal family tree — great-grandparents at the top, then grandparents, parents, the focal person's generation, children, grandchildren and beyond as they are added, partners seated beside their person — with earlier generations expandable, and only tree members shown. Tap a person to open their quick view. Old vaults load with everyone off the tree except the centre node, so nothing is silently put on it by the update.
19. Multiple vaults — one app, several separate vaults (e.g. personal, then research or other uses), each with its own centre node and data. Planned for later; **not built yet**. The first vault is the personal one, set up by the user in the app.

Deliberately **not** in this project: Common Lisp / Clojure / Mercury
bridges, research / evidence-review tooling, knowledge-exchange features.
Those were part of the old project and are out of scope here.

Later, exploratory only — **not built, not started**: connections to
ChatGPT, Gemini and similar chat apps, so chats there could
automatically populate the graph. This is an idea to explore way
later, not a feature to build now.

## Getting the APK

Every push to `main` builds a release APK in CI (no EAS account or
token needed — it runs `expo prebuild` and builds with Gradle, the
same approach the old project used). To install it on a phone:

1. Open the repo on GitHub → **Actions** tab → the latest **CI** run.
2. Open the **Build Android release APK** job.
3. Download the **memory-vault-release-apk** artifact at the bottom
   of the run page, unzip it, and install `app-release.apk` on the
   phone. Artifacts are kept for 30 days.

You can also trigger a build manually from the Actions tab
(CI → **Run workflow**). The APK is signed with the debug keystore,
so it is for trying the app out, not for a store release.

Note on CI failures: GitHub web uploads commit per folder, so one
logical change can land as several commits. An intermediate commit
can be an incomplete state — e.g. App.tsx importing GraphScreen
before GraphScreen.tsx landed — and its CI run fails, while the
final commit builds fine. A red run on an intermediate commit is
not, on its own, a bug in the code; check the latest commit on main.

## Developing

```bash
# Rust core
cd rust-core
cargo test

# Mobile app
cd mobile
npm install
npx expo start
npx tsc --noEmit
```

## Licence

MIT — see [LICENSE](LICENSE).
