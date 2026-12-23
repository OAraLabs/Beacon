/**
 * Headless smoke for Phase 3 Bots Management & Organization (@shared/bots):
 * verifies all CRUD/runner/grant-run-mode paths pass isAllowedDaemonPath, wire-payload
 * parsing (including group/tags, soul_text, recent_spend, grant run_mode fail-closed
 * defaults, and run results), 409 confirmation-challenge parsing (including >200-char
 * IPC-wrapped payloads), group/tag filtering & grouping, form validation & payload
 * building, bot_id approval mapping, and static security invariants on BotsPanel,
 * BotEditorForm, and rest.ts.
 */
import { readFileSync } from 'node:fs'
import { WebSocketServer } from 'ws'
import { isAllowedDaemonPath } from '@shared/daemon-api'
import { rawToApproval } from '@shared/approval-push'
import { ConnectionManager } from './connection'
import {
  BOTS_LIST_PATH,
  BOTS_RELOAD_PATH,
  BOT_CAPABILITIES,
  BOT_CAPABILITIES_NONE,
  BOT_STARTER_ARCHETYPES,
  UNGROUPED_FILTER,
  advertisesBotCapabilities,
  botBudgetTone,
  botBrowserSessionPath,
  botBrowserSignInPath,
  botCapabilitiesEqual,
  botDetailPath,
  botDisablePath,
  botDraftFromArchetype,
  botEnablePath,
  botFileReadPath,
  botFilesPath,
  botFormDraftFromSummary,
  botGrantRunModePath,
  botGrantsPath,
  botGroupsList,
  botModelSummaryLabel,
  botRunPath,
  botSessionId,
  botSpendPct,
  botTagsList,
  botThreadKindAndLabel,
  botThreadsForBot,
  botTriggersPath,
  fmtApprovalModeBadge,
  parseBotSummary,
  parseBotTriggersStatus,
  buildBotPayload,
  effectiveBotGeometry,
  effectiveBotPigment,
  emptyBotFormDraft,
  extraCriticalCount,
  filterBots,
  fmtDeploymentBadge,
  fmtExposureBadge,
  fmtFileSize,
  fmtGrantRunModeBadge,
  fmtMemoryBadge,
  fmtUsd,
  groupBotsByGroup,
  isBotRunPath,
  isBotVisualTag,
  isBotsApiPath,
  isBotsConfirmablePath,
  isBotsRouteMissing,
  isLocalBotBackend,
  isValidBotId,
  isValidBotSkillName,
  isValidWatchFolderGlob,
  mergeBotSkill,
  mergeBotVisualTags,
  normalizeBotSkills,
  normalizeBrowserDomain,
  parseBotBrowserSessionStatus,
  parseBotConfirmChallenge,
  parseBotDetail,
  parseBotErrorMessage,
  parseBotGrant,
  parseBotGrantRunModeResult,
  parseBotRunResult,
  parseBotSessionId,
  parseBotVisualsFromTags,
  parseBotWorkspaceFileRead,
  parseBotWorkspaceFiles,
  parseBotsRoster,
  parseBrowserDomainsText,
  parseCsvList,
  slugifyBotId,
  validateBotFormDraft
} from '@shared/bots'

let failures = 0
let checks = 0
function assert(cond: boolean, label: string): void {
  checks++
  console.log(`[bots-smoke] ${cond ? 'PASS' : 'FAIL'}  ${label}`)
  if (!cond) failures++
}

const EXPECTED = 86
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

assert(
  isAllowedDaemonPath(BOTS_LIST_PATH) && isAllowedDaemonPath(BOTS_RELOAD_PATH),
  'list and reload paths pass daemon path guard'
)
assert(
  botDetailPath('Curator') === '/api/bots/curator' &&
    botEnablePath('Curator') === '/api/bots/curator/enable' &&
    botDisablePath('Curator') === '/api/bots/curator/disable' &&
    botRunPath('Curator') === '/api/bots/curator/run' &&
    botGrantsPath('Curator') === '/api/bots/curator/grants' &&
    botGrantRunModePath('Curator', 'g-1') === '/api/bots/curator/grants/g-1/run-mode' &&
    botSessionId('Curator') === 'bot:curator:main' &&
    isAllowedDaemonPath(botDetailPath('curator')) &&
    isAllowedDaemonPath(botEnablePath('curator')) &&
    isAllowedDaemonPath(botDisablePath('curator')) &&
    isAllowedDaemonPath(botRunPath('curator')) &&
    isAllowedDaemonPath(botGrantsPath('curator')) &&
    isAllowedDaemonPath(botGrantRunModePath('curator', 'g-1')),
  'all CRUD, runner, grant run-mode, and bot session paths normalize bot id and pass guard'
)
assert(
  isBotRunPath('/api/bots/curator/run') &&
    !isBotRunPath('/api/bots/curator') &&
    isBotsConfirmablePath('/api/bots/curator') &&
    isBotsConfirmablePath('/api/bots/curator/enable') &&
    isBotsConfirmablePath('/api/bots/curator/grants/g-1/run-mode') &&
    !isBotsConfirmablePath('/api/bots/curator/disable') &&
    isBotsApiPath('/api/bots') &&
    isBotsApiPath('/api/bots/curator') &&
    !isBotsApiPath('/api/bots-other'),
  'bot path classifiers distinguish run, confirmable, and general bot routes strictly'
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
      profile: 'minimal',
      enabled: true,
      paused: false,
      group: 'Research',
      tags: ['daily', 'digest'],
      workspace: '/var/lib/prometheus/bots/curator/workspace',
      model: { backend: 'anthropic', plan: 'api', model: 'claude-sonnet-4-6' },
      limits: { spend_daily_usd: 10.0, max_turns_per_run: 12 },
      spent_today_usd: 8.5,
      remaining_usd: 1.5,
      grants_count: 2,
      allowed_tools: ['read_file', 'web_fetch'],
      extra_critical: { tools: ['web_post'], commands: ['curl'], paths: [] },
      routines: [{ id: 'daily-digest', schedule: '0 9 * * *', enabled: true, prompt: 'Summarize morning news.' }],
      soul: 'SOUL.md',
      soul_text: 'You are a concise curator.'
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
      group: null,
      tags: ['ops'],
      workspace: '/var/lib/prometheus/bots/ops-heavy/workspace',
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
assert(
  Object.keys(roster.errors).length === 1 && roster.errors['broken.yaml'].includes('read_main'),
  'parseBotsRoster preserves validation errors'
)
assert(
  roster.bots[0].id === 'curator' &&
    roster.bots[0].group === 'Research' &&
    roster.bots[0].tags.join(',') === 'daily,digest' &&
    roster.bots[0].grants_count === 2 &&
    roster.bots[0].routines[0].prompt === 'Summarize morning news.',
  'light internet-facing bot parses group, tags, routines, and prompt cleanly'
)
assert(
  roster.bots[1].deployment === 'heavy' &&
    roster.bots[1].group === null &&
    roster.bots[1].can_read_main_memory &&
    !roster.bots[1].can_write_main_memory,
  'heavy internal read_main bot stays strictly read-only on main memory'
)
assert(
  extraCriticalCount(roster.bots[0].extra_critical) === 2 && extraCriticalCount(roster.bots[1].extra_critical) === 0,
  'extraCriticalCount sums tools, commands, paths'
)

const detail = parseBotDetail({
  bot: wireRoster.bots[0],
  grants: [
    {
      id: 'g-1',
      kind: 'tool',
      value: 'web_fetch',
      tool: 'web_fetch',
      scope: 'persistent',
      bot_id: 'curator',
      run_mode: 'attended',
      applies_to_unattended: false,
      created_at: 1700000000,
      request_id: 'req-1',
      describes: 'web_fetch (this bot only)'
    },
    {
      id: 'g-2',
      kind: 'path_prefix',
      value: '/var/lib/prometheus/bots/curator/workspace/notes.md',
      tool: 'write_file',
      scope: 'persistent',
      bot_id: 'curator',
      run_mode: 'unattended',
      applies_to_unattended: true,
      created_at: 1700000005,
      request_id: 'req-2',
      describes: 'write_file on notes.md'
    }
  ],
  recent_spend: [
    {
      utc_day: '2026-12-09',
      usd: 0.0125,
      provider: 'anthropic',
      plan: 'api',
      model: 'claude-sonnet-4-6',
      input_tokens: 1200,
      output_tokens: 340,
      billing_mode: 'metered',
      run_id: 'run-abc',
      ts: 1700000010
    }
  ],
  paused: false
})
assert(
  detail !== null &&
    detail.bot.id === 'curator' &&
    detail.bot.soul_text === 'You are a concise curator.' &&
    detail.grants.length === 2 &&
    detail.grants[0].run_mode === 'attended' &&
    !detail.grants[0].applies_to_unattended &&
    detail.grants[1].run_mode === 'unattended' &&
    detail.grants[1].applies_to_unattended &&
    detail.recent_spend.length === 1 &&
    detail.recent_spend[0].run_id === 'run-abc',
  'parseBotDetail parses soul_text, recent_spend, and grant run_mode / applies_to_unattended'
)

const legacyGrant = parseBotGrant({
  id: 'g-old',
  kind: 'tool',
  value: 'web_fetch',
  bot_id: 'curator',
  // Missing run_mode and bogus applies_to_unattended must still fail closed to attended-only
  applies_to_unattended: true
})
assert(
  legacyGrant !== null && legacyGrant.run_mode === 'attended' && !legacyGrant.applies_to_unattended,
  'parseBotGrant fails closed to attended-only when run_mode is missing or not unattended'
)
assert(
  fmtGrantRunModeBadge('unattended').tone === 'warn' &&
    fmtGrantRunModeBadge('unattended').label.includes('Scheduled') &&
    fmtGrantRunModeBadge('attended').tone === 'muted' &&
    fmtGrantRunModeBadge('attended').label.includes('Attended'),
  'fmtGrantRunModeBadge distinguishes scheduled/unattended vs attended-only grants'
)
assert(parseBotDetail(null) === null && parseBotDetail({ bot: {} }) === null, 'parseBotDetail rejects malformed payloads')
assert(parseBotsRoster('garbage').bots.length === 0, 'parseBotsRoster returns empty roster on malformed input')

// 409 confirmation challenge parsing across Electron IPC wrapper (>200 chars payload)
const longConfirmPayload = JSON.stringify({
  error:
    'power_widening_requires_confirm: exposure widened from internal to internet-facing; limits.spend_daily_usd raised from $5.00 to $15.00; soul persona/instructions modified',
  code: 'power_widening_requires_confirm',
  reasons: [
    'exposure widened from internal to internet-facing',
    'limits.spend_daily_usd raised from $5.00 to $15.00',
    'soul persona/instructions modified'
  ],
  confirm_token: '0123456789abcdef0123456789abcdef.fedcba9876543210fedcba98',
  confirm_expires_in_seconds: 300
})
const ipcWrapped409 = new Error(
  `Error invoking remote method 'daemon:write': Error: HTTP 409: PUT /api/bots/curator — ${longConfirmPayload}`
)
const parsedChallenge = parseBotConfirmChallenge(ipcWrapped409)
assert(
  parsedChallenge !== null &&
    longConfirmPayload.length > 350 &&
    parsedChallenge.code === 'power_widening_requires_confirm' &&
    parsedChallenge.reasons.length === 3 &&
    parsedChallenge.confirm_token === '0123456789abcdef0123456789abcdef.fedcba9876543210fedcba98' &&
    parsedChallenge.confirm_expires_in_seconds === 300,
  'parseBotConfirmChallenge parses full >200-char IPC-wrapped HTTP 409 widening challenge and confirm_token'
)

const grantConfirm409 = new Error(
  `HTTP 409: PUT /api/bots/curator/grants/g-1/run-mode — ${JSON.stringify({
    code: 'grant_unattended_requires_confirm',
    error: 'grant_unattended_requires_confirm: allowing grant g-1',
    reasons: ["allowing grant 'g-1' (web_fetch) to apply to scheduled and unattended runs of bot 'curator'"],
    confirm_token: 'tok-grant-123',
    confirm_expires_in_seconds: 300
  })}`
)
const parsedGrantChallenge = parseBotConfirmChallenge(grantConfirm409)
assert(
  parsedGrantChallenge !== null &&
    parsedGrantChallenge.code === 'grant_unattended_requires_confirm' &&
    parsedGrantChallenge.confirm_token === 'tok-grant-123',
  'parseBotConfirmChallenge parses grant_unattended_requires_confirm 409 challenge'
)
assert(
  parseBotConfirmChallenge(new Error('HTTP 409: POST /api/bots — {"error":"already exists","code":"already_exists"}')) ===
    null &&
    parseBotConfirmChallenge(new Error('HTTP 400: PUT /api/bots/curator — {"error":"bad"}')) === null,
  'parseBotConfirmChallenge ignores non-confirm 409 (already_exists) and non-409 errors'
)
assert(
  parseBotErrorMessage(
    new Error('Error invoking remote method \'daemon:write\': Error: HTTP 423: POST /api/bots/curator/run — {"error":"paused","detail":"Prometheus is paused; bots cannot run until resumed"}')
  ) === 'Prometheus is paused; bots cannot run until resumed',
  'parseBotErrorMessage extracts daemon detail sentence cleanly from IPC-wrapped errors'
)

// Run result & grant run-mode response parsing
const runRes = parseBotRunResult({
  ok: true,
  run_id: 'run-1',
  bot_id: 'curator',
  session_id: 'bot:curator:main',
  reply: 'Morning digest ready.',
  model: 'claude-sonnet-4-6',
  provider: 'anthropic',
  plan: 'api',
  input_tokens: 500,
  output_tokens: 120,
  cost_usd: 0.0042,
  spent_today_usd: 8.5042,
  remaining_usd: 1.4958,
  routine_id: null,
  status: 'ok'
})
assert(
  runRes !== null && runRes.session_id === 'bot:curator:main' && runRes.reply === 'Morning digest ready.',
  'parseBotRunResult parses POST /api/bots/{id}/run response'
)
const gmRes = parseBotGrantRunModeResult({
  ok: true,
  bot_id: 'curator',
  grant: { id: 'g-1', kind: 'tool', value: 'web_fetch', bot_id: 'curator', run_mode: 'unattended', applies_to_unattended: true }
})
assert(
  gmRes !== null && gmRes.ok && gmRes.grant?.run_mode === 'unattended' && gmRes.grant.applies_to_unattended,
  'parseBotGrantRunModeResult parses PUT /api/bots/{id}/grants/{grant_id}/run-mode response'
)

// Organization: Groups & Tags filtering + grouping
assert(
  botGroupsList(roster.bots).join(',') === 'Research' &&
    botTagsList(roster.bots).join(',') === 'daily,digest,ops',
  'botGroupsList and botTagsList return sorted unique display-only groups and tags'
)
assert(
  filterBots(roster.bots, { group: 'Research' }).length === 1 &&
    filterBots(roster.bots, { group: UNGROUPED_FILTER }).length === 1 &&
    filterBots(roster.bots, { tag: 'digest' })[0]?.id === 'curator' &&
    filterBots(roster.bots, { query: 'heavy' })[0]?.id === 'ops-heavy',
  'filterBots filters cleanly by group, ungrouped, tag, and search query'
)
const grouped = groupBotsByGroup(roster.bots)
assert(
  grouped.length === 2 &&
    grouped[0].label === 'Research' &&
    grouped[0].bots.length === 1 &&
    grouped[1].label === 'Ungrouped' &&
    grouped[1].group === null,
  'groupBotsByGroup sorts named groups alphabetically with Ungrouped last'
)

// Form draft validation & payload building
const draft = emptyBotFormDraft()
draft.id = 'news-bot'
draft.name = 'News Bot'
draft.soulText = 'Summarize top stories.'
draft.group = 'Research'
draft.tagsText = 'news, daily, news'
draft.exposure = 'internet-facing'
draft.memory = 'read_main'
draft.profile = 'default'
assert(
  validateBotFormDraft(draft, 'create')?.includes('isolated') === true &&
    isValidBotId('news-bot') &&
    !isValidBotId('../escape') &&
    parseCsvList('a, b, a, ').join(',') === 'a,b',
  'validateBotFormDraft refuses internet-facing + read_main and enforces bot id slug'
)
draft.memory = 'isolated'
assert(
  validateBotFormDraft(draft, 'create')?.includes('restricted profile') === true,
  'validateBotFormDraft refuses non-restricted profile on internet-facing bots'
)
draft.profile = 'minimal'
assert(validateBotFormDraft(draft, 'create') === null, 'valid internet-facing bot draft passes validation')
const builtCreate = buildBotPayload(draft, 'create')
assert(
  builtCreate.id === 'news-bot' &&
    builtCreate.memory === 'isolated' &&
    builtCreate.group === 'Research' &&
    Array.isArray(builtCreate.tags) &&
    (builtCreate.tags as string[]).join(',') === 'news,daily' &&
    builtCreate.soul_text === 'Summarize top stories.',
  'buildBotPayload produces clean create payload with deduplicated tags and soul_text'
)
const editDraft = botFormDraftFromSummary(roster.bots[0])
const builtEditUnchangedSoul = buildBotPayload(editDraft, 'edit', { initialSoulText: editDraft.soulText })
assert(
  !('id' in builtEditUnchangedSoul) &&
    !('soul_text' in builtEditUnchangedSoul) &&
    builtEditUnchangedSoul.name === 'Curator Bot' &&
    builtEditUnchangedSoul.group === 'Research' &&
    Array.isArray(builtEditUnchangedSoul.routines) &&
    (builtEditUnchangedSoul.routines as Array<Record<string, unknown>>)[0]?.prompt === 'Summarize morning news.',
  'botFormDraftFromSummary + buildBotPayload omits unchanged soul_text on edit and omits immutable id'
)
const builtEditChangedSoul = buildBotPayload(
  { ...editDraft, soulText: 'Updated persona instructions.' },
  'edit',
  { initialSoulText: editDraft.soulText }
)
assert(
  builtEditChangedSoul.soul_text === 'Updated persona instructions.',
  'buildBotPayload includes soul_text when persona was edited'
)
assert(
  validateBotFormDraft({ ...draft, spendDailyUsd: '' }, 'create')?.includes('Daily spend cap') === true &&
    validateBotFormDraft({ ...draft, spendDailyUsd: '   ' }, 'create')?.includes('Daily spend cap') === true &&
    validateBotFormDraft({ ...draft, maxTurnsPerRun: '' }, 'create')?.includes('Max turns') === true,
  'validateBotFormDraft rejects blank spendDailyUsd and maxTurnsPerRun instead of coercing to 0'
)
assert(
  validateBotFormDraft({ ...editDraft, soulText: '   ' }, 'edit', { initialSoulText: editDraft.soulText })?.includes(
    'cannot be blank'
  ) === true &&
    validateBotFormDraft({ ...editDraft, soulText: '' }, 'edit', { initialSoulText: '' }) === null,
  'validateBotFormDraft rejects blanking an existing soul_text on edit while permitting untouched empty initial soul'
)

// Existing display & budget helpers
assert(botSpendPct(0, 10) === 0 && botSpendPct(8.5, 10) === 85 && botSpendPct(15, 10) === 100, 'botSpendPct clamps to 0..100')
assert(botBudgetTone(2, 10) === 'ok' && botBudgetTone(8.5, 10) === 'warn' && botBudgetTone(10, 10) === 'err', 'botBudgetTone maps ok/warn/err thresholds')
assert(fmtUsd(2.5) === '$2.50' && fmtUsd(-1) === '$0.00' && fmtUsd(Number.NaN) === '$0.00', 'fmtUsd formats cleanly and guards NaN/negative')
assert(fmtDeploymentBadge('heavy').tone === 'warn' && fmtDeploymentBadge('light').tone === 'muted', 'deployment badges distinguish light and heavy')
assert(
  fmtExposureBadge('internet-facing').tone === 'warn' &&
    fmtExposureBadge('internal').tone === 'ok' &&
    fmtExposureBadge('unknown').tone === 'warn',
  'exposure badges highlight internet-facing and unknown fail-closed'
)
assert(
  fmtMemoryBadge('read_main', true).label.includes('read-only') &&
    fmtMemoryBadge('isolated', true).tone === 'warn' &&
    fmtMemoryBadge('isolated', false, true).tone === 'err' &&
    fmtMemoryBadge('isolated', false).tone === 'ok' &&
    isBotsRouteMissing(404) &&
    !isBotsRouteMissing(500),
  'memory badges fail-safe on read/write flags and 404 fallback detection behaves cleanly'
)

// Approval push bot_id mapping (non-bot stays undefined)
const botAppr = rawToApproval({
  request_id: 'r-bot',
  tool_name: 'write_file',
  description: 'write workspace/out.txt',
  created_at: 1700000000,
  bot_id: 'curator'
})
const ownerAppr = rawToApproval({
  request_id: 'r-own',
  tool_name: 'write_file',
  description: 'write notes.txt',
  created_at: 1700000000
})
assert(
  botAppr !== null &&
    botAppr.botId === 'curator' &&
    ownerAppr !== null &&
    !('botId' in ownerAppr),
  'rawToApproval maps bot_id onto ApprovalRequest.botId while leaving non-bot requests byte-identical'
)

// Mini-Armilla visual tags, local vs API backend classification, auto-slug, and starter archetypes
const parsedVis = parseBotVisualsFromTags(['daily', 'armilla:viridis', 'ring:keplerian', 'digest'])
assert(
  parsedVis.pigment === 'viridis' &&
    parsedVis.geometry === 'keplerian' &&
    parsedVis.userTags.join(',') === 'daily,digest' &&
    isBotVisualTag('armilla:viridis') &&
    isBotVisualTag('ring:astrolabe') &&
    !isBotVisualTag('armilla:invalid') &&
    !isBotVisualTag('daily'),
  'parseBotVisualsFromTags extracts valid Codex pigment/geometry and strips visual tags from userTags'
)
assert(
  mergeBotVisualTags(['daily', 'armilla:sanguine', 'daily'], 'caerula', 'astrolabe').join(',') ===
    'daily,armilla:caerula,ring:astrolabe' &&
    mergeBotVisualTags(['daily'], null, null).join(',') === 'daily',
  'mergeBotVisualTags deduplicates user tags, replaces stale visual tags, and omits unset visuals'
)
const visBot = {
  ...roster.bots[0],
  tags: ['daily', 'armilla:amethyst', 'ring:astrolabe']
}
assert(
  effectiveBotPigment(visBot) === 'amethyst' &&
    effectiveBotGeometry(visBot) === 'astrolabe' &&
    botTagsList([visBot]).join(',') === 'daily' &&
    botFormDraftFromSummary(visBot).armillaPigment === 'amethyst' &&
    botFormDraftFromSummary(visBot).armillaGeometry === 'astrolabe' &&
    botFormDraftFromSummary(visBot).tagsText === 'daily',
  'visual tags round-trip cleanly through botFormDraftFromSummary and stay hidden from user tag filters'
)
assert(
  isLocalBotBackend('local', 'local') &&
    isLocalBotBackend('ollama', '') &&
    isLocalBotBackend('llama_cpp', 'local') &&
    isLocalBotBackend('4090', 'local') &&
    !isLocalBotBackend('anthropic', 'api') &&
    !isLocalBotBackend('openai', 'api') &&
    !isLocalBotBackend('glm', '') &&
    !isLocalBotBackend('qwen', 'api'),
  'isLocalBotBackend distinguishes local free runtimes from metered API backends'
)
assert(
  slugifyBotId('Inbox Triage!!') === 'inbox-triage' &&
    slugifyBotId('  CI_Guardian 2  ') === 'ci_guardian-2' &&
    isValidBotId(slugifyBotId('Daily Digest · Morning')),
  'slugifyBotId generates valid lowercase Prometheus bot slugs from display names'
)
const allArchetypesValid =
  BOT_STARTER_ARCHETYPES.length === 4 &&
  BOT_STARTER_ARCHETYPES.every((a) => {
    const d = botDraftFromArchetype(a)
    if (validateBotFormDraft(d, 'create') !== null) return false
    const built = buildBotPayload(d, 'create')
    return (
      built.id === a.id &&
      built.exposure === 'internal' &&
      built.memory === 'isolated' &&
      Array.isArray(built.tags) &&
      (built.tags as string[]).includes(`armilla:${a.pigment}`) &&
      (built.tags as string[]).includes(`ring:${a.geometry}`)
    )
  })
const apiZeroRejected =
  validateBotFormDraft(
    { ...draft, modelBackend: 'anthropic', modelPlan: 'api', spendDailyUsd: '0' },
    'create'
  )?.includes('positive daily spend cap') === true
assert(
  allArchetypesValid && apiZeroRejected,
  'all starter archetypes pass create validation with safe isolated defaults and API bots require positive USD cap'
)

// Per-bot mcp_tools parsing, validation, and backward-compatible payload emission
const botWithMcp = parseBotSummary({
  id: 'mail-triage',
  name: 'Mail Triage',
  exposure: 'internal',
  memory: 'isolated',
  profile: 'research',
  enabled: true,
  workspace: '/tmp/ws',
  model: { backend: 'local', plan: 'local', model: null },
  limits: { spend_daily_usd: 5, max_turns_per_run: 12 },
  allowed_tools: [],
  mcp_tools: ['mcp__gmail__list_messages'],
  extra_critical: { tools: [], commands: [], paths: [] },
  routines: []
})
assert(
  botWithMcp !== null && botWithMcp.mcp_tools.join(',') === 'mcp__gmail__list_messages',
  'parseBotSummary parses mcp_tools cleanly'
)
const internalDraft = { ...draft, exposure: 'internal' as const }
const mcpCreatePayload = buildBotPayload(
  { ...internalDraft, mcpTools: ['mcp__gmail__list_messages', 'mcp__gmail__list_messages'] },
  'create'
)
const noMcpCreatePayload = buildBotPayload({ ...internalDraft, mcpTools: [] }, 'create')
const clearMcpEditPayload = buildBotPayload({ ...internalDraft, mcpTools: [] }, 'edit', {
  initialMcpTools: ['mcp__gmail__list_messages']
})
const switchExposureClearPayload = buildBotPayload(
  { ...draft, exposure: 'internet-facing', mcpTools: [] },
  'edit',
  { initialMcpTools: ['mcp__gmail__list_messages'] }
)
assert(
  Array.isArray(mcpCreatePayload.mcp_tools) &&
    (mcpCreatePayload.mcp_tools as string[]).join(',') === 'mcp__gmail__list_messages' &&
    !('mcp_tools' in noMcpCreatePayload) &&
    Array.isArray(clearMcpEditPayload.mcp_tools) &&
    (clearMcpEditPayload.mcp_tools as string[]).length === 0 &&
    Array.isArray(switchExposureClearPayload.mcp_tools) &&
    (switchExposureClearPayload.mcp_tools as string[]).length === 0,
  'buildBotPayload emits deduplicated mcp_tools when assigned, omits when empty for older daemons, and sends [] when clearing or switching to internet-facing'
)
assert(
  validateBotFormDraft(
    { ...draft, exposure: 'internet-facing', profile: 'minimal', mcpTools: ['mcp__gmail__list_messages'] },
    'create'
  )?.includes('MCP connector tools') === true,
  'validateBotFormDraft refuses MCP connector tools on internet-facing bots'
)

// Phase 2: approval_mode, pending_approvals_count, always_ask / unattended approval push
const askBot = parseBotSummary({
  id: 'ops-ask',
  name: 'Ops Ask',
  exposure: 'internal',
  memory: 'isolated',
  approval_mode: 'ask',
  pending_approvals_count: 2,
  profile: 'coder',
  enabled: true,
  workspace: '/tmp/ws',
  model: { backend: 'local', plan: 'local', model: null },
  limits: { spend_daily_usd: 5, max_turns_per_run: 12 },
  allowed_tools: [],
  extra_critical: { tools: [], commands: [], paths: [] },
  routines: []
})
const askInetBot = parseBotSummary({
  id: 'inet-ask',
  name: 'Inet Ask',
  exposure: 'internet-facing',
  memory: 'isolated',
  approval_mode: 'ask',
  profile: 'minimal',
  enabled: true,
  workspace: '/tmp/ws',
  model: { backend: 'local', plan: 'local', model: null },
  limits: { spend_daily_usd: 5, max_turns_per_run: 12 },
  allowed_tools: ['read_file'],
  extra_critical: { tools: [], commands: [], paths: [] },
  routines: []
})
assert(
  askBot !== null &&
    askBot.approval_mode === 'ask' &&
    askBot.pending_approvals_count === 2 &&
    askInetBot !== null &&
    askInetBot.approval_mode === 'fail' &&
    fmtApprovalModeBadge('ask').tone === 'ok' &&
    fmtApprovalModeBadge('fail').tone === 'muted',
  'parseBotSummary reads approval_mode + pending_approvals_count and fails closed to fail on internet-facing bots'
)
const internalDraftP2 = { ...draft, exposure: 'internal' as const }
const askPayload = buildBotPayload({ ...internalDraftP2, approvalMode: 'ask' }, 'create')
const failPayload = buildBotPayload({ ...internalDraftP2, approvalMode: 'fail' }, 'create')
const resetAskPayload = buildBotPayload({ ...internalDraftP2, approvalMode: 'fail' }, 'edit', {
  initialApprovalMode: 'ask'
})
assert(
  askPayload.approval_mode === 'ask' &&
    !('approval_mode' in failPayload) &&
    resetAskPayload.approval_mode === 'fail',
  'buildBotPayload emits approval_mode when ask, omits fail for older daemons, and sends fail when resetting'
)
assert(
  validateBotFormDraft(
    { ...draft, exposure: 'internet-facing', profile: 'minimal', approvalMode: 'ask' },
    'create'
  )?.includes('fail closed') === true,
  'validateBotFormDraft refuses approval_mode=ask on internet-facing bots'
)
const alwaysAskPush = rawToApproval({
  request_id: 'r-aa',
  tool_name: 'mcp__paypal__send_money',
  description: 'Send $50',
  created_at: 1700000000,
  bot_id: 'ops-ask',
  always_ask: true,
  unattended: true,
  once_only: true,
  critical: true
})
assert(
  alwaysAskPush !== null &&
    alwaysAskPush.alwaysAsk === true &&
    alwaysAskPush.unattended === true &&
    alwaysAskPush.onceOnly === true &&
    ownerAppr !== null &&
    !('alwaysAsk' in ownerAppr) &&
    !('unattended' in ownerAppr),
  'rawToApproval maps always_ask and unattended flags while leaving ordinary requests byte-identical'
)

// Static security invariants on BotsPanel, BotEditorForm, and rest.ts
const panelSrc = readFileSync('src/renderer/src/components/BotsPanel.tsx', 'utf8')
const editorSrc = readFileSync('src/renderer/src/components/BotEditorForm.tsx', 'utf8')
const restSrc = readFileSync('src/main/connection/rest.ts', 'utf8')
assert(
  panelSrc.includes('confirmRevokeBotId') &&
    panelSrc.includes('rosterReqRef') &&
    panelSrc.includes('detailReqRef') &&
    panelSrc.includes('runningByBot') &&
    panelSrc.includes('deletingBotId') &&
    panelSrc.includes('revokingBotId') &&
    panelSrc.includes('grantBusyKey') &&
    panelSrc.includes('revokeBotGrants(detail.bot.id)') &&
    panelSrc.includes('pendingGrantPromote') &&
    panelSrc.includes('botGrantRunModePath') &&
    panelSrc.includes('botBrowserSessionPath') &&
    panelSrc.includes('botBrowserSignInPath') &&
    panelSrc.includes('browserBusyByBot') &&
    panelSrc.includes('botTriggersPath') &&
    panelSrc.includes('pendingEnable') &&
    panelSrc.includes('pendingPurge') &&
    panelSrc.includes('pendingSkillAttach') &&
    panelSrc.includes('bot-teach-drawer') &&
    editorSrc.includes('parseBotConfirmChallenge') &&
    editorSrc.includes('confirm_token') &&
    editorSrc.includes('bot-triggers-editor') &&
    editorSrc.includes('bot-delegation-editor') &&
    restSrc.includes('isBotsConfirmablePath') &&
    restSrc.includes('isBotRunPath'),
  'BotsPanel, BotEditorForm, and rest.ts enforce server confirm_token flows, per-bot async scoping, grant run-mode confirm gate, and bot run timeouts'
)

// Phase 3: Bot skills parsing, validation, merging, and v0.10.4-compatible payload emission
const skillsBot = parseBotSummary({
  ...roster.bots[0],
  skills: ['triage-pr', 'Triage-PR', ' ', 'deploy-staging']
})
assert(
  skillsBot !== null &&
    skillsBot.skills.join(',') === 'triage-pr,deploy-staging' &&
    normalizeBotSkills(['a', 'A', 'b']).join(',') === 'a,b' &&
    mergeBotSkill(['triage-pr'], 'TRIAGE-PR').join(',') === 'triage-pr' &&
    mergeBotSkill(['triage-pr'], 'commit').join(',') === 'triage-pr,commit',
  'parseBotSummary, normalizeBotSkills, and mergeBotSkill deduplicate bot skills case-insensitively'
)

assert(
  isValidBotSkillName('triage-pr') &&
    isValidBotSkillName('Deploy Staging') &&
    !isValidBotSkillName('../etc/passwd') &&
    !isValidBotSkillName('sub/skill') &&
    !isValidBotSkillName('line1\nline2') &&
    validateBotFormDraft({ ...draft, skills: ['../bad'] }, 'create')?.includes('Invalid skill name') === true &&
    validateBotFormDraft(
      { ...draft, skills: Array.from({ length: 65 }, (_, i) => `skill-${i}`) },
      'create'
    )?.includes('at most 64 skills') === true,
  'validateBotFormDraft enforces strict skill name rules and 64-skill cap'
)

const createNoSkills = buildBotPayload({ ...draft, skills: [] }, 'create')
const createWithSkills = buildBotPayload({ ...draft, skills: ['commit', 'Commit', 'triage-pr'] }, 'create')
assert(
  !('skills' in createNoSkills) &&
    Array.isArray(createWithSkills.skills) &&
    (createWithSkills.skills as string[]).join(',') === 'commit,triage-pr',
  'buildBotPayload omits empty skills on create (v0.10.4 compat) and emits deduplicated skills when selected'
)

const editUnchangedEmpty = buildBotPayload({ ...draft, skills: [] }, 'edit', { initialSkills: [] })
const editClearedSkills = buildBotPayload({ ...draft, skills: [] }, 'edit', { initialSkills: ['commit'] })
assert(
  !('skills' in editUnchangedEmpty) &&
    Array.isArray(editClearedSkills.skills) &&
    (editClearedSkills.skills as string[]).length === 0,
  'buildBotPayload omits empty skills on edit when unchanged, and sends skills: [] when clearing previously assigned skills'
)

// Phase 4: Bot browser domain validation, session path checks, status parsing & backward-compatible payload emission
assert(
  isAllowedDaemonPath(botBrowserSessionPath('webbot')) &&
    isAllowedDaemonPath(botBrowserSignInPath('webbot')) &&
    botBrowserSessionPath('WebBot') === '/api/bots/webbot/browser-session' &&
    botBrowserSignInPath('WebBot') === '/api/bots/webbot/browser-session/sign-in',
  'bot browser-session and sign-in paths are normalized and pass isAllowedDaemonPath'
)

const domParsed = parseBrowserDomainsText('GitHub.com, *.linear.app, github.com')
assert(
  domParsed.valid.join(',') === 'github.com,*.linear.app' &&
    domParsed.invalid.length === 0 &&
    normalizeBrowserDomain('localhost') === null &&
    normalizeBrowserDomain('127.0.0.1') === null &&
    normalizeBrowserDomain('127.0.0.0x1') === null &&
    normalizeBrowserDomain('0x7f.0x0.0x0.0x1') === null &&
    normalizeBrowserDomain('169.254.169.0xfe') === null &&
    normalizeBrowserDomain('169.254.169.254') === null &&
    normalizeBrowserDomain('https://github.com') === null &&
    normalizeBrowserDomain('*.com') === null &&
    normalizeBrowserDomain('printer.local') === null,
  'normalizeBrowserDomain and parseBrowserDomainsText enforce strict public domain fencing'
)

const botWithBrowser = parseBotSummary({
  ...botWithMcp,
  browser: { enabled: true, persistent: true, allowed_domains: ['GitHub.com', 'localhost', '*.linear.app'] }
})
const bStatus = parseBotBrowserSessionStatus({
  bot_id: 'mail-triage',
  enabled: true,
  persistent: true,
  allowed_domains: ['github.com'],
  profile_exists: true,
  has_session_data: true,
  playwright_available: true,
  sign_in_active: false
})
assert(
  botWithBrowser !== null &&
    botWithBrowser.browser.enabled === true &&
    botWithBrowser.browser.persistent === true &&
    botWithBrowser.browser.allowed_domains.join(',') === 'github.com,*.linear.app' &&
    bStatus !== null &&
    bStatus.has_session_data === true,
  'parseBotSummary and parseBotBrowserSessionStatus parse browser config and session status cleanly'
)

const noBrowserPayload = buildBotPayload({ ...internalDraft, browserEnabled: false }, 'create')
const onBrowserPayload = buildBotPayload(
  {
    ...internalDraft,
    browserEnabled: true,
    browserPersistent: true,
    browserDomainsText: 'github.com, *.linear.app'
  },
  'create'
)
const disableBrowserPayload = buildBotPayload(
  { ...internalDraft, browserEnabled: false, browserPersistent: false, browserDomainsText: '' },
  'edit',
  { initialBrowserEnabled: true }
)
assert(
  !('browser' in noBrowserPayload) &&
    typeof onBrowserPayload.browser === 'object' &&
    onBrowserPayload.browser !== null &&
    (onBrowserPayload.browser as { enabled?: boolean; persistent?: boolean; allowed_domains?: string[] }).enabled === true &&
    (onBrowserPayload.browser as { persistent?: boolean }).persistent === true &&
    (onBrowserPayload.browser as { allowed_domains?: string[] }).allowed_domains?.join(',') === 'github.com,*.linear.app' &&
    (disableBrowserPayload.browser as { enabled?: boolean })?.enabled === false &&
    validateBotFormDraft(
      { ...internalDraft, browserEnabled: true, browserDomainsText: '' },
      'create'
    )?.includes('at least one allowed public HTTPS domain') === true &&
    validateBotFormDraft(
      { ...draft, exposure: 'internet-facing', profile: 'minimal', browserEnabled: true, browserDomainsText: 'github.com' },
      'create'
    )?.includes('Internet-facing bots cannot enable browser') === true,
  'buildBotPayload emits browser cleanly, omits when disabled for older daemons, and validateBotFormDraft enforces domain fence & internal-only rule'
)

// Local-first bot powers: workspace files paths/parsers, folder triggers, wake catch-up & operational telemetry
assert(
  isAllowedDaemonPath(botFilesPath('Research_Bot')) &&
    isAllowedDaemonPath(botFilesPath('Research_Bot', 'reports/daily summary.md')) &&
    isAllowedDaemonPath(botFileReadPath('Research_Bot', 'reports/daily summary.md')) &&
    isAllowedDaemonPath(botFileReadPath('Research_Bot', 'v1..v2.diff')) &&
    !isAllowedDaemonPath(botFileReadPath('Research_Bot', '../etc/passwd')) &&
    !isAllowedDaemonPath(botFilesPath('Research_Bot', 'sub/../../etc')) &&
    !isAllowedDaemonPath(botFileReadPath('Research_Bot', '/etc/passwd')) &&
    botFilesPath('Research_Bot') === '/api/bots/research_bot/files' &&
    botFilesPath('Research_Bot', 'sub/dir') === '/api/bots/research_bot/files?path=sub%2Fdir' &&
    botFileReadPath('Research_Bot', 'a b.txt') === '/api/bots/research_bot/files/read?path=a%20b.txt' &&
    botFileReadPath('Research_Bot', 'v1..v2.diff') === '/api/bots/research_bot/files/read?path=v1%2E%2Ev2.diff',
  'botFilesPath and botFileReadPath normalize bot id, encode safe filenames including .., and keep traversal blocked by isAllowedDaemonPath'
)

assert(
  isValidWatchFolderGlob('*.pdf') &&
    isValidWatchFolderGlob('invoice_*.csv') &&
    !isValidWatchFolderGlob('') &&
    !isValidWatchFolderGlob('sub/*.pdf') &&
    !isValidWatchFolderGlob('a\\b.pdf') &&
    !isValidWatchFolderGlob('..') &&
    fmtFileSize(0) === '0 B' &&
    fmtFileSize(512) === '512 B' &&
    fmtFileSize(2048) === '2.0 KB' &&
    fmtFileSize(2 * 1024 * 1024) === '2.0 MB',
  'isValidWatchFolderGlob rejects path separators/traversal and fmtFileSize formats byte counts cleanly'
)

const wsFiles = parseBotWorkspaceFiles({
  workspace: '/tmp/ws',
  path: 'reports',
  truncated: false,
  entries: [
    { name: 'archive', type: 'dir', size: 0, mtime: 100 },
    { name: 'summary.md', type: 'file', size: 1234, mtime: 200 },
    { name: '..', type: 'dir', size: 0, mtime: 0 },
    { name: 'bad/name', type: 'file', size: 10, mtime: 0 },
    { name: '', type: 'file', size: 10, mtime: 0 }
  ]
})
const wsRead = parseBotWorkspaceFileRead({
  path: 'reports/summary.md',
  size: 1234,
  binary: false,
  truncated: true,
  content: '# Daily Summary'
})
const wsBinary = parseBotWorkspaceFileRead({
  path: 'reports/chart.png',
  size: 4096,
  binary: true,
  truncated: false,
  content: ''
})
assert(
  wsFiles !== null &&
    wsFiles.path === 'reports' &&
    wsFiles.entries.length === 2 &&
    wsFiles.entries[0].type === 'dir' &&
    wsFiles.entries[1].size === 1234 &&
    wsRead !== null &&
    wsRead.truncated === true &&
    wsRead.content === '# Daily Summary' &&
    wsBinary !== null &&
    wsBinary.binary === true &&
    parseBotWorkspaceFiles(null) === null &&
    parseBotWorkspaceFileRead({ size: 5 }) === null,
  'parseBotWorkspaceFiles and parseBotWorkspaceFileRead parse valid responses and reject malformed payloads'
)

const rosterWithTelemetry = parseBotsRoster({
  bots: [],
  local_queue: { interactive_active: 1, background_active: 1, background_waiting: 2, max_concurrent_bg: 1 },
  runs_summary: {
    window_hours: 24,
    total: 5,
    completed: 4,
    failed: 1,
    timed_out: 0,
    budget_exceeded: 0,
    cancelled: 0,
    paused: 0,
    catch_up: 2,
    cost_usd: 0.125
  }
})
const rosterLegacy = parseBotsRoster({ bots: [] })
assert(
  rosterWithTelemetry.local_queue?.background_waiting === 2 &&
    rosterWithTelemetry.local_queue?.interactive_active === 1 &&
    rosterWithTelemetry.runs_summary?.total === 5 &&
    rosterWithTelemetry.runs_summary?.catch_up === 2 &&
    rosterLegacy.local_queue === undefined &&
    rosterLegacy.runs_summary === undefined,
  'parseBotsRoster parses local_queue and runs_summary while staying undefined on older daemons'
)

const detailWithPower = parseBotDetail({
  bot: {
    ...botWithMcp,
    routines: [
      { id: 'morning', schedule: '0 9 * * *', prompt: 'Brief me', enabled: true, missed_policy: 'run_once', missed_window_hours: 12 }
    ],
    watch_folders: [
      { id: 'drop', path: '/tmp/drop', glob: '*.pdf', prompt: 'Triage PDF', cooldown_seconds: 45, enabled: true }
    ]
  },
  grants: [],
  recent_spend: [],
  recent_runs: [
    {
      bot_id: 'mail-triage',
      run_id: 'run-1',
      routine_id: 'morning',
      status: 'completed',
      catch_up: true,
      cost_usd: 0,
      started_at: 1797650000,
      finished_at: 1797650060
    }
  ]
})
assert(
  detailWithPower !== null &&
    detailWithPower.bot.routines[0].missed_policy === 'run_once' &&
    detailWithPower.bot.routines[0].missed_window_hours === 12 &&
    detailWithPower.bot.watch_folders.length === 1 &&
    detailWithPower.bot.watch_folders[0].cooldown_seconds === 45 &&
    detailWithPower.recent_runs.length === 1 &&
    detailWithPower.recent_runs[0].catch_up === true,
  'parseBotDetail parses routine wake catch-up, watch_folders, and recent_runs cleanly'
)

const skipRoutineCapOffPayload = buildBotPayload(
  {
    ...internalDraft,
    routines: [{ id: 'daily', schedule: '0 9 * * *', prompt: 'Hi', enabled: true, missedPolicy: 'skip', missedWindowHours: '6' }]
  },
  'create'
)
const skipRoutineCapOnPayload = buildBotPayload(
  {
    ...internalDraft,
    routines: [{ id: 'daily', schedule: '0 9 * * *', prompt: 'Hi', enabled: true, missedPolicy: 'skip', missedWindowHours: '6' }]
  },
  'create',
  { wakeCatchupSupported: true }
)
const wakeRoutinePayload = buildBotPayload(
  {
    ...internalDraft,
    routines: [{ id: 'daily', schedule: '0 9 * * *', prompt: 'Hi', enabled: true, missedPolicy: 'run_once', missedWindowHours: '12' }]
  },
  'create',
  { wakeCatchupSupported: true }
)
const badWakeWindowErr = validateBotFormDraft(
  {
    ...internalDraft,
    routines: [{ id: 'daily', schedule: '0 9 * * *', prompt: 'Hi', enabled: true, missedPolicy: 'run_once', missedWindowHours: '99' }]
  },
  'create'
)
const skipRoutineCapOffOut = (skipRoutineCapOffPayload.routines as Record<string, unknown>[])[0]
const skipRoutineCapOnOut = (skipRoutineCapOnPayload.routines as Record<string, unknown>[])[0]
const wakeRoutineOut = (wakeRoutinePayload.routines as Record<string, unknown>[])[0]
assert(
  !('missed_policy' in skipRoutineCapOffOut) &&
    !('missed_window_hours' in skipRoutineCapOffOut) &&
    skipRoutineCapOnOut.missed_policy === 'skip' &&
    skipRoutineCapOnOut.missed_window_hours === 6 &&
    wakeRoutineOut.missed_policy === 'run_once' &&
    wakeRoutineOut.missed_window_hours === 12 &&
    badWakeWindowErr?.includes('1 and 72') === true,
  'routine missed_policy omits skip when capability is off, sends skip + window when wakeCatchupSupported is on, emits run_once + window, and validates 1..72 range'
)

const noWatchPayload = buildBotPayload({ ...internalDraft, watchFolders: [] }, 'create')
const withWatchPayload = buildBotPayload(
  {
    ...internalDraft,
    watchFolders: [
      { id: 'receipts', path: '~/Downloads/receipts', glob: '*.pdf', prompt: 'Log receipt', cooldownSeconds: '60', enabled: true }
    ]
  },
  'create'
)
const clearedWatchPayload = buildBotPayload({ ...internalDraft, watchFolders: [] }, 'edit', {
  initialWatchFoldersCount: 1
})
assert(
  !('watch_folders' in noWatchPayload) &&
    Array.isArray(withWatchPayload.watch_folders) &&
    (withWatchPayload.watch_folders as Record<string, unknown>[]).length === 1 &&
    Array.isArray(clearedWatchPayload.watch_folders) &&
    (clearedWatchPayload.watch_folders as unknown[]).length === 0,
  'buildBotPayload omits empty watch_folders on create, emits configured triggers, and sends [] when clearing on edit'
)

assert(
  validateBotFormDraft(
    {
      ...draft,
      exposure: 'internet-facing',
      profile: 'minimal',
      watchFolders: [{ id: 'drop', path: '/tmp/drop', glob: '*', prompt: 'Check', cooldownSeconds: '30', enabled: true }]
    },
    'create'
  )?.includes('Internet-facing bots cannot use local folder triggers') === true &&
    validateBotFormDraft(
      {
        ...internalDraft,
        watchFolders: [{ id: 'drop', path: 'relative/path', glob: '*', prompt: 'Check', cooldownSeconds: '30', enabled: true }]
      },
      'create'
    )?.includes('absolute path (or start with ~)') === true &&
    validateBotFormDraft(
      {
        ...internalDraft,
        watchFolders: [{ id: 'drop', path: '/tmp/drop', glob: '../bad', prompt: 'Check', cooldownSeconds: '30', enabled: true }]
      },
      'create'
    )?.includes('filename-only pattern') === true &&
    validateBotFormDraft(
      {
        ...internalDraft,
        watchFolders: [{ id: 'drop', path: '/tmp/drop', glob: '*', prompt: 'Check', cooldownSeconds: '2', enabled: true }]
      },
      'create'
    )?.includes('10 and 86400') === true,
  'validateBotFormDraft enforces internal-only watch_folders, absolute/~/ paths, safe globs, and cooldown bounds'
)

const authGuardIdx = panelSrc.indexOf('if (authError) return <NotAuthorized what="bots" />')
const afterAuthGuard = authGuardIdx >= 0 ? panelSrc.slice(authGuardIdx) : ''
assert(
  panelSrc.includes('filesReqRef') &&
    panelSrc.includes('previewReqRef') &&
    panelSrc.includes('bot-workspace-files-card') &&
    panelSrc.includes('bot-watch-folders-card') &&
    panelSrc.includes('bots-operational-telemetry') &&
    panelSrc.includes('bot-recent-runs-card') &&
    editorSrc.includes('missedPolicy') &&
    editorSrc.includes('watchFolders') &&
    authGuardIdx > 0 &&
    !/\buse(State|Effect|Memo|Callback|Ref)\s*\(/.test(afterAuthGuard),
  'BotsPanel and BotEditorForm wire files/watch-folders/wake-catch-up/telemetry cleanly and keep all React hooks before authError return'
)

// Embedded Bot Chat: session parsing, thread classification, ordering, isolation, and UI wiring invariants
assert(
  parseBotSessionId('bot:distribution-ops:main')?.botId === 'distribution-ops' &&
    parseBotSessionId('bot:distribution-ops:main')?.suffix === 'main' &&
    parseBotSessionId('bot:ops:routine-morning-scoreboard')?.suffix === 'routine-morning-scoreboard' &&
    parseBotSessionId('bot:ops:trigger-gh-1')?.suffix === 'trigger-gh-1' &&
    parseBotSessionId('bot:ops-2:main')?.botId === 'ops-2' &&
    parseBotSessionId('bot:ops:') === null &&
    parseBotSessionId('bot::main') === null &&
    parseBotSessionId('bot:../bad:main') === null &&
    parseBotSessionId('normal-session-123') === null,
  'parseBotSessionId strictly parses bot:<id>:<suffix> and rejects malformed or non-bot session ids'
)

assert(
  botThreadKindAndLabel('main').kind === 'main' &&
    botThreadKindAndLabel('main').label === 'Main chat' &&
    botThreadKindAndLabel('routine-morning-scoreboard').kind === 'routine' &&
    botThreadKindAndLabel('routine-morning-scoreboard').label === 'Routine · morning-scoreboard' &&
    botThreadKindAndLabel('trigger-webhook-1').kind === 'trigger' &&
    botThreadKindAndLabel('trigger-webhook-1').label === 'Trigger · webhook-1' &&
    botThreadKindAndLabel('handoff-abc').kind === 'handoff' &&
    botThreadKindAndLabel('handoff-abc').label === 'Handoff · abc' &&
    botThreadKindAndLabel('custom-thread').kind === 'other' &&
    botThreadKindAndLabel('custom-thread').label === 'custom-thread',
  'botThreadKindAndLabel classifies main, routine, trigger, handoff, and custom bot suffixes cleanly'
)

const threads = botThreadsForBot('ops', [
  { id: 'bot:ops-2:main', messageCount: 99, lastActive: 1_766_100_000_000 },
  { id: 'bot:ops:routine-older', messageCount: 4, lastActive: 1_766_000_000_000 },
  { id: 'bot:ops:trigger-newer', messageCount: 2, lastActive: 1_766_050_000_000 },
  { id: 'bot:ops:main', messageCount: 7, lastActive: 1_765_900_000_000 },
  { id: 'normal-chat', messageCount: 12, lastActive: 1_766_200_000_000 }
])
const emptyThreads = botThreadsForBot('fresh-bot', [])
assert(
  threads.length === 3 &&
    threads[0].sessionId === 'bot:ops:main' &&
    threads[0].messageCount === 7 &&
    threads[1].sessionId === 'bot:ops:trigger-newer' &&
    threads[2].sessionId === 'bot:ops:routine-older' &&
    emptyThreads.length === 1 &&
    emptyThreads[0].sessionId === 'bot:fresh-bot:main' &&
    emptyThreads[0].label === 'Main chat' &&
    botThreadsForBot('', []).length === 0 &&
    botThreadsForBot('../bad', []).length === 0,
  'botThreadsForBot puts Main chat first, sorts non-main threads by lastActive recency, isolates prefix-colliding bot ids, and rejects invalid ids'
)

const isoThreads = botThreadsForBot('ops', [
  { id: 'bot:ops:routine-b', messageCount: 1, updatedAt: '2026-12-18T09:00:00Z' },
  { id: 'bot:ops:routine-a', messageCount: 1, updatedAt: '2026-12-19T08:00:00Z' }
])
assert(
  isoThreads.length === 3 &&
    isoThreads[1].sessionId === 'bot:ops:routine-a' &&
    isoThreads[2].sessionId === 'bot:ops:routine-b',
  'botThreadsForBot also supports updatedAt ISO timestamps as a recency fallback'
)

assert(
  botModelSummaryLabel({ model: { backend: 'local', plan: 'local', model: 'OAra-Armilla-9B-v0.1' } }) ===
    'local · OAra-Armilla-9B-v0.1' &&
    botModelSummaryLabel({ model: { backend: 'anthropic', plan: 'api', model: null } }) === 'anthropic' &&
    botModelSummaryLabel({ model: { backend: '', plan: '', model: null } }) === 'local',
  'botModelSummaryLabel formats configured bot backend and model cleanly'
)

const chatShellSrc = readFileSync('src/renderer/src/components/ChatShell.tsx', 'utf8')
const mainViewSrc = readFileSync('src/renderer/src/components/MainView.tsx', 'utf8')
const authReturnIdx = panelSrc.indexOf('if (authError) return <NotAuthorized what="bots" />')
const lastHookIdx = Math.max(panelSrc.lastIndexOf('useMemo('), panelSrc.lastIndexOf('useEffect('))
assert(
  authReturnIdx > lastHookIdx &&
    panelSrc.includes("useState<'chat' | 'config'>('chat')") &&
    panelSrc.includes('bot-embedded-chat') &&
    panelSrc.includes('embeddedBot={embeddedBotContext}') &&
    panelSrc.includes('onVisibleSessionChange') &&
    chatShellSrc.includes('if (embeddedBot?.disabledReason) return') &&
    mainViewSrc.includes('onVisibleSessionChange={onBotsVisibleSessionChange}') &&
    mainViewSrc.includes("view === 'bots' ? activeBotSessionId : null") &&
    mainViewSrc.includes("window.beacon?.session.setActive(active ?? '')") &&
    mainViewSrc.includes('currentDictateTarget'),
  'BotsPanel keeps hooks before authError return, defaults to embedded ChatShell with send guards, and syncs active session & surface-pinned dictation in MainView'
)

// Phase 5: Bot triggers & scoped delegates_to validation, parsing, and backward-compatible payload emission
assert(
  isAllowedDaemonPath(botTriggersPath('triage')) && botTriggersPath('Triage') === '/api/bots/triage/triggers',
  'botTriggersPath normalizes bot_id and passes isAllowedDaemonPath'
)

const botWithPhase5 = parseBotSummary({
  ...botWithMcp,
  delegates_to: ['researcher', 'mail-triage', 'INVALID ID'],
  triggers: [
    {
      id: 'gh-issues',
      kind: 'webhook',
      enabled: true,
      secret_env: 'GITHUB_WEBHOOK_SECRET',
      signature_header: 'X-Hub-Signature-256',
      prompt_template: 'Triage issue.',
      rate_limit_per_minute: 12,
      allowed_events: ['issues.opened']
    }
  ]
})
const trigStatus = parseBotTriggersStatus({
  bot_id: 'mail-triage',
  triggers: [
    {
      id: 'gh-issues',
      kind: 'webhook',
      enabled: true,
      secret_env: 'GITHUB_WEBHOOK_SECRET',
      webhook_path: '/api/bots/mail-triage/triggers/gh-issues',
      secret_configured: true,
      prompt_template: 'Triage issue.',
      rate_limit_per_minute: 12
    }
  ],
  recent: [
    {
      event_id: 'ev1',
      bot_id: 'mail-triage',
      trigger_id: 'gh-issues',
      kind: 'webhook',
      event_type: 'issues.opened',
      ts: 1700000000,
      status: 'completed'
    }
  ]
})
assert(
  botWithPhase5 !== null &&
    botWithPhase5.delegates_to.join(',') === 'researcher' &&
    botWithPhase5.triggers.length === 1 &&
    trigStatus !== null &&
    trigStatus.triggers[0].secret_configured === true &&
    trigStatus.recent.length === 1,
  'parseBotSummary and parseBotTriggersStatus parse delegates_to and triggers cleanly and drop self/invalid targets'
)

const noP5Payload = buildBotPayload({ ...internalDraft, delegatesTo: [], triggers: [] }, 'create')
const p5Payload = buildBotPayload(
  {
    ...internalDraft,
    delegatesTo: ['researcher'],
    triggers: [
      {
        id: 'gh-hook',
        kind: 'webhook',
        enabled: true,
        promptTemplate: 'Triage incoming webhook.',
        rateLimitPerMinute: '10',
        secretEnv: 'GH_HOOK_SECRET',
        signatureHeader: 'X-Hub-Signature-256',
        replayWindowSeconds: '300',
        requireTimestamp: true,
        allowedEventsText: 'issues.opened',
        platform: 'slack',
        channelId: '',
        senderAllowlistText: '',
        mentionOnly: true,
        prefix: ''
      }
    ]
  },
  'create'
)
const clearP5Payload = buildBotPayload({ ...internalDraft, delegatesTo: [], triggers: [] }, 'edit', {
  initialDelegatesTo: ['researcher'],
  initialTriggersCount: 1
})
assert(
  !('delegates_to' in noP5Payload) &&
    !('triggers' in noP5Payload) &&
    Array.isArray(p5Payload.delegates_to) &&
    (p5Payload.delegates_to as string[]).join(',') === 'researcher' &&
    Array.isArray(p5Payload.triggers) &&
    (p5Payload.triggers as unknown[]).length === 1 &&
    Array.isArray(clearP5Payload.delegates_to) &&
    (clearP5Payload.delegates_to as unknown[]).length === 0 &&
    Array.isArray(clearP5Payload.triggers) &&
    (clearP5Payload.triggers as unknown[]).length === 0,
  'buildBotPayload emits delegates_to and triggers cleanly, omits when empty on create, and sends [] when clearing on edit'
)
assert(
  validateBotFormDraft(
    { ...draft, exposure: 'internet-facing', profile: 'minimal', delegatesTo: ['researcher'] },
    'create'
  )?.includes('delegate') === true &&
    validateBotFormDraft({ ...internalDraft, id: 'alpha', delegatesTo: ['alpha'] }, 'create')?.includes('itself') ===
      true &&
    validateBotFormDraft(
      {
        ...internalDraft,
        triggers: [
          {
            id: 'bad-secret',
            kind: 'webhook',
            enabled: true,
            promptTemplate: 'hi',
            rateLimitPerMinute: '10',
            secretEnv: 'PROMETHEUS_API_TOKEN',
            signatureHeader: 'X-Prometheus-Signature-256',
            replayWindowSeconds: '300',
            requireTimestamp: false,
            allowedEventsText: '',
            platform: 'slack',
            channelId: '',
            senderAllowlistText: '',
            mentionOnly: true,
            prefix: ''
          }
        ]
      },
      'create'
    )?.includes('core/provider credential') === true,
  'validateBotFormDraft enforces internal-only delegation, no self-delegation, and rejects core credentials as webhook secret_env'
)

// Server capability gating for #169 controls (wake catch-up, folder triggers, bot files, run summaries)
const allCaps = advertisesBotCapabilities({
  sessions: [],
  capabilities: [],
  server_capabilities: [
    'voice_input',
    BOT_CAPABILITIES.wakeCatchup,
    BOT_CAPABILITIES.folderTriggers,
    BOT_CAPABILITIES.files,
    BOT_CAPABILITIES.runSummaries
  ]
})
const partialCaps = advertisesBotCapabilities({
  server_capabilities: ['projects', BOT_CAPABILITIES.wakeCatchup, BOT_CAPABILITIES.files]
})
const olderDaemonCaps = advertisesBotCapabilities({
  server_capabilities: ['voice_input', 'approval_critical', 'projects']
})
const echoedClientCaps = advertisesBotCapabilities({
  capabilities: [BOT_CAPABILITIES.wakeCatchup, BOT_CAPABILITIES.folderTriggers, BOT_CAPABILITIES.files, BOT_CAPABILITIES.runSummaries],
  server_capabilities: ['projects']
})
assert(
  allCaps.wakeCatchup &&
    allCaps.folderTriggers &&
    allCaps.files &&
    allCaps.runSummaries &&
    partialCaps.wakeCatchup &&
    !partialCaps.folderTriggers &&
    partialCaps.files &&
    !partialCaps.runSummaries &&
    botCapabilitiesEqual(olderDaemonCaps, BOT_CAPABILITIES_NONE) &&
    botCapabilitiesEqual(echoedClientCaps, BOT_CAPABILITIES_NONE) &&
    [
      null,
      undefined,
      {},
      { server_capabilities: 'bot_files' },
      { server_capabilities: { bot_files: true } },
      { server_capabilities: ['BOT_FILES', 'BOT_WAKE_CATCHUP'] }
    ].every((odd) => botCapabilitiesEqual(advertisesBotCapabilities(odd), BOT_CAPABILITIES_NONE)),
  'advertisesBotCapabilities reads each bot capability from server_capabilities only and fails closed on older or malformed replies'
)

assert(
  botCapabilitiesEqual(allCaps, { wakeCatchup: true, folderTriggers: true, files: true, runSummaries: true }) &&
    !botCapabilitiesEqual(allCaps, partialCaps) &&
    !botCapabilitiesEqual(allCaps, null) &&
    botCapabilitiesEqual(null, null),
  'botCapabilitiesEqual compares all four capability flags accurately'
)

// Bots that already have #169 fields keep them when edited on a daemon without capabilities (no stripping),
// while bots without them emit a clean 0.10.5-compatible payload.
const existingWith169 = parseBotSummary({
  ...botWithMcp,
  routines: [
    {
      id: 'morning',
      schedule: '0 9 * * *',
      enabled: true,
      prompt: 'Morning briefing.',
      missed_policy: 'run_once',
      missed_window_hours: 12
    }
  ],
  watch_folders: [
    {
      id: 'receipts',
      path: '~/Downloads/receipts',
      glob: '*.pdf',
      enabled: true,
      cooldown_seconds: 60,
      prompt: 'Log receipt.'
    }
  ]
})
const existingDraft = existingWith169 ? botFormDraftFromSummary(existingWith169) : null
const preservedPayload = existingDraft
  ? buildBotPayload({ ...existingDraft, soulText: '# Updated soul only\n' }, 'edit', {
      initialWatchFoldersCount: existingDraft.watchFolders.length
    })
  : null
const preservedRoutine = preservedPayload
  ? (preservedPayload.routines as Record<string, unknown>[])[0]
  : null
const olderBot = parseBotSummary({
  ...botWithMcp,
  routines: [{ id: 'morning', schedule: '0 9 * * *', enabled: true, prompt: 'Morning briefing.' }]
})
const olderDraft = olderBot ? botFormDraftFromSummary(olderBot) : null
const olderPayload = olderDraft
  ? buildBotPayload({ ...olderDraft, soulText: '# Safe edit on 0.10.5\n' }, 'edit', {
      initialWatchFoldersCount: olderDraft.watchFolders.length
    })
  : null
const olderRoutine = olderPayload ? (olderPayload.routines as Record<string, unknown>[])[0] : null
const switchedToSkipPayload = existingDraft
  ? buildBotPayload(
      {
        ...existingDraft,
        routines: existingDraft.routines.map((r) => ({ ...r, missedPolicy: 'skip' }))
      },
      'edit',
      {
        initialWatchFoldersCount: existingDraft.watchFolders.length,
        wakeCatchupSupported: true
      }
    )
  : null
const switchedToSkipRoutine = switchedToSkipPayload
  ? (switchedToSkipPayload.routines as Record<string, unknown>[])[0]
  : null
assert(
  existingDraft !== null &&
    preservedPayload !== null &&
    preservedRoutine !== null &&
    preservedRoutine.missed_policy === 'run_once' &&
    preservedRoutine.missed_window_hours === 12 &&
    Array.isArray(preservedPayload.watch_folders) &&
    (preservedPayload.watch_folders as Record<string, unknown>[]).length === 1 &&
    olderPayload !== null &&
    olderRoutine !== null &&
    !('missed_policy' in olderRoutine) &&
    !('missed_window_hours' in olderRoutine) &&
    !('watch_folders' in olderPayload) &&
    switchedToSkipRoutine !== null &&
    switchedToSkipRoutine.missed_policy === 'skip' &&
    switchedToSkipRoutine.missed_window_hours === 12,
  'editing a bot without capabilities keeps existing wake catch-up & watch_folders (never strips), omits them for 0.10.5 bots, and sends skip + window when switching run_once to skip with wakeCatchupSupported'
)

const connSrc = readFileSync('src/main/connection/index.ts', 'utf8')
const ipcSrc = readFileSync('src/shared/ipc.ts', 'utf8')
const botCapsStoreSrc = readFileSync('src/renderer/src/bot-capabilities-store.ts', 'utf8')
assert(
  /advertisesBotCapabilities\(ev\.payload\)/.test(connSrc) &&
    connSrc.includes('botCapabilities: this.botCapabilities') &&
    connSrc.includes('this.clearBotCapabilities()') &&
    connSrc.includes("if (state !== 'connected') this.botCapabilities = null") &&
    /private refuse\(words: string\): void \{[\s\S]*?this\.botCapabilities = null/.test(connSrc) &&
    /botCapabilities\?: import\('\.\/bots'\)\.BotCapabilities/.test(ipcSrc) &&
    botCapsStoreSrc.includes('BOT_CAPABILITIES_NONE') &&
    panelSrc.includes('const botCapabilities = useBotCapabilities()') &&
    panelSrc.includes('const botCapabilitiesRef = useRef(botCapabilities)') &&
    panelSrc.indexOf('useBotCapabilities()') < authReturnIdx &&
    (panelSrc.match(/botCapabilities=\{botCapabilities\}/g) ?? []).length >= 2 &&
    panelSrc.includes('if (!botCapabilitiesRef.current.files) return') &&
    panelSrc.includes('botCapabilities.files && editorMode === null') &&
    panelSrc.includes('botCapabilitiesRef.current.files ? [loadBotFiles(') &&
    panelSrc.includes('{botCapabilities.folderTriggers && (') &&
    panelSrc.includes('{botCapabilities.files && (') &&
    panelSrc.includes('{botCapabilities.runSummaries &&') &&
    panelSrc.includes('botCapabilities.runSummaries && detail.recent_runs.length > 0') &&
    panelSrc.includes("botCapabilities.wakeCatchup && r.missed_policy === 'run_once'") &&
    panelSrc.includes('botCapabilities.wakeCatchup && run.catch_up'),
  'ConnectionManager, ConnectionStatus, store, and BotsPanel wire all four bot capabilities fail-closed across reconnects'
)

assert(
  editorSrc.includes('botCapabilities = BOT_CAPABILITIES_NONE') &&
    editorSrc.includes('!botCapabilities.folderTriggers && initialDraft.watchFolders.length > 0') &&
    editorSrc.includes('(botCapabilities.folderTriggers && initialDraft.watchFolders.length > 0)') &&
    editorSrc.includes('{botCapabilities.folderTriggers && draft.watchFolders.length > 0 && (') &&
    editorSrc.includes('{botCapabilities.wakeCatchup && (') &&
    editorSrc.includes('data-testid="bot-routine-wake-catchup-controls"') &&
    editorSrc.includes('wakeCatchupSupported: botCapabilities.wakeCatchup') &&
    editorSrc.includes("missedPolicy: botCapabilities.wakeCatchup ? 'run_once' : 'skip'") &&
    editorSrc.includes('<option value="run_once">Run once on wake (default)</option>') &&
    editorSrc.includes('<option value="skip">Skip missed runs</option>') &&
    editorSrc.includes('{botCapabilities.folderTriggers && (') &&
    editorSrc.includes('data-testid="bot-watch-folders-editor"'),
  'BotEditorForm defaults fail-closed, starts new routines on run_once when wakeCatchup is advertised, passes wakeCatchupSupported, and hides wake catch-up & folder trigger controls unless advertised'
)

// Live loopback WS wire smoke: ConnectionManager reads botCapabilities BOTH ways (advertised vs 0.10.5 omitted) and clears on drop
async function runBotCapabilitiesWireSmoke(): Promise<void> {
  const probe = (serverCaps: string[]): Promise<{ advertised: ReturnType<ConnectionManager['getStatus']>['botCapabilities']; afterStop: ReturnType<ConnectionManager['getStatus']>['botCapabilities'] }> =>
    new Promise((resolve, reject) => {
      const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
      const timer = setTimeout(() => {
        wss.close()
        reject(new Error('timed out waiting for ConnectionManager botCapabilities'))
      }, 5000)
      wss.once('listening', () => {
        const addr = wss.address()
        const port = typeof addr === 'object' && addr ? addr.port : 0
        const cm = new ConnectionManager({
          name: 'test-daemon',
          apiBase: `http://127.0.0.1:${port}`,
          wsUrl: `ws://127.0.0.1:${port}`
        })
        wss.on('connection', (ws) => {
          ws.send(JSON.stringify({ type: 'connected', timestamp: Date.now() / 1000, payload: {} }))
          ws.on('message', (raw) => {
            const msg = JSON.parse(String(raw)) as { type?: string; payload?: { capabilities?: string[] } }
            if (msg.type === 'subscribe') {
              ws.send(
                JSON.stringify({
                  type: 'subscribed',
                  timestamp: Date.now() / 1000,
                  payload: {
                    sessions: [],
                    capabilities: msg.payload?.capabilities ?? [],
                    server_capabilities: serverCaps,
                    channels: []
                  }
                })
              )
            }
          })
        })
        let settled = false
        cm.on('status', (s) => {
          if (!settled && s.botCapabilities !== undefined) {
            settled = true
            const advertised = s.botCapabilities
            cm.stop()
            const afterStop = cm.getStatus().botCapabilities
            clearTimeout(timer)
            for (const client of wss.clients) client.terminate()
            wss.close(() => resolve({ advertised, afterStop }))
          }
        })
        cm.start()
      })
    })

  const withCaps = await probe([
    'voice_input',
    'projects',
    BOT_CAPABILITIES.wakeCatchup,
    BOT_CAPABILITIES.folderTriggers,
    BOT_CAPABILITIES.files,
    BOT_CAPABILITIES.runSummaries
  ])
  const withoutCaps = await probe(['voice_input', 'approval_critical', 'projects'])
  const partialWire = await probe(['voice_input', BOT_CAPABILITIES.wakeCatchup, BOT_CAPABILITIES.runSummaries])

  assert(
    withCaps.advertised !== undefined &&
      withCaps.advertised.wakeCatchup === true &&
      withCaps.advertised.folderTriggers === true &&
      withCaps.advertised.files === true &&
      withCaps.advertised.runSummaries === true &&
      withCaps.afterStop === undefined,
    'ConnectionManager exposes all four botCapabilities when daemon advertises them and clears them on disconnect'
  )
  assert(
    withoutCaps.advertised !== undefined &&
      botCapabilitiesEqual(withoutCaps.advertised, BOT_CAPABILITIES_NONE) &&
      withoutCaps.afterStop === undefined,
    'ConnectionManager reports all four botCapabilities false for a 0.10.5 daemon that omits them'
  )
  assert(
    partialWire.advertised !== undefined &&
      partialWire.advertised.wakeCatchup === true &&
      partialWire.advertised.runSummaries === true &&
      partialWire.advertised.folderTriggers === false &&
      partialWire.advertised.files === false,
    'ConnectionManager tracks partial botCapabilities independently (e.g. #1094 without #1095)'
  )
}

void runBotCapabilitiesWireSmoke().catch((err) => {
  console.error('[bots-smoke] wire smoke error:', err)
  failures++
  process.exitCode = 1
})
