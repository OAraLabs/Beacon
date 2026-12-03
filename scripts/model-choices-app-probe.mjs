#!/usr/bin/env node
// model-choices-app-probe — "Other model…" in the chat's model picker IN THE REAL APP, against a stand-in Prometheus on
// loopback that serves the agreed POST /api/models/{preset}/choices (@shared/model-choices): a name typed under a
// provider is added through Prometheus, the catalog comes back with it, and the chat switches to it. Refusals in words.
//
//   npm run build && node scripts/model-choices-app-probe.mjs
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
const SID = 'beacon:model-probe'
const state = { added: [], posts: [], sessionKey: 'local', refuse: null }
const catalog = () => ({
  default_key: 'local',
  models: [
    { key: 'local', label: 'Local', provider: 'llama_cpp', model: 'stub-model', backend: 'local', available: true, is_default: true },
    { key: 'anthropic', label: 'Claude · claude-opus', provider: 'anthropic', model: 'claude-opus', available: true },
    { key: 'anthropic:claude-sonnet', label: 'Claude · claude-sonnet', provider: 'anthropic', model: 'claude-sonnet', available: true },
    { key: 'xai', label: 'xAI · grok-4.7', provider: 'xai', model: 'grok-4.7', available: true },
    { key: 'xai:grok-4.5', label: 'xAI · grok-4.5', provider: 'xai', model: 'grok-4.5', available: true },
    ...state.added.map((m) => ({ key: `xai:${m}`, label: `xAI · ${m}`, provider: 'xai', model: m, available: true }))
  ]
})
const rest = createServer((req, res) => {
  let raw = ''
  req.on('data', (d) => (raw += d))
  req.on('end', () => {
    const url = decodeURIComponent((req.url ?? '').split('?')[0])
    const body = raw ? JSON.parse(raw) : null
    if (req.method === 'POST' && url === '/api/models/xai/choices') {
      state.posts.push(body)
      if (state.refuse) return json(res, state.refuse.status, { error: state.refuse.code, message: 'stand-in refusal' })
      if (!state.added.includes(body.model)) state.added.push(body.model)
      return json(res, 200, { key: `xai:${body.model}`, models: catalog().models })
    }
    if (url === '/api/models') return json(res, 200, catalog())
    if (url === `/api/sessions/${SID}/model`) {
      if (req.method === 'POST') state.sessionKey = body.key
      if (req.method === 'DELETE') state.sessionKey = 'local'
      return json(res, 200, catalog().models.find((m) => m.key === state.sessionKey) ?? { key: state.sessionKey })
    }
    if (url === '/api/hello') return json(res, 200, { v: '0.9.28', name: 'Stand-in', agent: 'Atlas', fp: 'd'.repeat(16), pair: 'approve', tls: false })
    if (url === '/api/status') return json(res, 200, { state: 'idle', provider: 'anthropic', model: 'stub-model' })
    if (url === '/api/devices') return json(res, 200, [])
    if (url === '/api/sessions') return json(res, 200, [{ session_id: SID, title: 'Model probe', gateway: 'beacon', message_count: 0, last_active: Math.floor(Date.now() / 1000), created_at: Math.floor(Date.now() / 1000) }])
    if (url.startsWith('/api/sessions/') && url.endsWith('/messages')) return json(res, 200, { messages: [], watermark: 0 })
    json(res, 200, [])
  })
})
const wsHttp = createServer()
new WebSocketServer({ server: wsHttp }).on('connection', (ws) => ws.send(JSON.stringify({ type: 'connected' })))
for (const s of [rest, wsHttp]) await new Promise((r) => s.listen(0, '127.0.0.1', r))
const profile = mkdtempSync(join(tmpdir(), 'beacon-model-choices-'))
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
  const SW = `document.querySelector('.model-switcher-composer')`
  const openMenu = async () => {
    await until(() => ev(`!!${SW}?.querySelector('.model-switcher-btn')`), (v) => v === true, 8000)
    await ev(`(() => { if (!${SW}.querySelector('.model-switcher-menu')) ${SW}.querySelector('.model-switcher-btn').click(); return true })()`)
    return until(() => ev(`!!${SW}.querySelector('.model-switcher-menu')`), (v) => v === true, 3000)
  }
  check(await openMenu(), 'the composer has a model picker with a menu')
  const others = await ev(`[...${SW}.querySelectorAll('[data-testid="model-other"]')].map((b) => b.dataset.preset)`)
  check(JSON.stringify(others) === '["anthropic","xai"]', 'each cloud provider ends with "Other model…", and the local box does not', JSON.stringify(others))
  await ev(`(() => { ${SW}.querySelector('[data-testid="model-other"][data-preset="xai"]').click(); return true })()`)
  const input = `${SW}.querySelector('[data-testid="model-other-input"]')`
  check(await until(() => ev(`document.activeElement === ${input}`), (v) => v === true, 3000), 'it opens a name field, focused')
  const type = async (text) => {
    await ev(`(() => { const i = ${input}; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
    await sleep(80)
  }
  const enter = () => ev(`(() => { ${input}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true })()`)
  const errText = () => ev(`${SW}?.querySelector('[data-testid="model-other-error"]')?.textContent ?? null`)

  await type('grok 4; rm')
  await enter()
  check(/letters, numbers/.test((await until(errText, (v) => v !== null, 2000)) ?? '') && state.posts.length === 0, 'a name Prometheus would refuse is said, and nothing is sent')

  state.refuse = { status: 409, code: 'no_config_file' }
  await type('grok-4.8')
  await enter()
  check(/settings file/.test((await until(errText, (v) => /settings/.test(v ?? ''), 4000)) ?? '') && state.added.length === 0, 'a refusal is said in words, and nothing changes', await errText())
  await shot('model-other-refused')

  state.refuse = null
  await enter()
  const switched = await until(() => Promise.resolve(state.sessionKey), (k) => k === 'xai:grok-4.8', 5000)
  check(JSON.stringify(state.posts.at(-1)) === '{"model":"grok-4.8"}', 'it asks Prometheus to add the name to xAI, with only the name', JSON.stringify(state.posts.at(-1)))
  check(switched === 'xai:grok-4.8', 'then switches this chat to the key Prometheus answered', switched)
  const label = await until(() => ev(`${SW}?.querySelector('.model-switcher-label')?.textContent ?? ''`), (v) => /grok-4\.8/.test(v), 4000)
  check(/grok-4\.8/.test(label), 'the picker now shows the new model', label)
  check(await until(() => ev(`!${SW}.querySelector('.model-switcher-menu')`), (v) => v === true, 2000), 'and the menu closes')
  await openMenu()
  const rows = await ev(`[...${SW}.querySelectorAll('.model-switcher-opt .opt-label')].map((x) => x.textContent)`)
  check(rows.includes('xAI · grok-4.8'), 'the new model is in the list, from the catalog Prometheus sent back', JSON.stringify(rows))
  await shot('model-other-added')
} catch (e) {
  check(false, 'the probe ran to the end', e?.stack ?? String(e))
} finally {
  await app?.quit().catch(() => undefined)
  for (const s of [rest, wsHttp]) s.close()
  rmSync(profile, { recursive: true, force: true })
}
console.log(`[probe] ${failures === 0 ? 'PASS' : 'FAIL'}: ${checks - failures} of ${checks} checks`)
process.exit(failures === 0 ? 0 : 1)
