#!/usr/bin/env node
// devices-cards-app-probe — Config → Devices as cards, in the BUILT app, against a stand-in Prometheus on loopback.
//
//   npm run build && npm run probe:devices-cards
//
//   * a card for each device in use, a row for an old one, revoked ones folded away; each with its picture and its state in words;
//   * this Mac's model: the row that is this Beacon gets a picture read on this Mac, and the model is in no request Beacon sends, not on
//     the page, and not in the app's log;
//   * the page asks Prometheus for /api/devices and nothing new.
//
// PROBE_SHOT_DIR=<dir> writes screenshots (made-up devices and a stand-in for this Mac's own picture). macOS (app-driver).
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { launchApp, sleep } from './app-driver.mjs'
import { startChecks, waitFor } from './lib/probe-kit.mjs'

if (process.platform !== 'darwin') {
  console.log('[probe] SKIPPED: macOS only (app-driver)')
  process.exit(3)
}
for (const k of Object.keys(process.env)) if (k.startsWith('BEACON_') || k.startsWith('PROMETHEUS_')) delete process.env[k]
const SHOTS = process.env.PROBE_SHOT_DIR
const check = startChecks('devices-cards', 22)

const now = Date.now() / 1000
const DAY = 86_400
const DEVICES = [
  { id: 'd-self', name: 'Desk Mac', platform: 'macos', created_at: now - 80 * DAY, last_seen_at: now - 20, revoked_at: null, is_self: true, owner: true, computer: false },
  { id: 'd-phone', name: "Alex's iPhone", platform: 'ios', created_at: now - 60 * DAY, last_seen_at: now - 3 * 3600, revoked_at: null, is_self: false, owner: false, computer: true },
  { id: 'd-mac', name: 'A laptop with quite a long name that has to be cut short', platform: 'macos', created_at: now - 50 * DAY, last_seen_at: now - 4 * DAY, revoked_at: null, is_self: false },
  { id: 'd-new', name: 'gpu_box', platform: 'other', created_at: now - 600, last_seen_at: null, revoked_at: null, is_self: false },
  { id: 'd-old', name: 'Old phone', platform: 'ios', created_at: now - 200 * DAY, last_seen_at: now - 90 * DAY, revoked_at: null, is_self: false },
  { id: 'd-gone', name: 'Lost phone', platform: 'ios', created_at: now - 220 * DAY, last_seen_at: now - 210 * DAY, revoked_at: now - 200 * DAY, is_self: false, owner: true, computer: true }
]
const json = (res, code, body) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body))
const seen = []
const rest = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    const url = (req.url ?? '').split('?')[0]
    seen.push({ line: `${req.method} ${req.url}`, all: `${req.method} ${req.url} ${JSON.stringify(req.headers)} ${body}` })
    if (url === '/api/hello') return json(res, 200, { v: '0.10.8', name: 'Stand-in', agent: 'Atlas', fp: 'd'.repeat(16), pair: 'approve', tls: false })
    if (url === '/api/status') return json(res, 200, { state: 'idle', provider: 'anthropic', model: 'stub-model' })
    if (url === '/api/devices') return json(res, 200, DEVICES)
    json(res, 200, [])
  })
})
const wsHttp = createServer()
new WebSocketServer({ server: wsHttp }).on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'connected' }))
  ws.on('message', (m) => seen.push({ line: 'ws', all: String(m) }))
})
for (const s of [rest, wsHttp]) await new Promise((r) => s.listen(0, '127.0.0.1', r))
const profile = mkdtempSync(join(tmpdir(), 'beacon-devices-cards-'))
execFileSync('sqlite3', [join(profile, 'beacon.db'), `CREATE TABLE gateway_profiles (name TEXT PRIMARY KEY, api_base TEXT NOT NULL, ws_url TEXT NOT NULL, is_default INTEGER DEFAULT 0, pin TEXT);
  INSERT INTO gateway_profiles VALUES ('standin', 'http://127.0.0.1:${rest.address().port}', 'ws://127.0.0.1:${wsHttp.address().port}', 1, NULL);`])

let app = null
try {
  app = await launchApp({ profile })
  const ev = app.page.evaluate
  await app.mainEval(`(() => { __electron.BrowserWindow.getAllWindows()[0].setContentSize(1280, 820); return true })()`)
  check((await waitFor(() => ev(`window.beacon.connection.status().then((s) => s.state)`), (v) => v === 'connected', 15000)) === 'connected', 'connected to the stand-in Prometheus')
  const openDevices = async () => {
    await ev(`document.querySelector('nav[aria-label="Views"] button[title="Config"]')?.click(); true`)
    await waitFor(() => ev(`!!document.querySelector('[data-testid="config-tab-groups"]')`), Boolean, 8000)
    await ev(`[...document.querySelectorAll('button, [role="tab"]')].find((b) => b.innerText.trim() === 'Devices')?.click(); true`)
    return waitFor(() => ev(`document.querySelectorAll('[data-testid="device-card"]').length`), (n) => n > 0, 8000)
  }
  // What this Mac really answers is checked without being printed; then a Mac Studio stands in for it, so the checks below (and the
  // screenshots) are the same on every computer and cannot pass by luck on a MacBook.
  const model = execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model']).toString().trim()
  const real = await ev('window.beacon.thisComputerPicture()')
  check(model.length > 0 && real !== model && (real === null || ['mac-mini', 'mac-studio', 'mac-pro', 'macbook', 'imac'].includes(real)), "main answers with a Mac's drawing (or none), never the model")
  await app.mainEval(`(() => { const { ipcMain } = __electron; ipcMain.removeHandler('this-computer:picture'); ipcMain.handle('this-computer:picture', () => 'mac-studio'); return true })()`)
  const before = seen.length
  check((await openDevices()) === 4, 'four cards: this Beacon, a phone in use, a laptop, one just enrolled')
  await sleep(600)
  const read = (id) => ev(`(() => { const e = document.querySelector('[data-device="${id}"]'); return e ? { at: e.dataset.testid, kind: e.querySelector('svg')?.dataset.machinePicture, state: e.querySelector('.device-seen')?.dataset.state, text: e.innerText.replace(/\\s+/g, ' ') } : null })()`)

  const self = await read('d-self')
  check(self?.kind === 'mac-studio' && /Mac Studio/.test(self.text), 'this Beacon\'s card has the picture read on this Mac', self?.text)
  check(/this device/.test(self?.text) && /owner/.test(self?.text) && !/computer use/.test(self?.text) && self?.state === 'connected', 'and says: this device, owner, seen just now')
  const phone = await read('d-phone')
  check(phone?.kind === 'iphone' && /iPhone or iPad/.test(phone.text) && /seen 3h ago/.test(phone.text) && /computer use/.test(phone.text) && !/owner|this device/.test(phone.text), 'a phone: its picture, when it was seen, the mark it has and none it does not', phone?.text)
  const mac = await read('d-mac')
  check(mac?.kind === 'macbook' && /\bMac\b/.test(mac.text) && !/MacBook/.test(mac.text), 'another Mac: the words say "Mac", not a model', mac?.text)
  const fresh = await read('d-new')
  check(fresh?.kind === 'box' && /never connected/.test(fresh.text) && /Other device/.test(fresh.text), 'an unknown machine: the plain box, "never connected"', fresh?.text)
  const old = await read('d-old')
  check(old?.at === 'device-row' && /seen 90d ago/.test(old.text) && /Revoke/.test(old.text), 'one not seen for 90 days: a row, still revocable', old?.text)
  check((await read('d-gone')) === null, 'a revoked one is folded away')
  await ev(`[...document.querySelectorAll('button')].find((b) => /1 revoked/.test(b.innerText))?.click(); true`)
  const gone = await waitFor(() => read('d-gone'), Boolean, 2000)
  check(/revoked/.test(gone?.text ?? '') && !/Revoke\b|owner|computer use/.test(gone?.text ?? ''), 'and opens to a row with no Revoke button, and no mark of what it used to be allowed', gone?.text)
  check((await ev(`(() => { const n = [...document.querySelectorAll('.device-card-name, .device-row-name')]; return n.length === ${DEVICES.length} && n.every((e) => e.hasAttribute('data-untrusted')) })()`)) === true, 'every name is marked, so a click on one is not written to the view trail by name')
  check((await ev(`[...document.querySelectorAll('.device-card')].every((c) => c.scrollWidth <= c.clientWidth)`)) === true, 'a long name is cut inside its card')
  check((await ev(`[...document.querySelectorAll('[data-testid="device-revoke"]')].map((b) => b.getAttribute('aria-labelledby').split(' ').map((id) => document.getElementById(id)?.innerText).join(' ')).join('|')`)) === DEVICES.filter((d) => !d.revoked_at).sort((a, b) => b.created_at - a.created_at).map((d) => `Revoke ${d.name}`).join('|'), 'each Revoke is read out with the name of its device')

  const asked = [...new Set(seen.slice(before).map((r) => r.line).filter((l) => /devices|backends|machine|computer/i.test(l)))]
  check(asked.join() === 'GET /api/devices', 'the page asked Prometheus for its device list and nothing new', asked.join(', '))
  check(!seen.some((r) => r.all.includes(model)), `this Mac's model is in none of the ${seen.length} requests and messages Beacon sent`)
  check((await ev(`document.documentElement.outerHTML.includes(${JSON.stringify(model)})`)) === false, 'nor anywhere on the page')
  check(!app.log.join('').includes(model), "nor in the app's log")

  // Revoke goes to its own device, from a card and from a row (neither of them the first in the list).
  for (const id of ['d-phone', 'd-old']) {
    const from = seen.length
    await ev(`document.querySelector('[data-device="${id}"] [data-testid="device-revoke"]').click(); true`)
    const del = await waitFor(async () => seen.slice(from).find((r) => r.line.startsWith('DELETE'))?.line, Boolean, 4000)
    check(del === `DELETE /api/devices/${id}`, `Revoke on ${id === 'd-old' ? 'a row' : 'a card'} revokes that device`, del)
  }

  // The smallest window: every name can still be read, and nothing hangs over the edge.
  for (const [w, h] of [[700, 700], [480, 600]]) {
    await app.mainEval(`(() => { const win = __electron.BrowserWindow.getAllWindows()[0]; win.setMinimumSize(480, 400); win.setContentSize(${w}, ${h}); return true })()`)
    await sleep(500)
    const fit = await ev(`(() => { const box = document.querySelector('.device-cards').parentElement.getBoundingClientRect(); const all = [...document.querySelectorAll('.device-card, .device-row, [data-testid="device-revoke"]')]; return { name: Math.min(...[...document.querySelectorAll('.device-row-name')].map((e) => e.getBoundingClientRect().width)), over: Math.max(...all.map((e) => Math.round(e.getBoundingClientRect().right - box.right))), widest: all.map((e) => [Math.round(e.getBoundingClientRect().right - box.right), e.className || e.id]).sort((a, b) => b[0] - a[0])[0][1], box: Math.round(box.width) } })()`)
    check(fit.name >= 60 && fit.over <= 0, `at ${w} wide, names keep their room and nothing is cut off`, JSON.stringify(fit))
  }

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true })
    for (const [name, theme, w, h] of [['dark', 'dark', 1280, 820], ['light', 'light', 1280, 820], ['light-narrow', 'light', 700, 760]]) {
      await app.mainEval(`(() => { __electron.BrowserWindow.getAllWindows()[0].setContentSize(${w}, ${h}); return true })()`)
      await ev(`document.documentElement.dataset.theme = '${theme}'; document.querySelector('nav[aria-label="Views"] button[title="Mission"]')?.click(); true`)
      await sleep(400)
      await openDevices()
      await ev(`[...document.querySelectorAll('button')].find((b) => /1 revoked/.test(b.innerText))?.click(); true`)
      await sleep(500)
      const r = await app.page.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(SHOTS, `devices-${name}.png`), Buffer.from(r.data ?? r.result?.data, 'base64'))
      console.log(`[probe] shot: devices-${name}.png`)
    }
  }
} catch (e) {
  check(false, 'the probe ran to the end', e?.stack ?? String(e))
} finally {
  if (app) await app.quit().catch(() => undefined)
  rest.close()
  wsHttp.close()
  rmSync(profile, { recursive: true, force: true })
}
