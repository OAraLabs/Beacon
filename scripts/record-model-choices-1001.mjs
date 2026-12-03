#!/usr/bin/env node
// record-model-choices-1001 — what a REAL configured Prometheus (main with #1001, a7a0dd1) answers to "Other model…":
// POST/DELETE /api/models/{preset}/choices, then POST /api/sessions/{id}/model with the key it gave, into
// src/main/fixtures/model_choices_1001.json, so smoke:model-choices holds Beacon's reading to the daemon's real answers.
//
//   export BEACON_SIGNED_PYTHON=<a python with Prometheus's dependencies, e.g. ~/projects/Prometheus/.venv/bin/python>
//   export BEACON_PROMETHEUS_SRC=<prometheus tree at a7a0dd1 or later>/src
//   node scripts/record-model-choices-1001.mjs
//
// Nothing leaves this Mac (scripts/lib/model-daemon.mjs: a scratch home, a stand-in provider, the mDNS sandbox and the
// listen tripwire). Every key is a probe key; none is recorded.
import { writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { fileURLToPath } from 'node:url'
import { GOOD, modelDaemonConfigured, startWorld } from './lib/model-daemon.mjs'

if (process.platform !== 'darwin' || !modelDaemonConfigured()) {
  console.log('[record] SKIPPED: macOS, with BEACON_SIGNED_PYTHON and BEACON_PROMETHEUS_SRC')
  process.exit(3)
}
const OUT = fileURLToPath(new URL('../src/main/fixtures/model_choices_1001.json', import.meta.url))
const world = await startWorld()
const rec = { recorded: new Date().toISOString().slice(0, 10), daemon: 'Prometheus main with #1001 (a7a0dd1), configured for Anthropic, scratch home, stand-in provider' }
let homeDir = ''
try {
  const d = await world.configured()
  homeDir = d.home
  const pick = ({ status, json }) => ({ status, json })
  const cat = (await d.call('GET', '/api/models', undefined, d.master)).json
  rec.catalog_before = { default_key: cat?.default_key, keys: (cat?.models ?? []).map((m) => m.key) }
  // A cloud preset: the first key that is not the default and has no backend.
  const cloud = (cat?.models ?? []).find((m) => !m.backend && m.key !== cat.default_key && !m.key.includes(':'))
  if (!cloud) throw new Error('no cloud preset in the catalog')
  const P = cloud.key
  rec.preset = P
  const C = (p) => `/api/models/${encodeURIComponent(p)}/choices`
  rec.add = pick(await d.call('POST', C(P), { model: '  Probe-Model-9  ' }, d.master))
  rec.add_again = pick(await d.call('POST', C(P), { model: 'Probe-Model-9' }, d.master))
  rec.add_default = pick(await d.call('POST', C(P), { model: cloud.model }, d.master))
  rec.bad_model = pick(await d.call('POST', C(P), { model: 'bad name; rm' }, d.master))
  rec.missing_model = pick(await d.call('POST', C(P), {}, d.master))
  rec.extra_field = pick(await d.call('POST', C(P), { model: 'x', provider: 'openai' }, d.master))
  rec.not_object = pick(await d.call('POST', C(P), '"x"', d.master))
  rec.unknown_preset = pick(await d.call('POST', C('no-such-preset'), { model: 'x' }, d.master))
  rec.backend_preset = pick(await d.call('POST', C(cat.default_key), { model: 'x' }, d.master))
  rec.as_device = pick(await d.call('POST', C(P), { model: 'device-try' }, d.device))
  const key = rec.add.json?.key
  rec.switch = pick(await d.call('POST', '/api/sessions/beacon%3Arecord/model', { key }, d.master))
  const builtIn = (cat?.models ?? []).find((m) => m.key.startsWith(`${P}:`))
  rec.delete_builtin = builtIn ? pick(await d.call('DELETE', `${C(P)}/${encodeURIComponent(builtIn.model)}`, undefined, d.master)) : null
  rec.delete_default = pick(await d.call('DELETE', `${C(P)}/${encodeURIComponent(cloud.model)}`, undefined, d.master))
  rec.delete_added = pick(await d.call('DELETE', `${C(P)}/Probe-Model-9`, undefined, d.master))
  rec.delete_again = pick(await d.call('DELETE', `${C(P)}/Probe-Model-9`, undefined, d.master))
  rec.listened = d.listening()
} finally {
  const end = await world.stopAll()
  rec.tripwire = end.tripped
  if (end.alive) console.log(`[record] WARNING: ${end.alive} daemon(s) still alive`)
}
const host = hostname()
let text = JSON.stringify(rec, null, 2)
text = text.split(homeDir).join('<home>').split(host).join('<this Mac>')
for (const k of [...Object.values(GOOD), ...world.stub.issued.map((i) => i.key)]) if (text.includes(k)) throw new Error('a key would be recorded: refusing')
if (rec.tripwire.length) throw new Error(`the tripwire fired: ${rec.tripwire.join(' | ')}`)
writeFileSync(OUT, text + '\n')
console.log(text.slice(0, 4000))
