#!/usr/bin/env node
// record-mdns-700 — record what a REAL Prometheus with mDNS (Prometheus PR 700, "pairing PR 4 of 5") announces, as Beacon's own
// reader sees it (`dns-sd -Z _prometheus._tcp local`, the command src/main/discovery.ts runs), plus its hello and its
// GET /api/network in home-network mode. Into src/main/fixtures/mdns_700.json, so smoke:discovery holds Beacon's zone reader
// to the real announcement and not to a reading of the contract.
//
//   export BEACON_SIGNED_PYTHON=<a Developer-ID-signed python3.12, e.g. Prometheus.app/Contents/Resources/python/bin/python3.12>
//   export BEACON_PROMETHEUS_SRC=<prometheus clone at PR 700>/src  BEACON_ZEROCONF_DIR=<zeroconf + ifaddr, pure Python>
//   node scripts/record-mdns-700.mjs
//
// THIS ANNOUNCES ON THE REAL HOME NETWORK (with the owner's OK, 2026-10-10, once): mDNS cannot be kept to loopback (PR 700 excludes `lo`), so
// for the few seconds of the recording a daemon named "Beacon wire check" listens on this Mac's one private LAN address over
// plain HTTP (home-network mode with the owner's allow_plaintext_lan, as PR 700 allows until TLS) and announces itself. Kept small:
// a scratch HOME and a random token; bound to that one address, never 0.0.0.0; ephemeral ports, never 8005 or 8010; stopped
// with SIGTERM (goodbye packets) and checked gone. A signed interpreter, so the application firewall does not ask (its "allow
// signed software" settings). The LAN address is replaced in the fixture.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PY = process.env.BEACON_SIGNED_PYTHON
const SRC = process.env.BEACON_PROMETHEUS_SRC
const ZC = process.env.BEACON_ZEROCONF_DIR
if (!PY || !SRC || !ZC) {
  console.log('[record] SKIPPED: set BEACON_SIGNED_PYTHON, BEACON_PROMETHEUS_SRC and BEACON_ZEROCONF_DIR')
  process.exit(3)
}
const OUT = fileURLToPath(new URL('../src/main/fixtures/mdns_700.json', import.meta.url))
const NAME = 'Beacon wire check'
const PLACEHOLDER_IP = '192.168.1.20'
const lan = spawnSync('/usr/sbin/ipconfig', ['getifaddr', 'en0'], { encoding: 'utf8' }).stdout.trim()
if (!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(lan)) throw new Error(`no private IPv4 on en0 (${lan || 'none'}): refusing`)
const freePort = () => new Promise((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })
const api = await freePort()
const ws = await freePort()
if ([8005, 8006, 8010, 8011].includes(api) || [8005, 8006, 8010, 8011].includes(ws)) throw new Error('refusing the real ports')
const home = mkdtempSync(join(tmpdir(), 'beacon-record-mdns-'))
mkdirSync(join(home, 'tmp'))
const scrub = (s) => s.split(lan).join(PLACEHOLDER_IP).split(home).join('<home>')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v || Date.now() > end) return v
    await sleep(250)
  }
}
async function call(host, method, path, body, token) {
  try {
    const res = await fetch(`http://${host}:${api}${path}`, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(5000) })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      /* not JSON */
    }
    return { status: res.status, json }
  } catch {
    return { status: 0, json: null }
  }
}
const run = (env) => {
  const code = `import sys; sys.path[0:0] = [${JSON.stringify(SRC)}, ${JSON.stringify(ZC)}]; import runpy; sys.argv = ['prometheus', 'daemon']; runpy.run_module('prometheus', run_name='__main__')`
  const p = spawn(PY, ['-I', '-B', '-c', code], { env: { HOME: home, PATH: '/usr/bin:/bin', TMPDIR: join(home, 'tmp'), LANG: 'en_US.UTF-8', ...env }, stdio: ['ignore', 'ignore', 'pipe'], detached: true })
  let err = ''
  p.stderr.on('data', (d) => (err = (err + d).slice(-4000)))
  p.lastErr = () => err
  procs.push(p)
  return p
}
async function stop(p) {
  if (p.exitCode !== null || p.signalCode !== null) return
  try {
    process.kill(-p.pid, 'SIGTERM')
  } catch {
    /* gone */
  }
  if (!(await until(() => p.exitCode !== null || p.signalCode !== null, 15000))) {
    try {
      process.kill(-p.pid, 'SIGKILL')
    } catch {
      /* gone */
    }
  }
}
const dnssd = (args, seconds) => spawnSync('/usr/bin/dns-sd', ['-t', String(seconds), ...args], { encoding: 'utf8', timeout: (seconds + 5) * 1000 }).stdout ?? ''
const procs = []
// The daemons run in their own process group (detached), so a Ctrl-C to this script does not reach them and `finally` would
// not run: stop them on a signal too, or a daemon would keep announcing on the LAN.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    for (const p of procs) {
      try {
        process.kill(-p.pid, 'SIGTERM')
      } catch {
        /* gone */
      }
    }
    setTimeout(() => {
      for (const p of procs) {
        try {
          process.kill(-p.pid, 'SIGKILL')
        } catch {
          /* gone */
        }
      }
      rmSync(home, { recursive: true, force: true })
      process.exit(130)
    }, 3000)
  })
}
const rec = { daemon: 'Prometheus PR 700 at 0913521 (pairing PR 4 of 5), run on a Developer-ID-signed python3.12, scratch home', placeholder_ip: PLACEHOLDER_IP }
try {
  // 1. A configured daemon, made the way Beacon makes one, on loopback first.
  let p = run({ PROMETHEUS_INSTALL_KIND: 'app', PROMETHEUS_WEB_BIND: '127.0.0.1', PROMETHEUS_WEB_API_PORT: String(api), PROMETHEUS_WEB_WS_PORT: String(ws) })
  if (!(await until(async () => (await call('127.0.0.1', 'GET', '/api/setup/status')).status === 200, 60000))) throw new Error('setup mode did not answer: ' + p.lastErr())
  const secretPath = join(home, 'Library/Application Support/Prometheus/pairing/pair.secret')
  await until(() => existsSync(secretPath), 5000)
  const master = (await call('127.0.0.1', 'POST', '/api/setup/pair', { code: readFileSync(secretPath, 'utf8').trim() })).json?.token
  await call('127.0.0.1', 'POST', '/api/setup/configure', { provider: 'anthropic', model: 'claude-sonnet-5', api_key: 'sk-ant-record-placeholder-not-a-key' }, master)
  await call('127.0.0.1', 'POST', '/api/setup/complete', {}, master)
  if (!(await until(async () => (await call('127.0.0.1', 'GET', '/api/status', null, master)).status === 200, 60000))) throw new Error('did not come up configured')
  await stop(p)
  // 2. Home-network mode on this Mac's one LAN address, with the owner's plain-HTTP opt-in (until TLS), and a test name.
  const cfg = join(home, '.prometheus/prometheus.yaml')
  execFileSync(PY, ['-I', '-B', '-c', `import sys, yaml; p = sys.argv[1]; d = yaml.safe_load(open(p)) or {}; d.setdefault('web', {})['bind'] = sys.argv[2]; d['network'] = {'home_network': True, 'allow_plaintext_lan': True}; d.setdefault('discovery', {})['mdns'] = True; d.setdefault('pairing', {})['display_name'] = sys.argv[3]; yaml.safe_dump(d, open(p, 'w'))`, cfg, lan, NAME])
  // The same ephemeral ports again, never left to what the config happened to keep (8005/8010 on the LAN address).
  p = run({ PROMETHEUS_WEB_API_PORT: String(api), PROMETHEUS_WEB_WS_PORT: String(ws) })
  if (!(await until(async () => (await call(lan, 'GET', '/api/status', null, master)).status === 200, 60000))) throw new Error('did not come up on the LAN address: ' + p.lastErr())
  const hello = await call(lan, 'GET', '/api/hello')
  rec.hello = hello
  rec.network = await call(lan, 'GET', '/api/network', null, master)
  await until(async () => (await call(lan, 'GET', '/api/network', null, master)).json?.advertising === true, 15000)
  rec.network_advertising = await call(lan, 'GET', '/api/network', null, master)
  // 3. What Beacon's reader sees: the same command as src/main/discovery.ts. Only this daemon's lines are kept.
  const zone = dnssd(['-Z', '_prometheus._tcp', 'local'], 6)
  const ours = (l) => l.includes(NAME.replace(/ /g, '\\032')) || l.includes(NAME) || (hello.json?.fp && l.includes(`prometheus-${String(hello.json.fp).slice(0, 8)}`))
  rec.zone_lines = zone.split('\n').filter((l) => l.startsWith(';') ? false : ours(l)).map(scrub)
  rec.browse_lines = dnssd(['-B', '_prometheus._tcp', 'local'], 4).split('\n').filter((l) => l.includes(NAME)).map((l) => scrub(l.replace(/^\S+\s+\S+\s+/, '<time> ')))
  // 4. Stopped: the announcement is withdrawn.
  await stop(p)
  rec.after_stop_zone_lines = dnssd(['-Z', '_prometheus._tcp', 'local'], 4).split('\n').filter((l) => !l.startsWith(';') && ours(l)).map(scrub)
} finally {
  for (const p of procs) await stop(p)
  const alive = spawnSync('/bin/sh', ['-c', `pgrep -f '${home}' || true`], { encoding: 'utf8' }).stdout.trim()
  rec.left_running = alive ? `PIDS ${alive}` : 'none'
  rmSync(home, { recursive: true, force: true })
}
const text = scrub(JSON.stringify(rec, null, 2))
if (text.includes(lan)) throw new Error('the LAN address survived scrubbing')
writeFileSync(OUT, text + '\n')
console.log(text)
if (rec.left_running !== 'none') process.exit(1)
