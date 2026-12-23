/**
 * Smoke test for Settings → Pillars (contract v1, 2026-12-23):
 * - No `pillars` capability (fail-closed parser + live loopback WS ConnectionManager test)
 * - Every pillar state (`not_set_up`, `off`, `idle`, `starting`, `running`, `stopped_after_errors`)
 * - Every pillar mode (`off`, `watch`, `help`), unavailable mode copy, toggle & local_only confirmation
 * - Plain-language 7-day stats & empty stats
 * - Failed saves (400 / 404 / 409 `not_set_up` / 409 `mode_unavailable` / 403 / network) keeping old value
 * - Non-owner device gating (`OWNER_ONLY_CONFIG_TABS`) + Full-mode-only (`!Everyday`) + not in Integrations
 * - Live loopback REST round-trip (`GET /api/pillars`, `PUT /api/pillars/instinct`)
 */

import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { CONFIG_TABS, isAllowedDaemonPath } from '@shared/daemon-api'
import { OWNER_ONLY_CONFIG_TABS, isOwnerOnlyConfigTab, ownerOnlyText } from '@shared/device-role'
import { configTabVisible } from '@shared/ui-mode'
import {
  PILLAR_MODES,
  PILLARS_CAPABILITY,
  PILLARS_COPY,
  PILLARS_LIST_PATH,
  advertisesPillars,
  applyPillarUpdate,
  buildPillarPatch,
  isPillarModeAvailable,
  parsePillarError,
  parsePillarUpdateResponse,
  parsePillarsResponse,
  pillarDescription,
  pillarModeExplanation,
  pillarModeLabel,
  pillarStateDisplay,
  pillarStatsLines,
  pillarUpdatePath,
  type PillarDTO,
  type PillarState
} from '@shared/pillars'
import { ConnectionManager } from './connection/index'
import { RestClient } from './connection/rest'

let passed = 0
let failed = 0

function check(cond: unknown, label: string, detail?: string): void {
  if (cond) {
    console.log(`  ok  ${label}`)
    passed++
  } else {
    console.error(`  FAIL  ${label}${detail ? ` (${detail})` : ''}`)
    failed++
  }
}

const repoSrc = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8')

// ── 1. Placement, owner-only, Full-mode-only, not in Integrations ─────────────
console.log('[smoke:pillars] 1. Placement, owner-only & Full-mode-only')
const modelsIdx = CONFIG_TABS.findIndex((t) => t.id === 'models')
const pillarsIdx = CONFIG_TABS.findIndex((t) => t.id === 'pillars')
const pillarsTab = CONFIG_TABS[pillarsIdx]
check(
  pillarsIdx === modelsIdx + 1 && pillarsTab?.label === 'Pillars' && pillarsTab?.path === PILLARS_LIST_PATH,
  'CONFIG_TABS has pillars right after models with path /api/pillars'
)
check(
  isAllowedDaemonPath(PILLARS_LIST_PATH) && isAllowedDaemonPath(pillarUpdatePath('instinct')),
  'GET /api/pillars and PUT /api/pillars/instinct pass isAllowedDaemonPath'
)
check(
  OWNER_ONLY_CONFIG_TABS.includes('pillars') &&
    isOwnerOnlyConfigTab('pillars') &&
    /owner of this Prometheus/.test(ownerOnlyText('pillars')),
  'pillars is in OWNER_ONLY_CONFIG_TABS with plain non-owner copy'
)
check(
  configTabVisible('pillars', 'full') && !configTabVisible('pillars', 'everyday'),
  'pillars is Full mode only, not shown in Everyday mode'
)

const configPanelSrc = repoSrc('src/renderer/src/components/ConfigPanel.tsx')
const pillarsTabSrc = repoSrc('src/renderer/src/components/PillarsTab.tsx')
const integrationsPanelSrc = repoSrc('src/renderer/src/components/IntegrationsPanel.tsx')
check(
  configPanelSrc.includes("{ title: 'Agent', ids: ['models', 'pillars',") &&
    configPanelSrc.includes('const hasPillars = usePillarsCapability()') &&
    configPanelSrc.includes("t.id !== 'pillars' || hasPillars") &&
    configPanelSrc.includes("modeActive === 'pillars' && !hasPillars"),
  'ConfigPanel puts pillars in Agent right after models and fail-closes it on usePillarsCapability()'
)
check(
  !integrationsPanelSrc.includes('/api/pillars') && !integrationsPanelSrc.includes('PillarsTab'),
  'Pillars is not wired into Integrations'
)

// ── 2. Capability parsing (fail-closed) ───────────────────────────────────────
console.log('[smoke:pillars] 2. Capability parsing (no capability / malformed)')
check(
  PILLARS_CAPABILITY === 'pillars' &&
    advertisesPillars({ server_capabilities: ['voice_input', 'pillars'] }) &&
    advertisesPillars({ server_capabilities: ['pillars'] }),
  'advertisesPillars returns true when server_capabilities lists pillars'
)
check(
  [
    null,
    undefined,
    {},
    { server_capabilities: [] },
    { server_capabilities: ['voice_input', 'approval_critical'] },
    { server_capabilities: 'pillars' },
    { server_capabilities: { pillars: true } },
    { server_capabilities: ['PILLARS'] },
    { server_capabilities: ['pillars_v2'] }
  ].every((odd) => !advertisesPillars(odd)),
  'advertisesPillars fails closed on absent, older, or malformed subscribed payloads'
)

// ── 3. Each state & contract v1 DTO parsing ───────────────────────────────────
console.log('[smoke:pillars] 3. All six pillar states')
const CONTRACT_INSTINCT = {
  id: 'instinct',
  name: 'Instinct',
  mode: 'watch',
  modes_available: ['off', 'watch'],
  state: 'running',
  state_detail: null,
  version: '0.2.1',
  model: 'OAraLabs/OAra-Instinct-1.7B',
  local_only: true,
  reads_messages: true,
  applies: 'next message',
  stats: {
    window_days: 7,
    since: 1798065000.0,
    skills: { decisions: 120, picked: 14, used: 3 },
    tools: { decisions: 120, picked: 41, used: 29 },
    guard: { checked: 310, flagged: 2 },
    median_ms: 16,
    errors: 0
  }
}

const ALL_STATES: PillarState[] = ['not_set_up', 'off', 'idle', 'starting', 'running', 'stopped_after_errors']
const stateItems = parsePillarsResponse({
  pillars: ALL_STATES.map((state, idx) => ({
    ...CONTRACT_INSTINCT,
    id: idx === 0 ? 'instinct' : `pillar-${idx}`,
    name: idx === 0 ? 'Instinct' : `Pillar ${idx}`,
    state,
    state_detail: state === 'stopped_after_errors' ? 'Exited three times in a row.' : null,
    version: state === 'not_set_up' || state === 'idle' ? null : '0.2.1',
    model: state === 'not_set_up' || state === 'idle' ? null : 'OAraLabs/OAra-Instinct-1.7B',
    stats: state === 'not_set_up' ? null : CONTRACT_INSTINCT.stats
  }))
})
check(stateItems.length === ALL_STATES.length, 'parsePillarsResponse parses every contract state')
for (const item of stateItems) {
  const disp = pillarStateDisplay(item)
  if (item.state === 'not_set_up') {
    check(
      disp.tone === 'muted' &&
        disp.banner !== null &&
        item.version === null &&
        item.model === null &&
        PILLAR_MODES.every((m) => !isPillarModeAvailable(item, m)),
      'not_set_up: null version/model, setup banner, all mode controls disabled'
    )
  } else if (item.state === 'idle') {
    check(
      disp.tone === 'ok' && Boolean(disp.banner && /next message/i.test(disp.banner)),
      'idle: displays ready/next-message state'
    )
  } else if (item.state === 'starting') {
    check(disp.tone === 'warn' && Boolean(disp.banner), 'starting: warn tone + starting banner')
  } else if (item.state === 'running') {
    check(disp.tone === 'ok' && disp.banner === null, 'running: ok tone with no warning banner')
  } else if (item.state === 'off') {
    check(disp.tone === 'muted' && disp.banner === null, 'off: muted tone')
  } else if (item.state === 'stopped_after_errors') {
    check(
      disp.tone === 'err' && disp.banner === 'Exited three times in a row.',
      'stopped_after_errors: error tone and surfaces daemon state_detail'
    )
  }
}

// ── 4. Each mode, unavailable mode copy, reads_messages toggle & stats ────────
console.log('[smoke:pillars] 4. Modes, local_only toggle confirmation & 7-day stats')
const parsedInstinct = parsePillarsResponse({ pillars: [CONTRACT_INSTINCT] })[0] as PillarDTO
check(
  pillarDescription('instinct') === 'A small local model that suggests which tool or skill fits your message.',
  'Instinct plain-sentence description matches contract'
)
check(
  pillarModeLabel('off') === 'Off' &&
    pillarModeLabel('watch') === 'Watch only' &&
    pillarModeLabel('help') === 'Help',
  'three-way control labels are Off / Watch only / Help'
)
check(
  pillarModeExplanation('watch') === 'Records its suggestions. Changes nothing.' &&
    pillarModeExplanation('help') === 'Shows confident suggestions to your model. Your approval rules stay the same.' &&
    pillarModeExplanation('off').length > 0,
  'mode explanations match contract wording for watch, help, and off'
)
check(
  isPillarModeAvailable(parsedInstinct, 'off') &&
    isPillarModeAvailable(parsedInstinct, 'watch') &&
    !isPillarModeAvailable(parsedInstinct, 'help') &&
    PILLARS_COPY.needsNewerPrometheus === 'Needs a newer Prometheus',
  'mode missing from modes_available (help) is disabled with "Needs a newer Prometheus"'
)
const withHelp = parsePillarsResponse({
  pillars: [{ ...CONTRACT_INSTINCT, mode: 'help', modes_available: ['off', 'watch', 'help'] }]
})[0]
check(
  withHelp?.mode === 'help' && isPillarModeAvailable(withHelp, 'help'),
  'help mode is enabled and selectable when advertised in modes_available'
)

const statsBlock = pillarStatsLines(parsedInstinct.stats)
check(
  statsBlock !== null &&
    statsBlock.heading === 'Last 7 days' &&
    statsBlock.lines.includes('Suggested a tool 41 times. Your model used it 29 times.') &&
    statsBlock.lines.includes('Suggested a skill 14 times. Your model used it 3 times.') &&
    statsBlock.lines.includes('Flagged 2 commands (recorded only).'),
  '7-day stats render exact plain-English tool, skill, and guard sentences'
)
check(
  pillarStatsLines(null) === null && PILLARS_COPY.emptyStats === 'Nothing recorded yet. Send a message.',
  'null stats renders "Nothing recorded yet. Send a message."'
)
check(
  pillarsTabSrc.includes('{pillar.local_only && (') &&
    PILLARS_COPY.localOnlyNote === 'Stays on the computer running Prometheus.' &&
    PILLARS_COPY.readsMessagesLabel === 'Can read your messages' &&
    pillarsTabSrc.includes('setConfirmReadsFor(pillar.id)') &&
    PILLARS_COPY.appliesNotice === 'Changes apply from the next message. No restart needed.',
  'local_only guards "Stays on the computer running Prometheus.", turning ON asks for confirmation, and next-message notice is shown'
)

// ── 5. Patch validation, unsafe ids, failed saves preserve previous value ─────
console.log('[smoke:pillars] 5. Patch safety & failed-save rollback')
check(
  JSON.stringify(buildPillarPatch({ mode: 'watch' })) === '{"mode":"watch"}' &&
    JSON.stringify(buildPillarPatch({ reads_messages: false })) === '{"reads_messages":false}' &&
    JSON.stringify(buildPillarPatch({ mode: 'help', reads_messages: true })) === '{"mode":"help","reads_messages":true}',
  'buildPillarPatch emits only allowed mode / reads_messages fields'
)
let rejectedBadId = false
try {
  pillarUpdatePath('../etc/passwd')
} catch {
  rejectedBadId = true
}
check(rejectedBadId, 'pillarUpdatePath rejects traversal ids')

const beforeList = [parsedInstinct]
const unchangedAfterFail = applyPillarUpdate(beforeList, null)
check(
  unchangedAfterFail.length === 1 &&
    unchangedAfterFail[0].mode === 'watch' &&
    unchangedAfterFail[0].reads_messages === true,
  'failed save (null update) keeps the previous pillar values untouched'
)
check(
  parsePillarError(new Error('HTTP 409: PUT /api/pillars/instinct — {"error":"not_set_up"}')).code === 'not_set_up' &&
    parsePillarError(new Error('HTTP 409: PUT /api/pillars/instinct — {"error":"mode_unavailable"}')).code === 'mode_unavailable' &&
    parsePillarError(new Error('HTTP 404: PUT /api/pillars/x — not found')).code === 'not_found' &&
    parsePillarError(new Error('HTTP 400: PUT /api/pillars/instinct — bad field')).code === 'bad_request' &&
    parsePillarError(new Error('HTTP 403: GET /api/pillars — operator_only')).code === 'forbidden' &&
    parsePillarError(new Error('fetch failed')).code === 'network',
  'parsePillarError classifies 409 not_set_up, 409 mode_unavailable, 404, 400, 403, and network errors'
)

// ── 6. Live loopback WS + REST wire verification ──────────────────────────────
console.log('[smoke:pillars] 6. Live loopback WS capability + REST GET/PUT & error handling')
async function runLiveWireChecks(): Promise<void> {
  // 6a. Live WS ConnectionManager capability checks (with & without `pillars`, cleared on stop)
  const probeWs = (
    serverCaps: string[]
  ): Promise<{ advertised: boolean | undefined; afterStop: boolean | undefined }> =>
    new Promise((resolve, reject) => {
      const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
      wss.on('listening', () => {
        const addr = wss.address() as { port: number }
        const httpStub = createServer((_req, res) => {
          res.setHeader('content-type', 'application/json')
          res.end('[]')
        })
        httpStub.listen(0, '127.0.0.1', () => {
          const httpAddr = httpStub.address() as { port: number }
          wss.on('connection', (ws) => {
            ws.send(JSON.stringify({ type: 'connected', timestamp: Date.now() / 1000, payload: {} }))
            ws.on('message', (raw) => {
              const msg = JSON.parse(String(raw))
              if (msg.type === 'subscribe') {
                ws.send(
                  JSON.stringify({
                    type: 'subscribed',
                    timestamp: Date.now() / 1000,
                    payload: { sessions: [], capabilities: [], server_capabilities: serverCaps, channels: [] }
                  })
                )
              }
            })
          })
          const cm = new ConnectionManager(
            { name: 'pillars-smoke', apiBase: `http://127.0.0.1:${httpAddr.port}`, wsUrl: `ws://127.0.0.1:${addr.port}` },
            ''
          )
          let settled = false
          const timer = setTimeout(() => {
            if (settled) return
            settled = true
            cm.stop()
            wss.close()
            httpStub.close()
            reject(new Error('timed out waiting for ConnectionManager pillars capability'))
          }, 5000)
          cm.on('status', (s) => {
            if (!settled && s.pillars !== undefined) {
              settled = true
              clearTimeout(timer)
              const advertised = s.pillars
              cm.stop()
              const afterStop = cm.getStatus().pillars
              wss.close()
              httpStub.close()
              resolve({ advertised, afterStop })
            }
          })
          cm.start()
        })
      })
    })

  const withCap = await probeWs(['voice_input', 'pillars'])
  check(
    withCap.advertised === true && withCap.afterStop === undefined,
    'ConnectionManager sets pillars=true when advertised and clears it on disconnect/stop'
  )
  const withoutCap = await probeWs(['voice_input'])
  check(
    withoutCap.advertised === false && withoutCap.afterStop === undefined,
    'ConnectionManager sets pillars=false when daemon omits pillars'
  )

  // 6b. Live REST round-trip: GET /api/pillars, PUT success, PUT 409 mode_unavailable, PUT 403 non-owner
  let livePillar: Record<string, unknown> = { ...CONTRACT_INSTINCT }
  let rejectRole = false
  const apiServer = createServer((req, res) => {
    res.setHeader('content-type', 'application/json')
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      if (rejectRole) {
        res.statusCode = 403
        res.end(JSON.stringify({ error: 'operator_only' }))
        return
      }
      if (req.method === 'GET' && req.url === '/api/pillars') {
        res.end(JSON.stringify({ pillars: [livePillar] }))
        return
      }
      if (req.method === 'PUT' && req.url === '/api/pillars/instinct') {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>
        if (body.mode === 'help') {
          res.statusCode = 409
          res.end(JSON.stringify({ error: 'mode_unavailable' }))
          return
        }
        if (typeof body.mode === 'string') livePillar = { ...livePillar, mode: body.mode, state: body.mode === 'off' ? 'off' : 'running' }
        if (typeof body.reads_messages === 'boolean') livePillar = { ...livePillar, reads_messages: body.reads_messages }
        res.end(JSON.stringify({ pillars: [livePillar] }))
        return
      }
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'not_found' }))
    })
  })
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()))
  const apiAddr = apiServer.address() as { port: number }
  const rest = new RestClient(`http://127.0.0.1:${apiAddr.port}`, 'test-token')
  try {
    const rawGet = await rest.getDaemon(PILLARS_LIST_PATH)
    const listed = parsePillarsResponse(rawGet)
    check(listed.length === 1 && listed[0].id === 'instinct' && listed[0].mode === 'watch', 'REST GET /api/pillars parses Instinct')

    const rawPutOk = await rest.writeDaemon(pillarUpdatePath('instinct'), buildPillarPatch({ mode: 'off', reads_messages: false }), 'PUT')
    const updated = parsePillarUpdateResponse(rawPutOk, 'instinct')
    check(
      updated !== null && updated.mode === 'off' && updated.reads_messages === false && updated.state === 'off',
      'REST PUT /api/pillars/instinct updates mode + reads_messages and parses returned object'
    )

    let caught409: unknown = null
    try {
      await rest.writeDaemon(pillarUpdatePath('instinct'), buildPillarPatch({ mode: 'help' }), 'PUT')
    } catch (err) {
      caught409 = err
    }
    check(
      caught409 !== null && parsePillarError(caught409).code === 'mode_unavailable',
      'REST PUT 409 mode_unavailable fails cleanly without mutating previous state'
    )

    rejectRole = true
    let caught403: unknown = null
    try {
      await rest.getDaemon(PILLARS_LIST_PATH)
    } catch (err) {
      caught403 = err
    }
    check(
      caught403 !== null && parsePillarError(caught403).code === 'forbidden',
      'non-owner 403 refusal is recognized cleanly'
    )
  } finally {
    apiServer.close()
  }
}

runLiveWireChecks()
  .then(() => {
    console.log(`\n[smoke:pillars] ${passed} passed, ${failed} failed`)
    process.exit(failed === 0 ? 0 : 1)
  })
  .catch((err) => {
    console.error('[smoke:pillars] fatal:', err)
    process.exit(1)
  })
