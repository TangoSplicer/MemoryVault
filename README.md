# MemoryVault

A local-first memory vault. You are the centre node.

Current version: **0.9.0** (shown in large text in Settings, so the
build on your phone can always be told apart from the last one).

## The idea

Most notes apps are a flat list. MemoryVault is a small graph, built
around people you actually need to remember things for:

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

Every vault starts **empty** — no centre node, no people, no demo
data, nothing pre-filled with names. You set the centre node up
yourself and add people yourself in the app. Area names such as Work
and Home are offered as suggestions only; tapping one fills the box,
it never adds anything by itself.

Every person gets a **quick view** — one screen answering "what
should I remember for this person?": things to remember first, then
upcoming events in date order, then recent memories, each with its
own + Add. The centre node has the same quick view for items that
are just for you.

## Principles

- **Local-first.** Your vaults live on your phone. No account, no
  cloud, no network calls, no server.
- **Small on purpose.** This is a fresh start, not a port of an old
  project. If a feature does not help you remember something about a
  person, it does not belong here.
- **Honest limits.** Where something is not built, or is weaker than
  it sounds, the app and this README say so in plain words instead
  of pretending.

## Stack

| Part | Technology |
|---|---|
| Mobile app | Expo SDK 58 / React Native 0.88.1 / React 19.3.0 / TypeScript (`mobile/`) |
| Graph core | Rust (`rust-core/`) — the model the TypeScript store mirrors; tested in CI, not linked into the app by FFI |

No Lisp, Clojure or Mercury bridges.

## Layout

```
rust-core/     Rust graph core: nodes, relationships, person quick view
mobile/        Expo app (src/lib is pure, Node-tested logic;
               src/screens is the UI; src/components is shared UI)
.github/       CI: cargo fmt + test, mobile typecheck + tests, and an
               Android release APK build (see "Getting the APK")
```

The tab bar is Today, People, Graph, Tree, Search, Settings and +.

## What the app does

### People, areas and families

- Areas of life under the centre node; a person can sit in more than
  one area, and can be added to or removed from an area after they
  were created.
- Family groups owned by a person (a separate household under them),
  with members who can join or leave from their quick view.
- Relationships between two people — either end may be you — with a
  label you pick or type (Wife, Mother, Cousin, Friend, …). Nothing
  is inferred and nothing is pre-filled. One label can be given to
  several people at once.
- A family-tree builder: pick who the family is built around, then
  add relatives by slot (Partner, Parents, Children, Brothers and
  sisters, Grandparents, Aunts and uncles, Nephews and nieces,
  Cousins). Typing a name creates the person and the relationship in
  one action; someone already in the vault can be linked instead of
  duplicated, with a same-name warning. The tree is entered locally,
  by hand — there is no import of any kind.
- Tree membership is per person: someone can be connected by
  relationships and memories without being on the tree. When a
  relationship would bring someone onto the tree, the app asks first
  and never adds anyone silently.

### Memories, events and things to remember

- Capture a memory, event or thing to remember for one person,
  several people at once, or just for you. A shared memory or event
  is one item linked to everyone selected, not a copy each.
  Reminders belong to one owner.
- Link a person to an existing memory afterwards from the memory's
  own row ("Who is in this memory?"). Memories only — events and
  reminders are not extended that way, and a memory must keep at
  least one owner.
- Dates are typed and shown as DD/MM/YYYY, validated as real
  calendar dates, and stored as ISO internally. Items can carry an
  optional happened date; events can repeat every year.
- Edit and delete, with Undo: deleting asks first, a shared item
  offers "remove for this person only" or "delete for everyone",
  and an Undo banner offers 30 seconds to put a delete back exactly
  as it was.
- Quick capture: one line of text from Today, tidied up later in
  Edit. Text only — there is no voice recording, and the app says so.
- Pin one memory per person to the top of their quick view; tag
  memories; "On this day" shows memories from this date in past
  years.
- Photos on people, the centre node and memories, picked from the
  phone and downscaled before storing. A person photo shows in
  their quick view and on their family-tree card; a memory photo
  shows as a thumbnail and larger when the row is opened. Photos
  stay on the phone, inside the vault, and ride inside the
  protected export. A stored photo is capped at about 300 KB, so a
  very large vault of photos can make the vault file big.
- Share a single memory through the system share sheet: title,
  happened date, who it is with, note, tags and photo — never the
  whole vault. With a photo it shares as one self-contained HTML
  file so the words and the picture stay together.

### Graph

- A separate, explorable Graph screen: pinch to zoom (0.3×–4.5×),
  drag to pan, Reset back to the centre node, Fit to frame what is
  placed (a very large vault may still need panning at the 0.3×
  minimum zoom), and a minimap you can tap to jump.
- Three layouts — Radial, Hierarchy and Cluster — with filters by
  area, family group, person, kind and "just for me" behind one
  expandable Filter button. Filter choices combine as "any of
  these" (a union), and a filtered graph always keeps ancestors,
  so nothing floats without its person and area.
- Collapsible areas/groups, a focus mode showing one person's
  connections one or two hops out, and semantic zoom: items appear
  from 0.8×, relationship labels from 1.6×, notes from 2.5×.
- Edges are curves on an SVG surface: structural edges are subtle
  blue, relationships are stronger amber with an arrowhead pointing
  to the other person. Several edges between the same pair are
  offset so they do not sit on top of each other.
- **Saved views:** save the graph as it is — filters, layout, zoom,
  pan and label mode — under a name you choose, and reopen it in
  one tap. Collapse, focus mode and a highlighted path are not
  saved; reopening a view clears them. Rename or delete from the
  same panel. Views belong to the vault they were saved in.
- **How connected?** Pick two people and the shortest chain of
  saved relationships between them is listed in plain words and
  highlighted in gold on the graph. Relationships are walked either
  way, but each step keeps its true direction. If no chain connects
  them, the app says so plainly.

### Family tree

- A pan/zoom canvas with the same interaction as the Graph. Two
  orientations: Vertical (ancestors above, descendants below,
  everyone on the tree) and Pedigree (you or the focal person on
  the left, direct ancestors only, each earlier generation further
  right).
- Person cards with photo or initials, birth/death years,
  family-group badge and how they relate to the focal person.
  Partners sit beside their person; siblings are in age order.
- Grow-a-line arrows reveal one more generation per tap; collapse
  by parent or by generation; ancestors/descendants filter;
  spouses' families toggle; Find in tree; re-root on anyone; Home
  re-roots on you; minimap.
- **Export / print:** share exactly the tree as shown — current
  focal person, orientation, filters and collapses — as an SVG
  image, or as one printable HTML file to print or save as PDF
  from a browser. Honest limits: SVG is a vector image, not a PNG
  and not a PDF; people hidden on screen are not in the file.

### Search and timeline

- Search titles, notes and tags of memories, events and things to
  remember, and people by name, offline over the vault as it is.
  Kind and family-group filters narrow the hits; tag chips search
  by tag.
- **Timeline of family events:** births, deaths, dated events and
  memories with a happened date, oldest first, narrowable to one
  area or family group. Anything undated is left out and the screen
  says so. Relationships, marriages included, have no date in the
  app, so they cannot be placed on the timeline and no date is
  guessed for them. A yearly event appears once, on its saved date.

### Notifications

- An event or thing to remember can carry a notification on its
  date, off by default. With the phone's permission, a local system
  notification is scheduled for 9:00am on the date — yearly for a
  yearly event — across every vault, so it pops up even while the
  app is closed. These are local notifications only: no push token,
  no server.
- Honest limits: there is no time picker, so it is always 9am;
  switching a notification on after 9am on the day itself means no
  pop-up that day. If permission is denied there is no pop-up and
  the app says so; the "Due today" section on Today is the fallback
  either way. A scheduled notification shows its title even if that
  vault is locked.

### Vaults, persistence, export and lock

- **Multiple vaults:** fully separate vaults — your own first, then
  research or other uses — each starting empty with its own centre
  node, people, items, saved views, lock and export history.
  Create, rename, switch and delete them in Settings; the last
  remaining vault cannot be deleted.
- **Persistence:** each vault is saved durably on the phone a
  moment after every change (a short debounce batches rapid edits)
  and loaded when the app opens, so it survives
  restarts, reboots and app updates. Capture only says "Saved."
  after the durable write succeeds. If a saved vault cannot be
  read, the app says so, deletes nothing, and blocks saving over it
  until you deliberately choose "Start fresh".
- **Protected ZIP export:** export the open vault as a
  password-protected ZIP (password typed twice, at least 4
  characters, never stored) containing the vault as readable JSON,
  any photos as image files, and a README. The ZIP is handed to the
  system share sheet — nothing is uploaded by the app. Creating an
  export file is logged with its date, time and counts only, never
  contents; the phone does not tell the app whether you then saved
  the file or cancelled the share sheet.
  Honest limits: the ZIP uses the traditional ZipCrypto format,
  which every unzip tool can open with the password but is older
  and weaker than AES-256; and the app cannot import a ZIP back in
  yet — export is a backup you can read, restore is not built.
- **Vault lock:** fingerprint / face unlock to open a vault, off by
  default, per vault, with the device PIN or pattern as fallback.
  If the phone has no biometrics set up, the gate is not enforced
  and the app says so plainly — the lock must never lock the owner
  out of their own data.

## Deliberately not built

- Anything cloud or server-side: no account, no sync, no push
  notifications, no uploads.
- Import of any kind — no family-tree import, and no restoring a
  ZIP back into the app yet.
- A free-form draggable graph where you place nodes by hand.
- Voice notes, and AI / chat connections. Connecting chat apps so
  chats there could populate the graph is an exploratory idea for
  way later — not built, not started.
- Store-ready signing: the APK is signed with the debug keystore
  for testing, not for a store release.

## Getting the APK

Every push to `main` builds a release APK in CI (no EAS account or
token needed — it runs `expo prebuild` and builds with Gradle). To
install it on a phone:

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
can be an incomplete state — e.g. App.tsx importing a screen before
that screen landed — and its CI run fails, while the final commit
builds fine. A red run on an intermediate commit is not, on its
own, a bug in the code; check the latest commit on main.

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
npm test
```

## Licence

MIT — see [LICENSE](LICENSE).
