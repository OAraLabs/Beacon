// perf-flood-probe — measure renderer cost under a MULTI-SESSION delta flood.
//
// WHY THIS EXISTS. Running several chat sessions at once made Beacon laggy and the sidebar
// "working" spinners barely turn or freeze. Diagnosis points at the renderer doing per-frame work
// that scales with (sessions streaming x tokens/sec x total session count): a full-tree re-render
// per background token (MainView.onStream setUnread), a ~650-IPC session refresh fanned out during
// activity, a gateway context that re-renders 7 consumers per frame, and one webContents.send per
// daemon frame. This probe puts a NUMBER on that so the fixes prove themselves instead of "feels
// faster".
//
// WHAT IT DOES. Launches the REAL built app (out/), pointed at a stub gateway on ephemeral loopback
// ports, drives it into the Chats surface with ~220 sessions, opens ONE of three flooded sessions as
// the active conversation (so ChatShell renders its deltas) while the other two churn the
// background/unread path, then floods chat_delta ~30/sec/session for FLOOD_MS and samples
// Performance.getMetrics + an in-page longtask/rAF probe across the window.
//
// WHY A PROBE, NOT A SMOKE. The cost is React commit/layout behaviour in a live renderer under a
// frame flood — no pure model function can answer it. This is the on-demand analogue of what the
// operator sees with several sessions going.
//
// CDP PORT: allocated FREE (listen(0)) then we WAIT for the child's OWN stderr "DevTools listening
// on ws://127.0.0.1:<port>" before touching /json/list. Deriving the port from the pid is a trap: a
// leftover Electron from an earlier run can hold it and /json/list answers from THAT stale instance,
// so the probe reports on a build it is not driving. (Note the string is "DevTools listening" for
// --remote-debugging-port, NOT "Debugger listening" which is --inspect/node.)
//
// Run: npm run build && npm run probe:perf-flood
//   knobs: PERF_STREAM_SESSIONS (3), PERF_DELTA_HZ (30), PERF_FLOOD_MS (20000),
//          PERF_SIDEBAR_SESSIONS (220), PERF_OUT (/tmp/perf-flood.json), PERF_LABEL.
// On Linux without a usable sandbox or /dev/shm, add
//   PROBE_ELECTRON_ARGS="--disable-dev-shm-usage --no-sandbox" (only against this local stub).
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, statSync, readdirSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createConnection } from 'node:net'

const REPO = join(fileURLToPath(import.meta.url), '../..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── knobs ──────────────────────────────────────────────────────────────────────────────────
const FLOOD_MS = Number(process.env.PERF_FLOOD_MS ?? 20000)
const DELTA_HZ = Number(process.env.PERF_DELTA_HZ ?? 30)      // chat_delta per second per session
const STREAM_SESSIONS = Number(process.env.PERF_STREAM_SESSIONS ?? 3)
const SIDEBAR_SESSIONS = Number(process.env.PERF_SIDEBAR_SESSIONS ?? 220)
const OUT = process.env.PERF_OUT ?? '/tmp/perf-flood.json'
// PERF_MODE=switch measures SESSION SWITCHING instead of a fixed flood window: while every streamed
// session keeps streaming, it clicks between them and records click-to-painted time, how many
// /messages reads and REST calls each switch causes, whether the conversation it left survives the
// round trip (a marked DOM node), and whether text streamed while it was off screen is still there.
const MODE = process.env.PERF_MODE === 'switch' ? 'switch' : 'flood'
const SWITCH_DWELL_MS = Number(process.env.PERF_SWITCH_DWELL_MS ?? 1500)
// History rows per streamed session in switch mode: a real conversation is long, and the cost of
// rebuilding a transcript on every switch scales with it. Two rows (flood mode) hides that cost.
const HISTORY_ROWS = Number(process.env.PERF_HISTORY_ROWS ?? (MODE === 'switch' ? 200 : 2))

// ── fail closed on a stale build ───────────────────────────────────────────────────────────
// The probe measures whatever out/ was last built. A build older than the source means the numbers
// describe a tree that no longer exists — the trap that makes a green probe mean nothing.
{
  const newest = (dir) => {
    let n = 0
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      const full = join(dir, e.name)
      if (e.isDirectory()) n = Math.max(n, newest(full))
      else if (/\.(ts|tsx|css|html)$/.test(e.name)) n = Math.max(n, statSync(full).mtimeMs)
    }
    return n
  }
  const built = join(REPO, 'out/renderer/index.html')
  if (!existsSync(built)) { console.log('FATAL: nothing built — run `npm run build` first.'); process.exit(4) }
  const src = newest(join(REPO, 'src'))
  if (src > statSync(built).mtimeMs) {
    console.log(`FATAL: source is newer than the build by ${Math.round((src - statSync(built).mtimeMs) / 1000)}s — run \`npm run build\`.`)
    process.exit(5)
  }
}

// A FREE ephemeral loopback port, released before the stub binds it. Never 8005/8010 — another
// session's live daemon must be untouched, and a probe must never talk to it.
const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer()
    s.once('error', rej)
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) })
  })

// Is a port answering? Used to WAIT for the child's own DevTools listener rather than poll a
// port some other process may hold.
const portTaken = (port) =>
  new Promise((res) => {
    const s = createConnection({ host: '127.0.0.1', port })
    s.once('connect', () => { s.destroy(); res(true) })
    s.once('error', () => res(false))
  })

// ── the stub gateway (REST) ────────────────────────────────────────────────────────────────
// Answers what the renderer touches to reach a connected Chats view with ~220 rows, and 404s the
// rest (loudly counted) so a missing endpoint is visible rather than a silent empty panel.
const nowS = () => Math.floor(Date.now() / 1000)
const STREAM_IDS = Array.from({ length: STREAM_SESSIONS }, (_, i) => `desktop:perf-stream-${i}`)
const SESSIONS = []
for (const id of STREAM_IDS) SESSIONS.push({ session_id: id, id, gateway: 'desktop', title: `stream ${id.slice(-1)}`, created_at: nowS() - 600, last_active: nowS() - 5, message_count: 12, watermark: 0 })
for (let i = 0; i < SIDEBAR_SESSIONS - STREAM_IDS.length; i++) {
  const gws = ['telegram', 'desktop', 'beacon', 'web', 'automated', 'harness']
  const gw = gws[i % gws.length]
  const id = `${gw}:perf-row-${i}`
  SESSIONS.push({ session_id: id, id, gateway: gw, title: `conversation ${i}`, created_at: nowS() - 7200 - i * 37, last_active: nowS() - 3600 - i * 11, message_count: i % 40, watermark: 0 })
}
const MISSING = new Map() // pathname -> count, reported at the end
const REQS = new Map() // `${method} ${pathname}` -> count, every request the stub answered
const streamIndex = (sid) => STREAM_IDS.indexOf(sid)
const json = (res, code, body) => {
  const s = JSON.stringify(body)
  res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(s) })
  res.end(s)
}
// PERF_STUB_LATENCY_MS delays every REST answer, standing in for a daemon on another machine:
// the cost of the reads a switch triggers is round trips, which a loopback stub hides.
const LATENCY_MS = Number(process.env.PERF_STUB_LATENCY_MS ?? 0)
const RESP = [] // { path, at } per answered request, for the switch-settle measure
const site = createServer((req, res) => {
  const p = (req.url ?? '').split('?')[0]
  res.on('finish', () => RESP.push({ path: p, at: Date.now() }))
  if (LATENCY_MS > 0) setTimeout(() => answer(req, res), LATENCY_MS)
  else answer(req, res)
})
function answer(req, res) {
  const url = req.url ?? ''
  const path = url.split('?')[0]
  const M = req.method
  REQS.set(`${M} ${path}`, (REQS.get(`${M} ${path}`) ?? 0) + 1)
  const hit = (cond, code, body) => { if (cond) return (json(res, code, body), true) }
  if (hit(path === '/api/status', 200, { status: 'ok', model: 'stub-model', state: 'idle', uptime: 1 })) return
  if (hit(path === '/api/hello', 404, {})) return
  if (hit(path === '/api/setup/status', 200, { setup_mode: false, configured: true, pairing: 'available', version: '0.9.6' })) return
  if (hit(path === '/api/sessions' && M === 'GET', 200, SESSIONS)) return
  if (hit(path === '/api/sessions' && M === 'POST', 200, { session_id: STREAM_IDS[0] })) return
  if (/^\/api\/sessions\/[^/]+\/messages$/.test(path) && M === 'GET') {
    // Switch mode tags each streamed session's history so the probe can tell WHICH transcript is
    // painted; flood mode keeps the original text so its numbers stay comparable.
    const n = streamIndex(decodeURIComponent(path.split('/')[3]))
    const tail = MODE === 'switch' && n >= 0 ? ` histmark${n}` : ''
    if (HISTORY_ROWS <= 2)
      return json(res, 200, { watermark: 0, messages: [
        { row_id: 1, message_id: 1, ordinal: 1, role: 'user', content: 'hello from the perf probe', content_json: '[{"type":"text","text":"hello from the perf probe"}]', created_at: nowS() - 60, client_msg_id: 'perf-1' },
        { row_id: 2, message_id: 2, ordinal: 2, role: 'assistant', content: `ready to be flooded${tail}`, content_json: JSON.stringify([{ type: 'text', text: `ready to be flooded${tail}` }]), created_at: nowS() - 59 }
      ] })
    // A long conversation: alternating turns, the assistant's in markdown with a list and a code
    // block, the marker on the last row.
    const messages = []
    for (let r = 1; r <= HISTORY_ROWS; r++) {
      const user = r % 2 === 1
      const last = r === HISTORY_ROWS
      const text = user
        ? `question ${r}: how does part ${r} of the system behave under load?`
        : `Answer ${r}. Here is **what happens**, step by step:\n\n- first, the request is parsed\n- then it is _validated_ against the schema\n- finally the result is stored\n\n\`\`\`ts\nfunction step${r}(input: string): number {\n  return input.length * ${r}\n}\n\`\`\`\n\nThat covers part ${r}.${last ? ` ready to be flooded${tail}` : ''}`
      messages.push({ row_id: r, message_id: r, ordinal: r, role: user ? 'user' : 'assistant', content: text, content_json: JSON.stringify([{ type: 'text', text }]), created_at: nowS() - 3600 + r, ...(user ? { client_msg_id: `perf-${r}` } : {}) })
    }
    if (messages[messages.length - 1].role === 'user') messages[messages.length - 1].content += ` ready to be flooded${tail}`
    // (message_id is the daemon's field for the durable rowid; without it every row shares one key.)
    // Honour the incremental cursor the way the daemon does: rows after `since` only.
    const since = Number(new URL(url, 'http://stub').searchParams.get('since') ?? 0)
    return json(res, 200, { watermark: HISTORY_ROWS, messages: messages.filter((m) => m.row_id > since) })
  }
  if (/^\/api\/sessions\/[^/]+\/workspace$/.test(path)) return json(res, 200, { source: 'session', workspace: '/tmp/perf-ws', daemon_workspace_roots: ['/tmp/perf-ws'] })
  if (/^\/api\/sessions\/[^/]+\/(model|profile|fork)$/.test(path)) return json(res, 200, {})
  if (hit(path === '/api/documents', 200, [])) return
  if (/^\/api\/lcm\//.test(path)) return json(res, 200, { total_tokens: 572000, max_tokens: 1000000, messages: 710, summaries: 3, max_depth: 2, compression_ratio: 0.42 })
  if (hit(path === '/api/tools/recent' || path.startsWith('/api/tools/recent'), 200, [])) return
  if (hit(path.startsWith('/api/events/recent'), 200, [])) return
  if (hit(path === '/api/artifacts' || path.startsWith('/api/artifacts'), 200, [])) return
  if (hit(path === '/api/approvals' || path.startsWith('/api/approvals'), 200, [])) return
  if (hit(path === '/api/models', 200, [])) return
  if (hit(path === '/api/config', 200, {})) return
  if (hit(path === '/api/telemetry', 200, {})) return
  if (hit(path === '/api/usage', 200, {})) return
  if (hit(path === '/api/memory/current', 200, {})) return
  if (hit(path === '/api/wiki/stats', 200, {})) return
  if (hit(path === '/api/devices', 200, [])) return
  if (hit(path === '/api/tasks', 200, [])) return
  if (hit(path === '/api/cron', 200, [])) return
  if (hit(path === '/api/skills/list' || path === '/api/skills', 200, [])) return
  if (hit(path === '/api/mcp/servers', 200, [])) return
  if (hit(path === '/api/projects', 200, [])) return
  if (hit(path === '/api/profiles', 200, [])) return
  if (hit(path === '/api/sentinel', 200, {})) return
  if (hit(path === '/api/stories', 200, [])) return
  if (hit(path === '/api/files', 200, [])) return
  MISSING.set(path, (MISSING.get(path) ?? 0) + 1)
  json(res, 404, { detail: 'not stubbed: ' + url })
}
const API_PORT = await freePort()
await new Promise((r) => site.listen(API_PORT, '127.0.0.1', r))

// ── the stub gateway (WS): the flood ───────────────────────────────────────────────────────
// A live socket that says the daemon's handshake frame and then FLOODS turn frames for
// STREAM_SESSIONS sessions at once — the multi-session shape the operator reported. chat_delta at
// DELTA_HZ per session, agent_progress every 3s (the daemon's real cadence), a tool_call pair every
// ~2s, and one chat_done per session at the end of the window.
//
// Frames are COUNTED as sent: the report divides renderer work by what actually hit the wire, so a
// flood that silently thinned (a slow setInterval under load) cannot masquerade as a cheap one.
const { WebSocketServer } = await import('ws')
const wsSite = createServer()
const wss = new WebSocketServer({ server: wsSite })
const WS_PORT = await freePort()
await new Promise((r) => wsSite.listen(WS_PORT, '127.0.0.1', r))

let floodSocket = null
let floodStartedAt = 0
const deltaSeq = new Map() // sid -> deltas sent so far (switch mode tags each with its number)
const sent = { total: 0, chat_delta: 0, agent_progress: 0, tool_call_start: 0, tool_call_end: 0, chat_done: 0, agent_state: 0 }
const FILLER = 'streaming tokens from a concurrent session — the shape that saturates the renderer '

function flood() {
  const sock = floodSocket
  if (!sock || sock.readyState !== 1) return
  const send = (frame) => {
    try { sock.send(JSON.stringify(frame)); sent[frame.type] = (sent[frame.type] ?? 0) + 1; sent.total++ } catch { /* closing */ }
  }
  const stamp = () => Date.now() / 1000
  const msgId = (sid) => `asst-${sid}`
  let chars = 0
  let round = 1

  // agent_state{thinking} per session — the frame that marks a row "working" from cold.
  for (const sid of STREAM_IDS) send({ type: 'agent_state', timestamp: stamp(), payload: { state: 'thinking', session_id: sid } })

  const deltaEvery = 1000 / DELTA_HZ
  const timers = []
  for (const sid of STREAM_IDS) {
    // chat_delta: the high-frequency stream. ws.ts routes it ONLY to CHAT_STREAM (not the gateway
    // channel), so it is the purest per-token render pressure in the app.
    timers.push(setInterval(() => {
      chars += 60
      const seq = deltaSeq.get(sid) ?? 0
      deltaSeq.set(sid, seq + 1)
      const content = MODE === 'switch' ? `q${streamIndex(sid)}n${seq} ` : FILLER.slice(0, 60)
      send({ type: 'chat_delta', timestamp: stamp(), payload: { session_id: sid, message_id: msgId(sid), content } })
    }, deltaEvery))
    // agent_progress every 3s — PROGRESS_INTERVAL_SECONDS on the daemon, and the ONLY thing that
    // advances the sidebar spinner's tick (movement means liveness).
    timers.push(setInterval(() => {
      send({ type: 'agent_progress', timestamp: stamp(), payload: { session_id: sid, message_id: msgId(sid), phase: 'generating', tool_name: null, round, chars, tool_calls: Math.floor(chars / 500), elapsed_s: Math.round((Date.now() - floodStartedAt) / 1000) } })
    }, 3000))
    // A tool pair every ~2s: tool_call_start/end ride BOTH channels (ws.ts surfaces every
    // non-delta frame to the gateway store AND maps it to a chat frame) — the double-processing.
    let callN = 0
    timers.push(setInterval(() => {
      const cid = `call-${sid.slice(-1)}-${++callN}`
      send({ type: 'tool_call_start', timestamp: stamp(), payload: { session_id: sid, call_id: cid, tool_name: 'bash', inputs: { command: 'echo flood' } } })
      setTimeout(() => send({ type: 'tool_call_end', timestamp: stamp(), payload: { session_id: sid, call_id: cid, success: true, result: 'ok' } }), 150)
    }, 2000))
  }
  // One chat_done + idle per session at the end of the window: the frames that must STOP the
  // spinners. A fix that leaks them leaves rows spinning forever.
  timers.push(setTimeout(() => {
    for (const sid of STREAM_IDS) {
      send({ type: 'chat_done', timestamp: stamp(), payload: { session_id: sid, message_id: msgId(sid), row_id: 900 + STREAM_IDS.indexOf(sid) } })
      send({ type: 'agent_state', timestamp: stamp(), payload: { state: 'idle', session_id: sid } })
    }
  }, FLOOD_MS - 400))
  return () => timers.forEach((t) => { clearInterval(t); clearTimeout(t) })
}

// The flood does NOT start on connect: the probe body starts it AFTER the app is driven into a
// chat view and Performance sampling is armed, so the window measures steady-state streaming and
// not boot. On connect we only say the handshake and record the socket.
let stopFlood = null
wss.on('connection', (sock) => {
  sock.on('error', () => undefined)
  try { sock.send(JSON.stringify({ type: 'connected', payload: { version: '0.9.6' } })) } catch { /* closing */ }
  if (floodSocket) return // first socket wins; a reconnect mid-probe would double the flood
  floodSocket = sock
  sock.on('close', () => { if (stopFlood) stopFlood(); floodSocket = null })
})
/** Begin flooding the live socket; returns when the window has elapsed. */
async function runFloodWindow() {
  floodStartedAt = Date.now()
  stopFlood = flood()
  await sleep(FLOOD_MS)
  if (stopFlood) stopFlood()
  stopFlood = null
}

// ── launch the real built app ──────────────────────────────────────────────────────────────
// Own instance, own --user-data-dir: an installed Beacon may hold the single-instance lock and a
// second `electron .` would quit at once, measuring nothing; and a fresh dir means no prior state
// (no persisted last-session, no onboarding-complete flag) can change what boots.
const CDP_PORT = await freePort()
const USER_DATA = mkdtempSync(join(tmpdir(), 'beacon-perf-flood-'))
// The probe's window is often covered by other windows. An occluded Chromium window is backgrounded:
// its timers are throttled and work is deferred, which reads as a 10x slower app (switches painting in
// ~500 ms steps) and makes the numbers depend on what else is on screen. Measure it as if in front.
const NO_BACKGROUNDING = ['--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling']
const extra = [...NO_BACKGROUNDING, ...(process.env.PROBE_ELECTRON_ARGS ?? '').split(/\s+/).filter(Boolean)]
const child = spawn('npx', ['electron', '.', ...extra, `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${USER_DATA}`], {
  cwd: REPO,
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
  env: {
    ...process.env,
    BEACON_GATEWAY_HOST: '127.0.0.1',
    BEACON_GATEWAY_API_PORT: String(API_PORT),
    BEACON_GATEWAY_WS_PORT: String(WS_PORT)
  }
})
const mainLog = []
child.stdout.on('data', (d) => mainLog.push(String(d)))
child.stderr.on('data', (d) => mainLog.push(String(d)))
let reaped = false
const killGroup = (sig) => { try { process.kill(-child.pid, sig) } catch { try { child.kill(sig) } catch { /* gone */ } } }
const reap = () => { if (reaped) return; reaped = true; killGroup('SIGTERM') }
const closeStubs = () => { try { wss.close() } catch { /* gone */ }; try { wsSite.close() } catch { /* gone */ }; try { site.close() } catch { /* gone */ } }
async function reapAndExit(code) {
  reap(); closeStubs()
  for (let i = 0; i < 20; i++) { if (child.exitCode !== null || child.signalCode !== null) process.exit(code); await sleep(100) }
  killGroup('SIGKILL'); await sleep(300); process.exit(code)
}
process.on('exit', reap)
process.on('uncaughtException', (e) => { console.error('probe threw:', e?.message ?? e, e?.stack ?? ''); reap(); process.exit(1) })
process.on('unhandledRejection', (e) => { console.error('probe rejected:', e?.message ?? e); reap(); process.exit(1) })

// WAIT for the child to announce its OWN DevTools listener before touching /json/list. Polling a
// pid-derived port can answer from a stale Electron and report on a build we are not driving.
const devtoolsRe = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/
let announced = false
for (let i = 0; i < 120; i++) {
  await sleep(250)
  const log = mainLog.join('')
  const m = log.match(devtoolsRe)
  if (m) {
    if (Number(m[1]) !== CDP_PORT) { console.log(`FATAL: child announced DevTools on ${m[1]}, expected ${CDP_PORT} — another instance holds our port`); await reapAndExit(6) }
    announced = true; break
  }
  if (child.exitCode !== null || child.signalCode !== null) break
}
if (!announced) { console.log('NO DEVTOOLS LISTENER — main log tail:\n' + mainLog.join('').slice(-2000)); await reapAndExit(2) }
if (!(await portTaken(CDP_PORT))) { console.log('DevTools announced but the port is not answering'); await reapAndExit(2) }

// ── attach to the page target ──────────────────────────────────────────────────────────────
const { default: WebSocket } = await import('ws')
let page = null
for (let i = 0; i < 60; i++) {
  await sleep(300)
  try {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()
    page = list.find((t) => t.type === 'page' && t.url.includes('index.html'))
    if (page) break
  } catch { /* not up yet */ }
}
if (!page) { console.log('NO PAGE TARGET — main log tail:\n' + mainLog.join('').slice(-2000)); await reapAndExit(2) }
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
let msgId = 0
const pending = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
const cdp = (method, params = {}) => new Promise((res) => {
  const i = ++msgId
  const timer = setTimeout(() => { if (pending.has(i)) { pending.delete(i); res({ error: { message: `timeout: ${method}` } }) } }, 30000)
  pending.set(i, (m) => { clearTimeout(timer); res(m) })
  ws.send(JSON.stringify({ id: i, method, params }))
})
const PAGE_ERRORS = []
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.method === 'Runtime.exceptionThrown') PAGE_ERRORS.push(m.params?.exceptionDetails?.exception?.description ?? m.params?.exceptionDetails?.text ?? 'exception')
})
async function evaluate(expression) {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.result?.exceptionDetails) return { __error: r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text }
  if (r.error) return { __error: r.error.message }
  return r.result?.result?.value
}
async function until(expr, ms = 40000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { const v = await evaluate(expr); if (v && !v.__error) return v; await sleep(200) }
  return null
}

// ── drive into a flooded conversation ──────────────────────────────────────────────────────
// Launch lands on HOME (no persisted last-session in a fresh user-data-dir), so ChatShell is not
// mounted until we open a conversation. The active one must be a STREAMED session: its deltas are
// rendered (applyFrame + markdown) while the other two churn the background/unread path. That is
// the operator's worst case — one conversation on screen, several more working behind it.
let failures = 0
const ok = (cond, label, detail = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!cond) failures += 1
}
console.log('[drive] waiting for the app to reach its main view')
const booted = await until(`document.querySelector('[aria-label="Views"]') ? true : null`, 60000)
if (!booted) { console.log('FAIL never reached the main view (nav rail absent) — main log tail:\n' + mainLog.join('').slice(-2000)); await reapAndExit(3) }
ok(true, 'main view is up (nav rail present)')

const clickButton = (text) => evaluate(`(() => {
  const want = ${JSON.stringify(text)}
  const btns = [...document.querySelectorAll('button')].filter((b) => b.offsetParent !== null && !b.disabled)
  const hit = btns.find((b) => (b.textContent ?? '').trim().includes(want))
  if (!hit) return false
  hit.click(); return true
})()`)
ok(await clickButton('Chats'), '[drive] opened the Chats surface')

// Expand collapsed groups ON EVERY POLL: rows exist in the DOM but a collapsed group hides them,
// and the list loads asynchronously (a one-shot expand before arrival expands nothing).
const selected = await until(`(() => {
  for (const h of document.querySelectorAll('button.session-group-head[aria-expanded="false"]')) h.click()
  const rows = [...document.querySelectorAll('button.session-row')].filter((b) => b.offsetParent !== null)
  const hit = rows.find((b) => (b.textContent ?? '').includes('stream 0')) ?? null
  if (!hit) return null
  hit.click(); return rows.length
})()`, 30000)
ok(Boolean(selected), '[drive] opened a streamed conversation', `${selected ?? 0} sidebar rows visible`)
const rowCount = Number(selected ?? 0)
ok(rowCount >= Math.min(SIDEBAR_SESSIONS, 50), '[drive] the sidebar is carrying the full list, not a stub of a few rows', `${rowCount} rows`)

// A conversation must actually be mounted before we measure: ChatShell is the surface the deltas
// render into, and measuring without it would understate the fix's effect on the busy path.
const shellUp = await until(`document.querySelector('main.messages') ? true : null`, 20000)
ok(Boolean(shellUp), '[drive] the conversation view is mounted')
if (MODE === 'switch') await runSwitchMode()

// ── arm in-page instrumentation ────────────────────────────────────────────────────────────
// longtask: any task >50ms on the main thread — the direct measure of "the UI froze".
// Main-thread responsiveness: a setTimeout(0) round-trip loop. Each tick measures the drift between
// when the timer was scheduled to fire (~0ms) and when it actually did; a saturated main thread
// (React commits, layout) delays it. rAF is NOT used: Chromium throttles it to zero on a window
// that is not composited, which is what a headless CDP session gives us — measuring 0 fps there is
// an artifact of the probe, not of the app. The timer loop is unaffected by compositing.
// Spinner transform sampling: does the sidebar's event-driven arc visibly ADVANCE, which is the
// symptom the operator reported (barely spinning / frozen).
await evaluate(`(() => {
  window.__perf = { longtasks: 0, longtaskMs: 0, longestTask: 0, ticks: 0, maxDriftMs: 0, driftSumMs: 0, spinnerTicks: [], stop: false }
  try {
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        window.__perf.longtasks++
        window.__perf.longtaskMs += e.duration
        if (e.duration > window.__perf.longestTask) window.__perf.longestTask = e.duration
      }
    })
    po.observe({ entryTypes: ['longtask'] })
  } catch (err) { window.__perf.longtaskUnsupported = String(err) }
  const loop = () => {
    if (window.__perf.stop) return
    const t0 = performance.now()
    setTimeout(() => {
      const drift = performance.now() - t0
      window.__perf.ticks++
      window.__perf.driftSumMs += drift
      if (drift > window.__perf.maxDriftMs) window.__perf.maxDriftMs = drift
      loop()
    }, 0)
  }
  loop()
  // Sample every working spinner's rotation twice a second: an advancing tick proves the pulses
  // reached the DOM, a frozen one is the reported bug.
  window.__perf.sampler = setInterval(() => {
    const els = [...document.querySelectorAll('.turn-ind')]
    window.__perf.spinnerTicks.push({ n: els.length, transforms: els.map((e) => e.style.transform || 'none') })
  }, 500)
  return true
})()`)
await cdp('Performance.enable')
const readMetrics = async () => {
  const r = await cdp('Performance.getMetrics')
  const out = {}
  for (const m of r.result?.metrics ?? []) out[m.name] = m.value
  return out
}
const before = await readMetrics()
const t0 = Date.now()

// ── the flood window ───────────────────────────────────────────────────────────────────────
console.log(`[flood] ${STREAM_SESSIONS} sessions x ${DELTA_HZ} deltas/s for ${FLOOD_MS}ms, sidebar ${rowCount} rows`)
await runFloodWindow()
const elapsedMs = Date.now() - t0
const after = await readMetrics()

const inPage = await evaluate(`(() => {
  const p = window.__perf
  clearInterval(p.sampler)
  p.stop = true
  // Did any spinner ADVANCE? Compare first and last distinct transform sets.
  const ticks = p.spinnerTicks ?? []
  const withSpinners = ticks.filter((t) => t.n > 0)
  const distinct = new Set()
  for (const t of withSpinners) distinct.add(JSON.stringify(t.transforms))
  return {
    longtasks: p.longtasks, longtaskMs: Math.round(p.longtaskMs), longestTask: Math.round(p.longestTask),
    ticks: p.ticks, maxDriftMs: Math.round(p.maxDriftMs), avgDriftMs: p.ticks ? +(p.driftSumMs / p.ticks).toFixed(2) : null,
    longtaskUnsupported: p.longtaskUnsupported ?? null,
    spinnerSamples: ticks.length, spinnerSamplesWithIndicator: withSpinners.length,
    spinnerMaxSeen: withSpinners.reduce((a, t) => Math.max(a, t.n), 0),
    spinnerDistinctTransformStates: distinct.size
  }
})()`)

// ── report ─────────────────────────────────────────────────────────────────────────────────
const d = (k) => (after[k] ?? 0) - (before[k] ?? 0)
const summary = {
  label: process.env.PERF_LABEL ?? 'run',
  config: { floodMs: FLOOD_MS, deltaHz: DELTA_HZ, streamSessions: STREAM_SESSIONS, sidebarRows: rowCount },
  framesSent: { ...sent },
  elapsedMs,
  metrics: {
    ScriptDuration_s: +d('ScriptDuration').toFixed(3),
    TaskDuration_s: +d('TaskDuration').toFixed(3),
    LayoutCount: Math.round(d('LayoutCount')),
    RecalcStyleCount: Math.round(d('RecalcStyleCount')),
    LayoutDuration_s: +d('LayoutDuration').toFixed(3),
    RecalcStyleDuration_s: +d('RecalcStyleDuration').toFixed(3),
    ScriptDuration_per_frame_ms: sent.total ? +((d('ScriptDuration') * 1000) / sent.total).toFixed(3) : null
  },
  renderer: {
    mainThreadTicks: inPage.ticks,
    avgDriftMs: inPage.avgDriftMs,
    maxDriftMs: inPage.maxDriftMs,
    longtasks: inPage.longtasks,
    longtaskTotalMs: inPage.longtaskMs,
    longestTaskMs: inPage.longestTask,
    longtaskUnsupported: inPage.longtaskUnsupported
  },
  spinner: {
    samples: inPage.spinnerSamples,
    samplesWithIndicator: inPage.spinnerSamplesWithIndicator,
    maxIndicatorsSeen: inPage.spinnerMaxSeen,
    distinctTransformStates: inPage.spinnerDistinctTransformStates
  },
  pageErrors: PAGE_ERRORS.length,
  missingEndpoints: Object.fromEntries([...MISSING.entries()].sort((a, z) => z[1] - a[1]).slice(0, 12))
}
console.log('\n' + JSON.stringify(summary, null, 2))
writeFileSync(OUT, JSON.stringify(summary, null, 2))
console.log(`\nwrote ${OUT}`)

// ── verdict ────────────────────────────────────────────────────────────────────────────────
// Not a pass/fail on absolute numbers (this is a BASELINE vs AFTER comparison, and the after-run
// reads this file). But a run that measured NOTHING is a failure, not a zero: if the app never
// rendered a spinner, never ran its main thread, or the flood never hit the wire, the numbers are
// meaningless.
ok(sent.chat_delta > DELTA_HZ * STREAM_SESSIONS * (FLOOD_MS / 1000) * 0.5, 'the flood actually hit the wire', `${sent.chat_delta} chat_delta sent`)
ok(inPage.ticks > 100, 'the renderer main thread ran during the window', `${inPage.ticks} ticks`)
ok(inPage.longtaskUnsupported === null || inPage.longtasks >= 0, 'longtask observation ran or reported unsupported cleanly', inPage.longtaskUnsupported ?? `${inPage.longtasks} longtasks`)
ok(PAGE_ERRORS.length === 0, 'no uncaught renderer exceptions during the run', PAGE_ERRORS.slice(0, 3).join(' | '))
// The spinner is the reported symptom: with three sessions streaming, at least one working indicator
// should be on screen, and it should ADVANCE (distinct transform states > 1). A frozen arc that
// never changes is the bug; if this fails on the baseline, the after-run must fix it.
ok(inPage.spinnerMaxSeen >= 1, 'at least one working spinner was on screen', `max ${inPage.spinnerMaxSeen}`)
ok(inPage.spinnerDistinctTransformStates >= 2, 'the spinner ADVANCED during the flood (not frozen)', `${inPage.spinnerDistinctTransformStates} distinct states`)

console.log(failures === 0 ? `\n[probe] perf-flood: all checks passed` : `\n[probe] perf-flood: ${failures} check(s) FAILED`)
await reapAndExit(failures === 0 ? 0 : 1)


// ── switch mode ────────────────────────────────────────────────────────────────────────────
// Every streamed session streams for the whole run. Starting on stream 0, the probe clicks
// stream 1, 0, 2, 0, 1, 0 (dwelling SWITCH_DWELL_MS on each) and records, per switch:
//   - ms from the click to the target's transcript being in the DOM (its history marker visible in
//     the one transcript that is on screen);
//   - GET /api/sessions/<target>/messages and total REST calls the stub saw during the switch+dwell;
//   - on every return to stream 0: whether the transcript node marked before the first switch is
//     still the one on screen (false = it was unmounted and rebuilt), and how many of the deltas
//     stream 0 was sent are missing from what is shown (allowing the last 20 for in-flight lag).
async function runSwitchMode() {
  const visible = `[...document.querySelectorAll('main.messages')].find((el) => el.offsetParent !== null && el.getClientRects().length > 0)`
  stopFlood = flood()
  floodStartedAt = Date.now()
  await sleep(2000)
  // With a slow stub the first transcript can still be loading: mark only the settled one, and
  // only once every streamed row is in the sidebar.
  ok(Boolean(await until(`(() => { const el = ${visible}; return el && (el.textContent ?? '').includes('histmark0') ? true : null })()`, 20000)), '[switch] stream 0\'s history is painted')
  ok(Boolean(await until(`(() => {
    for (const h of document.querySelectorAll('button.session-group-head[aria-expanded="false"]')) h.click()
    const rows = [...document.querySelectorAll('button.session-row')].filter((b) => b.offsetParent !== null).map((b) => b.textContent ?? '')
    return ${JSON.stringify(STREAM_IDS.map((_, i) => `stream ${i}`))}.every((t) => rows.some((r) => r.includes(t))) ? true : null
  })()`, 20000)), '[switch] every streamed session has a sidebar row')
  ok(Boolean(await evaluate(`(() => { const el = ${visible}; if (!el) return null; el.dataset.probeMark = 's0'; return true })()`)), '[switch] marked stream 0\'s transcript node')
  // Scroll stream 0 UP, as a reader would, and remember which message sits at the top of the view and
  // where. Coming back must show the same message at the same place (scrollTop alone is not the test:
  // rows added below or a sliding render window legitimately move it while the view stays put).
  const anchorExpr = `(() => {
    const el = ${visible}
    if (!el) return null
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 40)?.closest('[data-row-id]')
    return hit ? { row: hit.getAttribute('data-row-id'), offset: Math.round(hit.getBoundingClientRect().top - r.top), scrollTop: Math.round(el.scrollTop) } : null
  })()`
  // A streamed frame can stick the view back to the bottom between the scroll and its scroll event
  // (the app has not yet heard that the reader left the bottom), so scroll until it holds.
  let anchor = null
  for (let tries = 0; tries < 8; tries++) {
    await evaluate(`(() => { const el = ${visible}; el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * 0.4); return true })()`)
    await sleep(400)
    const fromBottom = await evaluate(`(() => { const el = ${visible}; return el ? el.scrollHeight - el.scrollTop - el.clientHeight : 0 })()`)
    if (fromBottom > 2000) { anchor = await evaluate(anchorExpr); break }
  }
  ok(Boolean(anchor && anchor.row && anchor.scrollTop > 0), '[switch] scrolled stream 0 up (well away from the bottom) and noted the message at the top', JSON.stringify(anchor))
  const visited = new Set([0])
  const leftFromBottom = new Map() // stream index -> distance from the bottom when the probe left it
  let current = 0
  // Control: the same dwell WITHOUT a switch, so per-switch REST counts can be read against what the
  // app fetches anyway while sessions stream (the sidebar refresh, artifact chips, polls).
  await cdp('Performance.enable')
  const metricsNow = async () => Object.fromEntries(((await cdp('Performance.getMetrics')).result?.metrics ?? []).map((m) => [m.name, m.value]))
  const idleBefore = new Map(REQS)
  const idleM0 = await metricsNow()
  await sleep(SWITCH_DWELL_MS)
  const idleTaskMs = Math.round(((await metricsNow()).TaskDuration - idleM0.TaskDuration) * 1000)
  let restIdle = 0
  for (const [k, v] of REQS) restIdle += v - (idleBefore.get(k) ?? 0)
  const m0 = await metricsNow()
  const order = [1, 0, 2, 0, 1, 0].filter((n) => n < STREAM_SESSIONS)
  const switches = []
  for (const n of order) {
    const before = new Map(REQS)
    const sid = STREAM_IDS[n]
    const seqAtClick = deltaSeq.get(sid) ?? 0
    leftFromBottom.set(current, await evaluate(`(() => { const el = ${visible}; return el ? Math.round(el.scrollHeight - el.scrollTop - el.clientHeight) : null })()`))
    const sm0 = await metricsNow()
    const clickAt = Date.now()
    const ms = await evaluate(`new Promise((resolve) => {
      for (const h of document.querySelectorAll('button.session-group-head[aria-expanded="false"]')) h.click()
      const row = [...document.querySelectorAll('button.session-row')].find((b) => b.offsetParent !== null && (b.textContent ?? '').includes(${JSON.stringify(`stream ${n}`)}))
      if (!row) return resolve(-1)
      const t0 = performance.now()
      row.click()
      const done = () => { const el = ${visible}; return !!el && (el.textContent ?? '').includes(${JSON.stringify(`histmark${n}`)}) && document.body.offsetHeight >= 0 }
      const tick = () => { if (done()) return resolve(+(performance.now() - t0).toFixed(1)); if (performance.now() - t0 > 10000) return resolve(-2); setTimeout(tick, 2) }
      tick()
    })`)
    // On a first visit, park at the bottom the way a reader following the reply would (the mount's own
    // stick can lose the bottom while a long history settles; that is not what this measures).
    if (!visited.has(n)) await evaluate(`(() => { const el = ${visible}; if (el) el.scrollTop = el.scrollHeight; return true })()`)
    await sleep(SWITCH_DWELL_MS)
    const taskMs = Math.round(((await metricsNow()).TaskDuration - sm0.TaskDuration) * 1000)
    const diff = (key) => (REQS.get(key) ?? 0) - (before.get(key) ?? 0)
    let rest = 0
    const reqs = {}
    for (const [k, v] of REQS) {
      const d = v - (before.get(k) ?? 0)
      rest += d
      if (d > 0) reqs[k] = d
    }
    // Settled: the last answer to a read about THIS session that the switch caused (its model,
    // profile, workspace, toolsets, history...): until then the pane is still filling in.
    const enc = encodeURIComponent(sid)
    const own = RESP.filter((r) => r.at >= clickAt && r.path.includes(enc))
    const settleMs = own.length ? Math.max(...own.map((r) => r.at)) - clickAt : 0
    const rec = { to: n, ms, settleMs, messagesGets: diff(`GET /api/sessions/${encodeURIComponent(sid)}/messages`), restCalls: rest, taskMs, reqs }
    // Text that arrived AFTER the click must be on screen whatever happened before it (allowing 5
    // frames at the start and the last 20 for in-flight lag). A miss here is a transcript that
    // dropped live text while it was on screen.
    {
      const sentNow = deltaSeq.get(sid) ?? 0
      const nums = await evaluate(`(() => { const el = ${visible}; return el ? [...new Set([...(el.textContent ?? '').matchAll(/q${n}n(\\d+)/g)].map((m) => Number(m[1])))] : [] })()`)
      const have = new Set(Array.isArray(nums) ? nums : [])
      let miss = 0
      for (let i = seqAtClick + 5; i < sentNow - 20; i++) if (!have.has(i)) miss++
      rec.missingSinceClick = miss
    }
    rec.fromBottom = await evaluate(`(() => { const el = ${visible}; return el ? Math.round(el.scrollHeight - el.scrollTop - el.clientHeight) : null })()`)
    if (n !== 0 && visited.has(n) && (leftFromBottom.get(n) ?? 1e9) < 40) {
      // A return to a kept session that was following its reply when left: still following it.
      rec.atBottom = rec.fromBottom !== null && rec.fromBottom < 40
    }
    visited.add(n)
    current = n
    if (n === 0) {
      const now = await evaluate(`(() => {
        const el = ${visible}
        if (!el) return null
        const row = el.querySelector('[data-row-id="${anchor?.row ?? ''}"]')
        return { offset: row ? Math.round(row.getBoundingClientRect().top - el.getBoundingClientRect().top) : null, scrollTop: Math.round(el.scrollTop) }
      })()`)
      rec.scrollKept = !!anchor && now?.offset !== null && now?.offset !== undefined && Math.abs(now.offset - anchor.offset) <= 40
      rec.scrollTop = now?.scrollTop ?? null
      const sentNow = deltaSeq.get(sid) ?? 0
      const seen = await evaluate(`(() => {
        const el = ${visible}
        if (!el) return null
        const nums = new Set([...(el.textContent ?? '').matchAll(/q0n(\\d+)/g)].map((m) => Number(m[1])))
        return { survived: el.dataset.probeMark === 's0', nums: [...nums] }
      })()`)
      const have = new Set(seen?.nums ?? [])
      let missing = 0
      for (let i = 0; i < Math.max(0, sentNow - 20); i++) if (!have.has(i)) missing++
      Object.assign(rec, { survived: seen?.survived ?? null, deltasSent: sentNow, deltasMissing: missing })
    }
    switches.push(rec)
    console.log(`  [switch] -> stream ${n}: ${JSON.stringify(rec)}`)
  }
  const m1 = await metricsNow()
  if (stopFlood) stopFlood()
  stopFlood = null
  const times = switches.map((s) => s.ms).filter((v) => v >= 0).sort((a, z) => a - z)
  const backs = switches.filter((s) => s.to === 0)
  const summary = {
    label: process.env.PERF_LABEL ?? 'switch',
    mode: 'switch',
    config: { deltaHz: DELTA_HZ, streamSessions: STREAM_SESSIONS, dwellMs: SWITCH_DWELL_MS, historyRows: HISTORY_ROWS, stubLatencyMs: LATENCY_MS },
    switchMs: { median: times[Math.floor(times.length / 2)] ?? null, max: times[times.length - 1] ?? null, all: switches.map((s) => s.ms) },
    messagesGetsPerSwitch: +(switches.reduce((a, s) => a + s.messagesGets, 0) / switches.length).toFixed(2),
    restCallsPerSwitch: +(switches.reduce((a, s) => a + s.restCalls, 0) / switches.length).toFixed(2),
    restCallsIdleDwell: restIdle,
    // Main-thread time over the switch + dwell, and over the same dwell with no switch: the
    // difference is what the switch itself cost.
    settleMsFirstVisits: switches.filter((s) => s.to !== 0).slice(0, 2).map((s) => s.settleMs),
    settleMsReturns: switches.filter((s) => s.to === 0).map((s) => s.settleMs),
    taskMsPerSwitch: Math.round(switches.reduce((a, s) => a + s.taskMs, 0) / switches.length),
    taskMsFirstVisits: switches.filter((s) => s.to !== 0).slice(0, 2).map((s) => s.taskMs),
    taskMsReturns: switches.filter((s) => s.to === 0).map((s) => s.taskMs),
    taskMsIdleDwell: idleTaskMs,
    // Stream 0 was scrolled up before the first switch: each return must show it where it was left.
    returnsScrollKept: backs.filter((s) => s.scrollKept === true).length,
    // Other kept sessions were following their reply: each return must still be at the bottom.
    keptReturnsAtBottom: `${switches.filter((s) => s.atBottom === true).length}/${switches.filter((s) => s.atBottom !== undefined).length}`,
    remounts: backs.filter((s) => s.survived === false).length,
    returns: backs.length,
    deltasMissingOnReturn: backs.map((s) => s.deltasMissing),
    missingSinceClick: switches.map((s) => s.missingSinceClick),
    metrics: { TaskDuration_s: +((m1.TaskDuration ?? 0) - (m0.TaskDuration ?? 0)).toFixed(3), ScriptDuration_s: +((m1.ScriptDuration ?? 0) - (m0.ScriptDuration ?? 0)).toFixed(3), LayoutCount: Math.round((m1.LayoutCount ?? 0) - (m0.LayoutCount ?? 0)) },
    switches,
    pageErrors: PAGE_ERRORS.length
  }
  console.log('\n' + JSON.stringify(summary, null, 2))
  writeFileSync(OUT, JSON.stringify(summary, null, 2))
  console.log(`\nwrote ${OUT}`)
  ok(times.length === switches.length, 'every switch painted its transcript within 10 s', JSON.stringify(summary.switchMs.all))
  ok(PAGE_ERRORS.length === 0, 'no uncaught renderer exceptions during the run', PAGE_ERRORS.slice(0, 3).join(' | '))
  ok(summary.remounts === 0, 'returning to a conversation finds the same transcript, not a rebuilt one', `${summary.remounts}/${summary.returns} rebuilt`)
  ok(summary.deltasMissingOnReturn.every((m) => m === 0), 'text streamed while a conversation was off screen is all there when you come back', JSON.stringify(summary.deltasMissingOnReturn))
  ok(summary.returnsScrollKept === summary.returns, 'a conversation you scrolled up in is where you left it when you come back', `${summary.returnsScrollKept}/${summary.returns}`)
  ok(switches.filter((s) => s.atBottom !== undefined).every((s) => s.atBottom === true), 'a kept conversation that was following its reply is still at the bottom', summary.keptReturnsAtBottom)
  ok(summary.missingSinceClick.every((m) => m === 0), 'no live text is dropped from the conversation on screen', JSON.stringify(summary.missingSinceClick))
  console.log(failures === 0 ? `\n[probe] perf-flood (switch): all checks passed` : `\n[probe] perf-flood (switch): ${failures} check(s) FAILED`)
  await reapAndExit(failures === 0 ? 0 : 1)
}
