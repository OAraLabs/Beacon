// Open Blackboard B3 mission overlay & owner actions (Prometheus #1023 + #1024) — pure Beacon model.
// No React, no Node/Electron imports, so headless smokes pin every invariant directly.
//
// Trust contract:
// - Routes are OFF by default on Prometheus (403 blackboard_routes_disabled) so Beacon degrades
//   calmly when a daemon has not enabled blackboard.routes.enabled: true (D3).
// - Every status shown in the B3 overlay is computed by Prometheus open code from git refs +
//   post-merge acceptance results (never a mutable status column).
// - Owner-only actions: create mission (with optional allowed_acp_agents + project_id), amend
//   roadmap (re-pins canonical SHA-256 while keeping mission.md immutable), and inspect/revoke
//   D22-scoped pillar credentials (tokens are minted and delivered exclusively by the launcher's
//   0600 scratch file — never displayed or stored by hand).

import { daemonErrorSentence, httpStatusFromError } from './daemon-api'

/** Per-Prometheus persisted settings keys (classified in @shared/daemon-profiles). */
export const BLACKBOARD_REPO_KEY = 'blackboard:repo'
export const BLACKBOARD_MISSION_KEY = 'blackboard:mission_id'

export type BlackboardItemStatus =
  | 'merged'
  | 'running'
  | 'branch-green'
  | 'amended'
  | 'blocked'
  | 'pending'
  | string

export interface BlackboardAcceptanceSpecDTO {
  command?: string
  expected_exit_code?: number
}

export interface BlackboardResultDTO {
  item_id?: string
  kind?: string
  merge_id?: string
  run_id?: string
  tree?: string
  command?: string
  expected_exit_code?: number
  exit_code?: number | null
  passed?: boolean
  source?: string
  ended_at?: number
}

export interface BlackboardLiveRunDTO {
  run_id: string
  mission_id: string
  item_id: string
  branch: string
  worker_kind: string
  acting_agent: string
  delegated_by: string
  status: string
  started_at?: number
}

export interface BlackboardLiveWorktreeDTO {
  path: string
  head: string
  branch?: string | null
}

export interface BlackboardEscalationDTO {
  escalation_id: string
  mission_id: string
  item_id: string
  run_id?: string | null
  reason: string
  evidence?: string
  escalated_by?: string
  mode?: string
  open?: boolean
  created_at?: number
}

export interface BlackboardItemDTO {
  id: string
  title: string
  depends_on?: string[]
  missing_dependencies?: string[]
  acceptance?: BlackboardAcceptanceSpecDTO | string | null
  owner_hint?: string | null
  status: BlackboardItemStatus
  claimed?: boolean
  live_run?: BlackboardLiveRunDTO | null
  latest_branch_result?: BlackboardResultDTO | null
  latest_merged_result?: BlackboardResultDTO | null
  landed_merged_result?: BlackboardResultDTO | null
  stale_evidence?: boolean
  stale_files?: string[]
  escalated?: boolean
}

export interface BlackboardOverlayDTO {
  mission_id: string
  board_ref: string
  board_commit: string
  integration_branch: string
  integration_tip: string
  mission_md?: string
  interpretations_md?: string
  interpretations_append_only_ok?: boolean
  interpretations_violations?: string[]
  live_worktrees?: BlackboardLiveWorktreeDTO[]
  items?: BlackboardItemDTO[]
  paused?: boolean
  escalations?: BlackboardEscalationDTO[]
}

export interface BlackboardBoardResponseDTO {
  board?: BlackboardOverlayDTO
}

export const BLACKBOARD_PILLAR_PLATFORM = 'pillar:blackboard'

export interface BlackboardPillarStatusDTO {
  id: string
  name: string
  platform: string
  created_at?: string | number | null
  last_seen_at?: string | number | null
  revoked_at?: string | number | null
}

/** Extract D22 Blackboard pillar credentials from GET /api/devices (active first, never includes any token). */
export function extractBlackboardPillars(devicesRaw: unknown): BlackboardPillarStatusDTO[] {
  if (!Array.isArray(devicesRaw)) return []
  const out: BlackboardPillarStatusDTO[] = []
  for (const row of devicesRaw) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue
    const r = row as Record<string, unknown>
    if (r.platform !== BLACKBOARD_PILLAR_PLATFORM) continue
    const id = typeof r.id === 'string' ? r.id.trim() : ''
    if (!id) continue
    out.push({
      id,
      name: typeof r.name === 'string' && r.name.trim() ? r.name : id,
      platform: BLACKBOARD_PILLAR_PLATFORM,
      created_at: typeof r.created_at === 'string' || typeof r.created_at === 'number' ? r.created_at : null,
      last_seen_at: typeof r.last_seen_at === 'string' || typeof r.last_seen_at === 'number' ? r.last_seen_at : null,
      revoked_at: typeof r.revoked_at === 'string' || typeof r.revoked_at === 'number' ? r.revoked_at : null
    })
  }
  return out.sort((a, b) => {
    const aRev = a.revoked_at ? 1 : 0
    const bRev = b.revoked_at ? 1 : 0
    if (aRev !== bRev) return aRev - bRev
    return a.name.localeCompare(b.name)
  })
}

export function blackboardPillarRevokePath(pillarId: string): string {
  return `/api/blackboard/pillars/${encodeURIComponent(pillarId.trim())}`
}

export interface BlackboardOverlaySummary {
  total: number
  merged: number
  running: number
  branchGreen: number
  amended: number
  blocked: number
  pending: number
  staleCount: number
  openEscalations: number
  progressPct: number
}

export type BlackboardTone = 'ok' | 'warn' | 'err' | 'arc'

export function summarizeOverlay(board: BlackboardOverlayDTO | null | undefined): BlackboardOverlaySummary {
  const items = Array.isArray(board?.items) ? board.items : []
  let merged = 0
  let running = 0
  let branchGreen = 0
  let amended = 0
  let blocked = 0
  let pending = 0
  let staleCount = 0

  for (const it of items) {
    if (it.stale_evidence) staleCount++
    switch (it.status) {
      case 'merged':
        merged++
        break
      case 'running':
        running++
        break
      case 'branch-green':
        branchGreen++
        break
      case 'amended':
        amended++
        break
      case 'blocked':
        blocked++
        break
      default:
        pending++
        break
    }
  }
  const openEscalations = Array.isArray(board?.escalations)
    ? board.escalations.filter((e) => e.open !== false).length
    : 0
  const total = items.length
  const progressPct = total > 0 ? Math.floor((merged / total) * 100) : 0
  return {
    total,
    merged,
    running,
    branchGreen,
    amended,
    blocked,
    pending,
    staleCount,
    openEscalations,
    progressPct
  }
}

export function itemStatusTone(status: BlackboardItemStatus): BlackboardTone {
  switch (status) {
    case 'merged':
      return 'ok'
    case 'running':
    case 'branch-green':
      return 'arc'
    case 'blocked':
      return 'err'
    default:
      return 'warn'
  }
}

export function itemStatusLabel(status: BlackboardItemStatus): string {
  switch (status) {
    case 'merged':
      return 'Merged'
    case 'running':
      return 'Running'
    case 'branch-green':
      return 'Branch green'
    case 'amended':
      return 'Amended'
    case 'blocked':
      return 'Blocked'
    case 'pending':
      return 'Pending'
    default:
      return status || 'Unknown'
  }
}

export function acceptanceCommandOf(item: Pick<BlackboardItemDTO, 'acceptance'>): {
  command: string
  expectedExitCode: number
} {
  const acc = item.acceptance
  if (typeof acc === 'string') return { command: acc, expectedExitCode: 0 }
  if (acc && typeof acc === 'object') {
    return {
      command: String(acc.command ?? ''),
      expectedExitCode: typeof acc.expected_exit_code === 'number' ? acc.expected_exit_code : 0
    }
  }
  return { command: '', expectedExitCode: 0 }
}

export function parseAgentAllowlist(raw: string): string[] {
  const out: string[] = []
  for (const part of raw.split(/[\s,]+/)) {
    const clean = part.trim().toLowerCase()
    if (clean && !out.includes(clean)) out.push(clean)
  }
  return out
}

export function buildMissionCreateBody(input: {
  repo: string
  missionId: string
  missionMd: string
  roadmapMd: string
  baseRef?: string
  allowedAcpAgents?: string
  projectId?: string
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    repo: input.repo.trim(),
    mission_id: input.missionId.trim(),
    mission_md: input.missionMd,
    roadmap_md: input.roadmapMd,
    base_ref: (input.baseRef ?? 'HEAD').trim() || 'HEAD',
    allowed_acp_agents: parseAgentAllowlist(input.allowedAcpAgents ?? '')
  }
  const proj = (input.projectId ?? '').trim()
  if (proj) body.project_id = proj
  return body
}

export type BlackboardUnavailableKind =
  | 'disabled'
  | 'unsupported'
  | 'pin-mismatch'
  | 'policy-refused'
  | 'confinement-unavailable'
  | 'error'

export function classifyBlackboardError(err: unknown): { kind: BlackboardUnavailableKind; message: string } {
  const raw = err instanceof Error ? err.message : String(err)
  const status = httpStatusFromError(err)
  if (raw.includes('blackboard_routes_disabled')) {
    return {
      kind: 'disabled',
      message: 'Blackboard routes are disabled on this Prometheus (enable blackboard.routes.enabled: true).'
    }
  }
  if (status === 404) {
    return {
      kind: 'unsupported',
      message: 'This Prometheus version does not expose /api/blackboard/* routes.'
    }
  }
  if (raw.includes('roadmap_pin_mismatch')) {
    return {
      kind: 'pin-mismatch',
      message: daemonErrorSentence(err) ?? 'Roadmap or mission constitution pin mismatch — escalated to Supervised mode.'
    }
  }
  if (raw.includes('blackboard_policy_refused')) {
    return {
      kind: 'policy-refused',
      message: daemonErrorSentence(err) ?? 'Refused by mission ACP allowlist or folder-bound external egress policy.'
    }
  }
  if (status === 503 || raw.includes('confinement_unavailable')) {
    return {
      kind: 'confinement-unavailable',
      message: daemonErrorSentence(err) ?? 'Required worker write/read confinement floor is unavailable on this host.'
    }
  }
  return {
    kind: 'error',
    message: daemonErrorSentence(err) ?? raw
  }
}

export function blackboardBoardPath(repo: string, missionId: string): string {
  const qs = new URLSearchParams({ repo: repo.trim(), mission_id: missionId.trim() })
  return `/api/blackboard/board?${qs.toString()}`
}
