# Nexus mobile

The native Nexus app for iOS and Android: Expo SDK 58, React Native 0.88 with the New
Architecture, and Expo Router with native tabs and stacks. It talks to the same server and API as
the web app in `apps/web`. Shared logic comes from `@nexus/core`: markdown parsing, links, search
query parsing, diff and three-way merge, API types, the graph view model and JSON Canvas.

## Run it

```bash
pnpm install                                       # at the repo root
pnpm --filter @nexus/mobile android                # dev build on an emulator or device (expo run:android)
pnpm --filter @nexus/mobile ios                    # needs Xcode on macOS
pnpm --filter @nexus/mobile web                    # web target, for layout checks only
```

- **Dev build required.** The app uses native modules that Expo Go does not ship (menus,
  keyboard controller, WebView for the editor), so Expo Go cannot run it.
- **Generated native folders.** `android/` and `ios/` are produced by `expo prebuild` from
  `app.config.ts` and are not committed.
- **Server address.** The app signs in to `https://nexus.syahrulapriansyah.com` by default. On
  the sign-in screen, Server → Change points it at another Nexus server.
- **Plain http.** A plain `http://` address is accepted only for a host on your own network, for
  example `http://10.0.2.2:3000` (a local dev server as seen from the Android emulator).
- **Sign-up.** The app only signs in. Accounts are created on the web while the server allows
  sign-up (`NEXUS_ALLOW_SIGNUP`).

### Checks

```bash
pnpm --filter @nexus/mobile typecheck
pnpm --filter @nexus/mobile lint
pnpm --filter @nexus/mobile test           # Jest + React Native Testing Library
pnpm --filter @nexus/mobile check:hermes   # @nexus/core regexes compile with hermesc
pnpm --filter @nexus/mobile export:check   # bundles for android, ios and web
```

- `.github/workflows/mobile.yml` runs all five checks on any change under `apps/mobile` or
  `packages/core`. The web CI (`ci.yml`) ignores `apps/mobile/**`.
- **Core self-check.** In a dev build, Settings → Core self-check runs the `@nexus/core` regex
  checks on the device's own engine. Those checks cover lookbehind and `\p{…}` escapes, and the
  screen reports whether the engine is Hermes.

## Architecture

```
src/
  app/            routes (Expo Router). (tabs)/ = Notes, Search, Today, Settings; sheets at the root
  api/            HTTP client (client.ts) and API types (types.ts, mostly re-exported from @nexus/core)
  auth/           Better Auth Expo client, session cookie in SecureStore, server address
  data/           TanStack Query hooks, the repository seam, NoteSession (autosave + merge), vault store
  editor/         CodeMirror 6 DOM component and its bridge contract, native keyboard toolbar
  live/           /api/vault/events over expo/fetch streaming, SSE parser, change planner
  components/     UI built from theme tokens (rows, states, fields, buttons, sheets' parts)
  theme/          tokens from DESIGN.md, light/dark provider, navigation theme, fonts
  lib/            pure helpers (tree, dates, names, snippets, properties, prefs)
  graph/          graph screen engine: d3-force layout, Skia picture recording, settings per vault
  canvas/         canvas editing on the shared @nexus/core reducer, card placement
  assistant/      assistant chat state (streaming turn, history selection)
```

### Navigation

- **Bottom bar.** Native tabs for Notes, Search, Today and Settings, the phone layout from
  `DESIGN.md`. Each tab has its own native stack.
- **Notes and sheets.** A note opens full screen on the root stack, so the editor gets the whole
  height. Backlinks, properties, compare, vaults, naming, move and server are native form sheets.
- **New desktop panes.** A new pane from the web app becomes either a root-stack screen (full
  views such as the graph, canvas or history) or a form sheet (side panels and dialogs).
  `app/_layout.tsx` is the one place routes are declared.
- **Tab groups.** Web tab groups map to the recent notes in the quick switcher (see the matrix below). The phone
  shows one note at a time and keeps a history of the notes you open.

### Data layer

- **Repository seam.** Screens never call `fetch`. They use the hooks in `data/hooks.ts`, which
  call a `NotesRepository` (`data/repository.ts`).
- **Two implementations.** On iOS and Android the `DataProvider` uses `localFirstRepository`
  (`data/local/repository.ts`). The web target, a layout check, uses `remoteRepository(api)`,
  where every read is an API request. Both are cached by TanStack Query. Query keys start with
  the vault (`data/keys.ts`), so switching vaults never shows another vault's data. Queries and
  mutations run with `networkMode: "always"`, because the device's copy answers without a
  connection.

- **Autosave.** `NoteSession` (`data/note-session.ts`, unit tested) follows the web workspace's
  rules:
  - Every save sends the version it was based on.
  - A 409, or a live change that arrives while you type, is merged line by line with
    `@nexus/core/merge3`.
  - Edits to the same line open the compare sheet.
  - A save the local-first repository queued (offline) answers `queued`. The base stays the
    server version until the outbox has sent it, and the text the server then holds settles
    the note to "Saved".
  - A conflict the outbox held while syncing is shown with the user's text (`restoreConflict`).
- **Changes from sheets.** Properties, templates and attachments change a note's text outside
  the editor. They call `useNoteEdit()` (`data/note-edit.ts`): an open note (registered in
  `data/open-notes.ts`) takes the change through `NoteSession.edit`, so the editor shows it and
  autosave sends it (queued in the outbox offline; live, the editor applies it as the smallest
  edit, which goes into the shared document and the collaboration service saves it). A closed
  note is read and saved through the repository, so it queues offline too. Version history
  restores on the server (it needs a connection and waits while edits are queued), then hands
  the server's note to the open session.
- **Feature APIs.** History, shares, bookmarks and attachments have their own modules in
  `src/api/` over `api.request` (same session, vault header and errors as the core client).
  Uploads use React Native's XMLHttpRequest: the global fetch is expo/fetch, whose FormData takes
  Blobs only.

### Offline (local-first)

`data/local/` holds the device's copy of the vault, in the same shape as the web app's offline
mode (IndexedDB plus service worker) but in SQLite:

- **The store (`store.ts`, `schema.ts`).** One `expo-sqlite` database per server and user
  (`databaseName` in `offline.ts`); every row is keyed by vault. It holds:
  - the server's notes (path, version, content, frontmatter) and folders;
  - links and tags for backlinks and `tag:` search;
  - an FTS5 index (`unicode61`, accents removed) of the text as this device sees it, queued edits
    included;
  - small per-vault values: the outbox, save bases, held conflicts, ids of notes created offline,
    the last sync time, the vault list.

  Signing out closes the database and deletes the file, outbox included (`wipeOffline`, called
  from `auth.tsx`).
- **Sync (`sync.ts`, one `VaultSync` per open vault).**
  - **Pull:** `GET /api/notes` gives paths and versions. Notes the server no longer has are
    dropped. Notes whose version moved are read with `POST /api/notes/batch`, 100 per request;
    an older server without that route is read note by note.
  - **When it pulls:** on start, on reconnect, on every `/api/vault/events` batch or resync,
    when the app returns to the foreground, and when a screen asks for data more than 30 s after
    the last pull.
  - **Push:** the outbox replays oldest edit first with `@nexus/core/offline`, the same code the
    web app runs:
    - edits are coalesced;
    - a note created offline gets a temporary id, mapped to the server id once it is created;
    - folder renames and deletes are checked against the server's tree;
    - a server error retries with backoff (3 s doubling to 60 s), and losing the connection
      waits for the next reconnect.
  - **Queued saves on replay:** a save is sent against the version it was written on. If that
    version is gone (409), it is merged line by line with the server's text (`merge3`, using the
    base text kept when the edit was queued). Same-line edits are held as a conflict.
- **Reads and writes (`repository.ts`).**
  - **Reads:** come from the copy with the outbox applied on top. Opening a note whose content is
    not on the device yet reads it at once when online.
  - **Edits:** an edit goes straight to the server when it can be reached and nothing of that note
    waits in the outbox. Otherwise it queues: offline, behind earlier queued edits of the same
    note, or when the request fails without an answer.
  - **Search:** asks the server online. Offline it runs on the device: FTS5 narrows the notes,
    then the server's query syntax (`@nexus/core/search-query`) is evaluated in TypeScript
    (`search.ts`). Supported: words, phrases, `OR`, `-`, `tag:`, `path:`, `file:`,
    `[prop:value]`, `line:`, `section:`, `task:` and `/regex/`. Not supported: stemming and the
    typo fallback.
- **Connectivity (`connectivity.ts`).** The network state from `expo-network` says when there is
  no connection at all. A request that gets no answer marks the server unreachable even on Wi-Fi.
  While unreachable, the app probes `GET /api/vault` every 15 s, and any answer counts.
- **What the user sees.**
  - **Status line:** `SyncBanner` above the notes list shows "Offline · showing what’s on this
    device", the number of changes waiting, or notes that need a choice.
  - **Note status line:** says "Saved on this device · syncs when online" for a queued save.
  - **Search caption:** says when results came from the device.
  - **Held conflicts:** open the compare sheet as soon as the note is opened.

### Synced preferences

- **What syncs.** Daily notes (folder, name format, week start), templates and properties (template
  folder, daily template, date and time formats, how properties show, property types) and
  attachments (location, folder, link format, listing). Shapes, defaults and cleaning live in
  `@nexus/core/preferences`; device choices (theme, layout, focus mode) stay on each device.
- **Server.** One JSON document per user in `user_preference` (migration 0012), read and patched
  per section through `GET/PATCH /api/preferences`.
- **Web.** The stores keep a localStorage copy for instant and offline reads, and
  `prefs/prefs-sync.ts` reconciles them: the first load uploads existing browser values when the
  server has none, a local change is sent after a short pause, and returning to the tab refetches.
- **Phone.** `data/preferences.ts` (TanStack Query, optimistic patch) with the last copy in the
  key-value store, so Today has the right folder and format at start.
- **Daily-note creation** (`lib/daily.ts`) calls the API directly (`resolve` with create, then the
  template save). It should route through the offline repository.

### Editor bridge

- **The web editor, shared.** The editor is CodeMirror 6 in an Expo DOM component
  (`editor/note-editor.dom.tsx`), a WebView on iOS and Android. Its extensions come from
  `@nexus/editor` (`packages/editor`), the same code the web editor uses: theme and decorations,
  live preview, frontmatter and code bands, image embeds, query blocks, typewriter scrolling,
  collaboration, and the reading-view renderer. The note styles are `@nexus/editor/styles/note.css`;
  the native palette is mapped to the web app's CSS variables (`cssVariables` in `bridge.ts`).
- **The contract.** `editor/bridge.ts` lists everything that crosses the bridge:
  - **Props:** the initial text, note names, theme, mode (live preview, reader, typewriter),
    the vault's attachment list, the collab service URL.
  - **Native actions** (the WebView has no session cookie, so these run natively, in
    `editor/use-editor-host.ts`): attachment bytes as data URLs, embedded notes, `POST /api/query`,
    note reads and saves for query task boxes, the collab socket, entering and leaving live mode,
    links, tags and URLs.
  - **Imperative methods:** `exec(command)`, `setDoc(text)`, `socketEvent(event)`, `refreshQueries()`.
- **Collaboration.** The web collab session (`@nexus/editor/collab/session`) runs in the WebView
  with a `WebSocket` stand-in whose frames go over the bridge to a React Native WebSocket opened with
  the session cookie and the server's origin. Live mode pauses REST saves in `NoteSession`; leaving
  takes the text back with the web store's rules (poll for the service's write after a graceful
  leave, merge from the confirmed text after a dropped one). For a development server, set
  `EXPO_PUBLIC_NEXUS_COLLAB_URL` (for example `ws://10.0.2.2:3001`) and allow that origin in the
  collab service (`NEXT_PUBLIC_APP_URL`).
- **Toolbar.** It is native and rides on the keyboard (`react-native-keyboard-controller`).

### Theme

- **Tokens.** `theme/tokens.ts` holds the `DESIGN.md` palette, type scale, radii and spacing,
  with one dark and one light palette that share the same roles.
- **Theme choice.** It follows the system or the choice in Settings.
- **Fonts.** Hanken Grotesk, Literata and JetBrains Mono are embedded at build time with the
  `expo-font` config plugin. The editor WebView loads the same files.
- **Styling.** Components take colours only from `useTheme()`, never hard-coded values.

### Server changes made for the app

`apps/web/src/lib/auth.ts`:

- **Trusted origin.** `nexus://` is now a Better Auth trusted origin.
- **Origin header.** A small `nativeAppOrigin()` plugin turns the Expo client's `expo-origin`
  header into the request's Origin. This is the email-and-password part of `@better-auth/expo`'s
  server plugin. The package itself is not used, because its peer dependencies would pull the Expo
  SDK into the server's production graph.
- **Tests.** `apps/web/tests/integration/mobile-auth.test.ts` covers this with Better Auth's
  origin checks on.

`POST /api/notes/batch` (`apps/web/src/app/api/notes/batch/route.ts`):

- Takes `{ ids }` (1 to 100 note ids) and returns those notes of the active vault, with content,
  frontmatter and versions, for the offline sync.
- Ids it does not hold are left out of the answer.
- **Tests.** `apps/web/tests/integration/notes-batch.test.ts`.

The offline outbox, its folder conflict plans and its replay moved from the web workspace into
`@nexus/core/offline/*`, so both apps replay edits the same way.

The rest of the API needed no change: React Native's fetch sends neither Origin nor
Sec-Fetch-Site, and the session travels as a Cookie header.

## Release

`eas.json` defines three profiles:

| Profile | What it builds |
|---|---|
| `development` | Dev client, internal APK |
| `preview` | Internal APK / ad hoc build |
| `production` | Store build, version number increased automatically |

Steps on the publishing account:

1. Run `npx eas-cli@latest init` to fill in the EAS project id and owner.
2. Run `eas build --profile production`.
3. Run `eas submit`.

Bundle ids for both platforms: `com.syahrulapriansyah.nexus`.

## Feature parity with the web app

Status: **done** (on par), **partial** (some of it), **todo** (not started), **n/a** (no mobile equivalent). Each phase picks rows
from here.

| Web feature (apps/web) | Status | Mobile pattern |
|---|---|---|
| Sign in, server choice | done | Sign-in screen; self-hosted server address in Settings |
| File explorer: folders, create, rename, move, delete | done | FlashList per folder; swipe actions, native long-press menu, "Move to" sheet instead of drag and drop. The web context menus: New note / New folder here and Search in folder on folders, Copy path on notes. Sort menu in the list caption (name A–Z / Z–A, modified new–old / old–new, on this device). With Settings → Files → Show attachments, attachments nest and sort with the notes (open, rename, move, copy embed link, delete) |
| Editor (CodeMirror, markdown, `[[` autocomplete) | done | CodeMirror 6 in a DOM component; native keyboard toolbar; tap a link with the keyboard hidden to follow it |
| Autosave, conflict merge and compare | done | NoteSession + compare sheet (inline diff, per-change "use the other version", keep mine, copy) |
| Live sync (MCP, other tabs and devices) | done | `/api/vault/events` over expo/fetch; refetch on return to foreground |
| Search (operators, typo fallback, snippets, sort) | done | Native header search bar, sort menu, highlighted snippets, "Did you mean" |
| Backlinks | done | Sheet from the note header (with count badge): linked mentions with their line, then unlinked mentions (fetched when opened) with Link, which turns the mention into a [[link]] on the server |
| Daily notes | done | Today tab and a calendar month sheet (dots on days with a note) open or create the day's note in the synced folder and name format, filled from the daily template ({{date}} = the note's day). Settings → Daily notes: folder, format, week start, template |
| Vault management and export | done | Vault switcher sheet, plus Settings → Manage vaults: create, rename, delete (type the name, the web's wording), export .zip through the share sheet, import .zip/.md/.canvas from Files after a dry run that lists replacements |
| Properties | done | Properties sheet: typed fields (text, list chips, number, checkbox switch, date, date and time), add, rename, change type, remove, URLs open; the web rules from `@nexus/core/markdown` (frontmatter-edit); types picked per key sync with the web (`/api/preferences`, templates.propertyTypes). Changes go through the open note session (queued offline, into the shared document when live) |
| Settings | done | Theme, server, account, sign out; editor and properties (template folder, date/time formats, how properties show); daily notes; files and link format; AI assistant (bring your own key: presets, test connection, model pick, zero retention, daily caps; the key is never stored on the phone); MCP tokens (create once-shown with copy, list, revoke). Daily, template and attachment settings sync with the web through `/api/preferences` |
| Tags | done | Tag browser from the Search header: counts, nested levels (#project/alpha), filter, "All notes tagged #x" (nested included) |
| Live preview and reader mode | done | The web app's live preview (`@nexus/editor/live-preview`) in the editor DOM component, switchable in the note menu; reading view (the web renderer, math, diagrams, embedded notes, task boxes) from the book button in the note header. As on the web, live preview draws images and math inside callouts and leaves other math, diagrams and PDF/audio/video embeds as source; tapping such an embed with the keyboard hidden opens the attachment viewer (the web opens it with Ctrl/Cmd+click); in the reading view they are cards that open it |
| Offline (IndexedDB + service worker) | done | SQLite copy per user and vault, outbox replayed with `@nexus/core/offline`, batch pull, FTS5 search offline, offline/pending/conflict status line (see Offline) |
| Attachments: upload, import, rename, move | done | Images in notes show in the editor and reading view (`![[photo.png|300]]` sizing as on the web, and images from other sites, `![alt](https://…)`, downloaded by the server through `/api/images/remote`; bytes fetched natively and sent as data). Attachments sheet (note menu): upload from Photos, Camera or Files, or download an image from a web link (`/api/attachments/import-url`), into the folder the synced attachment settings name, embedded at the end of the note as a wikilink or markdown link (link format synced, also switchable in the sheet); list with image thumbnails, search, open, rename or move (links rewritten server side), copy embed link, delete. Attachment viewer: image (pinch zoom on iOS), audio and video players, PDF on iOS, "Open in…" through the share sheet for anything else (and PDFs on Android); attachment links and PDF/audio/video cards in the editor and reading view open it. Rules shared through `@nexus/core/attachments` |
| Command palette | done | Quick switcher sheet from the Notes header: notes ranked by name then folder, commands, "Create …" for a new name. Home-screen shortcuts (new note, today, search, jump to note) via `expo-quick-actions` |
| Graph view | done | Skia screen (d3-force layout on JS, camera on the UI thread): pan, pinch, tap to open, hold to light and drag, +/−/fit, list view for screen readers; settings sheet with every web filter, groups, display and forces (per vault on the phone). Global from the Notes header, local (depth 1-3) from the note menu |
| Canvas | done | Native canvas (RN views in one transformed world view, connections in SVG): text, note, image, web page and group cards, colours, connections with labels/colours/arrows, group backgrounds and layouts, connect to, duplicate, group the selection, select all, undo/redo, outline, zoom to fit; drag (hold first unless selected) and corner resize. New canvas from the + menu |
| Collab (Yjs) | done | The web collab session and y-codemirror binding run in the editor; the socket is a native WebSocket (it carries the session cookie), bridged frame by frame. Graceful and dropped leaves hand the text back to `NoteSession` with the web store's rules |
| History and diff | done | Version history sheet from the note menu: kept versions with reason and time, an inline diff against the note now (word changes underlined), "Restore this change" per change and "Restore this version"; pending typing is saved first and the restore names its base version (409 refreshes); needs a connection, and waits while edits are queued in the outbox |
| Focus mode | done | Note menu → Focus mode hides the header and status line, with a corner button to leave; Typewriter scrolling (the web extension) in the same menu. Remembered on the device |
| Query blocks | done | The web `<nexus-query>` element in the editor and reading view; requests go through the native side (`POST /api/query` with the session) and refresh when the tree changes |
| Shares and share dialog | done | Share sheet from the note menu: expiry (never, 1, 7, 30 days), create, the URL handed to the OS share sheet and shown once with Copy, active links with Revoke |
| Tab groups | done | Recent notes (per vault, on this device) at the top of the quick switcher; long-press removes one. On screens 768 wide or more (tablets, foldables, landscape) a split view: the folder list beside the open note, notes picked there replace the open one, folders open in place. Several tabs and "open to the right" have no phone equivalent: the back stack is the history |
| Templates and template picker | done | "Insert template" in the note menu and "New from template" in the New menu: picker over the template folder with fuzzy find; `{{title}}`, `{{date}}`, `{{time}}` filled in, frontmatter merged (`@nexus/core/templates`). Template folder and date/time formats from the synced preferences (Settings → Editor and properties). Inserts go through the open note session, so they work offline and live |
| Bookmarks | done | Bookmark / Remove bookmark in the note menu; Bookmarks section at the top of the Notes root; long press: open, move to top / up / down / to bottom (the web drag order, `PATCH /api/bookmarks`), remove; the same as screen reader actions; live events refresh it |
| AI chat sidebar with proposals | done | Assistant screen: streaming replies over expo/fetch, tools and notices, proposals as diff cards (shared DiffRow) with Apply/Discard, chat history sheet with delete, the open note as context, stop, the 8000-character limit. From the Notes header and the note menu. The BYOK key itself is set in Settings → AI (Settings row) or on the web |
| Outline | done | Note menu → Outline: the headings, indented by level (`extractHeadings` from `@nexus/core/markdown`); tapping one scrolls the editor to it, out of the reading view first |
| Outgoing links | done | Note menu → Outgoing links: the notes this note links to, then "Not created yet" targets (tap asks, then creates); `outgoingTargets` in `@nexus/core/links`, shared with the web panel |
| Status bar counts | done | Word and character counts in the note status line (`countWords` in `@nexus/core/markdown`, shared with the web status bar), not for canvases |
| Palette note commands | done | Note menu: rename, move, delete, share, version history, Copy path, Copy block link (heading link, or a `^block-id` added to the paragraph, as on the web), previous / next daily note on a daily note. Vault, theme, settings, import/export and sign out live in Settings and the quick switcher |
| Keyboard shortcuts (hotkeys) | done | With a hardware keyboard (tablet, or a phone with a Bluetooth keyboard) while a note is open: the web's app shortcuts, mapped in `src/editor/hotkeys.ts` and handled natively: Mod+O/P quick switcher, Mod+N/Alt+N new note, Mod+E reading view, Mod+G graph, Mod+Shift+D today, Mod+S save, Mod+, settings, Mod+Shift+F search, Mod+Shift+Enter focus, Alt+W back. Editing keys come from the shared web editor. Listed in Settings → Keyboard shortcuts. Web-only keys (tabs, sidebars) have no phone equivalent |

Native-only, planned after parity: share extension (send text, links and images to a note),
home-screen widgets (today, quick capture), biometric lock, push notifications.
