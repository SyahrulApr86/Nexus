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
| Properties | partial | Read-only spec table, tags as chips, URLs open. Todo: editing (typed fields per property, add/remove) in the same sheet |
| Settings | partial | Theme, server, account, sign out. Todo: AI chat BYOK keys, MCP tokens, link format, editor and daily/template settings |
| Tags | partial | Tags show in properties and in search (`#tag`, `tag:`). Todo: tag browser screen (counts, nested tags) under Search |
| Live preview and reader mode | todo | Live preview as CodeMirror decorations inside the editor DOM component (shares the web extension); reader mode as a toggle in the note header |
| Offline (IndexedDB + service worker) | todo | Phase 3: SQLite local-first repository behind `NotesRepository`, outbox, FTS5 local search |
| Attachments: upload, import, rename, move | todo | Image picker / camera / Files into `POST /api/attachments`; images in the editor through the bridge; attachment list sheet |
| Command palette | todo | Quick switcher sheet from a header button (notes, then commands), plus iOS/Android app shortcuts |
| Graph view | done | Skia screen (d3-force layout on JS, camera on the UI thread): pan, pinch, tap to open, hold to light and drag, +/−/fit, list view for screen readers; settings sheet with every web filter, groups, display and forces (per vault on the phone). Global from the Notes header, local (depth 1-3) from the note menu |
| Canvas | done | Native canvas (RN views in one transformed world view, connections in SVG): text, note, image, web page and group cards, colours, connections with labels/colours/arrows, group backgrounds and layouts, connect to, duplicate, group the selection, select all, undo/redo, outline, zoom to fit; drag (hold first unless selected) and corner resize. New canvas from the + menu |
| Collab (Yjs) | todo | y-codemirror inside the editor DOM component, server URL and session passed over the bridge |
| History and diff | todo | History sheet from the note menu; the diff rows already shared with the compare sheet (`@nexus/core/diff`) |
| Focus mode | todo | Note header toggle that hides the status line and toolbar (typewriter scroll in the DOM editor) |
| Query blocks | todo | Rendered by the editor DOM component through `/api/query` |
| Shares and share dialog | todo | Note menu → share sheet: create/revoke public links, then the OS share sheet with the URL |
| Tab groups | todo | Recent-notes switcher (long-press the Notes tab or a header button); split view on tablets |
| Templates and template picker | todo | "New from template" in the New menu; picker sheet listing the templates folder |
| Bookmarks | todo | Bookmarks section at the top of the Notes root; bookmark toggle in the note menu |
| AI chat sidebar with proposals | done | Assistant screen: streaming replies over expo/fetch, tools and notices, proposals as diff cards (shared DiffRow) with Apply/Discard, chat history sheet with delete, the open note as context, stop, the 8000-character limit. From the Notes header and the note menu. The BYOK key itself is set in Settings → AI (Settings row) or on the web |

Native-only, planned after parity: share extension (send text, links and images to a note),
home-screen widgets (today, quick capture), biometric lock, push notifications.
