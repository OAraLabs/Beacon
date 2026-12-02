// Real-app probe for the beacon-desktop PR 181 review follow-up: silencing approval notifications takes a second
// click. macOS only (scripts/app-driver.mjs).
//
// smoke:approval-signal proves the model (which changes silence approvals) and that Settings asks it
// before saving. This proves the painted flow and what MAIN stored at each step: clicking the
// Approvals switch, or Mute everything, shows a confirm and saves NOTHING until it is confirmed;
// "Keep" leaves everything on; turning things back ON never asks.
//
// Empty --user-data-dir plus a fake gateway (BEACON_GATEWAY_*), as the other app-driver probes do.
//
//   npm run build && npm run probe:approval-silence
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApp, sleep } from './app-driver.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { WebSocketServer } = createRequire(REPO + '/')('ws')

let failures = 0
let checks = 0
const MIN_CHECKS = 20
const check = (ok, what, detail = '') => {
  checks++
  console.log(`[probe] ${ok ? 'PASS' : 'FAIL'}  ${what}${!ok && detail ? `\n        ${detail}` : ''}`)
  if (!ok) failures++
}
process.on('exit', (code) => {
  if (checks < MIN_CHECKS) console.log(`[probe] FAIL  only ${checks} of ${MIN_CHECKS} checks ran — the probe stopped early`)
  if (failures || checks < MIN_CHECKS || code) {
    console.log(`[probe] ${failures} failure(s)`)
    process.exitCode = 1
  } else console.log(`[probe] all ${checks} checks passed`)
})

const http = createServer((_req, res) => {
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end('{}')
})
await new Promise((r) => http.listen(0, '127.0.0.1', r))
const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
await new Promise((r) => wss.on('listening', r))
wss.on('connection', (s) => s.send(JSON.stringify({ type: 'connected' })))
process.env.BEACON_GATEWAY_HOST = '127.0.0.1'
process.env.BEACON_GATEWAY_API_PORT = String(http.address().port)
process.env.BEACON_GATEWAY_WS_PORT = String(wss.address().port)

const profile = mkdtempSync(join(tmpdir(), 'beacon-approval-silence-'))
const app = await launchApp({ repo: REPO, profile })
const { page } = app

// What main stored — the value the approval notification gate actually reads.
const stored = () => page.evaluate('window.beacon.notifications.prefs()')
const confirmShown = () => page.evaluate(`!!document.querySelector('[data-confirm="silence-approvals"]')`)
// Click the switch whose label starts with `label` (the label wraps the checkbox and its text).
const clickSwitch = (label) =>
  page.evaluate(`(() => { const l = [...document.querySelectorAll('label')].find(x => (x.textContent || '').trim().startsWith(${JSON.stringify(label)}) && x.querySelector('input[type="checkbox"]')); if (!l) return false; l.querySelector('input').click(); return true })()`)
const checked = (label) =>
  page.evaluate(`(() => { const l = [...document.querySelectorAll('label')].find(x => (x.textContent || '').trim().startsWith(${JSON.stringify(label)}) && x.querySelector('input[type="checkbox"]')); return l ? l.querySelector('input').checked : null })()`)
const confirmAction = (action) =>
  page.evaluate(`(() => { const b = document.querySelector('[data-confirm="silence-approvals"] [data-confirm-action="${action}"]'); if (!b) return false; b.click(); return true })()`)

try {
  let open = false
  for (let i = 0; i < 40 && !open; i++) {
    await page.evaluate(`window.dispatchEvent(new Event('beacon:open-settings')); true`)
    await sleep(400)
    open = await page.evaluate(`!!document.querySelector('h2')?.textContent?.includes('Connection Settings')`)
  }
  check(open, 'Connection Settings is open')
  let ready = false
  for (let i = 0; i < 20 && !ready; i++) { ready = (await checked('Approvals')) !== null; if (!ready) await sleep(300) }
  check(ready, 'the Notifications section rendered its Approvals switch')
  check((await stored()).approval === true && (await checked('Approvals')) === true, 'starts with approval notifications ON (stored and shown)')

  // ── turning Approvals off asks first, and saves nothing until confirmed ──
  check(await clickSwitch('Approvals'), 'clicked the Approvals switch')
  await sleep(500)
  check(await confirmShown(), 'a confirm appeared instead of the switch flipping')
  check((await stored()).approval === true, `nothing was saved yet — main still has approvals on (got ${JSON.stringify(await stored())})`)
  check((await checked('Approvals')) === true, 'and the switch still shows on')
  const text = await page.evaluate(`document.querySelector('[data-confirm="silence-approvals"]')?.textContent ?? ''`)
  check(/tray icon/i.test(text), `the confirm says the tray icon will still show a waiting approval (${JSON.stringify(text.slice(0, 90))})`)

  check(await page.evaluate(`document.activeElement?.getAttribute('data-confirm-action') === 'cancel'`), 'the confirm takes focus, on its safe answer (Keep approvals on)')
  await page.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`)
  await sleep(400)
  const afterEsc = await page.evaluate(`({ confirm: !!document.querySelector('[data-confirm="silence-approvals"]'), settings: !!document.querySelector('h2')?.textContent?.includes('Connection Settings'), focus: document.activeElement?.closest('label')?.textContent?.trim().slice(0, 9) ?? null })`)
  check(!afterEsc.confirm && afterEsc.settings && (await stored()).approval === true, 'Esc closes only the confirm: Settings stays open and nothing is saved', JSON.stringify(afterEsc))
  check(afterEsc.focus === 'Approvals', 'and focus goes back to the Approvals switch', JSON.stringify(afterEsc))
  await clickSwitch('Approvals')
  await sleep(500)
  check(await confirmAction('cancel'), 'clicked Keep')
  await sleep(500)
  check(!(await confirmShown()) && (await stored()).approval === true, 'Keep closes the confirm and leaves approvals on')

  await clickSwitch('Approvals')
  await sleep(500)
  check(await confirmAction('apply'), 'clicked the switch again, then confirmed')
  await sleep(700)
  check((await stored()).approval === false && (await checked('Approvals')) === false, 'only now is it saved off, and shown off')

  await clickSwitch('Approvals')
  await sleep(700)
  check(!(await confirmShown()) && (await stored()).approval === true, 'turning Approvals back ON never asks')

  // ── Mute everything, while approvals are on, asks too ──
  await clickSwitch('Mute everything')
  await sleep(500)
  check((await confirmShown()) && (await stored()).muted === false, 'Mute everything shows the confirm and saves nothing yet')
  await confirmAction('apply')
  await sleep(700)
  check((await stored()).muted === true, 'confirming mutes')
  check(await page.evaluate(`(() => { const l = [...document.querySelectorAll('label')].find(x => (x.textContent || '').trim().startsWith('Approvals') && x.querySelector('input[type="checkbox"]')); return !!l && l.querySelector('input').disabled })()`), 'while muted, the Approvals switch is disabled, not just dimmed (the keyboard cannot turn it off unconfirmed)')
  await clickSwitch('Mute everything')
  await sleep(700)
  check(!(await confirmShown()) && (await stored()).muted === false, 'unmuting never asks')
} catch (e) {
  check(false, 'the probe ran to completion', String(e?.stack ?? e))
} finally {
  await app.quit()
  http.close()
  wss.close()
  rmSync(profile, { recursive: true, force: true })
}
