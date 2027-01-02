# Changelog

Beacon's releases, newest first. Installers for each published version are on the
[Releases](https://github.com/OAraLabs/beacon/releases) page, which is also the update feed: Beacon 0.3.0 and
later update themselves.

## Unreleased

### First-time setup
- **Sign in with OpenRouter identifies OAra Prometheus.** The sign-in exchange tells OpenRouter the app is OAra Prometheus
  (https://github.com/OAraLabs/Prometheus), the same app identity OAra Prometheus uses for its model requests.
- **Setup says plainly which Google keys work.** Google's newer keys (they start with "AQ.") can't be used yet, so the
  choice asks for an older one, and pasting a new one explains why instead of saying it doesn't look like a key.
- **Setup keeps the AI you picked last.** A slow key check could replace the company you picked next, so setup could
  finish with the one you had just left. An answer that comes late now changes nothing.
- Setup says what Google may do with messages sent on its free tier, asks you to "add your key" rather than "connect
  your account", and gives a 16 GB Mac 16 GB of memory instead of 17.
- The setup guide starts with the setup Beacon has today.

### For developers
- **The test check no longer contacts a Prometheus running on your computer.** `npm run verify` and `npm run smoke:all`
  use one only when you name it with `BEACON_GATEWAY_HOST`.

## 0.6.11 (2026-12-29)

Beacon 0.6.11 gives each of your devices a card with a picture, which you can change, keeps files you haven't sent yet
with their conversation, makes the context meter in the message box open Status, and keeps Beacon's local click log to
Beacon's own page and menu names.

> **Prometheus version note:** pictures beside home machines need **Prometheus 0.10.8**, the version that lets Beacon
> edit that list. Everything else here works with older versions too.

### Devices
- **Config → Devices shows a card for each device (`#183`),** with a drawing of it, when it was last seen, and marks
  for an owner device and one that may use the computer. Devices not seen in 30 days are a short list below the
  cards, and revoked ones stay folded away. The card for the Mac you are using shows which Mac it is. Beacon reads
  that on this Mac and doesn't send it to Prometheus.
- **Choose the picture yourself (`#184`).** Click the drawing on a device's card, or beside a home machine in
  **Config → Models → Your own hardware**, and pick from 19 (Mac mini, Mac Studio, DGX Spark, GPU tower, rack server
  and more). You can also say how many GPUs it has, 0 to 4. Your choice is saved on this computer and not sent to
  Prometheus.

### Chats
- **The context meter in the message box now opens Status when you click it (`#187`),** like the one under the
  conversation list. Before, a click did nothing. Where Status can't show that conversation (the everyday views, a
  conversation in its own window, a bot's chat) it only shows the numbers.
- **Files you attach but haven't sent yet now stay with their conversation (`#189`),** like the text you typed, when
  you open another view, switch chats or move the conversation to its own window and back. Before, they were dropped
  without a word. They are kept in memory only, so they go when you quit Beacon or switch to another Prometheus.
  Deleting a conversation now also closes its own window, and setting Beacon up again closes them all.

### Privacy
- **Beacon's local click log now writes only the names of Beacon's own pages and menus.** Lines already in the file
  stay until newer ones replace them. (`#185`, `#186`)

## 0.6.10 (2026-12-27)

Beacon 0.6.10 lets you add, edit, test and remove home machines right under **Config → Models**, and choose any
saved home machine as your main model.

> **Prometheus version note:** these controls (`#180`, `#181`) need **Prometheus 0.10.8**. Older versions (such as
> 0.10.7) simply don't show them, so **Config → Models** stays as it is.

### Models & Home Machines
- **Add, edit, test and remove home machines (`#180`,** needs Prometheus 0.10.8). Under **Config → Models → Your
  own hardware**, click **+ Add a machine**, enter its address (and an optional API key), click **Check** to see
  what server and models are running there in plain words, pick a model, give it a short name and save — no config
  file to edit and no restart needed. Each saved machine has **Edit** (sending only what you changed), **Test**
  (running a quick tool check and refreshing its status) and **Remove** (showing how many chats go back to the
  main model). Addresses on the internet ask for confirmation before saving, and API keys go straight to the main
  process and are never shown back.
- **Choose a home machine as your main model (`#181`,** needs Prometheus 0.10.8). Saved machines appear first
  under **Main model → Who runs it** with their name, engine and model. Picking one saves it and offers **Restart
  now**; **Now** and **After a restart** name the machine when it runs on your own hardware. Switching from your
  own hardware to a cloud company tells you where your own hardware was saved so you can always switch back, and
  editing a machine that is also your main model reminds you to choose it again under **Main model** if you change
  its address.

## 0.6.9 (2026-12-24)

Beacon 0.6.9 adds the Pillars settings page, makes Terminal's tailnet SSH buttons work with your SSH config and
remembered usernames, keeps "Skip" on missed bot routines, and, on macOS, stops Screen Lasso from sending password
managers or your private apps to a model.

> **Prometheus version note:** the **Pillars** page (`#175`) needs **Prometheus 0.10.7**. Beacon hides it until the
> connected Prometheus advertises the `pillars` capability, so with earlier versions it stays hidden. 0.10.7 also
> turns on the bot controls added in Beacon 0.6.7 (`#169`): wake catch-up, folder triggers, the workspace file
> browser and run summaries.

### Settings
- **Pillars page (`#175`,** needs Prometheus 0.10.7). Owners in Full mode get a **Pillars** tab under **Settings →
  Agent** showing each local pillar's status, version and model, an **Off / Watch only / Help** switch, a **Can
  read your messages** toggle (with confirmation before turning it on), and a plain-language 7-day summary.
  Changes apply from the next message with no restart.

### Terminal
- **Tailnet SSH buttons that match your SSH config (`#177`).** Clicking a machine in the Terminal pane's tailnet
  row now checks `ssh -G` for the short name first (first label of the MagicDNS name, then the host name) before
  falling back to the full name, so your `~/.ssh/config` user and key settings apply.
- **"Connect as" per machine (`#177`).** When a machine has no `~/.ssh/config` entry, you can set a **Connect as**
  username remembered on this computer (usernames only, never passwords), and Beacon offers it right in the exit
  bar after **Permission denied**.
- **Safer first connections and clearer errors (`#177`).** First-time connections to listed tailnet machines accept
  the new host key automatically only when SSH actually connects to that peer's tailnet address and you have not
  set `StrictHostKeyChecking yes`; changed host keys are still refused, passwords are never prompted for, and
  failed SSH connections show one plain line on what went wrong and what to do.

### Screen Lasso & Computer
- **On macOS, Screen Lasso keeps password managers and private apps from your models (`#178`).** It refuses to send
  or record a selection that shows a password manager (including a browser vault page it recognises by its title) or
  an app or window title on your new **Never send to AI** list. **Copy** and **Save PNG** still work, because they
  stay on your computer. An icon in the menu bar, or a window fully covered by another, does not block a capture.
  A recording is checked when it starts, not while it runs. On Linux this check does not exist yet: Screen Lasso
  there still sends screenshots only to local models unless you allow hosted ones.
- **Window Watch frame support (`#178`).** Beacon understands the new Window Watch gateway frames; **Window Watch
  has no screen yet** in the app.

### Bots
- **Missed routines keep "Skip" (`#176`).** When the connected Prometheus advertises wake catch-up, Beacon now
  sends `missed_policy` and `missed_window_hours` for every routine — including **Skip** — so switching a routine
  to Skip sticks, and new routines start on **Run once on wake (default)** to match Prometheus 0.10.7.

## 0.6.8 (2026-12-22)

Beacon 0.6.8 adds custom skins: Apple/iOS, minimal and terminal looks out of the box, and skins that Prometheus
designs for you in chat and you apply with one click. It also finalizes the Beacon crest and regroups Workspace's
tabs.

> **Prometheus version note:** designing a skin in chat uses the `beacon-skin` skill, which ships in
> **Prometheus 0.10.6**. The skins, the presets and the preview card itself work with any supported Prometheus.

### Appearance
- **Custom skins (`#173`).** Pick an Apple/iOS, minimal or terminal skin, or ask Prometheus in chat to design one.
  A design arrives as a live preview card with **Apply skin**, **Save**, **Return to Codex** and its JSON; nothing is
  applied until you click. A skin can set only plain hex colours and a fixed set of chrome, font and corner
  styles, and Beacon adjusts its text colours to stay readable (WCAG 2.1, at least 4.5:1). Starter presets: iOS
  Light, iOS Dark, Minimal Light and Phosphor CRT.
- **The finished Beacon crest (`#172`).** The ΩA mark keeps its brass and red on every skin and stays sharp at
  small sizes.

### Workspace
- **Tabs in three groups (`#172`).** Artifacts · Board · Files, Wiki · Documents, and Checkpoints · Skills ·
  Integrations. Workspace opens on Artifacts and remembers the last tab you used in a session, and Artifacts and
  Board show the owner a count when they have items.
- **Hidden files stay hidden (`#172`).** The Files panel hides dotfiles, `venv` and `__pycache__` until you turn on
  **Show hidden**.

## 0.6.7 (2026-12-20)

Beacon 0.6.7 puts bots front and centre: each bot opens on its own live chat, and its editor covers the new per-bot
controls in Prometheus 0.10.5 (connector tools, skills, a fenced browser, event triggers and handoffs to other bots,
and pausing to ask you for approval). Embedded integrations also get their own tab in Workspace.

> **Prometheus version note:** the bot controls from `#162`–`#166` need **Prometheus 0.10.5**. Beacon sends them only
> when you set them, and an older daemon refuses a bot that sets them. The controls from `#169` (wake catch-up for routines, folder triggers, the
> bot workspace file browser and run summaries) need a Prometheus release **after 0.10.5**. Beacon shows each one
> only when the connected Prometheus says it supports it (`#171`), so with 0.10.5 they stay hidden.

### Bots
- **Chat first (`#168`).** Choosing a bot opens its live conversation inside Bots, with a strip for its routine,
  trigger and handoff threads; Config & Overview is one tab away.
- **Connector tools per bot (`#162`).** Config → Connectors marks which tools bots may use (with a one-click "allow
  read-only tools"), and a bot's editor picks its own connector tools from those.
- **Pausing to ask you (`#163`).** An internal bot can pause and wait for your approval instead of failing. Its card
  shows when it is waiting, and approval cards label a paused bot and actions that always ask.
- **Skills per bot (`#164`).** Pick a bot's skills in its editor, or teach it a new one from its card ("Teach this
  bot").
- **A fenced browser (`#165`).** Give a bot a browser limited to the domains you list, keep its sign-ins in a profile
  of its own, sign it in or clear it from the bot's card.
- **Event triggers and handoffs (`#166`).** Start a bot from a signed webhook (its secret named by an environment
  variable, never pasted in) or from a chat channel, and let one internal bot hand work to the bots you list.
- **Wake catch-up, folder triggers, files and run summaries (`#169`,** needs a Prometheus release after 0.10.5).
- **Those controls appear only when the daemon supports them (`#171`).** Beacon reads what the connected Prometheus
  advertises and hides each control until it is supported. Settings a bot already has are kept when you edit it.

### Workspace
- **Embedded integrations get their own place in Workspace (`#160`).** A connected integration that offers an embedded view now appears as its own tab in Workspace's top bar and opens full height there, and `⌘K` gets an "Open <integration>" command for each one. Workspace → Integrations is shorter: Voice folds into a one-line summary with a Configure toggle, Capabilities into a one-line strip with Details, and each such integration's row has an "Open workspace" button.

### Approvals
- **Stricter Home approval card checks (`#170`).** Defensive hardening: a Home approval card shows its preview only
  when the preview's devices are well formed and match the call's targets; otherwise it falls back to the full
  approval card.

## 0.6.6 (2026-12-16)

- **Browse Extensions lists only published extensions.**

## 0.6.5 (2026-12-16)

Beacon 0.6.5 makes the first run easier (a free Google Gemini option, local AI apps found on their own, starter routines and a "3 things to try first" strip), lets an owner-paired Beacon manage remote HTTPS connectors, gives integrations an embedded view, folds Screen Lasso into Beacon's one menu-bar icon, and adds a double-Esc stop for desktop tasks.

> **Prometheus version note:** managing remote HTTPS connectors from an owner-paired Beacon (`#150`) needs **Prometheus 0.10.3 or later**. Everything else works with Prometheus 0.10.2.

### First run
- **Start free with Google (Gemini) (`#149`).** The "Connect a cloud AI" screen offers a free Google AI Studio key with no credit card, alongside OpenRouter. The card and the key screen say that free usage has tighter limits and that Google may use it to improve its service.
- **Local AI apps found on their own (`#152`).** "Privately on this Mac" is no longer "Coming soon": when Ollama, LM Studio or llama.cpp is already running with a usable model, onboarding offers it and sets Prometheus up with it.
- **Starter routines that run (`#153`).** The routine templates were English prompts that the cron runner could not execute; they are now built-in Prometheus jobs, each added with one click.
- **3 things to try first (`#154`).** New users see a dismissible strip on the chat home pointing at tools on their workspace, Connectors and Routines.
- **Free starter hint in Config → Models (`#140`).** One line names the providers with free, no-card keys and notes their tighter limits and logging.

### Connectors and integrations
- **Owner devices manage remote HTTPS connectors (`#150`, needs Prometheus 0.10.3).** A Beacon paired as an owner can add, change, remove and sign in to connectors at public `https://` addresses. Local commands and private addresses still need the main key.
- **Railway preset and quicker presets (`#138`).** Adds Railway's remote MCP server, one-click preset setup and a shortcut to the device-key settings.
- **Official brand logos (`#137`)** for 21 more gallery presets, on larger tiles.
- **Embedded integration views (`#156`).** An integration can show its own page inside Beacon through `beacon-integration://`, which Beacon's main process proxies to the integration's local address and adds its key there; the page never sees the key, and requests from one integration's page to another's are refused. Remote embeds stay off. Workspace → Integrations also gets a Browse Extensions drawer.

### Screen Lasso and computer use
- **One menu-bar icon (`#142`, `#143`).** Beacon and Screen Lasso share a single Armilla icon; the Lasso bar puts Copy and Record first, adds one-click Ask and takes spoken context.
- **Lasso sessions get their own label (`#148`):** an `LA` badge and a Lasso filter in the sidebar.
- **Double-Esc stops a desktop task (`#151`),** and Lasso voice commands resolve locally from a small grammar.
- **Hosted captures stay off by default (`#145`, `#147`).** #145 briefly turned on sending Lasso captures to hosted models by default; #147 restored the default to off. Its other fixes (auto-copy, text drafts, the window pill) stay.

### Workspace and look
- **Codex Forge look for Coding and Workspace (`#136`, `#139`),** with Cards/List views for Artifacts; also fixes Bots → Create a bot, where a chosen starter unchecked itself.
- **Artifact thumbnails and export (`#141`):** previews on gallery cards and one-click PNG, PDF or source export.
- **OAra monogram beside the Beacon header (`#146`).**
- **Docs (`#144`, `#155`):** a README walkthrough and a review-and-merge policy with a pull request checklist.

## 0.6.4 (2026-12-13)

Beacon 0.6.4 expands the **MCP Connector Gallery** to 32 presets (including 6 official **Google Workspace** remote MCP servers with pre-registered Desktop OAuth client-app sign-in), adds custom cloud model version management in **Config → Models**, brings **Gym Promote / Roll back** and the **Codex Forge** visual upgrade, improves native **Linux Wayland / Omarchy** support, and fixes bottom scroll clipping in **Workspace → Integrations**.

> **Prometheus version note:** **Google Workspace sign-in** (`#133`, pre-registered OAuth client secret + Google offline refresh params) and **removing custom cloud model versions** (`#130`) require **Prometheus 0.10.2 or later** (shipped on PyPI as `oara-prometheus==0.10.2` and Homebrew as `oaralabs/tap/oara 0.10.2`). Earlier Prometheus 0.10.1 daemons continue to work for 1-click DCR connectors and adding model versions.

### MCP Connectors Gallery & Google Workspace Sign-In
- **13 additional OAuth 2.1 remote MCP presets (`#132`).** Expanded **Config → Connectors** from 13 to 26 presets with 13 verified 1-click OAuth 2.1 DCR remote MCP servers: *Todoist*, *ClickUp*, *monday.com*, *Granola*, *Calendly*, *Dropbox*, *Zapier*, *PostHog*, *Intercom*, *Airtable*, *Neon*, *Canva*, and *Webflow* (each verified via RFC 9728 Protected Resource Metadata and RFC 8414 Authorization Server Metadata).
- **Google Workspace remote MCP presets & client-app OAuth sign-in (`#133`).** Added the 6 official Google Workspace remote MCP servers (*Gmail*, *Google Calendar*, *Google Drive*, *Google Docs*, *Google Sheets*, and *Google Slides*; gallery 26 → 32 presets) along with pre-registered Desktop OAuth app credential support (`clientId`, optional `clientSecret`, and `scopes`). Options are strictly validated in IPC and main before opening a loopback listener, the client secret uses a password field cleared after prepare and scrubbed from error strings, and sign-in pairs with **Prometheus 0.10.2+**.

### Models, Gym & Linux
- **Add and remove custom cloud model versions (`#130`).** Owners can now add newly released cloud LLM model IDs inline (`+ Add version`) and remove custom added versions (`Remove`, requires **Prometheus 0.10.2+**) directly in **Config → Models** without editing `prometheus.yaml` or waiting for a daemon release. Built-in defaults, media tools, local backends, and subscription plan badges remain untouched.
- **Gym › Now › Rehearsal model: Promote and Roll back (`#71`, owner only; built against a fake service, nothing connects to a real gym yet).** The first buttons in Beacon that change something on the gym. They talk to a control service of their own, with a write token of its own (kept encrypted like Beacon's other keys, never the status token), over Tailscale only. A press asks for a plan; Beacon shows exactly what would change, in a window the system draws (every setting from and to, the computers touched, what restarts, the gate's result, whether it can be rolled back), with Cancel as the default button, and only a click on the action's own button sends it. A plan that ran out, or a setting that changed while the window was open, is never applied; a reply that is not clear is reported as not known and never sent again. Promote waits for a fresh status; Roll back does not. The Now view also reads the gym's own record of the promotion (the `promotion` section of the status: state, instance, student model, shadow comparison, steps, history), strictly and under the schema's own names.
- **Gym Codex Forge visual upgrade (`#131`).** Pure presentation-layer refresh for **Activity › Gym** across *Now*, *Rounds*, *Data*, and *Hosts* — adding the 4-stage closed-loop training pipeline strip and 4-tile Codex KPI strip without changing `gym-status/2` parsing, Tailscale transport, or read-only/control invariants.
- **Linux Wayland & live Omarchy theme sync (`#98`).** Auto-hints `--ozone-platform-hint=auto` on Linux Wayland sessions (unless `--ozone-platform*` is already set), adds `StartupWMClass: Beacon` to the Linux desktop entry, and adds a read-only live watcher for Omarchy `colors.toml` with strict `#RRGGBB` parsing. macOS behavior and the nine Skin Codex plates are unchanged.

### Fixes
- **Workspace → Integrations scroll clipping (`#134`).** Fixed the outer container height (`100vh` → `100%` with `minHeight: 0`) and unified vertical scrolling so bottom integration rows and selected integration details remain reachable when scrolled all the way down.

## 0.6.3 (2026-12-12)

Beacon 0.6.3 ships the curated **MCP Connector Gallery** with **1-click OAuth 2.1 browser sign-in** and **official brand logos**, **Screen Lasso**, **interactive HTML artifacts**, **interactive Bot mini-Armillas**, and a **Codex UI polish pass**.

> **Prometheus version note:** Browser OAuth 2.1 sign-in for MCP connectors requires **Prometheus 0.10.1 or later** (shipped on PyPI and Homebrew before this Beacon release). The five OAuth-only presets (*Notion*, *Jira & Confluence*, *Figma*, *Vercel*, and *Sentry*) cannot connect at all before Prometheus 0.10.1, while token-based presets continue to work on older Prometheus versions.

### MCP Connectors Gallery, OAuth 2.1 Sign-In & Brand Logos
- **Curated remote Connector Gallery (`#123`).** Upgraded **Config → Connectors** with **All / Gallery / Installed** tabs, live search, category pills (*Workspace & Productivity*, *Developer & Cloud*, *Databases & Search*, *Design & Commerce*), 13 verified remote URL MCP presets with `Added` badges and inline setup sheets, and a direct **MCP Connectors →** jump link from **Workspace → Integrations**.
- **MCP OAuth 2.1 browser sign-in (`#126`).** Added 1-click browser sign-in (requires **Prometheus 0.10.1 or later**) and **Sign out** (with provider-side revocation notes) on remote MCP connectors:
  - Main-process loopback callback listener binds strictly `127.0.0.1` on an ephemeral port, accepts at most one callback matching the expected `state` (constant-time check), closes immediately, and enforces a 10-minute maximum timeout.
  - Shows an explicit **Confirm sign-in host** banner displaying the `issuer` host from `/oauth/start` (plus the authorize host when it differs) before opening an `https://`-only URL in the system browser.
  - Authorization codes never reach the renderer, are never logged, are forwarded straight to Prometheus `/oauth/complete`, and are scrubbed from any refusal text.
  - Honestly labels hosted OAuth-only presets (*Notion*, *Jira & Confluence*, *Figma*, *Vercel*, *Sentry*) without misleading token boxes, offers OAuth or token setup for dual-mode presets (*GitHub*, *Linear*, *Cloudflare*, *Supabase*, *Stripe*), and restricts *Home Assistant* plain `http://` URLs to loopback hosts only (`127.0.0.1`, `localhost`, `::1`).
- **Official brand logos (`#127`).** Added unmodified first-party brand SVGs for *GitHub*, *Linear*, *Vercel*, *Figma*, *Supabase*, *Exa*, *Context7*, and *Home Assistant* with automatic dark/light Skin Codex plate switching (`ConnectorLogo`, rendered strictly via `<img>`). Assets live in their own folder (`src/renderer/src/assets/connector-logos/`) with a `NOTICE` excluding trademarks from the MIT license; presets without a public standalone kit or with restrictive guidelines remain on Beacon's monochrome glyphs.

### Screen Lasso, Bots UX, Interactive HTML Artifacts & Codex Polish
- **Screen Lasso (`#118`, `#125`).** Added the top-bar and menu-bar Screen Lasso region-capture overlay with resizable handles, arrow-key nudge, customizable presets, window hover-highlight copy, Micro-Soul reply cards, region Record Skill / SkillForge upload (pairs with Prometheus 0.10.1+ multipart video upload, and pre-checks daemon `video_ingest` capability before starting a recording), and approval-gated Box-to-Act. Sending captures to hosted models is off by default (the guard blocks them until you allow it in **Settings → Screen Lasso**).
- **Interactive Bot mini-Armillas & starter archetypes (`#129`).** Upgraded **Bots** with live 3D painter-sorted mini-Armillas (`BotArmillaCanvas`), starter archetypes, and Local-Free vs API daily budget UX (shipped in `v0.6.3`; backfilled in changelog).
- **Interactive HTML artifacts (`#120`).** Added persistent per-artifact state, version history with read-only version preview, inline comments, live Skin Codex theme sync, opt-in CDNs, and tightened iframe sandboxing (persistent state and version history pair with Prometheus 0.10.1+).
- **Codex UI polish pass (`#124`).** Refined archival LVX paper depth, machined dark cards, and 3-tier tactile controls across the Skin Codex plates.

## 0.6.2 (2026-12-12)

Beacon 0.6.2 brings the **Codex Armilla** Da Vinci metalpoint facelift to Mission, tucks secondary observatory controls into a quiet header popover, and refreshes the desktop app icon to the new **Light Vellum** museum armillary tile (superseding the unpublished `0.6.1` draft, and carrying forward Armilla v2 and the card scroll fix).

### Codex Armilla & Observatory Popover
- **Da Vinci 3-tier metalpoint rendering (`#119`).** Upgraded the Mission Armilla to a single painter-sorted 3D draw list (`z` back-to-front) with perspective occlusion: slender champagne antique-gold primary front arcs tapering to cool-bronze back hairlines, double-rail graduated ecliptic with 32 ticks, stationary 24h horizon calibration ring with degree notches, silver polar axis with sphere finials, and whisper-faint Vitruvian compass circles behind the sphere (no static text inside the sphere). Driven strictly by Skin Codex CSS custom properties across all 9 plates.
- **Click-core crimson shockwave + live RMS STT.** Clicking the central ruby core (`dragDist < 6px`, lower hit priority than satellites) fires a vermilion-carmine shockwave, washes warm crimson onto the nearest inner rings, launches Beacon Voice, and drives a single acoustic resonance ring from live microphone RMS; clicking again or pressing `Esc` stops/submits STT.
- **Orbiting Baby Armillas for live bots.** Live bots orbit as 2-ring spinning baby Armillas (`0` live bots = `0` satellites) with `400ms` unfold/fold animations; hovering pauses *only* that satellite, dims the mother sphere ~20%, and draws a dashed sighting chord + crisp status label; clicking pulses the satellite and opens `Bots` focused on that bot (`Shift+click` opens `bot:<id>:main` chat).
- **Quiet Observatory popover.** Removed the 4-button strip under the sphere and moved Instrument Frame (*Santucci / Keplerian / Astrolabe*), Complications ledger, Day 1 → Today replay, and Zero-PII Export Plate into a subtle `···` popover in the Armilla header (also accessible via right-click on the sphere).

### App Icon
- **Light Vellum (`LVX`) museum armillary tile (`#119`).** Replaced `build/icon.png` with the photorealistic 3D antique-brass armillary sphere and backlit ruby core on warm Light Vellum parchment, masked to the native macOS squircle.

## 0.6.1 (2026-12-11)

Beacon 0.6.1 introduces **Armilla v2 ("Living Orrery")** on Mission and fixes a layout bug that squished large Skills, Blackboard, and Coding card lists flat instead of scrolling.

### Armilla v2 — Living Orrery
- **5-zone high-DPI Mission Canvas (`#115`).** Upgraded the Santucci armillary sphere to a live 5-zone telemetry observatory synced to all 9 Skin Codex plates, honoring `@shared/armilla-pace` idle cadence and `prefers-reduced-motion`.
- **Interactive Core & orbiting Bot mini-Armillas.** Click the center core to toggle Beacon Voice (with live microphone RMS harmonic rings) or jump to waiting **NEEDS YOU** approvals. Active declarative bots orbit as true-3D mini-Armillas with daily USD spend arcs (empty sky when 0 bots; outer idle bots render as moonlets that bloom on hover/wake; click opens bot chat, Shift-click opens Bots).
- **Continuous cadence loops, Meridian sigils & Watchmaker bar.** Armed routines ride continuous logarithmic cadence tracks alongside the 24-hour circadian patina arc and a mechanical Pause Everything caliper lock. Active OAra Blackboard pillars, Outside-Agent Handoffs, and MCP bezel ticks render for owners in Full mode and stay hidden on scoped devices and in Everyday mode. Includes a frame switcher (*Santucci / Keplerian / Astrolabe*), quiet **Complications** ledger, **"Day 1 → Today"** 5-second replay, drag-to-tilt, and one-click **Zero-PII Export Plate (PNG)** containing aggregate counts only.

### Fixes
- **Skills, Blackboard, and Coding card scroll layout (`#116`).** Added `flexShrink: 0` to overflow-hidden cards inside flex scroll containers so long lists (such as 100+ installed skills in Workspace → Skills) scroll cleanly instead of collapsing into thin horizontal lines.

## 0.6.0 (2026-12-11)

Beacon 0.6.0 ships the desktop UI overhaul (typography presets, grouped left Config navigation, Focus mode, sidebar triage, Conversation Items dock, rendered Markdown preview, and static SVG service/file badges) alongside owner-only Coding and Bots views for Prometheus 0.10.0+, Home Assistant oversight, faster multi-session chat switching, model-picker and tool-chip clarity, and OAra Gym dashboard upgrades. All new operator views stay owner-only (hidden in Everyday mode) and degrade cleanly against older or default-off Prometheus daemons.

### UI overhaul, typography, and preview
- **Typography presets with live preview (Config → Appearance & `⌘K`).** Editorial default (bundled OFL `@fontsource-variable/literata` and `@fontsource-variable/ysabeau` variable fonts) alongside Classic Beacon (EB Garamond), Modern Sans, and Studio Mono — switchable live with zero reload and zero external font requests (`ui:font:v1`, Beacon-wide setting).
- **Grouped left Config navigation & Routines starter templates.** Config moves from a multi-row top strip to a grouped left sidebar (`Agent`, `Routines & Knowledge`, `Connections & Access` including **Grants** and **Devices**, `Observability & Daemon`) with owner-only and Everyday-mode gating preserved. Config → **Routines** adds starter templates and human-readable schedule previews over `/api/cron`.
- **Focus mode (`⌘\`), view history (`⌘[` / `⌘]`), and responsive Mission layout.** Non-destructive Focus mode hides the sidebar and dock without clobbering persisted dock state; back/forward view history steps across visible views; all three shortcuts yield cleanly inside text inputs and the embedded Terminal.
- **Sidebar NEEDS YOU triage shelf, Conversation Items dock (`⌘5`), and per-session dock continuity.** Pending approvals surface in a review-only sidebar shelf that routes strictly to the full approval card (never bypassing focus-guard or critical-action rules). The new **Items** dock pane (`⌘5`) shows the conversation's work folder, turn checkpoints, and recent artifacts beside the thread, gated by device role and UI mode. Switching chats restores each conversation's last dock pane.
- **Unified Skills & Knowledge and consolidated Activity observability.** Workspace → **Skills** unifies **Installed & Pinned** with **Proposed Drafts** (preserving full draft Accept/Reject review); Workspace → **Wiki** adds a read-only **Memory** toggle (`MEMORY.md` / `USER.md`); Activity → **Status** adds a 30-day usage card and **Tool Feed** adds an owner-gated daemon telemetry strip.
- **Rendered Markdown preview (`PreviewPane`).** Workspace `.md`/`.markdown`/`.mdx` files, `.md` artifacts (including truncated previews), `skill:` definitions, and compaction summaries open in a rendered Markdown reading view with a **Rendered ⇄ Source** toggle and copy actions, reusing Beacon's safe renderer (`react-markdown` without raw HTML, external `img src` refusal, linear-time frontmatter parsing, serialized/sanitized Mermaid rendering, and error-boundary source fallback).
- **Static SVG service, provider, and file badges.** Pure inline JSX SVG glyphs (zero external assets, zero hardcoded colors, full contrast compliance across all 9 plates) across Config nav, Connectors, Models, ModelSwitcher, ToolsetsChip, Files, Integrations, Items, and PreviewPane.
- **Chat ergonomics.** Compact 26px composer `ToolsetsChip` with hover tooltip and status indicator, clean thread header, single-line Send button when docked, and passage copy/retry controls anchored at the bottom of each message.

### Prometheus 0.10.0+ owner-only surfaces & Gym
- **Bots roster and manager on the left rail under Activity (owner-only).** Dedicated top-level **Bots** rail destination (`Mission · Chats · Coding · Workspace · Activity · Bots · Config`, hidden in Everyday mode) to view and manage Prometheus 0.10.0+ declarative bots: light (shared daemon) vs heavy (dedicated) deployment, exposure (`internal` vs `internet-facing`), read-only or isolated memory badges, daily USD spend progress bar against the persisted spend ledger, Pause banner, manifest errors, and declared routines. Create, edit, enable/disable, and delete or purge bots; organize and filter by Group and Tags; trigger **Run now** (unattended fail-closed by default, or attended routing approvals to **NEEDS YOU** labeled with the bot); open bot chat; and manage per-bot scoped grants (displaying attended vs unattended `run_mode`, with server-verified confirmation steps on power-widening edits, enabling, purge, or promoting a grant to scheduled/unattended runs, and single-bot grant revocation that leaves owner grants untouched).
- **Coding view: per-turn unified diffs, outside-agent handoffs, and the OAra Blackboard mission overlay (owner-only).** Inspect per-turn unified diffs on file checkpoints before deciding whether to restore. Under **Coding → Handoffs**, toggle per-project egress (default off, folder-bound), preview the server-compiled brief and confirm by hash before launching a confined outside ACP agent, watch live status, and cancel in flight. Under **Coding → Blackboard**, inspect git-verified mission progress, the pinned `mission.md` constitution, roadmap items, the append-only interpretations log, active worker worktrees, and Pillar status + **Revoke** (the daemon mints a pillar-only credential with a limited scope and never displays tokens in the UI; the coordinator lives in the separate OAra Blackboard pillar, which is not yet available, and Prometheus 0.10.0 ships the open core that the pillar plugs into).
- **OAra Gym dashboard upgrades.** Unified pipeline stepper, DPO health charts, live interim eval updates, and planned-pause alert suppression during active training runs.

### Home Assistant, multi-session chat & fixes
- **Home shows only on a Prometheus that can fill it.** Prometheus 0.9.25 to 0.9.28 already list extensions, so one advertising Home made the Home row appear, but those versions cannot pass on the extension's device, activity and result reads, and the row opened on a Home with nothing in it. The row now also needs the extension's own list of reads (`read_paths` with `/v1/devices`), which only a Prometheus with that pass-through shows.
- **Home activity: what Prometheus did in the house, and what it was refused.** Integrations → Home has a new Activity tab: every Home action, newest first, with the time, the device and its tier (a word and a shape), who asked (your chat, a schedule, a background task), what was asked for, what the device really became after Prometheus re-read it, and how it was approved (you approved it once, you chose Always allow, a saved permission, you denied it). A call Prometheus refused is on it too, marked Refused, with the reason it gave. A bulk call is one group, collapsed past 5 with "and N more". Filter by device, room or tier; older entries load on request. It is read only: nothing on it deletes, clears or changes anything. Like the rest of Home, it shows (and asks for) nothing unless the Prometheus you are on advertises the Home extension (`GET /api/extensions`).
- **Integrations → Home: what Prometheus can touch.** A new Home row under Integrations (owner devices only) shows one line for the connection ("Connected to Home Assistant · 13 devices", or what is wrong, in words), every device grouped by room with its state and its tier as a word and a shape, a search box and a tier filter. Critical devices show a lock and "Read only"; a device Prometheus has not classified is shown Sensitive, with a note. A Sensitive device can be set to "Ask once" (behind a confirmation that names it, sent via Prometheus's two-step Extension control contract), which means its next approval offers Always allow; it grants nothing by itself. The Always allowed list sits at the top, with Revoke on every row. Each device has "Open in Home Assistant"; there is no on/off control here. The Home row appears only on a Prometheus whose Home extension is enabled and healthy.
- **Home Assistant approvals get their own card.** When Prometheus's approval card says a call belongs to the Home extension and the extension's description matches the call, the card names the device and room, shows its tier as a word and a shape (Ordinary, Sensitive or Critical, never colour alone) and what would change ("Hall light: off → on, 60%", or "current state unknown"). "Always allow…" is offered only for an Ordinary device, or a Sensitive one with "Ask once" on, and only when Prometheus offers it. A Critical device can only be denied, with a sentence saying why. A call on many devices lists them all, collapsed past 5 with "and N more". After you approve, the card shows what Home Assistant really reports: ✓ Confirmed, or ⚠ Not confirmed when it accepted the command but the device still reads otherwise. A Home approval is never answered from a notification (it says to answer in Beacon), and one answered somewhere else, such as a chat app, becomes "Answered on …" with no buttons. The device details are labelled as the extension's description, not checked by Prometheus; a description that does not match the call is not shown, and the ordinary card shows the call and says so. A link to Home Assistant opens only if it is https, or plain http to a private or tailnet address, and never if it carries a name, password or token.
- **"Other model…" in the model picker.** Each cloud provider's rows now end with "Other model…": type a model name the list doesn't have yet, and Prometheus adds it to that provider's list in its own settings and switches the chat to it. Nothing edits the settings file by hand. Only the owner gets it, and your own hardware (which lists what it serves) doesn't. Needs a Prometheus with the new model-list route; an older one says to update.
- **The Tools chip shows only when something is held back, and counts groups and tools.** A chat with every tool on no longer shows "Tools 15/15" in its header, which read as fifteen tools when it meant fifteen groups. When a group is off, the chip says so in both, for example "Tools: 3 groups off · 38 of 52 available", and its tooltip lists each off group with its reason. The panel shows each group's tool count, and the chat's ⋯ menu always opens it ("Tools this chat can use").
- **Switching between conversations keeps them as they were, and several streaming at once no longer drags.** The few conversations you left most recently stay open out of sight, so coming back to one that is mid-reply shows everything it streamed while you were away, at the same scroll position and with your draft, instead of rebuilding it and losing the text so far. With a long conversation open, a streaming reply no longer re-renders every message on screen for each token, which kept the window busy full time. The daemon's frames now reach the window in batches (an approval still arrives at once), a background session no longer re-renders the window per token, and the session list reads its settings in one go, whatever the number of sessions.
- **A waiting approval stays visible however notifications are set.** The tray icon now wears a dot while an approval waits (on Windows, the taskbar button gets an overlay too), whatever Mute everything and the Approvals switch say: those decide what may interrupt you, not whether you can see the agent has stopped. Turning approval notifications off, or muting everything while they are on, now asks once more before it saves.
- Tests: the discovery smoke now reads Prometheus's real mDNS announcement (recorded once from Prometheus PR 700 with Beacon's own `dns-sd -Z` reader, the LAN address replaced): one instance on `prometheus-<fp>.local`, the six TXT keys, matching the daemon's own hello, and gone once it stops. The recorder is `scripts/record-mdns-700.mjs`.
- Docs: `docs/REINSTALL.md`, installing a development build from source over `/Applications/Beacon.app` step by step: build and sign by fingerprint, a dry run, the install, and what each step prints and when to stop. Linked from the README.
- **The Tools chip on an approved device says "not yet" on an older Prometheus.** Such a Prometheus refuses an approved device the route outright (owner only) rather than not knowing it, and the chip read that as "won't show this device". It now says the Prometheus doesn't list a chat's tools yet, as it does for the owner.
- **See which tools a chat can use.** A Tools chip in a conversation's header counts the groups of tools its next run is offered (Files, Shell, Web, Memory, each MCP server, …) and opens to the list: each group's tools, which ones only read, and, for a group that is off, Prometheus's reason (the chat's profile leaves it out, the server failed to connect, …). Read-only; it changes with the chat's profile. A Prometheus that doesn't list tools yet, or runs no agent, says so in a sentence.
- **A persona file Beacon can't save back exactly stays read-only.** Prometheus shows bytes that aren't UTF-8 as replacement characters, and a text field rewrites a bare CR or a mix of line endings, so saving such a file from Beacon would have changed bytes nobody touched. Beacon now checks that the text it was sent is the file exactly (it must match the file's revision) and that its line endings are all LF or all CRLF before offering Edit, and otherwise says to edit the file by hand.
- **The Board says why a story is blocked.** A story in the Blocked column that gives a reason shows it under its title, as the phone does. A reason left on a story that has moved on is not shown.
- **Change the persona from Beacon.** On a Prometheus that can save it (PUT /api/soul), Config → Soul has an Edit button, or Create persona when there is none. Save asks once more before replacing the file, says the change applies after Prometheus restarts, and names the backup Prometheus kept of the previous version. If the persona changed elsewhere since you opened it, your text stays and the current version is shown beside it, so nothing is overwritten unseen. Only the owner's devices see the tab; an older Prometheus stays read-only and says so.
- **Usage shows a model that was paid for two ways.** When a model's tokens in the window were paid for more than one way (a plan that lapsed mid-month, say), Prometheus marks the row `mixed` and sends the split. Config → Usage used to call that row "unknown". It now says mixed, and lists each period under it: its calls, how it was paid, its tokens, and its cost (a plan period still says "on a plan", never $0.00).
- **The model switcher says how each model is paid.** Every row now carries one: "local" for the default box and each backend (with its health, as before), the plan's own name for a provider on a subscription plan ("Token Plan", read from Config → Models' plan, only once its key is saved), or "subscription" / "API key". The chip's tooltip names the plan too. A Prometheus that won't share its provider keys with this device leaves out the plan names, and the rows say subscription or API key as before.

## 0.5.0 (2026-11-29)

Beacon 0.5.0 is for everyday use as well as for running an assistant: a Today home, saved prompts, files and screenshots in quick capture, tool servers at an address, and a folder to work in. Adding a phone is now a scan and an approval, Beacon keeps several Prometheus side by side, approvals are harder to answer by accident, and voice goes through Prometheus. Projects can live on a Prometheus, the Git panel shows and does the git for a conversation's folder, and a Gym view follows a fine-tuning round.

### Safety improvements

Three things in 0.4.9 are fixed here. Each is also described under Approvals or Links and files below.

- **The `A` key could approve a request nobody had read.** In 0.4.9, pressing `A` anywhere in the window except a text field approved the first pending approval card, so a letter typed at a list or a button could approve a command. `A` and `D` now answer only the card you have clicked or Tabbed to.
- **A blocked link could put its own words in a notification.** When Beacon refused a `beacon://` link, the notification showed the link's first 80 characters, so whoever made the link chose text that appeared as a Beacon notification. It now says only that a link was blocked.
- **A `beacon://open` link could carry extra parameters that Beacon ignored.** It opened the conversation it named and dropped everything else in the link. A link that carries anything besides which conversation to open is now refused whole.

### Everyday use

- **Everyday mode, and a Today home.** A new install opens on the everyday views: Today, Chats, Workspace (Documents, Artifacts, Wiki, Files) and Config with the settings you change. Today shows what needs you (an approval, a message with no reply, messages that could not be sent), what happened since you last looked (replies by conversation, tasks that finished or failed), and what is coming up. Settings → Views → Show everything brings back Mission, Coding, Activity, the Board and the rest, and the command palette has the same switch. An install that already exists keeps everything, and nothing changes for it until that switch is turned off.
- **Starters and saved prompts.** The new-chat screen has a row of starters under the message box (Plan my day, Summarise this, Draft a reply, Research a topic, and any prompt you save). Clicking one puts its text in the message box; nothing is sent until you send it. Save as a prompt… keeps what you have typed under a name, and Edit prompts… changes or removes them. A saved prompt is also in the command palette (Use prompt: …) and in a conversation's message box: type `/` and its name. Prompts are kept on this computer, the same whichever Prometheus you are on. Holding Enter no longer sends a message: only the first press does.
- **Quick capture takes files and screenshots.** The ⌘⇧Space box now carries more than text: ⌘V adds a copied file or image, the paperclip picks files, and the camera takes a screenshot of a screen or a window, with the box itself stepping out of the picture. Each shows as a chip you can remove before sending, and a file over 20 MB is refused with its size. Send to lists New conversation first, then your recent conversations by title. If a send doesn't go out, the text and the files that didn't go are put back in the box, and the box says how far it got. Quick Capture is also in the app menu, for when another app holds the shortcut.
- **Open files with Beacon.** On a Mac, Beacon is in Finder's Open With list for common documents and pictures (never as the app they open in by default), and a file can be dropped on Beacon's icon; on Linux, a file's path can be given on the command line. Beacon then shows a confirmation with each file's name, kind and folder, and reads none of them until you answer. Adding takes a click with the mouse or trackpad; the keyboard can only say Don't add. Nothing is sent until you send it. Not added, each with its reason: links to other files, hidden files and anything in a hidden folder, Beacon's own files, files in your Library (other than a cloud drive's folders) or inside an application, system folders, folders, empty files, and files over 20 MB.
- **Work in a folder.** A conversation's header always shows the folder your assistant is working in, or No folder. When Prometheus shares this computer's disk, Choose a folder… opens the system's folder picker, and Beacon lists in plain words what your assistant will do in that folder before you confirm. Stop using this folder takes it back and leaves the files alone. A link that leads to your whole home folder, a whole disk, a system folder, or the folders that hold keys and settings is refused. On another computer, or through a tunnel or a container, the chip still shows the folder and explains how to set one. An approved device doesn't get the chip.
- **Add a tool server at an address.** Config → Connectors → Add server now takes a server at an https:// address (Streamable HTTP or the older SSE) and the token it signs in with, as well as a command that runs on the Prometheus computer. The token goes to Prometheus, which keeps it; Beacon does not keep it or show it again. An http:// address is accepted only where Prometheus reaches it privately: on its own computer, its home network or Tailscale. A Beacon that signs in with a device key is told plainly that adding or changing servers needs Prometheus's main key (Settings → Connection → Advanced), and isn't offered buttons Prometheus would refuse.
- **Soul, under Config next to Memory.** Shows the persona file (SOUL.md) Prometheus puts into every prompt, read-only, with its size and the day it was last edited. A missing file, a link, a file too large to read, an unreadable one, and a Prometheus too old to have the route each get a plain sentence instead of an error; any other failure offers Try again. The text is shown as plain text, never as markup. For owner devices only. No editing.
- **Subscription plans in Config → Models.** When Prometheus says it supports them, a provider with plans (GLM Coding Plan, Kimi Code, Qwen's Token and Coding Plans) offers a plan choice beside its key, saves the key and plan together, shows the provider's terms as a label, and its row says which plan it's on ("via Token Plan"). Beacon picks a plan by name and never sends an address. With an older Prometheus the rows are as before.

### Phones, and more than one Prometheus

- **Add a phone.** The title bar's switcher and Config → Devices offer Add a phone…: a QR the phone scans to ask that Prometheus to let it join, which you then approve in Beacon. There is no password in it, only the name the phone reaches the Prometheus by and the computer key Beacon checked for it, so the phone can check it too before sending anything. It always uses a name the iPhone app accepts (a short Tailscale name, never a number address like 100.x or localhost), and when it can't make one it says what to do.
- **Approving a phone says what it grants.** The "Approve new device?" prompt's button is Approve as chat-only, which is what an approval gives. Make it an owner… shows how owner powers are granted (only from the computer Prometheus runs on): the steps, and the exact command, `oara pair --owner`, with a Copy button. Config → Devices lists the devices waiting to join, with Review to bring the prompt back after Not now. When a device asks while Beacon isn't in front, a notification says so, without the requester's own device name.
- **Devices errors in plain words.** Config → Devices no longer shows raw errors like "HTTP 401: minting a device token requires the global token": each says what to do (for a phone, use Add a phone).
- **The pairing code carries the Prometheus's computer key.** The code in Devices → Enrol now ends with `node=`, the key Beacon pinned for that Prometheus, for the phone to pin. A Prometheus too old to have one gets the code as before.
- **Add a Prometheus from the title bar.** Click the name in the title bar and choose Add a Prometheus…: a short form takes its address, socket and key, Test asks who answers there without sending any key, and Add keeps it beside the others and switches to it. The Prometheus you're on is never touched. An address Beacon already keeps says so, and nothing is added. Settings → Connection → Advanced edits only the one you're on.
- **Your Prometheus, in the sidebar and the title bar.** With two or more, "Your Prometheus" at the top of the Chats sidebar has one line for each: its dot, its name and a short muted detail (the model it's on, or its state in words). Click a row to switch; Beacon stays in Chats. The name in the title bar is a button that opens the same list from any view, with the arrow keys, Home, End, Enter and Escape. A Prometheus that fails the identity check is never sent a key. The name of the one you're on is in the title bar, the window title, the composer and the can't-reach banner. With one Prometheus nothing changes.
- **Prometheus that can't prove who it is yet.** A Prometheus 0.9.18 that hasn't made its computer key yet now connects, as an older Prometheus does, and one that proved who it is before and now doesn't is refused, with nothing sent. A Prometheus that hasn't adopted its vault yet is no longer taken for a different one: its computer key is what proves it.
- **The skin is remembered per Prometheus.** Pick a skin while on one Prometheus and it stays with that one; switching to another swaps to the skin you last chose there, in the same step as the switch, with no flash of the old one. Two Prometheus can share a skin, and nothing assigns one. A Prometheus you add starts on whatever skin is showing and keeps it. It is stored on this computer, in that Prometheus's own folder, so it follows who it is and not its address. On the first launch of this version your current skin becomes every connected Prometheus's own, so nothing changes on screen.

### Voice

- **Choose Prometheus's speech engines, with fallbacks.** Voice → Engines lists the engines each half (speech-to-text, text-to-speech) uses, in the order Prometheus tries them: the first that is answering is used, and the panel says when a fallback is in use. Add OAra Voice, an OpenAI-compatible server or ElevenLabs (text-to-speech only); move engines up and down, test one (a real request, so a cloud engine may charge for it), replace or remove its key, or remove it. An address is shown as its host unless you ask to see the whole of it. An engine not on this computer has to be allowed with a tick, and a key goes over plain http only to this computer or an IP address on your private network, never to a name. The list is read again after every save. An engine whose saved address was hand-edited into breaking the rules is shown as down, with that reason. A key is typed once, sent once, and never shown, logged or kept by Beacon; the panel only says whether one is saved. A half set in prometheus.yaml is shown and not changed. Needs a Prometheus with the speech-backends route.
- **The Voice panel, in four parts.** Workspace → Integrations → Voice now has **Voice** (the voices the voice box offers, each with a play button, and the speed), **Listening** (silence sensitivity and the level gate where Prometheus has them, a Hands-free switch, and a push-to-talk key: hold it while Beacon is in front and let go to send one spoken turn), **Engines** (which speech-to-text and text-to-speech engines Prometheus uses), and **Fallback** (this computer's own voice reads the reply when the voice box is down). Every part asks Prometheus what it has: a route, a field or a permission it lacks gets one plain line instead of empty controls. It reads both forms of the voice-settings answer: the one Prometheus merged (five settings, and a sixth, the level gate, when Prometheus sends it) and an earlier draft form. On a Prometheus without the engines route, that part says "can't switch speech engines yet". The Hands-free, push-to-talk and Fallback choices are kept per Prometheus, like the skin. Playing a voice that is not in use switches Prometheus to it first, because the preview always speaks with the voice in use.
- **Voice goes through Prometheus.** A spoken turn is now sent to Prometheus (`/api/speech/transcribe`), the words go in as your message like a typed one, and the reply is read back phrase by phrase from the conversation's speech stream (`/api/sessions/{id}/speech`); Beacon no longer talks to the voice box itself. Workspace → Integrations has a Voice section: whether speech-to-text and text-to-speech are working, a preview of the current voice, and, on a Prometheus with the voice-settings API and for its owner, the STT model, TTS engine, voice, speed, listening sensitivity and silence threshold. A Prometheus without that API, or a device that is not the owner's, gets one plain line instead of empty choices. The old direct bridge is still there behind the Route switch in that section (`voice:route`) until the old voice stack is retired. Hands-free listening still uses the oara integration's listener.

### Projects on Prometheus

- **Projects can live on Prometheus.** A Prometheus that keeps projects (a named folder on its computer, with instructions and reference files) can now hold the ones in Beacon's sidebar, so they follow you to every Beacon and the phone. When Beacon is its owner and you have no local projects (or they have been moved to it), the sidebar shows Prometheus's projects, in its order, with its suggestions. Dragging or moving a conversation into one files it there, and a conversation filed in a project works in that project's folder: Beacon says so in a line under the list ("Moved to “Kitchen remodel”. It now works in …/kitchen-remodel."). If you had already chosen a folder for the conversation, Beacon asks first: leave its folder alone (file it as a label only, the default) or use the project's folder. A phone's conversation can only be filed as a label. Accepting several suggestions at once never changes a folder that was chosen. A project's menu has New conversation here; deleting a project keeps its conversations, its folder and its files, and says so. Nothing changes for a Prometheus that doesn't keep projects, or one that hasn't had your local projects moved to it: your local projects are drawn and changed exactly as before, and Beacon asks it nothing about projects. While Beacon is still finding out whether Prometheus keeps projects (a few seconds after launch when you have no local projects, or while one that keeps them can't be reached) it won't make or change a project, and says so, so nothing made then can keep Prometheus's own from being shown. A suggestion you say no to is remembered on this computer without touching anything else stored there. The local projects are moved across by the next entry.
- **Your projects move to a Prometheus that keeps projects, once.** When Beacon is the owner of a Prometheus that keeps projects, the projects in this computer's sidebar are moved to it: each is made there (Prometheus makes its folder), and each conversation that Prometheus has, and that is not already in a project there, is filed in it as a label only, so no conversation's working folder changes. One that somebody already filed on Prometheus (here, or on the phone) is left where it is. The sidebar then shows Prometheus's projects, and says what moved, how many conversations stay unfiled (they may be on another Prometheus, or gone), and any project Prometheus wouldn't take. A project with conversations on two Prometheuses is split: each one gets a project of that name holding its own conversations (the other one is moved when you are on it); an empty project goes to the Prometheus whose list it was in. Nothing is deleted: not on Prometheus, and not here, where the copy of your projects is kept (only dismissed suggestions are used from it afterwards). The move is checked against Prometheus's own list before it is recorded, so one that is cut off, or a Prometheus that can't be reached, leaves your projects exactly as they were here and is tried again later; a Prometheus that can't make its projects folder is said so, once. Running it again, or two Beacons running it at once, makes no duplicates.
- **A project's instructions and reference files, on Prometheus.** For a project a Prometheus keeps, its menu in the sidebar now opens “Instructions and files…”. The instructions are the text every conversation in the project reads first (saved as PROMETHEUS.md in the project's folder on Prometheus's computer); reference files are files kept with the project. You can edit the instructions with a count against the limit Prometheus reads, and if they changed somewhere else while you were editing, Beacon shows you what is there and asks which to keep rather than writing over it; if another instructions file in that folder would stop being read, it says which and asks. Add files from the system's own file panel, replace one, save a copy, or delete one (after asking). Files go up as they are, up to 20 MB each; nothing is shown or sent about where they are on this computer. Nothing changes for a Prometheus that doesn't keep projects.
- **Reference files saved from a project are marked as downloaded (macOS).** A file you save with Save as… from a project's files now carries the same mark a browser puts on a download, so macOS asks before opening an app, a script or an installer that was saved this way. Nothing else about the file changes; a disk that can't hold the mark just saves the file.
- **Projects on Prometheus, groundwork.** Beacon can now read and change the projects a newer Prometheus keeps (a named folder on its computer, with instructions and reference files, that a conversation can be filed in): the list, creating, renaming and deleting one, filing a conversation or starting one inside a project, and the suggestions Prometheus makes. It asks only a Prometheus that says it has projects; with any other, nothing is asked and nothing changes. Nothing on screen changes yet.

### Git

- **Git in the session list and the conversation header.** When Prometheus runs on this computer and a conversation works in a folder that is a git repository, its row in the session list now carries a small git mark: a branch for a clean repository, the branch with a number when files are changed, an arrow when it is ahead of or behind its upstream, and a warning when a merge or rebase is under way or files are in conflict. The open conversation's header shows the branch, the number of changed files and how far it is from its upstream, beside the folder, and follows changes within a few seconds. Hover for the words. Conversations with no folder, folders that aren't repositories, and a Prometheus on another computer show nothing.
- **The Git panel.** Click the branch chip in a conversation's header to see what is changed in its folder: files in conflict, staged, not staged and untracked, each saying what happened to it, and the commits the branch has that its upstream lacks. Click a file for its diff. It is read-only: nothing here stages, commits or runs anything, and a repository's own diff tools and filters are never started. A new file's content is read by Beacon itself and only when the file is really inside the folder (a link is shown as a link), and a repository set up to read another repository's history shows its list of files but not what they contain. Esc or a click outside closes it.
- **Pull requests in the session list and the Git panel.** When a conversation's branch is pushed to GitHub and the `gh` command is installed and signed in on this computer, its row shows the pull request in place of the changed-file count: its own mark for open, draft, merged and closed, and its number, with a `!` when an open one has conflicts or failing checks. The header chip adds the number after the count, and the Git panel has a line that opens the pull request in your browser. Beacon never holds a GitHub token: it asks `gh` about github.com only, at most once a minute for the open conversation and once in five for a row, and never more than six times a minute in all. A pull request from someone's fork is not taken for yours. Without `gh`, or for a remote that isn't github.com, nothing changes.
- **Ask your assistant to do the git for you.** The Git panel has buttons for the usual next step: Commit these changes (when files are changed), Start a new branch, Push this branch (on a branch other than main or master that has something to push), and Open a pull request (on a branch that is pushed under its own name, has nothing left to push, and has none). Nothing is offered to push on main or master, or on a branch that tracks a branch of another name. A button does no git itself: it puts a prepared request in the message box, switches the conversation to Agent mode if it was in Chat, and you send it, change it, or clear it. What your assistant does then goes through the same approvals as anything else it does, and whether a push is answered only on its full card is Prometheus's call, as before. The requests are fixed words: nothing from the repository (a branch name, a file name) is ever put in one.
- **Git state from a Prometheus on another computer.** When Prometheus says it reads git for a conversation's work folder (`git/1`, Prometheus 0.9.22), the session list marks, the branch chip and the pull request number come from it, wherever it runs, and a change it announces is read at once instead of on a timer. Only an owner device asks. A Prometheus without it, or one that refuses this device, behaves as before (Beacon reads git itself when Prometheus is on this computer). The Git pane lists changed files and diffs only when Prometheus is on this computer, and otherwise says why. Pull request links are opened only if they are `github.com/owner/repo/pull/<number>` with that number.
- **Groundwork for git in Beacon: a reader that cannot be made to run anything.** Beacon can now read what git says about a conversation's work folder (the branch, how far it is from its upstream, how many files are changed) when Prometheus shares this computer's disk. Nothing shows it yet. The work folder is where your assistant works, and a folder's own git settings can make an ordinary `git status` start a program; Beacon's reading is started so that it cannot start any program at all, and reads nothing on a computer where that limit can't be enforced.

### The Gym

- **A gym dashboard, to look at.** Activity has a new Gym view (with Show everything on) for a Prometheus fine-tuning gym's status service (`gym-status/2`): Now (the round and its phase, training progress with its loss curves, the after-training checks, what is coming up, how last night went, what is wrong right now, and anything the gym couldn't read), Rounds (gate results side by side, grouped by round, with filters for quantisation, what it was compared against, and candidate; it opens on Q4 against the base model on the same recipe, each round's kept candidate: each criterion's change against the base model with the range it likely lies in, the bar it has to clear, and pass or fail in words; replay counts beneath), Data (the pool day by day and by source, this round's dataset with its per-seed cap, the written task sets and how varied they are, teacher and judge throughput, the token plan) and Hosts (each computer's services, disks, GPU now and over the last day, its window, last restore and watchdog). A service the gym took down on purpose reads "Down, as planned" with why and until when; one that is down and wasn't meant to be reads "Down unexpectedly" with why. It only reads: nothing in it changes anything on the gym. Beacon asks the gym only over Tailscale: every address the name resolves to must be a Tailscale one, and the request goes to the address that was checked. The gym also wants a token for this computer: paste it once and Beacon keeps it encrypted with a key your keychain holds, sends it to the gym and nowhere else, and never shows it again. It shows numbers, times and identifiers only; any other text in the answer is dropped before it reaches the screen.
- **Gym › Now leads with the phase that is running.** Once a round is past training (after-training checks, gating, decided, closed), the after-training checks come first, saying Running, Stopped, Waiting or Done in words, the step it is on, which candidate it is working on (when it is on one), and when it was last heard from. Once that run has finished, none of those: it says Done or Stopped, when it finished and its outcome, so a finished run no longer reads as stuck. The finished Training card collapses to one line, for example “Training done · 2,333 steps · val 0.656 / ep1 0.650”, with no “last heard from” in it; it is a button that opens the existing detail, works from the keyboard, and reads in every theme. While the round is training, Training is the live card as before, and now also says Running or Stopped. The after-training card no longer shows a “N of M” count, because the pipeline's total grows as it records steps.
- **The Gym's connection form says what is missing.** Save with the address empty used to appear to work: it cleared the address, kept a token with nowhere to send it, and said nothing. Save now refuses and says the address is empty, and nothing is saved. Save never clears the address; “Forget this gym” does, and forgets its token with it. When saving a different address makes Beacon forget the token you had (it belongs to the computer it was made for), the form now says so. Until a gym is connected, the Now, Rounds, Data and Hosts buttons are switched off, with a line saying to set up the connection first, and the address field's example reads as an example.

### Approvals

- **Critical approvals are answered in Beacon.** A newer Prometheus marks some approval requests critical: ones that can't be judged from a notification's one line, or are too consequential to approve with one tap. For those, Beacon's notification has no Approve or Deny button and says to answer it in Beacon, where the whole request is shown. Prometheus decides which requests these are; Beacon never guesses. With a Prometheus that doesn't mark requests, notifications are unchanged.
- **A critical request is approved only from its card.** The `A` key does not approve it, its row on Mission and Today offers "Answer on the card" in place of Approve once, and so does its line in the desktop-prompt pane. Deny is unchanged everywhere. Beacon's main process also refuses a critical approve that did not come from the card's button, and refuses to send an approval answer through its general "write to Prometheus" call at all. When it refuses, the card comes straight back and says why. Beacon takes a Prometheus's silence to mean "it doesn't mark requests" only while its live socket is connected, and silence never withdraws a yes.
- **No stray keystroke.** `A` and `D` used to answer the first approval card from anywhere in the window that wasn't a text field. They now answer only the card focus is on (click a card, or Tab to one of its buttons), a held key does nothing, and each card says so.
- **A click on Approve doesn't miss.** An approval card used to change height the moment it took focus, so the button moved between pressing and releasing the mouse. The card now keeps its size, including when what Prometheus supports changes under your click, and an approve given within half a second of its card appearing or moving up the stack is ignored, so the second half of a double-click can't approve the request that slid under the pointer. An ordinary card is one line taller than before.
- **An answer that arrives after a request ended says so in words.** When a request had already been approved, denied, run out of time, or been withdrawn (its worker stopped) before your answer reached Prometheus, the card showed a raw "HTTP 410 …" line. It now says what happened, and when nothing was approved it says that too; the card goes with the next refresh.
- **An approval Prometheus has nothing to answer no longer comes back silently.** Prometheus answers an approve or deny with 200 even when it found nothing waiting (`{"ok": false, "message": "No pending request"}`: the request was already answered, or the worker that asked has stopped) and can keep listing the request. Beacon read only the status, so each approve looked like it worked, the next poll brought the same card back, and nothing said why (one request was approved eight times). Beacon now reads that answer: the card stays, says nothing is waiting for this answer any more, and drops Approve (Deny and Minimize stay). Any other reason Prometheus gives for not taking an answer is shown as what it said.
- **A worker's critical request no longer contradicts itself, and an approval card can be put away.** A worker's request that Prometheus also marked critical (an `edit_file` outside the workspace with its arguments cut) showed "can't approve worker requests" and "can be approved only here, with the button" together. The second line now shows only when the request can be approved here; when Prometheus refuses this Beacon for who it is (it holds the API token, which Prometheus never accepts for a worker's request), the card says so once and offers "Make this Beacon an owner", which opens that Settings section. A Beacon set up as an owner device approves worker requests, critical ones included, with the card's button. Each card now has a Minimize button: it goes to a one-line badge at the top ("N requests waiting for you · Show") so the app underneath is usable, the request stays waiting until it is answered or expires, and `A` and `D` do nothing while it is away.
- **When an approval's arguments aren't all shown, the short rows send you to the card.** If Prometheus cut a value, masked part of one, left some arguments out, or says it cut them, then Mission, Today and the desktop-prompt pane show "Answer on the card" instead of a one-click approve: a row shows only a tool name, and the card says plainly what is missing. Beacon also refuses such an approve from a row or a notification, whatever the window does. Deny is never held back, and the card's own buttons (and the `A` key on the card in front of you) work as before.
- **An approval card says when it isn't showing you the whole call.** The arguments on an approval card are the assistant's own words, and Prometheus already cuts long ones, masks some, and leaves some out when there are many. The card now says so above the arguments, in the error colour: "Prometheus cut or hid part of this. You are not seeing the whole call, and what is missing may be the part that matters." Each affected line carries a word you can read as well as see: CUT (Prometheus cut it short and says by how much), PART HIDDEN (it masked part of it), LEFT OUT (it left arguments out and says how many). It never says anything was kept safe, because what is missing may be the part that does the thing. The text is otherwise Prometheus's, in its order, with nothing re-cut. A Prometheus that says it cut the arguments itself (`arguments_cut`) is believed, in the card and in the notification, which then offers no buttons; none does yet. Nothing was needed from Prometheus.
- **Approval cards write out text that doesn't show.** A direction override that makes `notes/txt.sh` read as another name, a zero-width space, a stray line break, a no-break or wide space, or one of the characters that draw as blank is written out as ⟨U+202E⟩ where it was, and the card says so; a run of the same one is written once with its length (⟨U+3164 ×140⟩), so a wall of blanks can't push `; rm -rf ~` out of sight. An argument with a very long name wraps in its own column and no longer pushes its value out of view, and an argument named `__proto__` (or `constructor`) is no longer dropped from the card.

### Links and files from outside Beacon

- **Links say where to go and nothing else.** A `beacon://open` link that carries anything besides which conversation to open (text, a prompt, any other parameter) is refused whole, and opens only a conversation this Beacon already has. No link can put words in a message box or send anything. When Beacon refuses a link, its notification says only that a link was blocked.
- **Files handed to Beacon are looked at by a helper process.** A file on a disk that has stopped answering, such as a network share whose server went away, can no longer freeze every Beacon window: it costs a wait of a few seconds and a line saying Beacon could not look at it.

### Fixes

- **A dialog over a view's header can be clicked.** While any dialog, menu or popover is open, nothing under it drags the window, in every view.
- **Connection Settings keeps the keyboard.** Tab and Shift-Tab stay inside the dialog, Esc closes it, and focus goes back where it was.
- **Setup says the right download size, read from the release itself,** and keeps the size built into Beacon if it can't be read within a few seconds.
- **A part-way setup with a pairing Prometheus no longer accepts goes back to pairing,** saying to pair again, instead of resuming at a step that can't work.
- **Try again connects once.** Pressing it while Beacon was still retrying could connect twice and drop the first connection.
- **When Settings opens, Beacon notes what changed the view,** in `logs/view-trail.log` in Beacon's profile folder (the view on screen, the last few changes of view and the click or shortcut before each; typing is never recorded), to explain a view that jumps when Settings opens.
- **A conversation in its own window no longer scrolls into blank space.** The pop-out window's scrollbar scrolled on without end, carrying the header and message box up and off and leaving an empty window. Each message carries a hidden label for screen readers that the thread's own scroller did not clip, and in a pop-out nothing above it did either, so the page grew by the length of the whole conversation. The window now keeps the page the size of the window; only the conversation inside it scrolls.
- **Qwen's Token Plan names its region.** Beacon's plan tests now use Prometheus's label "Token Plan (Singapore)", the only region Alibaba offers it in.
- **Fixed: a missing brace in the stylesheet.** One rule was never closed, so the note shown when a file from outside Beacon couldn't be added lost its styling.
- CI: the job fails when a tracked file is under a `.claude/` folder or holds a private name, machine name or home path (`scripts/check_tracked_files.py`, the same check as Prometheus's; it knows the names only by digest). The session-projects code and smoke use a neutral example project name.
- **Tests: the sidebar probes can copy a profile that keeps a Prometheus Beacon isn't on.** A database nothing holds open is copied as it stands when the read-only copy can't open it.

## 0.4.9 (2026-10-20)

Beacon's source is public, under the [MIT License](LICENSE). This release also carries the work of 0.4.6 to
0.4.8, which were never published.

- **Open source.** The license is MIT, the same as Prometheus. Settings → About and the About box say "Free ·
  open source (MIT) · beta". The disk image no longer asks you to agree to a license before it opens, and
  the AppImage no longer asks on its first run. See [PRIVACY.md](PRIVACY.md) for what Beacon connects to,
  and [TRADEMARKS.md](TRADEMARKS.md) for the names.
- **Plain words for an approved device.** A Beacon that another Beacon approved sees short explanations
  instead of Prometheus's refusals.
- **No plain http to the internet.** Beacon refuses an unencrypted connection to an address that is not this
  computer, your home network or Tailscale, saved connections included, and says to use https or Tailscale.
- **"Make this Beacon an owner"** is offered at the end of joining another computer, and opens only the owner
  section. Settings keeps the address and key under Advanced.
- **Task lists in chat** show their checkboxes, without bullets as well.
- **Zero tool calls** read "No tool calls yet", without a red 0%.
- **Model rows read UP or DOWN** from a fresh check, never "stale" a minute after Prometheus starts, and a
  stopped local server reads DOWN. A cloud default model is named by its model, not "Local".

## 0.4.5 (2026-10-17)

Includes 0.4.4, which was not published on its own.

- **Prometheus on the same Mac:** approve this Beacon with Prometheus's own `oara pair approve`, with no other
  Beacon needed. The download is about 71 MB.
- **Several conversations at once:** side by side in the main window, with a divider you can drag, or popped
  out into their own windows.
- **Projects in the sidebar:** file sessions into projects by drag or right-click, with suggestions from the
  paths your assistant worked in. The sessions list can be resized.
- **Pages, SVGs and PDFs in chat** can be viewed, not only downloaded, and a plain click on a link to a local
  address opens it in the browser pane.
- **"Tidying up the conversation…"** shows inline, with a progress bar, while a long conversation is compacted.
- **Fixes:** a wiki page's YAML frontmatter is no longer shown as page text; refused tasks read "refused" on
  Mission; the dock and panes fit inside the window; on Linux, no spellchecker dictionary is downloaded from
  Google; the voice port is 8012 by default and set in config.

## 0.4.3 (2026-10-12)

- **Pairing codes for iPhone are encrypted when Prometheus is.** With home network on, the code from Config →
  Devices → Enrol carries Prometheus's key, so a Beacon for iPhone connects over TLS, and only to that
  Prometheus. Beacon first checks that Prometheus answers on the iPhone ports (8006 and 8011) with that key,
  and makes no code if it doesn't. Phones paired before home network was turned on need a new code.

## 0.4.2 (2026-10-12)

- **Change which AI your assistant uses, from Beacon:** Config → Models → Main model. Beacon checks a key
  before saving it; "Restart now" restarts Prometheus to apply it (Prometheus 0.9.7 or later).
- **Make a Beacon on another computer an owner** with a one-time code from `oara pair --owner`.
- **More ways in** when Prometheus is already on this Mac: look for another computer, or type its address.
- **Fixes:** the approval card is solid over every page; a worker request this Beacon can't approve says so
  once and explains how to approve it; the address example is generic.

## 0.4.1 (2026-10-11)

- **Setting up Prometheus on a new Mac works:** 0.4.0 asked for the download at the wrong address.
- **A Mac too old for Prometheus** is told so before anything downloads.
- **"We couldn't find Prometheus" says why:** macOS isn't allowing the search, the Prometheus found needs
  updating, or nothing answered (and you can type the address).

## 0.4.0 (2026-10-11)

- **A new first run:** set Prometheus up on this Mac in one click (Beacon downloads the notarized app, checks
  it, installs it, starts it and connects), or join a computer that already runs it.
- **Sign in with OpenRouter**, with no key to copy.
- **More than one computer, over TLS.** Beacon holds each home-network Prometheus to the key it first met.
- **Encrypted-only home-network joins.** Tailscale and this Mac work as before.
- **Worker cards:** approve a worker's step once, and pick the worker model in Settings.

## 0.3.1 (2026-10-07)

- Setup picks up where you left off, and always offers a way out when Prometheus can't be reached.
- Setup links open in your browser.
- The license window shows clean paragraphs.

## 0.3.0 (2026-10-07)

- The first public build: a signed and notarized macOS app, and Linux AppImage and deb, with an update feed
  on this repository.
