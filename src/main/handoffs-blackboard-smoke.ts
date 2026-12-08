/**
 * Headless smoke for Phase 1 (Turn Unified Diffs + Outside-Agent Handoffs) and
 * Phase 2 (Blackboard B3 Mission Overlay).
 *
 * Run: npm run build && npm run smoke:handoffs-blackboard
 */
import { readFileSync } from 'node:fs'
import { fmtUnifiedDiffSummary, splitUnifiedDiffLines, unifiedDiffPath } from '@shared/checkpoints'
import {
  buildCreateDraftBody,
  canCancelHandoff,
  canSendDraft,
  egressSummary,
  handoffErrorLine,
  handoffStatusLabel,
  handoffStatusTone
} from '@shared/handoffs'
import {
  acceptanceCommandOf,
  blackboardBoardPath,
  blackboardPillarRevokePath,
  buildMissionCreateBody,
  classifyBlackboardError,
  extractBlackboardPillars,
  itemStatusLabel,
  itemStatusTone,
  parseAgentAllowlist,
  summarizeOverlay
} from '@shared/blackboard'
import { isOwnerOnlyView } from '@shared/device-role'
import { canDock } from '@shared/side-panel'
import { groupForView } from '@shared/views'

let failures = 0
function assert(cond: boolean, label: string, detail?: string): void {
  if (cond) {
    console.log(`  ✓ ${label}`)
  } else {
    console.error(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`)
    failures++
  }
}

console.log('[handoffs-blackboard-smoke] === 1. Checkpoint unified-diff model ===')
{
  assert(
    unifiedDiffPath('sess/1', 'cp-a') === '/api/sessions/sess%2F1/checkpoints/cp-a/unified-diff',
    'unifiedDiffPath encodes session & checkpoint for live tree diff'
  )
  assert(
    unifiedDiffPath('s1', 'cp-a', 'cp-b') === '/api/sessions/s1/checkpoints/cp-a/unified-diff?to=cp-b',
    'unifiedDiffPath appends ?to= for checkpoint-to-checkpoint diff'
  )
  const lines = splitUnifiedDiffLines('--- a/f.py\n+++ b/f.py\n@@ -1 +1 @@\n-old\n+new\n ctx')
  assert(
    lines.map((l) => l.kind).join(',') === 'meta,meta,hunk,del,add,ctx',
    'splitUnifiedDiffLines classifies meta/hunk/del/add/ctx lines'
  )
  const sum = fmtUnifiedDiffSummary({
    source: 'git_diff_fallback',
    truncated: true,
    uncaptured: ['big.bin'],
    files: [{ path: 'a.py', status: 'modified', additions: 3, deletions: 1 }]
  })
  assert(
    sum.includes('1 file · +3 / -1') && sum.includes('git diff fallback') && sum.includes('1 uncaptured'),
    'fmtUnifiedDiffSummary surfaces fallback, truncation, and uncaptured counts',
    sum
  )
}

console.log('\n[handoffs-blackboard-smoke] === 2. Phase 1 Handoffs & Egress model ===')
{
  const body = buildCreateDraftBody({
    agent: ' claude ',
    projectId: ' proj-1 ',
    cwd: ' /tmp/repo ',
    isolation: 'worktree',
    goal: ' Fix parser ',
    acceptanceCriteria: ' pytest ',
    files: ['src/a.py', '  ', 'src/b.py']
  })
  assert(
    body.agent === 'claude' &&
      body.project_id === 'proj-1' &&
      body.cwd === '/tmp/repo' &&
      body.isolation === 'worktree' &&
      body.brief.files?.join(',') === 'src/a.py,src/b.py' &&
      !('item_id' in (body as unknown as Record<string, unknown>)),
    'buildCreateDraftBody trims fields and never carries item_id (D22 separation)'
  )

  const sha = 'a'.repeat(64)
  assert(canSendDraft({ status: 'preview', brief_sha256: sha }), 'canSendDraft true only for preview + 64-hex sha256')
  assert(!canSendDraft({ status: 'preview', brief_sha256: 'short' }), 'canSendDraft rejects invalid sha256')
  assert(!canSendDraft({ status: 'running', brief_sha256: sha }), 'canSendDraft false once running')
  assert(canCancelHandoff({ status: 'running' }) && canCancelHandoff({ status: 'preview' }) && !canCancelHandoff({ status: 'completed' }), 'canCancelHandoff allows preview/running only')
  assert(handoffStatusTone('completed') === 'ok' && handoffStatusTone('failed') === 'err' && handoffStatusLabel('preview') === 'Awaiting confirmation', 'handoff status tone & labels')

  const egOff = egressSummary({ project_id: 'p', allow_external: false, restricted: false })
  const egOn = egressSummary({ project_id: 'p', allow_external: true, restricted: false, folder: '/repo' })
  const egRestr = egressSummary({ project_id: 'p', allow_external: false, restricted: true, reason: 'Restricted' })
  assert(egOff.tone === 'warn' && egOn.tone === 'ok' && egOn.detail.includes('/repo') && egRestr.tone === 'err', 'egressSummary distinguishes off, folder-bound on, and restricted')
  assert(handoffErrorLine(new Error('HTTP 404: GET /api/handoffs')).includes('not available'), '404 maps cleanly for older daemons')
}

console.log('\n[handoffs-blackboard-smoke] === 3. Phase 2 Blackboard B3 Overlay model ===')
{
  const summary = summarizeOverlay({
    mission_id: 'auth',
    board_ref: 'refs/blackboard/auth',
    board_commit: '1'.repeat(40),
    integration_branch: 'bb/auth/integrate',
    integration_tip: '2'.repeat(40),
    escalations: [{ escalation_id: 'e1', mission_id: 'auth', item_id: 'auth.2', reason: 'roadmap_pin_mismatch', open: true }],
    items: [
      { id: 'auth.1', title: 'A', status: 'merged', stale_evidence: true, stale_files: ['a.py'] },
      { id: 'auth.2', title: 'B', status: 'blocked', escalated: true },
      { id: 'auth.3', title: 'C', status: 'running', claimed: true },
      { id: 'auth.4', title: 'D', status: 'pending' }
    ]
  })
  assert(
    summary.total === 4 &&
      summary.merged === 1 &&
      summary.blocked === 1 &&
      summary.running === 1 &&
      summary.pending === 1 &&
      summary.staleCount === 1 &&
      summary.openEscalations === 1 &&
      summary.progressPct === 25,
    'summarizeOverlay computes exact floored progress, stale count, and open escalations',
    JSON.stringify(summary)
  )
  assert(itemStatusTone('merged') === 'ok' && itemStatusTone('blocked') === 'err' && itemStatusLabel('branch-green') === 'Branch green', 'Blackboard item status tones & labels')
  assert(acceptanceCommandOf({ acceptance: { command: 'pytest', expected_exit_code: 0 } }).command === 'pytest', 'acceptanceCommandOf reads structured acceptance')
  assert(parseAgentAllowlist('Claude, codex , claude').join(',') === 'claude,codex', 'parseAgentAllowlist deduplicates and lowercases')

  const mBody = buildMissionCreateBody({
    repo: '/repo',
    missionId: 'auth',
    missionMd: '# M',
    roadmapMd: '| id |',
    allowedAcpAgents: 'claude, codex',
    projectId: 'proj-a'
  })
  assert(
    JSON.stringify(mBody.allowed_acp_agents) === '["claude","codex"]' && mBody.project_id === 'proj-a',
    'buildMissionCreateBody populates allowed_acp_agents & project_id'
  )
  assert(blackboardBoardPath('/repo', 'auth') === '/api/blackboard/board?repo=%2Frepo&mission_id=auth', 'blackboardBoardPath builds encoded query')
  assert(classifyBlackboardError(new Error('HTTP 403: GET /api/blackboard/board — {"error":"blackboard_routes_disabled"}')).kind === 'disabled', 'classifies blackboard_routes_disabled calmly')
  assert(classifyBlackboardError(new Error('HTTP 409: POST /api/blackboard/run — {"error":"roadmap_pin_mismatch"}')).kind === 'pin-mismatch', 'classifies roadmap_pin_mismatch')
  assert(classifyBlackboardError(new Error('HTTP 403: POST /api/blackboard/run — {"error":"blackboard_policy_refused"}')).kind === 'policy-refused', 'classifies blackboard_policy_refused')

  const pillars = extractBlackboardPillars([
    { id: 'phone-1', name: 'Phone', platform: 'ios', revoked_at: null },
    { id: 'pil-old', name: 'Old Coord', platform: 'pillar:blackboard', revoked_at: '2026-12-01T00:00:00Z' },
    { id: 'pil-live', name: 'Live Coord', platform: 'pillar:blackboard', last_seen_at: '2026-12-07T18:00:00Z', revoked_at: null }
  ])
  assert(
    pillars.length === 2 &&
      pillars[0].id === 'pil-live' &&
      !pillars[0].revoked_at &&
      pillars[1].id === 'pil-old' &&
      Boolean(pillars[1].revoked_at) &&
      !('token' in (pillars[0] as unknown as Record<string, unknown>)),
    'extractBlackboardPillars filters pillar:blackboard rows, sorts active first, and never carries tokens'
  )
  assert(blackboardPillarRevokePath('pil-live') === '/api/blackboard/pillars/pil-live', 'blackboardPillarRevokePath builds revoke URL')

  const panelSrc = readFileSync('src/renderer/src/components/BlackboardPanel.tsx', 'utf8')
  assert(
    !panelSrc.includes('Mint D22 token') &&
      !panelSrc.includes('PROMETHEUS_BLACKBOARD_TOKEN_FILE') &&
      !panelSrc.includes("'/api/blackboard/pillars'"),
    'BlackboardPanel never mints or displays pillar tokens (launcher delivers 0600 scratch file only)'
  )
  const amendBlock = panelSrc.slice(panelSrc.indexOf('handleAmendRoadmap'), panelSrc.indexOf('handleRevokePillar'))
  assert(
    amendBlock.includes('roadmap_md: amendRoadmapMd') &&
      !amendBlock.includes('newAllowedAgents') &&
      !amendBlock.includes('newProjectId'),
    'handleAmendRoadmap amends roadmap_md only without leaking hidden create-mission policy state'
  )
}

console.log('\n[handoffs-blackboard-smoke] === 4. Owner-only & Coding surface placement ===')
{
  assert(isOwnerOnlyView('handoffs') && isOwnerOnlyView('blackboard'), 'handoffs and blackboard are strictly owner-only views')
  assert(groupForView('handoffs')?.id === 'grp:coding' && groupForView('blackboard')?.id === 'grp:coding', 'handoffs and blackboard live under grp:coding')
  assert(canDock('handoffs') && canDock('blackboard'), 'dock opens beside handoffs and blackboard')
}

console.log(`\n[handoffs-blackboard-smoke] ${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
