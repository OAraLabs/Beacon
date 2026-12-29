# OAra Beacon

[![GitHub release](https://img.shields.io/github/v/release/OAraLabs/Beacon?style=flat-square&color=b8473a)](https://github.com/OAraLabs/Beacon/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-cebc8d?style=flat-square)](LICENSE)
[![Website](https://img.shields.io/badge/site-oara.ai%2Fbeacon-1b2030?style=flat-square)](https://oara.ai/beacon)
[![Prometheus Daemon](https://img.shields.io/badge/daemon-OAra%20Prometheus-1b2030?style=flat-square)](https://github.com/OAraLabs/Prometheus)

**The native desktop cockpit for your local-first agent.**

MIT-licensed native desktop client (Electron + React) for **[Prometheus](https://github.com/OAraLabs/Prometheus)** — your local-first AI agent daemon. No bundled backend, no model keys on disk; the daemon stays the single source of truth. It joins a Prometheus by approval or a one-time code, talks REST (`:8005`) + an authenticated WebSocket (`:8010`), and works the same whether the daemon is on `localhost` or across your tailnet.

![OAra Beacon & Prometheus walkthrough — Mission Home Armilla, live tool timeline, offline interactive artifacts with PNG/PDF export, 21+ OAuth 2.1 MCP presets, Screen Lasso & SkillForge, and sandboxed coding runs](docs/shots/oara-cockpit-demo.gif)

The full view-by-view tour lives in the Prometheus repo: **[Beacon guide](https://github.com/OAraLabs/Prometheus/blob/main/docs/guide/beacon.md)** · **[oara.ai/beacon](https://oara.ai/beacon)** · [Install & pairing walkthrough](https://github.com/OAraLabs/Prometheus/blob/main/docs/guide/install.md).

## Install

Prebuilt downloads are on this repository's **[Releases](https://github.com/OAraLabs/beacon/releases/latest)**
page, which is also the update feed; [docs/SETUP.md](docs/SETUP.md) walks through installing and
connecting. To build from source, see [Commands](#commands) and
[Packaging](#packaging); to install a development build over `/Applications/Beacon.app`
(`scripts/install-local.sh`), follow [docs/REINSTALL.md](docs/REINSTALL.md).
`npm run dist` emits the same artifacts CI attaches to draft releases:

- **macOS** — `Beacon-<version>-arm64.dmg` (Apple Silicon only; Intel Macs are not built,
  see `mac.target` in `electron-builder.yml`), drag Beacon to Applications. A local build without
  signing credentials is **unsigned**, so Gatekeeper will balk the first time: right-click the app →
  **Open** → **Open** once (or `xattr -dr com.apple.quarantine /Applications/Beacon.app`).
- **Linux (AppImage)** — `Beacon-<version>-x86_64.AppImage`, then
  `chmod +x Beacon-*.AppImage && ./Beacon-*.AppImage`. Universal; no install step.
- **Linux (deb)** — `sudo apt install ./Beacon-<version>-amd64.deb` (or
  `sudo dpkg -i` + `apt -f install`).

On first launch Beacon asks one question: set Prometheus up on this Mac, or join a computer that already runs it. On a Mac, setting it up is one click: Beacon downloads the notarized Prometheus app, checks it, puts it in Applications, starts it and connects. Joining finds the computers on your home network (or takes an address you type) and asks to be approved there. The older **setup wizard** is still there, under **Connect another way**, for a daemon you started yourself: run `oara daemon` on the host; in setup mode it prints a one-time pairing line (`address <host>:8005 · code ######`), and the wizard walks connect → model detection → identity → gateways → apply & wake → a real smoke-test round-trip. Already have a token? **Quick connect (advanced)** takes `address + token` directly.

![The Connect step — pair with a 6-digit code or an API token; Test diagnoses the connection before anything is saved](docs/shots/install-2-pairing.png)

## What's in the window

A seven-entry nav rail that never expands — **Mission** · **Chats** · **Coding** · **Workspace** · **Activity** · **Bots** · **Config**. A surface's second level is a pill row at the top of the surface (or a left drill-down column on Coding and Config), not a tree in the rail: Chats (Chat, Sessions) · Coding (Run, Loop Manager, Handoffs, OAra Blackboard) · Workspace (Files, Artifacts, Board, Documents, Wiki, Checkpoints, Skills, Integrations) · Activity (Live, Tool Feed, Status, Gym) · Bots · Config (grouped left sidebar: Agent, Routines & Knowledge, Connections & Access with Devices and Grants, Observability & Daemon). **Handoffs**, **OAra Blackboard**, and **Bots** are **owner-only** desktop views (hidden in Everyday mode and gated with an owner-only notice on scoped devices).

### Everyday mode

A new install opens on the everyday views: **Today** · **Chats** · **Workspace** (Documents, Artifacts, Wiki, Files) · **Config**, with the settings a person changes. Today is the home there: what needs you, what happened since you last looked, what is coming up. **Settings → Views → Show everything** (also in the palette) shows the full set described below, with Mission as the home. An install that already exists keeps everything until its owner turns that switch off; the mode changes what is shown and nothing else.

### Chat with a live tool timeline

Streaming markdown (GFM, syntax highlighting, collapsible code blocks), per-turn **tool-call chips with live durations** (parallel dispatches render as `‖N` batches), retry/edit-last, attachments via picker/paste/drag-drop. The composer carries a **per-session model switcher** (with auth-mode badges), the **Agent | Chat** mode toggle (tools vs plain reply), and the **🔍 force-search** toggle that arms the next message to start with a real web search. Long transcripts stay fast: only the recent tail is mounted (**Show earlier** reveals the rest on demand), so a session that has run for months doesn't render thousands of markdown trees to show you the last reply. Relaunching reopens the session you were last in.

While a turn runs, the **ActivityLine** narrates it — a live "◐ Rummaging… 47s · bash · round 2" that advances only on real daemon frames, never a CSS timer: **movement means liveness**, so if the link dies the line visibly freezes instead of spinning reassuringly. When the agent leaves files in its outbox, the reply grows **download chips** — click to fetch the file by content id and save it to Downloads. And long turns stay readable: past six tool calls the strip collapses to a **per-tool tally** that keeps running/error state visible.

![A local model answering with web_search + web_fetch chips in the timeline and the full composer row](docs/shots/chat-5-reply-done.png)

### A sidebar that scales past 100 sessions

Every session carries a **readable source chip** — Desktop, Telegram, Voice, Slack, and friends — and the list groups by recency: **Today / Yesterday / Earlier this week / Older**, bucketed by calendar day so "yesterday" means yesterday even at 00:20. Machine runs (bakeoff, verify, and eval harnesses) fold into a single dashed **Automated** chip excluded from the default view — the audit trail stays one click away without competing with real conversations. **Forget** removes a session durably on the daemon, not just locally; a forgotten session that speaks again revives rather than staying silently buried. Unread dots ride a per-session watermark (the daemon's high-water rowid), so a session that moved while Beacon was closed still shows as unread on a cold start. Subagent sessions nest under their parent rather than flattening into the list — the **Sessions** view renders the whole tree.

### Coding runs & the Loop Manager

Fire **sandboxed iterate-to-green coding runs** on the daemon and watch rounds stream live (tokens, duration, thinking flag). The terminal state is a verdict — acceptance exit code, branch, and a colorized diff. **Review-only: Beacon never merges or pushes** — and that's asserted, not just documented: `smoke:coding` exits non-zero if a `git merge` or `git push` ever shows up in the generated review commands. Runs are capped by default at **30 rounds / 1200s wall** (the daemon's own defaults), editable per run. The Loop Manager adds a PM cockpit above it: register repos, keep a `TASKS.md` board, edit the `LOOP.md` contract, and fire in Autonomous / Composed / Supervised mode — or start from nothing and let a loop **bootstrap a brand-new project** from the board. `TASKS.md` is rewritten byte-faithfully (only the task's own line changes), and both Loop and Documents are confined to allowed paths under the project root.

![A finished run — Converted ✓, acceptance exit 0, and the reviewable diff](docs/shots/run-2-artifact.png)

### Coding view: turn diffs, handoffs & OAra Blackboard (owner-only)

Built for Prometheus `0.10.0+` (each daemon subsystem is experimental and off by default; when disabled on the daemon, Beacon shows an unavailable state cleanly). All three surfaces are **owner-only** desktop views:

- **Per-turn unified diffs** — inspect unified diffs on file checkpoints before deciding whether to restore a turn.
- **Outside-agent handoffs (owner-only)** — under **Coding → Handoffs**, toggle per-project egress (default off, folder-bound), preview the server-compiled brief and confirm by hash before launching a confined outside ACP agent, watch live status, and cancel in flight.
- **OAra Blackboard mission overlay (owner-only)** — under **Coding → Blackboard**, inspect git-verified mission progress, the pinned `mission.md` constitution, roadmap items, the append-only interpretations log, active worker worktrees, and Pillar status + **Revoke** (the daemon mints a pillar-only credential with a limited scope and never displays tokens in the UI). The coordinator lives in the OAra Blackboard pillar, which is separate and not yet available; this release ships the open core in Prometheus that the pillar plugs into.

### Screen Lasso & SkillForge Record a Skill

Summon **Screen Lasso** from the **Armilla menu-bar icon**, the top bar, or `⌘⇧2` to snap any window or region into Prometheus without leaving your flow. The Copy/Record-first action bar puts **1-click Ask**, optional **voice transcript context**, and your **Micro-Soul Deck** (4 built-in defaults + 6 starter cards — email rebuttal, error diagnosis, meeting setter, executive TL;DR — customizable up to 32 cards) right under your cursor. To teach a recurring multi-step workflow once instead of re-prompting it, click **Record a Skill** from the Lasso bar or **Workspace → Skills**: Beacon pre-checks your daemon's `video_ingest` capability, records the region, extracts keyframes via your configured vision model, and stages a human-approved `SKILL.md` draft.

### Visual Artifact Gallery & 1-Click Export

Under **Workspace → Artifacts**, every agent deliverable renders in a visual card gallery (with a persistent **Cards | List** toggle for large collections): live scaled sandbox previews for interactive HTML mini-apps, magic-byte-sniffed image thumbnails (`beacon-artifact://image/<id>`), miniature CSV tables, Markdown excerpts, and document cover plates. Open any interactive HTML app inside Beacon's strict `beacon-artifact://` sandbox (`connect-src 'none'` by default — zero external calls, persistent `window.oara.state`, immutable version history + restore, live theme sync, and **Pick Element** feedback straight back to chat). Every preview carries a 1-click **Export ▾** menu to save as **PNG**, full-page **vector PDF**, or **standalone HTML / SVG / Markdown** directly to `~/Downloads`.

### Curated MCP Connector Gallery (OAuth 2.1 + PKCE)

Under **Config → Connectors**, pick from **21+ verified remote MCP presets** with official brand marks — including **Google Workspace**, Notion, Linear, GitHub, Jira, Cloudflare, Sentry, Vercel, Railway, and Home Assistant — and connect via browser-based **OAuth 2.1 + PKCE** sign-in (with optional pre-registered client credentials and automatic token refresh). Every remote tool remains gated by Prometheus's per-tool allowlist and approval queue.

### Bots roster & manager (owner-only)

From the top-level **Bots** rail destination right under Activity (desktop-only, **owner-only**, hidden in Everyday mode), Beacon surfaces Prometheus `0.10.0+` declarative bots:

- **Archetypes & 3D mini-Armillas** — start from built-in archetypes (Inbox Triage, CI Guardian, Research Scout, Daily Digest), pick an interactive 3D mini-Armilla ring pigment & geometry, edit `SOUL.md` directly, and choose free local inference or daily USD spend caps on API backends.
- **Roster & status** — light (shared daemon) vs heavy (dedicated) deployment, exposure (`internal` vs `internet-facing`), read-only or isolated memory badges, daily USD spend bar against the persisted spend ledger, Pause state, manifest errors, and declared routines.
- **Manage & organize** — create, edit, enable/disable, and delete or purge bots; organize and filter by Group and Tags; **Run now** (unattended fail-closed by default, or attended routing approvals to **NEEDS YOU** labeled with the bot); and **Open bot chat**.
- **Scoped grants & confirmations** — inspect each bot's scoped grants with their `run_mode` (attended chat grants never apply to scheduled/unattended runs unless explicitly promoted), revoke a single bot's grants without touching owner grants, and confirm power-widening edits, enabling, purge, or grant promotion through server-verified confirmation steps.

### Activity → Gym & Hardware Companions

- **OAra Gym Codex Forge (`Activity → Gym`)** — live training telemetry, round history, dataset metrics, host health, and two-step confirmed Promote / Rollback for local SFT + dual-LoRA DPO runs powered by [OAra Gym](https://github.com/OAraLabs/oara-gym).
- **Beacon iOS & Even Realities G2 (preview)** — [Beacon for iOS](https://oara.ai/beacon-ios) (public TestFlight beta) and **OAra Beacon G2** (hardware preview for Even Realities G2 smart glasses & the Even R1 ring) pair to the same Prometheus daemon over scoped control-plane routes.

### Documents with AI redlines

A calm writing surface over the daemon's documents folder — auto-save, multi-tab, and **Ask AI**: describe a change and review the proposed edits as inline tracked-changes with per-edit Accept/Reject. Nothing touches disk until you accept.

![AI-proposed edits pending review as inline tracked changes](docs/shots/panel-documents-redlines.png)

### Mission Control, feeds, and the Board

**Mission** is the cockpit home: agent state, model/uptime, actionable approvals, telemetry headline, task ticker, and the Armilla — a telemetry-driven armillary sphere whose motion is live daemon work. At its center sits the **Attention inbox**: one ranked queue for everything blocked on you — exec approvals first (the agent is stopped, waiting on consent), then stalled sessions, then failed sends. That composed queue is what Mission's "needs you" card renders; the tray HUD reads the same approval and failed-send surfaces so you can check the count without summoning the window, but stalled sessions live in the main window's renderer store and aren't mirrored there yet. **Live** streams every gateway frame (filter, search, export, and **pause** — which freezes the rendered snapshot so a busy agent can't scroll the thing you're reading off the screen). **Tool Feed** aggregates tool calls across sessions with success stats. **Status** is the read-only instrument panel: agent status, a **context inspector** for the live session's window, the Sentinel dream log, and the daemon's profiles, all polled every 4s. **Board** is a daemon-backed Kanban whose stories can be dispatched straight into coding runs. Mission's models card reports **how many of your configured models are actually reachable** (`N/M ready`), so a dead endpoint or a missing key reads as unavailable up front rather than failing at send time.

### Models & keys, without touching a config file

Config → **Models** manages every provider key over the daemon's REST (paste once — live immediately, never displayed again), links each provider's console, and shows **how** each one is connected. xAI supports **"Sign in with SuperGrok"** — an OAuth device flow that uses your subscription instead of an API key.

Config → **Routines** (`/api/cron`) is a real scheduler, not a viewer: start from built-in **starter templates** or create a custom job (name + schedule with plain-English preview + command), **Run** it now fire-and-forget, enable/disable it, or delete it — every write re-reads `/api/cron`. The schedule is sanity-checked client-side and fully validated by the daemon. Armed jobs also show up on the Armilla as diamonds parked at their firing hour, so the dial reports schedules rather than only history.

**Unified Skills & Knowledge:** Workspace → **Skills** combines **Installed & Pinned** with **Proposed Drafts** (full Accept / Reject review for daemon-proposed skill drafts). Workspace → **Wiki** includes a read-only **Memory** view (`MEMORY.md` and `USER.md`) alongside the compiled wiki. **Activity → Status** includes a 30-day usage summary, and **Tool Feed** shows an owner-gated daemon telemetry strip.

**Integrations** is deliberately generic (contract v0.1): every view renders from a manifest plus wire schemas, with *no* integration-specific code in Beacon. If a control surface can't be expressed in the contract, that's a contract gap to fix — not a special case to hard-code. New integrations need no Beacon release.

![The Models tab — provider cards, auth-mode badges, and an active SuperGrok session](docs/shots/extra-models-tab.png)

### Memory you can edit

Config → **Memory** is an editor, not a viewer: the agent's `MEMORY.md` and `USER.md` are editable in place, with a live character meter against the daemon's budget. Saves are conflict-safe — if the agent wrote memory while you were typing, the save is rejected (409) and comes back with the current truth so your draft rebases on top of it; a stale save can never clobber. The daemon snapshots the previous content before every write, so there's history behind every edit.

### Nine themes & live typography presets — Config → Appearance

NOX (The Observatory, default) · NIGREDO (The Camera Obscura) · LVX (The Vellum) · AVRVM · VMBRA · AERVGO · CAERVLA · GLAVCVM (The Herbarium) · AETHER — nine plates, live-preview tiles, one click, persisted. Plus **SYSTEMA**, a tenth choice that follows the OS appearance and re-skins live between NOX and LVX as the system flips light/dark. Every informational color pair in every plate is measured by `npm run lint:contrast`, not eyeballed.

Underneath the plates sits the live-preview **Typography** picker (also reachable from `⌘K`): **Editorial** (default — humanist chrome with book-serif replies using bundled OFL variable fonts), **Classic Beacon** (EB Garamond), **Modern Sans**, and **Studio Mono**. Every service, provider, tool group, and file icon uses static inline SVG glyphs inheriting the active plate's tokens — zero external font or icon fetches at runtime.

![Config → Appearance — grouped left Config nav with static SVG badges, the Skin Codex plates, and the live Typography preset picker](docs/shots/extra-theme-picker.png)

### The sessions panel & NEEDS YOU triage shelf

264px beside the thread. A review-only **NEEDS YOU** triage shelf at the top flags pending approvals (clicking **Review** focuses the full approval card — never bypassing approval guards) and failed outbox sends. Below sit three scopes — **All · Unread · Voice**, each with its count — and a
filter button that opens the source facets (Beacon, iOS, Desktop, Web, Telegram, Automated,
Harness, Unlabelled) in a popover, because source is a facet, not a top-level mode. Rows are
compact (28px): source tag · title · unread dot · time. The footer is the open conversation's
context meter (`2.2k / 33k ctx · 7%` over a bar), with the full breakdown one click away on
Status.

### Mission

Two columns: the Armilla with a four-pair legend (SPIN · NODES · DIAL · FROZEN — the only place
the "motion is telemetry" contract is written down), and the HUD beside it. Every card sizes to
its content, and an empty card is one row (`NEEDS YOU · Nothing waiting on you. · 0`). One
accent per region: **New chat** is the page's primary action; status keeps its own scale (teal
healthy, lapis for a pending permission or a secondary link, sanguine for error).

### Config → Models

The backend registry is a table — host · runtime/model · endpoint · window · latency · state ·
Probe — where a row reads UP or DOWN from a fresh check (an old reading is re-checked, never shown
as a state), a `N pulled` chip expands, and one summary line up top
(`1 backend down · 1 provider without a key`) comes with a **Show only problems** filter. Providers are one row each (name · model · key state · Add /
Replace key); the key field opens only on demand.

### The dock: inspector, browser, terminal, progress & conversation items beside the chat

The chat view has exactly **one** right-hand dock — the conversation stays, the dock opens beside
it, like Claude Code's desktop layout. It hosts one pane at a time (a three-way split is unusable
at these widths): the **inspector** (`⌘1` — tool call arguments/results, files, rendered artifacts, and a **Rendered ⇄ Source** Markdown reader for `.md` files, `.md` artifacts, skills, and summaries), the **browser** (`⌘2`), the **terminal** (`⌘3`), **progress** (`⌘4`), or **items** (`⌘5` — the conversation's work folder, turn checkpoints, and recent artifacts, gated by device role and UI mode). One segmented control in the thread header —
adjacent to the pane it opens — picks which; `⌘1`–`⌘5` toggle them from any view, `Esc`
closes, **Focus mode (`⌘\`)** hides the sidebar and dock without clobbering your persisted dock state, and switching chats restores each conversation's last dock pane. The composer's **Browser** / **Terminal** buttons open the two you would hand
something to the agent from. The dock is deliberately *not* reachable from the rail: a trigger at
the far-left edge that opens a pane at the far-right edge was the defect this replaces. Opening
the browser or terminal collapses the session list so the thread keeps its reading width; the
inspector does not. The dock collapses by default, and its width is a draggable divider that
persists. Switching panes never reloads the browser page or restarts a shell: the hidden pane is
*hidden* — for the browser that means the native view's rect is zeroed, not merely painted over.
Each pane pops out to its own window from the dock and comes back to it.

### A browser pane you drive — the agent cannot

`⌘2` (or the dock group's globe, or the composer's **Browser**) opens the dock on a web view beside the chat:
URL bar, back / forward / reload / stop, zoom, find-in-page, and readable error pages for a name
that does not resolve, a refused port, or a bad certificate. **Send to chat** puts the page's
URL and your selection (or its readable text, truncated with a visible marker) into the composer
as *your* message — you send it, or you don't. The composer is right there: that is why the pane
lives beside the conversation rather than replacing it.

![Browser pane](docs/shots/browser-pane.png)

Tabs: a strip above the toolbar — new, close, click to switch, drag to reorder — and a
page's `window.open` / `target=_blank` opens a new tab here rather than leaving the app.

It pops out into its own window (bounds remembered) and back: the web contents *move* between
windows — nothing reloads, history and scroll survive — and closing the pop-out reattaches
rather than losing the page. Send to chat works from the pop-out too; the block goes to the
main window's composer. The satellite window is `src/main/popout-window.ts`, built so the
terminal pane can pop out the same way.

It is a **human viewer**, deliberately: the page lives in a `WebContentsView` owned by the main
process, in its own in-memory session (no cookies shared with the shell, nothing persisted
across launches), with no preload and no bridge. Permission requests are denied without a
prompt and the pane says so; downloads are blocked and named; `window.open` opens
a new tab, never a popup. There is **no IPC path from a chat or agent message to this
view's navigation or execution** — `smoke:browser-invariant` asserts that on the source and
plants fourteen such wirings to prove it can see them. Agent browsing stays the daemon's gated,
audited `browser` tool.

### Cross-cutting

`⌘K` command palette with deep links into every Config surface · `⌘⇧Space` global quick-capture composer (same send path as Chat — cache, outbox, durable re-key) · exec-approval overlay with native notifications + tray badge · hide-to-tray (the connection survives — and a first-time coach says so, with a Settings switch to make ✕ quit instead) · launch at login (macOS/Windows, packaged builds) · per-kind notification preferences (approvals, replies, tasks, disconnections, plus a master mute) so a busy install can quiet the noise WITHOUT giving up the blocked-agent alert · a Skin Codex of nine plates plus SYSTEMA (follow the OS light/dark) · offline outbox that drains on reconnect · a connection indicator that shows an **amber lock when REST is auth-rejected** so "connected" can't lie · zoom (`⌘+` / `⌘-` / `⌘0`) that survives a restart, which Electron otherwise resets to 100% on every launch.

Exec approvals are **binary and global**: the daemon's queue is approve/deny (no web-style allow-once / always-allow), and a pending action isn't scoped to a session — so it surfaces wherever you are, not only in the conversation that triggered it.

A rejected bearer renders as **one** state everywhere — REST 401 and WS 4401 both land on the same "not authorized" surface across panels, the socket, and the file preview — so a bad token never masquerades as an empty workspace.

In the menu bar, the tray icon is the **Pulse** mark — a Retina template icon that recolors to match a light or dark bar on macOS — with a live status tooltip (idle / thinking / tool running / error) and a click-to-open HUD: connection state, daemon status and uptime, pending-approval and failed-send counts, and the last gateway event, all without summoning the window.

## Connection setup

Settings (`⌘,`) keeps the connection's address and token under **Advanced** (REST `:8005` and
WebSocket `:8010`; a home-network Prometheus also serves TLS on `:8006` / `:8011`). **Test**
probes `GET /api/status` and the WS first-frame handshake with the typed values before anything
is saved; **Save & test** stores the address in app-data and the token in the OS keychain (via
`safeStorage`) — the token value
never reaches the renderer again. Beacon presents the token on the WebSocket's first frame;
current daemons require it (close code 4401 otherwise). Test reports REST and WS as distinct
results.

The link also can't lie about being alive. A half-open socket — the machine slept, a NAT or
tailnet path dropped — dies without ever delivering a close event, so without probing,
"Connected" could point at a dead socket indefinitely. Beacon pings the WebSocket every 20
seconds and terminates it after 45 seconds of silence, routing straight into the normal
reconnect backoff; opening the laptop lid triggers an immediate redial (`powerMonitor`).
And a send that fails while the indicator says connected surfaces an error in the chat
instead of silently queueing.

Pairing refuses to false-succeed. A daemon that answers `200` **without** a token is an
error, not a silent empty-token pair; a wrong code reports how many attempts remain, and
locked / expired / already-used each say which. After a successful pair the only thing that
ends the wait is the real daemon answering `GET /api/status` — a setup server that merely
disappeared mid-restart keeps waiting rather than proceeding on a guess. On Linux without a
secret service (headless session, no gnome-keyring) `safeStorage` would throw and hard-wall
first-run Connect, so Beacon falls back to Electron's sanctioned `basic_text` backend —
Linux-only by construction, since the call throws on macOS/Windows where the keychain always
exists.

The window paints from a local SQLite cache immediately, then reconciles against the daemon
by a durable **rowid cursor** — fetching only what it hasn't already stored. Your own message
renders optimistically and is re-keyed to its durable rowid when the daemon echoes it back
(matched on `client_msg_id`), so the row you're looking at becomes the real row rather than
being replaced by a duplicate. The cache is a read-through cache and a write-behind outbox,
never a second source of truth.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| `⌘K` / `Ctrl+K` | Command palette (views, sessions, actions) |
| `⌘,` / `Ctrl+,` | Connection settings |
| `?` | Shortcut sheet (outside inputs) |
| `Enter` / `Shift+Enter` | Send / newline |
| `Esc` | Close palette / sheet / popover / quick capture / the dock |
| `⌘1` / `Ctrl+1` | Open / close the inspector pane (the dock, beside the chat) |
| `⌘2` / `Ctrl+2` | Open / close the browser pane (same dock) |
| `⌘3` / `Ctrl+3` | Open / close the terminal pane (same dock) |
| `⌘4` / `Ctrl+4` | Open / close the progress pane (same dock) |
| `⌘5` / `Ctrl+5` | Open / close the conversation items pane (work folder, checkpoints, artifacts) |
| `⌘\` / `Ctrl+\` | Toggle Focus mode (hide/show sidebar & dock; outside inputs) |
| `⌘[` / `⌘]` | Navigate back / forward through view history (outside inputs; or browser history in browser pane) |
| `⌘L` · `⌘F` · `⌘R` | In the browser pane: address bar · find · reload |
| `⌘⇧B` / `Ctrl+Shift+B` | Summon Beacon from anywhere (global) |
| `⌘⇧Space` / `Ctrl+Shift+Space` | Quick-capture mini composer (global) |

## Layout

```
src/
  main/        Electron main process (Node) — owns the connection, SQLite cache, IPC
  preload/     contextBridge — the ONLY renderer↔Node surface (allowlisted)
  renderer/    Vite + React UI
  shared/      IPC channel + payload contracts shared by all three
scripts/       maintenance/proof scripts: lints, probes, release tooling
docs/          README screenshots
```

## Commands

```bash
npm install            # also rebuilds better-sqlite3 for Electron's ABI (postinstall)
npm run dev            # electron-vite dev (needs a display)
npm run build          # build main + preload + renderer into out/
npm run typecheck      # tsc for the node (main/preload) and web (renderer) projects
npm run lint:tokens    # design-token lint — no hardcoded colors outside theme/tokens.css
npm run verify:quick   # typecheck, lints and a few fast smokes: the edit loop
npm run verify         # typecheck, lints, build and every smoke: run it before a pull request
npm run rebuild        # manual native-module rebuild (better-sqlite3, node-pty), if postinstall was skipped
npm run sqlite:proof   # headless proof that better-sqlite3 loads under Electron's ABI
npm run dist           # package a distributable for the current platform — see Packaging below
npm run dist:mac       # build + package the macOS .dmg explicitly
npm run dist:linux     # build + package the Linux AppImage + .deb explicitly
```

### Smokes

**Over a hundred `smoke:*` scripts** — headless proofs (`ELECTRON_RUN_AS_NODE`), run after
`npm run build`; `npm run smoke:all` runs every one, and `verify` runs it. Beacon has no component-test framework, so shared logic (timeline
batching, session grouping, attention ranking, presence) is written pure specifically
to be provable headless. Most smokes are pure/stubbed; `step2`/`step4` exercise the
LIVE daemon end-to-end and need a bearer + a patient timeout when the model backend
is slow. `verify` and `smoke:all` never contact a Prometheus you have not named with
`BEACON_GATEWAY_HOST`, this computer's own included. A live smoke run by itself does.

```bash
BEACON_GATEWAY_HOST=<host> BEACON_SMOKE_TOKEN=<token> npm run smoke:all   # the live smokes too
BEACON_SMOKE_REPLY_TIMEOUT_MS=420000 npm run smoke:step2                 # one live smoke, patiently
npm run smoke:step4 / step5 / step6              # cache, creds, tray/unread
npm run smoke:parts / approval / attachment / forget / panels
npm run smoke:trust / timeline / palette
npm run smoke:ws-liveness / activity-frames / session-groups / session-sources / order / real-history
npm run test:markdown                            # gfm + syntax-highlight rendering
```

The browser pane has two smokes and a real-app probe. `smoke:browser` covers its pure layer;
`smoke:browser-invariant` (also in `verify:quick`) asserts on the source that no chat/agent
message can reach the view's navigation or execution, then plants fourteen such wirings and
requires each to be flagged. `npm run probe:browser` drives the built app over CDP and the main
inspector (embed geometry, session isolation, hardening, CSP, permissions, downloads, popups,
error pages, send-to-chat); `probe:browser-packaged` runs the same against
the probe build `dist-probe/mac-arm64/Beacon.app` after `npm run pack:mac:probe` (a release
build refuses the inspector and CDP; see `electron-builder.probe.yml`). `BEACON_SHOT_DIR=docs/shots`
makes the probe take the README screenshots. `npm run probe:browser-leak` pops the pane out and
closes it 30 times, then opens and closes 30 tabs, and reads `app.getAppMetrics()` before and
after: web contents and process counts must be identical, working-set growth bounded. (Measured
2026-09-03: 3 web contents and 6 processes before and after both loops; +34 MB then +7 MB.)

**Layout work has a gate no check can stand in for.** A relocation can pass every smoke, probe
assertion and typecheck and still break when squeezed — the side panel's first packaged
screenshot showed the chat top bar painting over the panel header at a ~400px conversation,
which nothing in the suite could see. So for any change to the shell's layout: take a
**packaged** screenshot with a **real session** (a copied profile, not the env-gateway Home
composer), at the **narrowest supported conversation width**, and look at it.
`PROBE_SHOT=<png> BEACON_APP=packaged node scripts/terminal-app-probe.mjs` produces one. The
probes prove behaviour; only the picture proves layout.

### Headless boxes

Electron's windowed mode needs an X server. On a headless host install `xvfb` and run
`xvfb-run -a npm run dev`. The native-module load is verifiable without a display via
`npm run sqlite:proof` (uses `ELECTRON_RUN_AS_NODE`).

## Security baseline

`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; renderer reaches Node
only through the allowlisted preload bridge; strict CSP on the packaged renderer; external
links open in the OS browser. The gateway address and credentials are **never** committed —
they live in the OS keychain and the gitignored app-data DB.

**The browser pane is a human viewer.** Its pages run in a main-process `WebContentsView` on the
in-memory `browser-pane` partition — never the shell session — sandboxed, context-isolated, with
no preload. The user drives it; the agent cannot navigate it, click in it, read it, or inject
script into it, and `smoke:browser-invariant` fails the build if a path from a chat frame to
`loadURL` / `executeJavaScript` / `sendInputEvent` ever appears.

**No runtime network fetch for assets.** The typefaces (Cormorant Garamond, EB Garamond, Inter,
JetBrains Mono, IBM Plex Mono) are bundled OFL fonts loaded from inside the app — Beacon never
requests a font, script, or stylesheet from a CDN at runtime. Everything it does connect to is
listed under [Privacy](#privacy).

**The gateway address is never hardcoded.** It is configurable and defaults to the local
daemon; a private gateway IP must never appear in committed source, which is enforced as an
architectural rule rather than left to habit. Filesystem reach is confined too: the Loop
Manager and Documents can only touch allowed paths under the project/documents root, and the
smokes assert the guards hold.

## Packaging

`npm run dist` builds `out/` then runs electron-builder (`electron-builder.yml`) for the
current platform: a `.dmg` on macOS, an `.AppImage` + `.deb` on Linux, all emitted to `dist/`
(`npm run dist:mac` / `npm run dist:linux` target a platform explicitly). `npm run pack`
makes an unpacked `.app` (no installer) for a quick check. better-sqlite3's native addon is
`asarUnpack`ed so it loads at runtime on both platforms.

Releases are built by `.github/workflows/release.yml` on a `v*` tag pushed to this repository,
after a maintainer approves the `release` environment, and attached to a **draft** release here —
nothing ships until a human publishes the draft. The macOS CI build is signed and notarized when the
signing secrets are configured, and unsigned (with a warning) when they are not.

**Unsigned (personal use).** With no Apple credentials the `.dmg` is unsigned — fine for your own
Mac: right-click the app → **Open** once to clear Gatekeeper (or
`xattr -dr com.apple.quarantine /Applications/Beacon.app`).

**Signed + notarized (distribution).** electron-builder signs automatically when a *Developer ID
Application* identity is in your login keychain (or via `CSC_LINK` / `CSC_KEY_PASSWORD`).
Notarization (`scripts/notarize.cjs`, an `afterSign` hook) runs only when these are exported:

```bash
export APPLE_ID="you@example.com"
export APPLE_APP_SPECIFIC_PASSWORD="abcd-efgh-ijkl-mnop"   # appleid.apple.com → App-Specific Passwords
export APPLE_TEAM_ID="XXXXXXXXXX"                          # Developer Team ID
npm run dist
```

The icon is generated by `scripts/make-icon.py` → `build/icon.png` (electron-builder derives the
`.icns`); hardened-runtime entitlements are in `build/entitlements.mac.plist`. Apple credentials
are read from the environment only — **never** committed.

## Status & known limits

Beacon is **MIT-licensed and in beta** and moves fast alongside Prometheus; the current version is on the
[Releases](https://github.com/OAraLabs/beacon/releases/latest) page. Shipped and verified hands-on
(macOS over Tailscale and Linux against a live daemon): the setup wizard + pairing, streaming
chat with the tool timeline + ActivityLine + artifact download chips, the sessions sidebar
with recency groups and the Automated fold, every view, the Attention inbox, coding runs and
loops, Coding turn diffs + owner-only Handoffs & OAra Blackboard overlay, owner-only Bots
roster & manager, Documents with AI redlines, the Models key manager + SuperGrok OAuth, the
Memory editor, half-open-socket liveness detection, themes, palette, quick capture, the
Pulse tray + HUD, notifications, and the offline outbox.

Honest limits, so you're not surprised:

- **0.10.0 owner-only views require matching daemon opt-in** — Handoffs, the OAra Blackboard
  overlay, and Bots are desktop-only owner views (hidden in Everyday mode; scoped devices see an
  owner-only notice) and require Prometheus `0.10.0+` with the corresponding experimental
  subsystem enabled; against older or default-off daemons they render an unavailable/disabled
  state cleanly.

- **Coding live views only show runs launched from that Beacon instance** — you can't attach
  to a run started elsewhere, and a relaunch mid-run loses the live view (the run itself
  continues on the daemon).
- **Supervised mode is watch + Stop** — the daemon supports pause/inject/resume, but Beacon's
  UI for it is still on the roadmap.
- **Loop Manager registers local repo paths on the daemon host** — no SSH/remote hosts yet.
- **Integrations has no "add" UI yet** — entries are hand-added to `integrations.json` in
  app-data. The `oara` entry may also carry `"options": { "vadPort": 8013 }` for hands-free mode's
  VAD service on the same host; without it Beacon uses 8012.
- **Stalled turns don't reach the tray HUD** — the menu-bar popover counts approvals and failed
  sends; stalls live in the main window's renderer store and need a main-process mirror first.
- **Launch at login is macOS/Windows only** — Electron's `setLoginItemSettings` is a no-op on
  Linux, so the Settings → Startup switch renders disabled there with that reason rather than a
  control that silently does nothing. (An XDG autostart entry would be its own feature.)
- **Auto-update is unproven end to end** — the feed is OAraLabs/beacon from 0.3.0, but no
  installed build has yet updated itself from it; builds before 0.3.0 point at the old private
  feed and need one manual install.

## History

Beacon was built privately during 2026. This is the first public release of its source; development continues here in the open.

## Privacy

Beacon connects only to the daemon and services you configure, the sites you open in its browser pane, and github.com/OAraLabs/Beacon to download and install updates automatically. If you ask Beacon to set up Prometheus on your Mac, it also connects to github.com/OAraLabs/Prometheus to download it, and checks that the download is genuine before it runs it. If you choose to sign in with OpenRouter, Beacon opens openrouter.ai in your browser and connects to openrouter.ai to exchange that sign-in for a key, which it hands to Prometheus and does not store. It sends no analytics. The details are in [PRIVACY.md](PRIVACY.md).

## Contributing

Bug reports are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request, and
[SECURITY.md](SECURITY.md) to report a vulnerability privately.

## License

Free · open source (MIT) · beta. Beacon is released under the [MIT License](LICENSE), the same license as
[Prometheus](https://github.com/OAraLabs/Prometheus); every build ships it as `LICENSE.txt`. The names
Beacon, OAra and OAra Labs, and the Armilla and the app icon, are trademarks: see
[TRADEMARKS.md](TRADEMARKS.md). The open-source software Beacon includes, each with its license, is listed in
[THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). After a dependency changes, `npm run build && npm run
notices` regenerates it; `verify` fails while it is stale. Settings → About opens both, and Chromium's
licenses.
