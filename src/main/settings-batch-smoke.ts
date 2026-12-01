/**
 * settings-batch-smoke — the batched settings read behind `settings:get-many`.
 *
 * WHY THIS EXISTS. refreshSessions read three settings rows per session, one IPC round trip each
 * (~660 at 220 sessions). It is now one `WHERE key IN (...)` (CacheRepo.getSettings) plus the pure
 * @shared/settings-batch helpers that build the key list and read the sparse answer back. Pinned:
 *   1. the pure helpers, and above all the SPARSE CONTRACT: an absent key reads exactly as the
 *      per-key get gave it (null, 0 for the watermark), and '' passes through as '';
 *   2. CacheRepo.getSettings on a real better-sqlite3 db (Electron ABI, hence ELECTRON_RUN_AS_NODE):
 *      present and absent keys, the empty list, values kept verbatim, and a list past SQLite's
 *      bound-parameter limit (chunked);
 *   3. the wiring: MainView reads through getMany, the preload exposes it, main validates.
 *
 *   npm run build && npm run smoke:settings-batch
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCache } from './cache/db'
import { CacheRepo } from './cache/repo'
import { DaemonFolders } from './cache/daemon-folders'
import { PANEL_WIDTH_KEY } from '@shared/side-panel'
import { SETTINGS_BATCH_MAX, readSessionSettings, readSettingsChunked, sessionSettingKeys, sessionSettingsBatch } from '@shared/settings-batch'

const ROOT = process.cwd()
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8')

let failures = 0
let checks = 0
function check(cond: boolean, label: string, detail?: string): void {
  checks++
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined && !cond ? ` — ${detail}` : ''}`)
  if (!cond) failures++
}
// A throw partway (getSettings hitting the parameter cap with the chunking removed) must read as
// INCOMPLETE, not as a pass.
const MIN_CHECKS = 39
process.on('uncaughtException', (e) => {
  console.error(`settings-batch: CRASHED at check ${checks + 1}: ${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
})
process.on('exit', () => {
  if (checks < MIN_CHECKS) {
    console.error(`settings-batch: only ${checks} of ${MIN_CHECKS} checks ran — INCOMPLETE`)
    process.exitCode = 1
  } else if (failures > 0) {
    console.error(`settings-batch: ${failures} failure(s)`)
    process.exitCode = 1
  } else {
    console.log(`settings-batch: ${checks} checks passed`)
  }
})
const eq = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

console.log('\n[smoke] === 1. pure @shared/settings-batch ===')
check(eq(sessionSettingKeys('s1'), ['viewed:s1', 'title:s1', 'pinned:s1']), 'sessionSettingKeys: the three keys, in order')
check(sessionSettingsBatch([]).length === 0, 'sessionSettingsBatch: no sessions, no keys')
check(eq(sessionSettingsBatch(['a', 'b']), ['viewed:a', 'title:a', 'pinned:a', 'viewed:b', 'title:b', 'pinned:b']), 'sessionSettingsBatch: three keys per session, grouped')
const sparse = readSessionSettings({}, 'missing')
check(sparse.viewed === 0, 'absent viewed -> 0 (the old `Number(... ?? 0)`)')
check(sparse.title === null, 'absent title -> null')
check(sparse.pinnedLocal === null, 'absent pinned -> null')
const full = readSessionSettings({ 'viewed:v': '42', 'title:v': 'My chat', 'pinned:v': '1' }, 'v')
check(full.viewed === 42, 'viewed parses to a number')
check(full.title === 'My chat', 'title passes through')
check(full.pinnedLocal === '1', 'pinned is the raw stored value')
const empty = readSessionSettings({ 'viewed:e': '', 'title:e': '', 'pinned:e': '' }, 'e')
check(empty.viewed === 0, "an empty viewed row is 0, as Number('') was")
check(empty.title === '', "an empty title row passes through as '' (the per-key get returned '')")
check(empty.pinnedLocal === '', "an empty pinned row passes through as ''")
check(Number.isNaN(readSessionSettings({ 'viewed:n': 'junk' }, 'n').viewed), 'a corrupt viewed row stays NaN, as before')
check(readSessionSettings({ 'viewed:a': '9' }, 'b').viewed === 0, "another session's row is never read for this one")

console.log('\n[smoke] === 1b. readSettingsChunked: any number of sessions ===')
async function chunking(): Promise<void> {
  // A getMany that behaves like main's: refuses more than SETTINGS_BATCH_MAX keys.
  const store: Record<string, string> = {}
  const ids = Array.from({ length: 2000 }, (_, i) => `s${i}`) // 6000 keys: more than one call takes
  for (const id of ids) store[`viewed:${id}`] = '3'
  store['title:s1999'] = 'Last one'
  const calls: number[] = []
  const getMany = async (keys: string[]): Promise<Record<string, string>> => {
    calls.push(keys.length)
    if (keys.length > SETTINGS_BATCH_MAX) throw new Error('batch too large')
    const out: Record<string, string> = {}
    for (const k of keys) if (k in store) out[k] = store[k]
    return out
  }
  const got = await readSettingsChunked(sessionSettingsBatch(ids), getMany).catch(() => ({}) as Record<string, string>)
  check(Object.keys(got).length === 2001, '2000 sessions (6000 keys) read in full, not as {} (the cap is never hit)', `${Object.keys(got).length} keys, calls ${JSON.stringify(calls)}`)
  check(calls.every((n) => n <= SETTINGS_BATCH_MAX) && calls.length === 2, `split into calls of at most ${SETTINGS_BATCH_MAX}`, JSON.stringify(calls))
  check(readSessionSettings(got, 's1999').title === 'Last one' && readSessionSettings(got, 's0').viewed === 3, 'rows from the first and the last call both arrive')
  check(Object.keys(await readSettingsChunked([], getMany)).length === 0 && calls.length === 2, 'no keys, no call')
  const failing = readSettingsChunked(['a'], async () => { throw new Error('ipc down') })
  check(await failing.then(() => false, () => true), 'a failed call still rejects (the caller decides what a failure means)')
}

console.log('\n[smoke] === 2. CacheRepo.getSettings (real sqlite) ===')
const DB_PATH = join(tmpdir(), `beacon-settings-batch-smoke-${process.pid}.db`)
const clean = (): void => {
  for (const f of [DB_PATH, `${DB_PATH}-wal`, `${DB_PATH}-shm`]) if (existsSync(f)) unlinkSync(f)
}
clean()
const db = openCache(DB_PATH)
const repo = new CacheRepo(db)
repo.setSetting('viewed:a', '7')
repo.setSetting('title:a', 'Stored title')
repo.setSetting('pinned:b', '1')
repo.setSetting('title:c', '')
const got = repo.getSettings(['viewed:a', 'title:a', 'pinned:a', 'pinned:b', 'title:c', 'nope:x'])
check(got['viewed:a'] === '7', 'a present key returns its value')
check(got['title:a'] === 'Stored title', 'another present key returns its value')
check(!('pinned:a' in got), 'an absent key is missing from the result (sparse)')
check(got['pinned:b'] === '1', 'values are keyed correctly across sessions')
check(got['title:c'] === '', "an empty stored value round-trips as ''")
check(!('nope:x' in got), 'an unknown key is absent, not null-valued')
check(Object.keys(repo.getSettings([])).length === 0, 'an empty key list returns {} without an `IN ()` syntax error')
for (const k of ['viewed:a', 'title:a', 'pinned:a', 'pinned:b', 'title:c', 'nope:x']) {
  if ((got[k] ?? null) !== repo.getSetting(k)) check(false, `getSettings agrees with getSetting for ${k}`)
}
check(true, 'getSettings agrees with getSetting key by key')
// Past SQLite's bound-parameter cap (~32766): without the chunking one 40000-parameter statement
// throws; a smaller list would pass either way, so the count is deliberate.
const many = Array.from({ length: 40000 }, (_, i) => `bulk:${i}`)
for (const k of many.slice(0, 5)) repo.setSetting(k, `v-${k}`)
const bulk = repo.getSettings(many)
check(Object.keys(bulk).length === 5, 'a 40000-key batch is chunked under the parameter cap and finds every stored row', `${Object.keys(bulk).length}`)
check(bulk['bulk:0'] === 'v-bulk:0', 'chunked results carry the right values')
db.close()
clean()

// What main actually asks: DaemonFolders routes each key to app.db or the open Prometheus's folder,
// and the batch must read every key exactly where getSetting reads it.
{
  const root = mkdtempSync(join(tmpdir(), 'beacon-settings-batch-'))
  const folders = new DaemonFolders(root)
  const before = folders.getSettings(['viewed:x'])
  check(Object.keys(before).length === 0, "with no Prometheus open, a Prometheus's key is absent (getSetting says null)")
  folders.open({ apiBase: 'http://127.0.0.1:18977', fp: null })
  folders.setSetting('viewed:x', '11')
  folders.setSetting('title:x', 'Folder title')
  folders.setSetting(PANEL_WIDTH_KEY, '420')
  const keys = ['viewed:x', 'title:x', 'pinned:x', PANEL_WIDTH_KEY]
  const routed = folders.getSettings(keys)
  check(keys.every((k) => (routed[k] ?? null) === folders.getSetting(k)), 'DaemonFolders.getSettings agrees with getSetting for Prometheus and Beacon keys alike', JSON.stringify(routed))
  check(routed['viewed:x'] === '11' && routed[PANEL_WIDTH_KEY] === '420', "both stores were read (the folder's row and app.db's)")
  check(folders.app.getSetting('viewed:x') === null, "the Prometheus key really lives in the folder, not app.db (so the routing is what is tested)")
  folders.close()
  rmSync(root, { recursive: true, force: true })
}

console.log('\n[smoke] === 3. wiring ===')
const mv = read('src/renderer/src/components/MainView.tsx')
check(/readSettingsChunked\(sessionSettingsBatch\(list\.map\(\(s\) => s\.id\)\), \(keys\) => b\.settings\.getMany\(keys\)\)/.test(mv), 'refreshSessions reads every row through getMany, chunked under the cap')
check(!/b\.settings\.get\(`(viewed|title|pinned):\$\{s\.id\}`\)/.test(mv), 'no per-session settings.get remains in the refresh')
check(/readSessionSettings\(settings, s\.id\)/.test(mv), 'each row reads its values with the smoke-pinned helper')
check(/getMany: \(keys: string\[\]\) => ipcRenderer\.invoke\(IPC\.SETTINGS_GET_MANY, keys\)/.test(read('src/preload/index.ts')), 'the preload exposes settings.getMany')
const ipc = read('src/main/ipc.ts')
check(/handleFromShell\(IPC\.SETTINGS_GET_MANY/.test(ipc), 'main registers it through handleFromShell (sender-checked)')
check(/Array\.isArray\(keys\)/.test(ipc) && /keys\.length > SETTINGS_BATCH_MAX/.test(ipc), 'main validates the batch and fails loud (a bad batch must not read as "no settings")')
check(/SETTINGS_GET_MANY: 'settings:get-many'/.test(read('src/shared/ipc.ts')), 'the IPC key is declared')

void chunking()
