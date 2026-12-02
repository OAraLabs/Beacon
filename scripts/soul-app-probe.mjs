#!/usr/bin/env node
// soul-app-probe — Config › Soul IN THE REAL APP, against a stand-in Prometheus on loopback that answers
// GET /api/soul as Prometheus does (scripts/fixtures/soul.json): the document, and each statement about the file.
//
//   npm run build && npm run probe:soul
//
// PROBE_SHOT_DIR=<dir> writes screenshots there. Own scratch profile and stand-in daemon.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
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
const FX = JSON.parse(readFileSync(new URL('./fixtures/soul.json', import.meta.url), 'utf8'))
const HOSTILE = { content: '# Soul\n\n<img src=x onerror="window.__soulPwn=1">\n<script>window.__soulPwn=2</script>\n[a link](https://evil.example/)\n', bytes: 120, modified_at: 1793667600 }
const BIG = { content: 'line of persona\n'.repeat(8000), bytes: 128000, modified_at: 1793667600 }

const state = { mode: 'document', gets: 0, other: [], puts: [], failReads: 0, notUtf8: false }
// A Prometheus that can save the persona (PR 986): every read carries `rev`, the sha256 of the file's bytes.
const sha = (t) => createHash('sha256').update(Buffer.from(t, 'utf8')).digest('hex')
const soulFile = { content: null }
const writableRead = (res) =>
  soulFile.content === null
    ? json(res, 404, { error: 'not_found', rev: '' })
    : json(res, 200, { content: soulFile.content, bytes: Buffer.byteLength(soulFile.content), modified_at: 1793667600, rev: sha(soulFile.content) })
const writablePut = (res, body) => {
  let b = null
  try { b = JSON.parse(body) } catch { return json(res, 400, { error: 'bad_request', detail: 'invalid JSON' }) }
  state.puts.push(b)
  const keys = Object.keys(b ?? {}).sort().join()
  if (keys !== 'base_rev,content' || typeof b.content !== 'string' || typeof b.base_rev !== 'string') return json(res, 400, { error: 'bad_request', detail: 'send {content, base_rev}' })
  const cur = soulFile.content === null ? '' : sha(soulFile.content)
  if (b.base_rev !== cur) return json(res, 409, { error: 'conflict', detail: 'SOUL.md changed since it was read; read it again', rev: cur })
  const created = soulFile.content === null
  const changed = soulFile.content !== b.content
  soulFile.content = b.content
  return json(res, 200, { ok: true, changed, created, rev: sha(b.content), backup: created || !changed ? null : 'SOUL.md.bak-20270115T080000000000Z', bytes: Buffer.byteLength(b.content), takes_effect: 'next_start' })
}
const answer = (res) => {
  switch (state.mode) {
    case 'document': return json(res, 200, FX.document)
    case 'hostile': return json(res, 200, HOSTILE)
    case 'big': return json(res, 200, BIG)
    case 'empty': return json(res, 200, { content: '\n  \n', bytes: 4, modified_at: 1793667600 })
    case 'fault': return json(res, 500, { error: 'boom' })
    default: {
      const r = FX.refusals[state.mode]
      return json(res, r.status, r.body)
    }
  }
}
const rest = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => { body += c })
  req.on('end', () => {
    const url = decodeURIComponent((req.url ?? '').split('?')[0])
    if (url === '/api/soul' && state.mode === 'writable') {
      if (req.method === 'PUT') return writablePut(res, body)
      state.gets++
      if (state.notUtf8) {
        // "Café\n" saved as Latin-1: the daemon decodes 0xE9 as U+FFFD; rev is the hash of the real bytes.
        const raw = Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x0a])
        return json(res, 200, { content: 'Caf\uFFFD\n', bytes: raw.length, modified_at: 1793667600, rev: createHash('sha256').update(raw).digest('hex') })
      }
      if (state.failReads > 0) {
        state.failReads--
        return json(res, 503, { error: 'unreadable', detail: 'stand-in fault' })
      }
      return writableRead(res)
    }
    if (url === '/api/soul') {
      state.gets++
      if (req.method !== 'GET') state.other.push(`${req.method} ${url}`)
      return answer(res)
    }
    if (req.method !== 'GET' && !/identity\/challenge/.test(url)) state.other.push(`${req.method} ${url}`)
    if (url === '/api/hello') return json(res, 200, { v: '0.9.22', name: 'Stand-in', agent: 'Atlas', fp: 'e'.repeat(16), pair: 'approve', tls: false })
    if (url === '/api/status') return json(res, 200, { state: 'idle', provider: 'anthropic', model: 'stub-model' })
    if (url === '/api/devices') return json(res, 200, [])
    if (url === '/api/memory/current') return json(res, 200, { memory: { entries: [], char_count: 0, char_limit: 2200, entry_count: 0, content: '' }, user: { entries: [], char_count: 0, char_limit: 1375, entry_count: 0, content: '' } })
    if (url === '/api/sessions') return json(res, 200, [])
    json(res, 200, [])
  })
})
const wsHttp = createServer()
new WebSocketServer({ server: wsHttp }).on('connection', (ws) => {
  ws.on('message', (raw) => {
    let f = null
    try { f = JSON.parse(raw.toString()) } catch { return }
    if (f?.type === 'subscribe') ws.send(JSON.stringify({ type: 'subscribed', timestamp: Date.now() / 1000, payload: { sessions: [], capabilities: [], server_capabilities: [], channels: [] } }))
  })
  ws.send(JSON.stringify({ type: 'connected' }))
})
for (const s of [rest, wsHttp]) await new Promise((r) => s.listen(0, '127.0.0.1', r))
const profile = mkdtempSync(join(tmpdir(), 'beacon-soul-profile-'))
execFileSync('sqlite3', [join(profile, 'beacon.db'), `CREATE TABLE gateway_profiles (name TEXT PRIMARY KEY, api_base TEXT NOT NULL, ws_url TEXT NOT NULL, is_default INTEGER DEFAULT 0, pin TEXT);
  INSERT INTO gateway_profiles VALUES ('standin', 'http://127.0.0.1:${rest.address().port}', 'ws://127.0.0.1:${wsHttp.address().port}', 1, NULL);`])

let app = null
try {
  app = await launchApp({ profile })
  const ev = app.page.evaluate
  const until = async (fn, pred, ms = 8000) => {
    let v
    for (let t = 0; t < ms; t += 150) {
      v = await fn()
      if (pred(v)) return v
      await sleep(150)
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
  await until(() => ev(`window.beacon.connection.status().then((s) => s.role ?? 'owner')`), (v) => v === 'owner', 5000)
  await ev(`(() => { const b = [...document.querySelectorAll('nav[aria-label="Views"] > button')].find((x) => x.title === 'Config'); b?.click(); return true })()`)
  await until(() => ev(`!!document.querySelector('[data-testid="config-tab-groups"]')`), (v) => v === true, 10000)
  const tabs = await ev(`[...document.querySelectorAll('[data-testid="config-tab-groups"] button')].map((b) => b.textContent.trim())`)
  const at = tabs.indexOf('Soul')
  check(at > 0 && tabs[at - 1] === 'Memory', 'Config has a Soul tab right after Memory', tabs.join(' | '))
  const tabBtn = (name) => ev(`(() => { const b = [...document.querySelectorAll('[data-testid="config-tab-groups"] button')].find((x) => x.textContent.trim() === ${JSON.stringify(name)}); b?.click(); return !!b })()`)
  const view = () => ev(`(() => { const s = document.querySelector('[data-testid="soul"]'); const st = document.querySelector('[data-testid="soul-statement"]'); return { doc: !!s, text: document.querySelector('[data-testid="soul-text"]')?.textContent ?? null, size: document.querySelector('[data-testid="soul-size"]')?.textContent ?? null, edited: document.querySelector('[data-testid="soul-edited"]')?.textContent ?? null, empty: document.querySelector('[data-testid="soul-empty"]')?.textContent ?? null, statement: st?.innerText ?? null, retry: !!st?.querySelector('button'), editable: !!document.querySelector('[data-testid="soul"] textarea, [data-testid="soul"] input, [data-testid="soul"] [contenteditable]'), note: s?.innerText ?? '' } })()`)
  /** Open Soul fresh: another tab and back, so it asks again. */
  const open = async (mode, pred) => {
    state.mode = mode
    await tabBtn('Memory')
    await sleep(300)
    await tabBtn('Soul')
    return until(view, pred, 6000)
  }

  const doc = await open('document', (v) => v.doc)
  check(doc.doc && /^# Soul/.test(doc.text ?? '') && /Never invent a fact/.test(doc.text ?? ''), 'the persona is shown, as the daemon sent it', doc.text)
  check(doc.size === '189 bytes' && doc.edited === 'Edited 2026-11-03. This is the file Prometheus puts into every prompt.', 'with its size and the day it was last edited', JSON.stringify([doc.size, doc.edited]))
  check(/Read-only\./.test(doc.note) && !(await ev(`!!document.querySelector('[data-testid="soul-edit"]')`)), 'an older Prometheus (no rev): it says read-only and offers no Edit')
  await shot('soul-document')
  const refusals = [
    ['missing', /^This Prometheus has no persona file yet\.$/],
    ['link', /is a link, so Prometheus won't read it/],
    ['too_large', /over 256 KB, which is too large to show here/],
    ['unreadable', /couldn't read its persona file/],
    ['route_absent', /too old to show its persona/]
  ]
  for (const [mode, re] of refusals) {
    const v = await open(mode, (x) => x.statement !== null)
    check(re.test(v.statement ?? '') && !v.retry && !/\b[45]\d\d\b|HTTP|\/api\/|error/i.test(v.statement ?? ''), `${mode}: a plain sentence, no code and no retry`, v.statement)
    if (mode === 'missing') check(!(await ev(`!!document.querySelector('[data-testid="soul-create"]')`)), 'missing on an older Prometheus (no rev): no "Create persona"')
    if (mode === 'route_absent') await shot('soul-old-daemon')
  }
  const fault = await open('fault', (x) => x.statement !== null)
  check(/couldn't read the persona just now/.test(fault.statement ?? '') && fault.retry, 'a fault is "couldn\'t read just now", with Try again', fault.statement)
  state.mode = 'document'
  await ev(`document.querySelector('[data-testid="soul-statement"] button').click(); true`)
  const back = await until(view, (v) => v.doc, 6000)
  check(back.doc, 'Try again reads it again, and the persona comes up')
  const empty = await open('empty', (v) => v.doc)
  check(empty.empty === 'The persona file is empty.' && empty.text === null, 'an empty file is said to be empty')
  const hostile = await open('hostile', (v) => v.doc)
  const pwn = await ev(`({ flag: window.__soulPwn ?? null, imgs: document.querySelectorAll('[data-testid="soul"] img, [data-testid="soul"] script, [data-testid="soul"] a').length })`)
  check(pwn.flag === null && pwn.imgs === 0 && /<img src=x/.test(hostile.text ?? '') && /\[a link\]\(https:\/\/evil\.example\/\)/.test(hostile.text ?? ''), 'markup in the persona is shown as text: nothing runs, no image, no link', JSON.stringify(pwn))
  await shot('soul-hostile-text')
  const big = await open('big', (v) => v.doc)
  check(/Showing the first 100,000 of 128,000 characters\./.test(big.note) && (big.text ?? '').length === 100000 && big.size === '125.0 KB', 'a long persona is clipped, and says how much', big.size)
  check(state.other.length === 0, 'an older Prometheus (no rev) gets nothing but reads: no write, no edit', state.other.join(' | '))

  // ── A Prometheus that can save the persona ──
  const setDraft = (text) => ev(`(() => { const t = document.querySelector('[data-testid="soul-draft"]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ${JSON.stringify(text)}); t.dispatchEvent(new Event('input', { bubbles: true })); return t.value })()`)
  const click = (id) => ev(`(() => { const b = document.querySelector('[data-testid="${id}"]'); if (!b || b.disabled) return false; b.click(); return true })()`)
  const has = (id) => ev(`!!document.querySelector('[data-testid="${id}"]')`)
  const textOf = (id) => ev(`document.querySelector('[data-testid="${id}"]')?.innerText ?? null`)

  soulFile.content = null
  const none = await open('writable', (v) => v.statement !== null)
  check(/no persona file yet/.test(none.statement ?? '') && (await has('soul-create')), 'no persona, on a Prometheus that can save one: "Create persona" is offered', none.statement)
  await click('soul-create')
  await until(() => has('soul-draft'), (v) => v === true, 4000)
  await setDraft('You are Atlas. Be direct.\n')
  check(await click('soul-save'), 'Save… is enabled with text in it')
  check(await until(() => has('soul-confirm'), (v) => v === true, 3000), 'Save asks once more before writing')
  check(state.puts.length === 0, 'nothing is sent until the confirmation is answered')
  await shot('soul-confirm-create')
  await click('soul-confirm-save')
  const createdNote = await until(() => textOf('soul-notice'), (v) => v !== null, 5000)
  check(/^Persona created\. It applies after Prometheus restarts\.$/.test(createdNote ?? ''), 'created: says so, and that it applies after a restart', createdNote)
  check(state.puts.length === 1 && state.puts[0].base_rev === '' && state.puts[0].content === 'You are Atlas. Be direct.\n', 'the create named base_rev "" and carried the text exactly', JSON.stringify(state.puts[0]))
  const afterCreate = await until(view, (v) => v.doc && (v.text ?? '').startsWith('You are Atlas'), 5000)
  check(afterCreate.doc && (await has('soul-edit')) && !/Read-only\./.test(afterCreate.note), 'it reads the new persona back, with Edit and without "Read-only"')

  await click('soul-edit')
  await until(() => has('soul-draft'), (v) => v === true, 4000)
  await setDraft('You are Atlas. Be brief and exact.\n')
  await click('soul-save')
  await click('soul-confirm-save')
  const savedNote = await until(() => textOf('soul-notice'), (v) => v !== null, 5000)
  check(/^Saved\. It applies after Prometheus restarts\. The previous version is kept beside it \(SOUL\.md\.bak-20270115T080000000000Z\)\.$/.test(savedNote ?? ''), 'replaced: names the backup', savedNote)
  check(state.puts[1]?.base_rev === sha('You are Atlas. Be direct.\n'), 'the replace named the rev it read', state.puts[1]?.base_rev)

  // Someone else saves while this device is editing.
  await until(view, (v) => v.doc && /brief and exact/.test(v.text ?? ''), 5000)
  await click('soul-edit')
  await until(() => has('soul-draft'), (v) => v === true, 4000)
  soulFile.content = 'Changed on the phone.\n'
  await setDraft('My version.\n')
  await click('soul-save')
  await click('soul-confirm-save')
  const conflict = await until(() => textOf('soul-save-error'), (v) => v !== null, 5000)
  check(/changed since you opened it/.test(conflict ?? '') && (await ev(`document.querySelector('[data-testid="soul-draft"]').value`)) === 'My version.\n', 'a change made elsewhere: refused, and the draft is kept', conflict)
  check(/Changed on the phone\./.test((await textOf('soul-latest')) ?? ''), 'the version saved elsewhere is shown to read')
  check(soulFile.content === 'Changed on the phone.\n', 'nothing was overwritten')
  await shot('soul-conflict')
  await click('soul-save')
  await click('soul-confirm-save')
  const overNote = await until(() => textOf('soul-notice'), (v) => v !== null, 5000)
  check(/^Saved\./.test(overNote ?? '') && soulFile.content === 'My version.\n', 'saving again, having seen it, replaces it', overNote)

  // A conflict whose re-read fails: the next save must not take the new rev unseen.
  await until(view, (v) => v.doc, 5000)
  await click('soul-edit')
  await until(() => has('soul-draft'), (v) => v === true, 4000)
  soulFile.content = 'Changed again elsewhere.\n'
  await setDraft('Blind overwrite?\n')
  state.failReads = 1
  await click('soul-save')
  await click('soul-confirm-save')
  const unread = await until(() => textOf('soul-save-error'), (v) => /couldn't read the new version/.test(v ?? ''), 5000)
  check(/couldn't read the new version/.test(unread ?? '') && !(await has('soul-latest')), 'a conflict it could not read says so, and shows nothing as "below"', unread)
  await click('soul-save')
  await click('soul-confirm-save')
  const reread = await until(() => textOf('soul-latest'), (v) => /Changed again elsewhere/.test(v ?? ''), 5000)
  check(/Changed again elsewhere/.test(reread ?? '') && soulFile.content === 'Changed again elsewhere.\n', 'the next save is refused again and reads it, instead of overwriting it unseen')
  await click('soul-save')
  await click('soul-confirm-save')
  await until(() => textOf('soul-notice'), (v) => v !== null, 5000)
  check(soulFile.content === 'Blind overwrite?\n', 'once it has been shown, saving again replaces it')

  // A CRLF file keeps CRLF through an edit.
  soulFile.content = 'Line one.\r\nLine two.\r\n'
  await open('writable', (v) => v.doc)
  await click('soul-edit')
  await until(() => has('soul-draft'), (v) => v === true, 4000)
  await setDraft('Line one.\nLine 2.\n')
  await click('soul-save')
  await click('soul-confirm-save')
  await until(() => textOf('soul-notice'), (v) => v !== null, 5000)
  check(soulFile.content === 'Line one.\r\nLine 2.\r\n', 'a CRLF persona keeps its line endings through an edit', JSON.stringify(soulFile.content))

  // A file with bytes that are not UTF-8: shown, never offered for editing.
  state.notUtf8 = true
  const latin = await open('writable', (v) => v.doc && /Caf/.test(v.text ?? ''))
  const latinNote = await until(() => textOf('soul-readonly'), (v) => v !== null, 4000)
  check(latin.doc && !(await has('soul-edit')) && /aren't UTF-8 text/.test(latinNote ?? ''), 'a persona with bytes that are not UTF-8 is read-only, and says why', latinNote)
  state.notUtf8 = false

  // Cancel sends nothing.
  await open('writable', (v) => v.doc)
  await until(view, (v) => v.doc, 5000)
  const before = state.puts.length
  await click('soul-edit')
  await until(() => has('soul-draft'), (v) => v === true, 4000)
  await setDraft('thrown away\n')
  await click('soul-cancel')
  check(state.puts.length === before && soulFile.content === 'Line one.\r\nLine 2.\r\n' && (await until(view, (v) => v.doc, 3000)).doc, 'Cancel sends nothing and goes back to the persona')
  check(state.gets >= 9, `each opening asked for it again (${state.gets} reads)`)
} catch (e) {
  check(false, 'the probe ran to the end', e?.stack ?? String(e))
} finally {
  await app?.quit().catch(() => undefined)
  for (const s of [rest, wsHttp]) s.close()
  rmSync(profile, { recursive: true, force: true })
}
console.log(`[probe] ${failures === 0 ? 'PASS' : 'FAIL'}: ${checks - failures} of ${checks} checks`)
process.exit(failures === 0 ? 0 : 1)
