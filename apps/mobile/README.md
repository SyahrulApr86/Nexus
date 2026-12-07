# Nexus mobile

The native Nexus app for iOS and Android: Expo SDK 58, React Native 0.88 with the New
Architecture, and Expo Router with native tabs and stacks. It talks to the same server and API as
the web app in `apps/web`. Shared logic comes from `@nexus/core`: markdown parsing, links, search
query parsing, diff and three-way merge, and API types.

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
```

### Navigation

- **Bottom bar.** Native tabs for Notes, Search, Today and Settings, the phone layout from
  `DESIGN.md`. Each tab has its own native stack.
- **Notes and sheets.** A note opens full screen on the root stack, so the editor gets the whole
  height. Backlinks, properties, compare, vaults, naming, move and server are native form sheets.
- **New desktop panes.** A new pane from the web app becomes either a root-stack screen (full
  views such as the graph, canvas or history) or a form sheet (side panels and dialogs).
  `app/_layout.tsx` is the one place routes are declared.
- **Tab groups.** Web tab groups map to a recent-notes switcher (see the matrix below). The phone
  shows one note at a time and keeps a history of the notes you open.

### Data layer

- **Repository seam.** Screens never call `fetch`. They use the hooks in `data/hooks.ts`, which
  call a `NotesRepository` (`data/repository.ts`).
- **v1 is remote only.** v1 uses `remoteRepository(api)`: every read is an API request, cached by
  TanStack Query. Query keys start with the vault (`data/keys.ts`), so switching vaults never
  shows another vault's data.
- **Offline (phase 3) plugs in at this seam.** Phase 3 adds a `localFirstRepository` that
  implements the same interface:
  - **Reads:** served from `expo-sqlite`.
  - **Writes:** go to an outbox table.
  - **Sync:** runs on reconnect and on live events. Search runs locally through FTS5.

  The hooks, NoteSession and screens stay the same. Only the `DataProvider` swaps the
  implementation.
- **Autosave.** `NoteSession` (`data/note-session.ts`, unit tested) follows the web workspace's
  rules:
  - Every save sends the version it was based on.
  - A 409, or a live change that arrives while you type, is merged line by line with
    `@nexus/core/merge3`.
  - Edits to the same line open the compare sheet.
  - Offline text is kept and saved again when the connection returns.
- **Changes from sheets.** Properties, templates and attachments change a note's text outside
  the editor. They call `useNoteEdit()` (`data/note-edit.ts`): an open note (registered in
  `data/open-notes.ts`) takes the change through `NoteSession.edit`, so the editor shows it and
  autosave sends it; a closed note is read, changed and saved with the same merge rules.
- **Feature APIs.** History, shares, bookmarks and attachments have their own modules in
  `src/api/` over `api.request` (same session, vault header and errors as the core client).

### Editor bridge

- **CodeMirror in a DOM component.** The editor is CodeMirror 6 in an Expo DOM component
  (`editor/note-editor.dom.tsx`). That is a WebView on iOS and Android, so markdown behaves
  exactly as it does in the web app.
- **The contract.** `editor/bridge.ts` lists everything that crosses the bridge:
  - **Props:** the initial text, note names, theme.
  - **Callbacks:** debounced `onChange`, `onOpenLink`, `onFocusChange`.
  - **Imperative methods:** `exec(command)` and `setDoc(text)`.
- **Toolbar.** It is native and rides on the keyboard (`react-native-keyboard-controller`).
- **Adding editor features.** Live preview, embeds, query blocks, attachments and collab cursors
  will extend `EditorCommand` and the props in `bridge.ts`, rather than adding side channels.
- **Collaboration.** Yjs runs inside the DOM component. The native side only passes the server
  URL and session.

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

Status: **done** (on par), **partial** (some of it), **todo** (not started). Each phase picks rows
from here.

| Web feature (apps/web) | Status | Mobile pattern |
|---|---|---|
| Sign in, server choice | done | Sign-in screen; self-hosted server address in Settings |
| File explorer: folders, create, rename, move, delete | done | FlashList per folder; swipe actions, native long-press menu, "Move to" sheet instead of drag and drop |
| Editor (CodeMirror, markdown, `[[` autocomplete) | done | CodeMirror 6 in a DOM component; native keyboard toolbar; tap a link with the keyboard hidden to follow it |
| Autosave, conflict merge and compare | done | NoteSession + compare sheet (inline diff, per-change "use the other version", keep mine, copy) |
| Live sync (MCP, other tabs and devices) | done | `/api/vault/events` over expo/fetch; refetch on return to foreground |
| Search (operators, typo fallback, snippets, sort) | done | Native header search bar, sort menu, highlighted snippets, "Did you mean" |
| Backlinks | done | Sheet from the note header (with count badge) |
| Daily notes | partial | Today tab opens/creates `Daily/YYYY-MM-DD`. Todo: custom folder/format and the daily template (they live in browser storage on the web: needs settings sync), calendar month view as a sheet |
| Vault management and export | partial | Vault switcher sheet. Todo: create, rename, delete vault; export .zip through the share sheet; import from Files |
| Properties | done | Properties sheet: typed fields (text, list chips, number, checkbox switch, date, date and time), add, rename, change type, remove, URLs open; the web rules from `@nexus/core/markdown` (frontmatter-edit); types picked per key kept in the web `nexus-templates` preference shape. Changes go through the open note session |
| Settings | partial | Theme, server, account, sign out. Todo: AI chat BYOK keys, MCP tokens, link format, editor and daily/template settings |
| Tags | partial | Tags show in properties and in search (`#tag`, `tag:`). Todo: tag browser screen (counts, nested tags) under Search |
| Live preview and reader mode | todo | Live preview as CodeMirror decorations inside the editor DOM component (shares the web extension); reader mode as a toggle in the note header |
| Offline (IndexedDB + service worker) | todo | Phase 3: SQLite local-first repository behind `NotesRepository`, outbox, FTS5 local search |
| Attachments: upload, import, rename, move | partial | Attachments sheet (note menu): upload from Photos, Camera or Files into the folder the attachment settings name, embedded at the end of the note as a wikilink or markdown link (choice in the sheet, `nexus-attachments` preference); list with image thumbnails, search, rename or move (links rewritten server side), copy embed link, delete. Rules shared through `@nexus/core/attachments`. Todo: import from a web link (`/api/attachments/import-url`), the location setting UI (root / note folder / named folder; Settings track), images rendered in the editor (editor track) |
| Command palette | todo | Quick switcher sheet from a header button (notes, then commands), plus iOS/Android app shortcuts |
| Graph view | todo | Root-stack screen drawn with react-native-skia (or the web graph in a DOM component first) |
| Canvas | todo | Read-only canvas in a DOM component first; editing later |
| Collab (Yjs) | todo | y-codemirror inside the editor DOM component, server URL and session passed over the bridge |
| History and diff | done | Version history sheet from the note menu: kept versions with reason and time, an inline diff against the note now (word changes underlined), "Restore this change" per change and "Restore this version"; pending typing is saved first and the restore names its base version (409 refreshes) |
| Focus mode | todo | Note header toggle that hides the status line and toolbar (typewriter scroll in the DOM editor) |
| Query blocks | todo | Rendered by the editor DOM component through `/api/query` |
| Shares and share dialog | done | Share sheet from the note menu: expiry (never, 1, 7, 30 days), create, the URL handed to the OS share sheet and shown once with Copy, active links with Revoke |
| Tab groups | todo | Recent-notes switcher (long-press the Notes tab or a header button); split view on tablets |
| Templates and template picker | done | "Insert template" in the note menu and "New from template" in the New menu: picker over the template folder with fuzzy find; `{{title}}`, `{{date}}`, `{{time}}` filled in, frontmatter merged (`@nexus/core/templates`). Folder and date/time formats read from the `nexus-templates` preference (defaults until a Settings screen edits them) |
| Bookmarks | partial | Bookmark / Remove bookmark in the note menu; Bookmarks section at the top of the Notes root (long press removes); live events refresh it. Todo: reordering (the web drag order is kept and shown) |
| AI chat sidebar with proposals | todo | Root-stack chat screen (BYOK key from Settings), proposals rendered as diff cards using the compare sheet's rows |

Native-only, planned after parity: share extension (send text, links and images to a note),
home-screen widgets (today, quick capture), biometric lock, push notifications.
