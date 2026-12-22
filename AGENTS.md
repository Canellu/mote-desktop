# AGENTS.md

Guidance for coding agents working in this repository.

Use the local Hue documentation instead of the public Hue developer site for
endpoint details. The public API reference is login-gated and is not reliable
for agent workflows.

Start with `docs/HUE/README.md`, then open the smallest relevant Markdown file
from that index. For current bridge work, prefer the Hue API v2 docs
(`core-concepts.md`, `hue-clip-api-v2.md`, and
`migration-guide-to-the-new-hue-api.md`) unless the task explicitly involves
legacy API v1 behavior, pairing, or a documented v1 fallback.

## Agent Efficiency & Token Budgeting

To prevent runaway costs and massive "thinking spirals" (which can exceed 20,000+ output tokens per prompt), coding agents must adhere strictly to these execution rules:

### 1. Enforce Separation of Concerns

Never attempt to write or refactor core state logic (SSE stream handlers, Tauri IPC bridging) and frontend micro-interactions (Tailwind transitions, framer-motion loops, CSS hover adjustments) in the same prompt or task execution. Break them into isolated, sequential steps.

### 2. Limit Thinking Effort

If you are operating as an reasoning/thinking model, restrict your internal reasoning loop by prioritizing explicit constraints over exploratory permutations. Only explore whats necessary to get the right picture to execute the given tasks.

### 3. Strict Output Formatting

- Skip all conceptual explanations, introductory pleasantries, and architectural justifications.
- Do not explain the code you have written unless explicitly asked.
- Use brief inline comments for complex lines instead of trailing text blocks.

## Stack

- **Frontend**: React + TypeScript, Vite, Tailwind CSS
- **Component library**: shadcn/ui (`base-maia` style, built on `@base-ui/react`, not Radix). Components live in `src/components/ui/` and are added with `bunx shadcn@latest add <name>`.
- **Routing**: TanStack Router with hash history for the desktop webview.
- **Icons**: lucide-react
- **Animations/interactions**: browser view transitions, `motion`, and dnd-kit for Home layout editing.
- **Backend**: Tauri 2 (Rust) desktop shell and IPC layer.
- **Package manager**: Bun

Use `package.json`, `components.json`, and the source files as the source of
truth for exact versions, installed libraries, and current feature structure.
The `@/*` path alias maps to `src/` through `tsconfig.json` and `vite.config.ts`.
`src/lib/utils.ts` exports the `cn()` class-merge helper.

## Commands

```bash
# Frontend dev server only
bun dev

# Tauri development app (starts Vite + desktop window)
bun tauri dev

# Frontend production build/typecheck
bun run build

# Tauri production build
bun tauri build

# Preview the built frontend
bun run preview
```

Rust is compiled by `tauri dev` / `tauri build` during normal development, so
do not run separate `cargo` commands unless you specifically need Rust-only
diagnostics.

## Testing On Real Lights

A hidden test copy of Mote is already paired with the user's Hue Bridge, so
nobody has to press its button again. Read
`~/.agent-builds/mote-livetest/README.md` before using it. Never pair an
ordinary test copy: it shares the installed app's credential entry and would
replace its key.

## Architecture

The app discovers and controls Philips Hue lights through a local Hue Bridge.
Bridge communication is v2-first: use Hue API v2 for every resource and feature
it supports, and use Hue API v1 only as an explicit fallback or for functionality
not yet covered by v2. Local v2 calls use `https://{ip}/clip/v2/...`, with the
bridge's self-signed certificate accepted.

All persisted and UI-facing Hue resource ids should remain v2 UUIDs whenever
possible. Keep v1 ids as backend transport details unless a feature has no v2
identity.

Allowed non-v2 bridge communication includes:

- mDNS `_hue._tcp.local.` discovery
- `https://discovery.meethue.com/` fallback discovery
- CLIP link-button pairing via `POST https://{ip}/api`, falling back to
  `POST http://{ip}/api` (redirects not followed) when HTTPS can't connect
- v1 light/sensor/device discovery fallbacks when a bridge lacks the v2
  discovery resource
- legacy effects or bridge features that are missing, incomplete, or rejected in
  v2
- future Hue features that are still under development and not yet exposed by v2

```text
React frontend --Tauri IPC--> Rust backend --Hue bridge client--> Hue Bridge
```

The ready-state UI is route-driven and optimized for the desktop webview.
Routes are defined in `src/router.tsx`; treat that file as the source of truth
for the current route map instead of relying on a hard-coded route list in this
guide. The router uses hash history, so every navigation is a webview history
entry that the mouse back button and Alt+Left step through. Finish a wizard or
other one-way flow with `replace: true` so Back doesn't reopen it.

## Frontend

The frontend is changing actively. Do not treat this guide as a complete
component, route, hook, or feature inventory. Before making frontend changes,
inspect the current files under `src/` and follow the nearby patterns.

Stable orientation:

- `src/main.tsx`, `src/App.tsx`, and `src/router.tsx` define app boot, shell
  state, and routing.
- `src/context/` contains shared application state providers.
- `src/features/` contains route-level and domain-specific feature UI. Prefer
  feature-local components, hooks, and utilities when behavior is not broadly
  reused.
- `src/components/` contains shared app components.
- `src/components/ui/` contains shadcn/base-ui primitives. Import them through
  `@/components/ui/...` and keep additions consistent with the local style.
- `src/hooks/` and `src/lib/` contain reusable cross-feature helpers.

When adding or changing UI, keep behavior close to the feature unless it is
clearly shared, and avoid updating this file with detailed component lists that
will drift during active feature work.

### Scrolling

Anywhere content _may_ overflow, use `ScrollArea` from
`@/components/ui/scroll-area` rather than `overflow-y-auto` or any other native
scroll. The app is a desktop webview with its own chrome, and a native scrollbar
appears as an OS-styled bar that ignores the theme and changes the layout width
when it appears. `ScrollArea` overlays instead, so nothing reflows.

A scrollable region should also be a last resort rather than a default. Size the
container so the content fits when there is room, and let it scroll only when
there is not — a panel that always shows a scrollbar is usually a panel that is
too small, not one that needed scrolling.

### Third-party imagery

Any bitmap shipped in `src/assets/` must come from a source whose licence
permits commercial use, and the licence must be recorded in
`src/assets/ATTRIBUTION.md` with the source URL and author. This is a paid
product; an image lifted from an image board or a search result is a liability,
not a shortcut.

## Styling And Theming

`src/App.css` is the single stylesheet. It imports Tailwind and the shadcn layer,
defines OKLCH design tokens for light `:root` and `.dark`, sets view-transition
styles, and provides global app/window styling.

Use Tailwind utilities that reference tokens (`bg-background`,
`text-muted-foreground`, `border-border`, etc.). Do not add separate component
CSS files unless the architecture changes.

Theme preference is persisted as `themeMode` in `localStorage`. Valid values are
`light`, `dark`, and `system`. Dark mode is applied by toggling `.dark` on
`document.documentElement`.

## Rust Backend

Tauri commands live in `src-tauri/src/commands/`, one module per domain. Each
command's IPC name is in its `#[tauri::command(rename = "...")]` attribute;
grep there rather than relying on a list here.

- Hue resources: `discovery`, `bridges`, `lights`, `rooms`, `zones`,
  `grouped_lights`, `scenes`, `settings` (resource CRUD, device discovery,
  switch configuration), and `events` (SSE, guarded by managed
  `EventStreamState` so only one background task runs).
- Entertainment: `host_sync` (PC Sync) and `sync_box`.
- Automations: `automations` (on-air, away, priority), `focus`, `presence`,
  and `calendar`, all backed by `services/automations/`.
- App shell: `app_settings`, `widget`, `shortcuts`, `home_map`, `feedback`,
  `entitlements` (Mote Pro and the trial), and `store_commerce` (Store
  updates).

`src-tauri/src/services/diagnostics.rs` keeps an in-memory trail of what Mote
tried, sent only with a report the user sends. When adding a flow that can fail
(discovery, pairing, connecting, streaming), record each outcome with
`diagnostics::record("step", "outcome")`. Steps and outcomes are `&'static str`
of lowercase letters and underscores only: never put a name, address, id, or
error text in one. The hosted endpoint refuses anything else.

`src-tauri/src/services/hue_client.rs` is the core Hue bridge client. It handles:

- mDNS discovery with cloud discovery fallback
- CLIP link-button pairing
- session restore and bridge rediscovery
- generic `get_v2` / `put_v2` helpers and explicit v1 fallback helpers
- light, room, zone, grouped light, scene, device, zigbee connectivity, and
  bridge resource mapping
- event stream parsing and Tauri event emission

Rooms aggregate lights through member devices' `light` services. Zones reference
light children directly. Light metadata and reachability come from `device` and
`zigbee_connectivity`.

`src-tauri/src/lib.rs` registers Tauri plugins, command handlers, managed
event-stream state, and Windows window styling for the border/shadow.

## Real-Time Sync

`run_event_stream` opens a persistent SSE connection to:

```text
https://{ip}/eventstream/clip/v2
```

It sends `hue-application-key` and `Accept: text/event-stream`, uses a streaming
reqwest client with no request timeout, accepts the bridge self-signed cert, and
reconnects with a 3s backoff.

The backend emits `hue-event` carrying `Vec<HueEventUpdate>` (see
`services/hue_client.rs`). Updates carry `type`, `id`, and whichever live
state changed — `on`, `brightness`, `xy`, `mirek`, color mode, effects, and
dynamics — plus `resources_changed` when metadata or membership changed and
windows must reload their snapshot.

The zustand `useHueResourcesStore` (`src/stores/HueResourcesStore.tsx`)
matches `grouped_light` updates by `id === roomZone.groupedLightId` and
`light` updates by `id === light.id`.

## Build-Time Configuration

`MOTE_FEEDBACK_APP_TOKEN` is read by `commands::feedback` through `option_env!`,
so it is resolved at compile time, and `build.rs` declares
`rerun-if-env-changed` so a changed value actually triggers a rebuild.

Put it in `.env.local` at the repository root, which the `.env*` rule keeps out
of git. The `tauri` script runs through `scripts/with-env.ts`, which loads
`.env.local` before starting Tauri, so `bun tauri dev` and `bun tauri build`
pick it up without an export. A value already in the environment wins over the
file, so CI can inject it as a secret instead.

- **Debug builds** without it build and run normally. The script prints a
  warning, and `submit-feedback` returns a message pointing the reporter at
  `support@motedesktop.com`.
- **Release builds** without it do not compile. A const assertion in
  `commands::feedback` fails the build, because a release that silently cannot
  send feedback would otherwise install fine and only fail for a customer.
- **Plain `cargo` commands** bypass the script, so export the variable yourself
  when running them.

It is not a secret in any meaningful sense — a token inside a shipped binary can
be extracted — so it is kept out of the repository only because both
repositories are public. The value must match the `APP_TOKEN` secret on the
`mote-api` Worker; see `mote-website/worker/README.md`.

## Storage

- Bridge info: Tauri store file `hue-store.json`
- Sync Boxes: `syncBoxes` in `hue-store.json` (every box and the active one);
  access tokens in the keyring, service `com.motedesktop.mote`, account
  `hue-sync-box-access-token:<uniqueId>`
- "What's new" last-seen version: `localStorage` key `whats-new-last-seen-version`
- Application key/API credential: system keyring service `com.motedesktop.mote`,
  account `hue-application-key:<bridgeId>` (one per paired bridge). The keyring
  is the only persisted copy; `hue-store.json` never holds the key, and a key
  left there by an older build is moved into the keyring on load
- Theme preference: `localStorage` key `themeMode`
- Interface scale (main window zoom): `localStorage` key `uiScale`
- Interface density (`roomy`, `comfortable` (default), or `compact`, applied
  as `data-density` on the root): `localStorage` key `uiDensity`
- Home custom layout: `localStorage` key `hue-dashboard-layout`
- Home grouping mode: `localStorage` key `hue-dashboard-grouping-mode`
- Fixtures grouped by hand, per bridge id: `localStorage` key
  `hue-fixtures`
- Automations: Tauri store files `automations.json` (on-air, away, and the
  priority order), `focus.json`, `presence.json`, and `calendar.json`; the
  recovery journal `automation-journal.json` in the app config directory,
  written through a temporary file and a rename. Calendar addresses are
  secrets: keyring service `com.motedesktop.mote`, account
  `calendar-feed:<id>`. No automation file holds a bridge key or event
  content.

## Hue Data Rules

- Frontend and backend app state use normalized Hue units: brightness is 0-100
  percent, transition duration is milliseconds, and color temperature is mireds.
- Convert only at transport boundaries. For v2, send brightness as
  `dimming.brightness` and transition duration as `dynamics.duration`. For v1
  fallback writes, convert brightness to legacy `bri` 1-254 and transition
  duration to `transitiontime` in 100ms units.
- Treat transition timing as command-local. `transitiontime` and
  `dynamics.duration` are not persisted by the bridge, so include them on every
  state write where timing matters.
- Color temperature is in mireds in API/backend/frontend state.
- The light drawer may display Kelvin using `1e6 / mirek`.
- All Hue resource ids used by the UI are v2 UUIDs whenever possible.
- Room/zone power and brightness controls must target their `grouped_light`
  resource id, not the room/zone resource id.

## Releasing

Follow `docs/releasing.md` and these end-to-end steps whenever asked to release
a new version:

1. **Sync feature & plan copy (when features or Free/Pro boundaries changed):**
   - App: `src/features/pro/PlanOverview.tsx` and `src/features/pro/ProPaywall.tsx`
   - Docs: `docs/free-pro-feature-matrix.md` and `docs/microsoft-store-listing-copy.md`
   - Website: `mote-website/src/routes/free-and-pro.tsx` and `mote-website/src/routes/features.tsx`
2. **Version bump:** Update `package.json`, `src-tauri/Cargo.toml`, and
   `src-tauri/tauri.conf.json` to the same `MAJOR.MINOR.PATCH` version (never
   reuse a published Store version). Run `bun run version:check`.
3. **Release notes (unless told to skip):** Update `CHANGELOG.md`, `WhatsNew`
   (if user-facing highlights apply), and `docs/releases/<version>-partner-center.md`.
4. **Build the Store package:** Run `pwsh -NoProfile -File scripts/build-msix.ps1`.
   Verify `store-packages/MoteDesktop_<version>.0_x64.msix` is produced.
5. **Microsoft Partner Center submission (via browser):**
   - Open Partner Center (`https://partner.microsoft.com/dashboard/windows/overview`)
     and pause for the user to sign in if needed.
   - Navigate to **Mote Desktop** → start or open the active **Update** submission.
   - In **Packages**: upload `store-packages/MoteDesktop_<version>.0_x64.msix`,
     remove the previous superseded x64 package, and keep `0.10.1.0` unless
     instructed otherwise.
   - Check **Manage package flights** and remove/update any live flight that
     would outrank the release.
   - In **Store listings → English (United States)**: update **What's new in
     this version** and any changed listing copy (description, product
     features) to match the release. Save the draft.
   - **Stop before clicking "Submit to the Store"** — leave the prepared
     submission ready for the user to review and click Submit themselves.
6. **Personal copy:** After preparing the release, ask the user whether to run
   `bun run install:personal` to update their local Pro copy.

## Verify

Run `bun dev --host 127.0.0.1 --port 5293` on a free port and wait for Vite's
Local URL. Use headless Playwright at `/?window=tray-panel` (396 × 560, light
and dark). Before navigation, stub Tauri events and commands, including
`tray-panel-ready` with `open: true`, Hue resources, `get-entitlements` and
`get-display-comfort` with valid settings and enabled status. Check Screen
with scheduling on and off. Drag, hide all, reload, then reset each tab and
check the other tab. Stop only the server you started with Ctrl+C.
