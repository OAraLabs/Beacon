/**
 * Headless smoke for Phase 3 Bots Roster (@shared/bots):
 * verifies route paths pass isAllowedDaemonPath, wire-payload parsing for
 * GET /api/bots and GET /api/bots/{id}, spend/budget calculations, isolation
 * badges, additive extra_critical count, and calm 404 fallback detection.
 */
import { readFileSync } from 'node:fs'
import { isAllowedDaemonPath } from '@shared/daemon-api'
import {
  BOTS_LIST_PATH,
  BOTS_RELOAD_PATH,
  botBudgetTone,
  botDetailPath,
  botGrantsPath,
  botSpendPct,
  extraCriticalCount,
  fmtDeploymentBadge,
  fmtExposureBadge,
  fmtMemoryBadge,
  fmtUsd,
  isBotsRouteMissing,
  parseBotDetail,
  parseBotsRoster
} from '@shared/bots'

let failures = 0
let checks = 0
function assert(cond: boolean, label: string): void {
  checks++
  console.log(`[bots-smoke] ${cond ? 'PASS' : 'FAIL'}  ${label}`)
  if (!cond) failures++
}

const EXPECTED = 19
process.on('exit', () => {
  if (checks !== EXPECTED) {
    console.error(`[bots-smoke] FAIL — ran ${checks} checks, expected ${EXPECTED}`)
    process.exitCode = 1
  } else if (failures > 0) {
    console.error(`[bots-smoke] FAIL — ${failures}/${checks} failed`)
    process.exitCode = 1
  } else {
    console.log(`[bots-smoke] OK — ${checks} checks passed`)
  }
})

assert(isAllowedDaemonPath(BOTS_LIST_PATH) && isAllowedDaemonPath(BOTS_RELOAD_PATH), 'list and reload paths pass daemon path guard')
assert(
  botDetailPath('Curator') === '/api/bots/curator' &&
    botGrantsPath('Curator') === '/api/bots/curator/grants' &&
    isAllowedDaemonPath(botDetailPath('curator')) &&
    isAllowedDaemonPath(botGrantsPath('curator')),
  'detail and grant-revoke paths normalize bot id and pass guard'
)

const wireRoster = {
  bots: [
    {
      id: 'curator',
      name: 'Curator Bot',
      deployment: 'light',
      exposure: 'internet-facing',
      memory: 'isolated',
      can_read_main_memory: false,
      can_write_main_memory: false,
      profile: 'default',
      enabled: true,
      paused: false,
      workspace: '/var/lib/prometheus/bots/curator',
      model: { backend: 'anthropic', plan: 'api', model: 'claude-sonnet-4-6' },
      limits: { spend_daily_usd: 10.0, max_turns_per_run: 12 },
      spent_today_usd: 8.5,
      remaining_usd: 1.5,
      grants_count: 2,
      allowed_tools: ['read_file', 'web_fetch'],
      extra_critical: { tools: ['web_post'], commands: ['curl'], paths: [] },
      routines: [{ id: 'daily-digest', schedule: '0 9 * * *', enabled: true }]
    },
    {
      id: 'ops-heavy',
      name: 'Ops Heavy',
      deployment: 'heavy',
      exposure: 'internal',
      memory: 'read_main',
      can_read_main_memory: true,
      can_write_main_memory: false,
      profile: 'default',
      enabled: true,
      paused: true,
      workspace: '/var/lib/prometheus/bots/ops-heavy',
      model: { backend: 'openai', plan: 'api', model: 'gpt-5' },
      limits: { spend_daily_usd: 5.0, max_turns_per_run: 20 },
      spent_today_usd: 5.0,
      remaining_usd: 0,
      grants_count: 0,
      allowed_tools: [],
      extra_critical: { tools: [], commands: [], paths: [] },
      routines: []
    }
  ],
  errors: { 'broken.yaml': 'internet-facing bots cannot use memory: read_main' },
  paused: true,
  bots_dir: '/var/lib/prometheus/bots'
}

const roster = parseBotsRoster(wireRoster)
assert(roster.bots.length === 2 && roster.paused === true, 'parseBotsRoster reads bots and global pause flag')
assert(Object.keys(roster.errors).length === 1 && roster.errors['broken.yaml'].includes('read_main'), 'parseBotsRoster preserves validation errors')
assert(roster.bots[0].id === 'curator' && roster.bots[0].grants_count === 2 && roster.bots[0].routines.length === 1, 'light internet-facing bot parsed cleanly')
assert(roster.bots[1].deployment === 'heavy' && roster.bots[1].can_read_main_memory && !roster.bots[1].can_write_main_memory, 'heavy internal read_main bot stays strictly read-only on main memory')
assert(extraCriticalCount(roster.bots[0].extra_critical) === 2 && extraCriticalCount(roster.bots[1].extra_critical) === 0, 'extraCriticalCount sums tools, commands, paths')

const detail = parseBotDetail({
  bot: wireRoster.bots[0],
  grants: [
    {
      id: 'g-1',
      kind: 'tool',
      value: 'web_fetch',
      tool: 'web_fetch',
      scope: 'session',
      bot_id: 'curator',
      created_at: 1700000000,
      request_id: 'req-1',
      describes: 'web_fetch (this bot only)'
    }
  ],
  paused: false
})
assert(detail !== null && detail.bot.id === 'curator' && detail.grants.length === 1 && detail.grants[0].bot_id === 'curator', 'parseBotDetail parses bot and strictly bot-scoped grants')
assert(parseBotDetail(null) === null && parseBotDetail({ bot: {} }) === null, 'parseBotDetail rejects malformed payloads')
assert(parseBotsRoster('garbage').bots.length === 0, 'parseBotsRoster returns empty roster on malformed input')

assert(botSpendPct(0, 10) === 0 && botSpendPct(8.5, 10) === 85 && botSpendPct(15, 10) === 100, 'botSpendPct clamps to 0..100')
assert(botBudgetTone(2, 10) === 'ok' && botBudgetTone(8.5, 10) === 'warn' && botBudgetTone(10, 10) === 'err', 'botBudgetTone maps ok/warn/err thresholds')
assert(fmtUsd(2.5) === '$2.50' && fmtUsd(-1) === '$0.00' && fmtUsd(Number.NaN) === '$0.00', 'fmtUsd formats cleanly and guards NaN/negative')
assert(fmtDeploymentBadge('heavy').tone === 'warn' && fmtDeploymentBadge('light').tone === 'muted', 'deployment badges distinguish light and heavy')
assert(fmtExposureBadge('internet-facing').tone === 'warn' && fmtExposureBadge('internal').tone === 'ok' && fmtExposureBadge('unknown').tone === 'warn', 'exposure badges highlight internet-facing and unknown fail-closed')
assert(
  fmtMemoryBadge('read_main', true).label.includes('read-only') &&
    fmtMemoryBadge('isolated', true).tone === 'warn' &&
    fmtMemoryBadge('isolated', false, true).tone === 'err' &&
    fmtMemoryBadge('isolated', false).tone === 'ok' &&
    isBotsRouteMissing(404) &&
    !isBotsRouteMissing(500),
  'memory badges fail-safe on read/write flags and 404 fallback detection behaves cleanly'
)
assert(
  parseBotsRoster({ bots: [{ id: '.' }, { id: '..' }, { id: 'Bad!Id' }, { id: 'ok-bot', name: '', exposure: 'custom' }] }).bots.length === 1 &&
    parseBotsRoster({ bots: [{ id: 'ok-bot', name: '', exposure: 'custom' }] }).bots[0].name === 'ok-bot' &&
    parseBotsRoster({ bots: [{ id: 'ok-bot', name: '', exposure: 'custom' }] }).bots[0].exposure === 'unknown',
  'parseBotsRoster rejects traversal/invalid bot ids, falls back empty name to id, and maps unknown exposure fail-closed'
)

const panelSrc = readFileSync('src/renderer/src/components/BotsPanel.tsx', 'utf8')
assert(
  /daemon\.write\(\s*BOTS_RELOAD_PATH,\s*undefined,\s*'POST'\s*\)/.test(panelSrc) &&
    /daemon\.write\(\s*botGrantsPath\([^)]+\),\s*undefined,\s*'DELETE'\s*\)/.test(panelSrc),
  'BotsPanel calls daemon.write(path, undefined, method) in canonical IPC order'
)
assert(
  panelSrc.includes('confirmRevokeBotId') &&
    panelSrc.includes('detailReqRef') &&
    panelSrc.includes('revokeBotGrants(detail.bot.id)'),
  'BotsPanel binds revoke confirmation and detail fetches strictly to target bot id'
)
