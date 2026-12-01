#!/usr/bin/env node
// toolsets-app-probe — the chat header's Tools chip IN THE REAL APP, against a stand-in Prometheus on loopback that
// answers GET /api/sessions/{id}/toolsets with the answers recorded from Prometheus PR 988
// (scripts/fixtures/session-toolsets.json), and as an older Prometheus and a daemon with no agent loop.
//
//   npm run build && npm run probe:toolsets
//
// PROBE_SHOT_DIR=<dir> writes screenshots there. Own scratch profile and stand-in daemon.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { launchApp, sleep } from './app-driver.mjs'

if (process.platform !== 'darwin') {
  console.log('[probe] SKIPPED: macOS only (app-driver)')
  process.exit(3)
}
for (const k of Object.keys(process.env)) if ((k.startsWith('BEACON_') || k.startsWith('PROMETHEUS_')) && k !== 'PROBE_SHOT_DIR') delete process.env[k]
const SHOTS = process.env.PROBE_SHOT_DIR
let failures = 0
let checks = 0
const check = (ok, label, extra) => {
  checks++
  console.log(`[probe] ${ok ? 'PASS' : 'FAIL'}  ${label}${extra !== undefined ? `  — ${String(extra).slice(0, 300)}` : ''}`)
  if (!ok) failures++
}
const json = (res, code, body) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body))
const FX = JSON.parse(readFileSync(new URL('./fixtures/session-toolsets.json', import.meta.url), 'utf8'))
const fx = (prefix) => FX.cases.find((c) => c.case.startsWith(prefix))
const SID = 'beacon:tools-probe'
const state = { mode: 'ok', reads: 0, writes: [] }

const rest = createServer((req, res) => {
  req.on('data', () => undefined)
  req.on('end', () => {
    const url = decodeURIComponent((req.url ?? '').split('?')[0])
    // Only the toolsets route is the chip's: the work-folder chip beside it proves a shared disk with a marker write.
    if (req.method !== 'GET' && /\/toolsets$/.test(url)) state.writes.push(`${req.method} ${url}`)
    if (url === `/api/sessions/${SID}/toolsets`) {
      state.reads++
      if (state.mode === 'ok') { const c = fx('operator, own session'); return json(res, c.status, c.response) }
      if (state.mode === 'held') { const c = fx("held device's session, read by the operator"); return json(res, c.status, c.response) }
      if (state.mode === 'noagent') { const c = fx('no agent loop'); return json(res, c.status, c.response) }
      return json(res, 404, { detail: 'Not Found' })
    }
    if (url === '/api/hello') return json(res, 200, { v: '0.9.28', name: 'Stand-in', agent: 'Atlas', fp: 'd'.repeat(16), pair: 'approve', tls: false })
    if (url === '/api/status') return json(res, 200, { state: 'idle', provider: 'anthropic', model: 'stub-model' })
    if (url === '/api/devices') return json(res, 200, [])
    if (url === '/api/sessions') return json(res, 200, [{ session_id: SID, title: 'Tools probe', gateway: 'beacon', message_count: 0, last_active: Math.floor(Date.now() / 1000), created_at: Math.floor(Date.now() / 1000) }])
    if (url.startsWith('/api/sessions/') && url.endsWith('/messages')) return json(res, 200, { messages: [], watermark: 0 })
    json(res, 200, [])
  })
})
const wsHttp = createServer()
new WebSocketServer({ server: wsHttp }).on('connection', (ws) => ws.send(JSON.stringify({ type: 'connected' })))
for (const s of [rest, wsHttp]) await new Promise((r) => s.listen(0, '127.0.0.1', r))
const profile = mkdtempSync(join(tmpdir(), 'beacon-toolsets-'))
execFileSync('sqlite3', [join(profile, 'beacon.db'), `CREATE TABLE gateway_profiles (name TEXT PRIMARY KEY, api_base TEXT NOT NULL, ws_url TEXT NOT NULL, is_default INTEGER DEFAULT 0, pin TEXT);
  INSERT INTO gateway_profiles VALUES ('standin', 'http://127.0.0.1:${rest.address().port}', 'ws://127.0.0.1:${wsHttp.address().port}', 1, NULL);`])

let app = null
try {
  app = await launchApp({ profile })
  const ev = app.page.evaluate
  const until = async (fn, pred, ms = 8000) => {
    let v
    for (let t = 0; t < ms; t += 120) {
      v = await fn()
      if (pred(v)) return v
      await sleep(120)
    }
    return v
  }
  const shot = async (name) => {
    if (!SHOTS) return
    mkdirSync(SHOTS, { recursive: true })
    const r = await app.page.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(r.data ?? r.result?.data, 'base64'))
    console.log(`[probe] shot: ${name}.png`)
  }
  check((await until(() => ev(`window.beacon.connection.status().then((s) => s.state)`), (v) => v === 'connected', 15000)) === 'connected', 'connected to the stand-in Prometheus')
  await ev(`(() => { const b = [...document.querySelectorAll('nav[aria-label="Views"] > button')].find((x) => x.title === 'Chats'); b?.click(); return true })()`)
  await until(() => ev(`!!document.querySelector('button.session-row')`), (v) => v === true, 8000)
  await sleep(600)
  await ev(`(() => { const b = [...document.querySelectorAll('button.session-row')].find((x) => x.title.includes(${JSON.stringify(SID)})); b?.click(); return !!b })()`)
  const CHIP = `document.querySelector('[data-testid="toolsets-chip"]')`
  const MENU = `document.querySelector('[data-testid="toolsets-menu"]')`
  const label = () => ev(`${CHIP}?.querySelector('.model-switcher-label')?.textContent ?? null`)
  const menu = () => ev(`${MENU} ? { text: ${MENU}.innerText, groups: [...${MENU}.querySelectorAll('[data-testid="toolset-group"]')].map((g) => ({ id: g.dataset.group, line: g.querySelector('[data-testid="toolset-line"]')?.textContent })), statement: ${MENU}.querySelector('[data-testid="toolsets-statement"]')?.textContent ?? null } : null`)
  const toggle = () => ev(`(() => { ${CHIP}?.querySelector('button')?.click(); return true })()`)

  const op = fx('operator, own session').response
  const on = op.groups.filter((g) => g.enabled).length
  const chipText = await until(label, (v) => v === `Tools ${on}/${op.groups.length}`, 10000)
  check(chipText === `Tools ${on}/${op.groups.length}`, "the chat header has a Tools chip counting the groups this chat's next run gets", chipText)
  await toggle()
  const m = await until(menu, (v) => (v?.groups.length ?? 0) > 0)
  check(m?.groups.length === op.groups.length && m.groups[0].id === 'files' && m.groups.some((g) => g.id === 'mcp:notes'), 'it opens on every group, first-party then MCP, in the daemon\'s order', JSON.stringify(m?.groups.map((g) => g.id)))
  check(m?.groups.find((g) => g.id === 'coding')?.line === 'code intelligence is off on this daemon (lsp.enabled)' && m.groups.find((g) => g.id === 'mcp:github')?.line === 'server failed to connect', 'a group that is off says why, in the daemon\'s words')
  check(m?.groups.find((g) => g.id === 'files')?.line === '6 tools' && /next run/.test(m.text), 'an on group says how many tools, and the menu says it applies to the next run')
  await ev(`(() => { [...${MENU}.querySelectorAll('[data-testid="toolset-group"]')].find((g) => g.dataset.group === 'mcp:notes')?.querySelector('button')?.click(); return true })()`)
  const tools = await until(() => ev(`${MENU}?.querySelector('[data-testid="toolset-tools"]')?.innerText ?? null`), (v) => v !== null, 3000)
  check(/mcp__notes__search/.test(tools ?? '') && /reads only/.test(tools ?? ''), 'a group opens to its tools, marked when they only read', tools)
  await shot('toolsets-menu')
  await toggle()

  state.mode = 'held'
  await toggle()
  const held = await until(menu, (v) => /held to profile 'research'/.test(v?.text ?? ''))
  check(/held to profile 'research'/.test(held?.text ?? ''), 'opening it asks again: a held device\'s chat shows the groups its profile leaves out, and why')
  await toggle()

  state.mode = 'old'
  await toggle()
  const old = await until(menu, (v) => v?.statement !== null && v?.statement !== undefined)
  check(/doesn't list a chat's tools yet/.test(old?.statement ?? ''), 'an older Prometheus: a plain sentence, not an empty list', old?.statement)
  await shot('toolsets-old-daemon')
  await toggle()

  state.mode = 'noagent'
  const before = state.reads
  await toggle()
  const none = await until(menu, (v) => /No agent is running/.test(v?.statement ?? ''))
  check(/No agent is running/.test(none?.statement ?? '') && state.reads === before + 1, 'no agent loop: says so (one read for the opening)', `${state.reads - before} reads`)
  await ev(`document.activeElement?.blur?.(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`)
  const escClosed = (await until(menu, (v) => v === null, 3000)) === null

  check(state.writes.length === 0, 'the chip only reads: no write to the toolsets route', state.writes.join(' | '))
  check(escClosed, 'Esc closes the menu')
} catch (e) {
  check(false, 'the probe ran to the end', e?.stack ?? String(e))
} finally {
  await app?.quit().catch(() => undefined)
  for (const s of [rest, wsHttp]) s.close()
  rmSync(profile, { recursive: true, force: true })
}
console.log(`[probe] ${failures === 0 ? 'PASS' : 'FAIL'}: ${checks - failures} of ${checks} checks`)
process.exit(failures === 0 ? 0 : 1)
