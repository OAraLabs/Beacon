#!/usr/bin/env node
// A test run must not reach a Prometheus nobody named (scripts/lib/offline-env.mjs).
//
// smoke:all runs the live smokes once more "without a daemon", to check that each really needs one. Clearing the caller's
// settings for that run was not enough: with nothing set, the app's own default is this computer's Prometheus, and step2
// can send it a message. So the address is worked out here by the REAL resolveGateway, and the REAL runner is run over
// stand-ins that write down what they were given.
import { spawn } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ts from 'typescript'
import { DEAD_API, DEAD_WS, TOKEN_NAMES, offlineEnv } from './lib/offline-env.mjs'

let failures = 0
const assert = (cond, label, got) => {
  console.log(`[smoke] ${cond ? 'PASS' : 'FAIL'}  ${label}${cond || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`)
  if (!cond) failures++
}

// The real module, through the real compiler. Its one import serves the address parser, which is not used here.
const source = readFileSync(new URL('../src/main/connection/config.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
}).outputText
const imports = js.match(/^import .*$/gm) ?? []
assert(imports.length === 1 && /@shared\/discovery/.test(imports[0]), 'config.ts imports only the address parser', imports)
// A variable added there could win over the dead addresses, so a new one has to be looked at here (and in offline-env.mjs) first.
const KNOWN = ['BEACON_GATEWAY_API', 'BEACON_GATEWAY_API_PORT', 'BEACON_GATEWAY_HOST', 'BEACON_GATEWAY_NAME', 'BEACON_GATEWAY_WS', 'BEACON_GATEWAY_WS_PORT', 'BEACON_API_TOKEN', 'PROMETHEUS_API_TOKEN'].sort()
const read = [...new Set(source.match(/(?<=process\.env\.)\w+/g))].sort()
assert(read.join() === KNOWN.join() && !/process\.env(?!\.)/.test(source), 'config.ts reads only the settings known here', read)
const dir = mkdtempSync(join(tmpdir(), 'beacon-offline-env-'))
writeFileSync(join(dir, 'config.mjs'), js.replace(/^import .*$/gm, ''))
const { envToken, resolveGateway } = await import(join(dir, 'config.mjs'))
rmSync(dir, { recursive: true, force: true })

// resolveGateway reads process.env, so each case puts its own there and takes it out again.
const saved = { ...process.env }
const under = (env) => {
  for (const n of Object.keys(process.env)) delete process.env[n]
  Object.assign(process.env, env)
  const { apiBase, wsUrl } = resolveGateway()
  const at = { apiBase, wsUrl, token: envToken() }
  for (const n of Object.keys(process.env)) delete process.env[n]
  Object.assign(process.env, saved)
  return at
}
const dead = (at) => at.apiBase === DEAD_API && at.wsUrl === DEAD_WS && at.token === null

const LIVE = {
  BEACON_GATEWAY_HOST: '192.0.2.10', BEACON_GATEWAY_API_PORT: '1234', BEACON_GATEWAY_WS_PORT: '1235',
  BEACON_GATEWAY_API: 'http://192.0.2.11:1236', BEACON_GATEWAY_WS: 'ws://192.0.2.11:1237',
  ...Object.fromEntries(TOKEN_NAMES.map((n) => [n, 'not-a-real-token']))
}

const bare = under({})
assert(bare.apiBase === 'http://127.0.0.1:8005' && bare.wsUrl === 'ws://127.0.0.1:8010', 'control: with nothing set, the app goes to this computer\'s own Prometheus', bare)
assert(DEAD_API === 'http://127.0.0.1:9' && DEAD_WS === 'ws://127.0.0.1:9', 'the dead address is port 9, where nothing listens', [DEAD_API, DEAD_WS])
assert(under(LIVE).apiBase === LIVE.BEACON_GATEWAY_API && under(LIVE).token !== null, 'control: a caller\'s address and token are used when they are passed on')
assert(dead(under(offlineEnv({}))), 'offline: nothing set still leads to a dead address, not to the default', under(offlineEnv({})))
assert(dead(under(offlineEnv(LIVE))), 'offline: a caller\'s address, ports and token do not come along', under(offlineEnv(LIVE)))
assert(dead(under({ ...offlineEnv({}), BEACON_GATEWAY_HOST: '192.0.2.10', BEACON_GATEWAY_API_PORT: '1234' })), 'offline: the dead address wins over a host and port')
const out = offlineEnv({ ...LIVE, PATH: '/bin' })
assert(TOKEN_NAMES.every((n) => !(n in out)) && out.PATH === '/bin' && LIVE.BEACON_API_TOKEN === 'not-a-real-token', 'offline: no token under any of its names, the rest is kept, the caller\'s own is not changed')

// And the runner uses it. The real one, over a package whose smokes only write down the environment they got (and fail, so
// that the live ones are "justified").
const root = mkdtempSync(join(tmpdir(), 'beacon-smoke-all-'))
const plain = Object.fromEntries(Object.entries(process.env).filter(([n]) => !/^BEACON_GATEWAY_/.test(n) && !TOKEN_NAMES.includes(n)))
/** Every smoke the runner ran, with where the app would have gone from there. */
const runnerWith = async (env) => {
  writeFileSync(join(root, 'seen'), '')
  await new Promise((done, failed) => spawn(process.execPath, ['scripts/smoke-all.mjs'], { cwd: root, env: { ...plain, ...env }, stdio: 'ignore' }).on('close', done).on('error', failed))
  return readFileSync(join(root, 'seen'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).map(({ smoke, env: e }) => ({ smoke, ...under(e), tokens: TOKEN_NAMES.filter((n) => e[n]) }))
}
const SMOKES = ['smoke:pure', 'smoke:step2', 'smoke:step4', 'smoke:step6']
const ran = (seen) => seen.map((x) => x.smoke).sort().join() === SMOKES.join()
const offline = (x) => dead(x) && x.tokens.length === 0
try {
  mkdirSync(join(root, 'scripts', 'lib'), { recursive: true })
  for (const f of ['smoke-all.mjs', 'lib/offline-env.mjs']) cpSync(new URL(f, import.meta.url), join(root, 'scripts', f))
  writeFileSync(join(root, 'package.json'), JSON.stringify({ type: 'module', scripts: Object.fromEntries(SMOKES.map((s) => [s, 'node show.mjs'])) }))
  writeFileSync(join(root, 'show.mjs'), `import { appendFileSync } from 'node:fs'
const env = Object.fromEntries(Object.entries(process.env).filter(([n]) => /^BEACON_GATEWAY_/.test(n) || ${JSON.stringify(TOKEN_NAMES)}.includes(n))) // no other secret of the caller's on disk
appendFileSync('seen', JSON.stringify({ smoke: process.env.npm_lifecycle_event, env }) + '\\n')
process.exit(1)
`)

  const unnamed = await runnerWith({ PROMETHEUS_API_TOKEN: 'not-a-real-token' })
  assert(ran(unnamed) && unnamed.every(offline), 'smoke:all: nobody named a Prometheus, so every smoke, the live ones in the audit too, gets a dead address and no token', unnamed)

  // A Prometheus the caller named: a port of this test's own that only accepts connections.
  const named = createServer((c) => c.destroy())
  await new Promise((up) => named.listen(0, '127.0.0.1', up))
  const port = String(named.address().port)
  const NAMED = { BEACON_GATEWAY_HOST: '127.0.0.1', BEACON_GATEWAY_API_PORT: port, BEACON_GATEWAY_WS_PORT: port }
  const live = await runnerWith({ ...NAMED, BEACON_SMOKE_TOKEN: 'not-a-real-token' })
  const noToken = await runnerWith(NAMED)
  named.close()
  assert(
    ran(live) && live.every((x) => (x.smoke === 'smoke:pure' ? offline(x) : x.apiBase === `http://127.0.0.1:${port}` && x.wsUrl === `ws://127.0.0.1:${port}` && x.token === 'not-a-real-token' && x.tokens.length === TOKEN_NAMES.length)),
    'smoke:all: with a Prometheus and a token named, the live smokes get them, and no other smoke does', live
  )
  assert(ran(noToken) && noToken.every(offline), 'smoke:all: named without a token, it is not used', noToken)
} finally {
  rmSync(root, { recursive: true, force: true })
}

console.log(`\n[smoke] outcome: ${failures === 0 ? 'PASS ✓' : `FAIL ✗ (${failures})`}`)
process.exit(failures === 0 ? 0 : 1)
