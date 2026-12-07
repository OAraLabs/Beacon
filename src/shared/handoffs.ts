// Outside-agent handoffs & per-project egress policy (Prometheus #1015) — pure Beacon model.
// No React, no Node/Electron imports, so headless smokes pin every invariant directly.
//
// Trust contract:
// - External egress is OFF by default per project, folder-bound, and permanently blocked for
//   restricted projects/paths.
// - Every handoff is two-step: POST /api/handoffs returns a server-compiled brief_preview +
//   brief_sha256 (nothing leaves the machine), and POST /api/handoffs/{id}/send requires that
//   exact brief_sha256 before launching the confined outside agent.
// - D22 containment: /api/handoffs never carries an item_id (Blackboard dispatch uses its own route).

import { daemonErrorSentence, httpStatusFromError } from './daemon-api'

export interface HandoffAgentDTO {
  name: string
  command?: string[]
  available?: boolean
  executable?: string | null
  env_names?: string[]
  state_dirs?: string[]
}

export interface HandoffAgentsListDTO {
  agents?: HandoffAgentDTO[]
}

export interface ProjectEgressDTO {
  project_id: string
  allow_external: boolean
  restricted: boolean
  folder?: string | null
  reason?: string
  updated_at?: number
}

export interface HandoffSourceDTO {
  kind?: string
  path?: string
  bytes?: number
  truncated?: boolean
}

export type HandoffStatus = 'preview' | 'running' | 'completed' | 'cancelled' | 'failed' | string

export interface HandoffEventDTO {
  ts?: number
  kind?: string
  summary?: string
  [k: string]: unknown
}

export interface HandoffRecordDTO {
  id: string
  agent: string
  project_id: string
  cwd: string
  isolation: 'worktree' | 'workspace' | string
  status: HandoffStatus
  brief_preview: string
  brief_sha256: string
  sources?: HandoffSourceDTO[]
  delegation_chain?: string[]
  created_at?: number
  sent_at?: number | null
  ended_at?: number | null
  actor?: string
  session_id?: string | null
  worktree_path?: string | null
  wip_branch?: string | null
  worktree_preserved?: boolean
  error?: string | null
  events?: HandoffEventDTO[]
}

export interface HandoffListDTO {
  handoffs?: HandoffRecordDTO[]
}

export interface CreateHandoffDraftInput {
  agent: string
  projectId: string
  cwd: string
  isolation?: 'worktree' | 'workspace' | ''
  goal: string
  acceptanceCriteria?: string
  includePrometheusMd?: boolean
  files?: string[]
}

export interface CreateHandoffDraftBody {
  agent: string
  project_id: string
  cwd: string
  isolation?: 'worktree' | 'workspace'
  brief: {
    goal: string
    acceptance_criteria?: string
    include_prometheus_md: boolean
    files?: string[]
  }
}

export type HandoffTone = 'ok' | 'warn' | 'err' | 'arc'

const HEX64_RE = /^[0-9a-f]{64}$/i

export function buildCreateDraftBody(input: CreateHandoffDraftInput): CreateHandoffDraftBody {
  const files = (input.files ?? [])
    .map((f) => f.trim())
    .filter((f) => f.length > 0)
  const ac = (input.acceptanceCriteria ?? '').trim()
  const body: CreateHandoffDraftBody = {
    agent: input.agent.trim(),
    project_id: input.projectId.trim(),
    cwd: input.cwd.trim(),
    brief: {
      goal: input.goal.trim(),
      include_prometheus_md: input.includePrometheusMd !== false
    }
  }
  if (input.isolation === 'worktree' || input.isolation === 'workspace') {
    body.isolation = input.isolation
  }
  if (ac) body.brief.acceptance_criteria = ac
  if (files.length > 0) body.brief.files = files
  return body
}

export function canSendDraft(rec: Pick<HandoffRecordDTO, 'status' | 'brief_sha256'> | null | undefined): boolean {
  if (!rec) return false
  return rec.status === 'preview' && typeof rec.brief_sha256 === 'string' && HEX64_RE.test(rec.brief_sha256.trim())
}

export function canCancelHandoff(rec: Pick<HandoffRecordDTO, 'status'> | null | undefined): boolean {
  if (!rec) return false
  return rec.status === 'preview' || rec.status === 'running'
}

export function handoffStatusTone(status: HandoffStatus): HandoffTone {
  switch (status) {
    case 'completed':
      return 'ok'
    case 'running':
      return 'arc'
    case 'failed':
      return 'err'
    default:
      return 'warn'
  }
}

export function handoffStatusLabel(status: HandoffStatus): string {
  switch (status) {
    case 'preview':
      return 'Awaiting confirmation'
    case 'running':
      return 'Running'
    case 'completed':
      return 'Completed'
    case 'cancelled':
      return 'Cancelled'
    case 'failed':
      return 'Failed'
    default:
      return status || 'Unknown'
  }
}

export function egressSummary(state: ProjectEgressDTO | null | undefined): {
  label: string
  tone: HandoffTone
  detail: string
} {
  if (!state) {
    return {
      label: 'Unknown',
      tone: 'warn',
      detail: 'Enter a project ID to inspect its external egress policy.'
    }
  }
  if (state.restricted) {
    return {
      label: 'Restricted (permanently blocked)',
      tone: 'err',
      detail: state.reason || 'This project is restricted from sending data to external agents.'
    }
  }
  if (state.allow_external) {
    const bound = state.folder ? `Bound to ${state.folder}` : 'Enabled'
    return {
      label: 'External egress ON',
      tone: 'ok',
      detail: bound
    }
  }
  return {
    label: 'External egress OFF (default)',
    tone: 'warn',
    detail: state.reason || 'Nothing leaves this machine until you explicitly enable external egress for this project and folder.'
  }
}

export function handoffErrorLine(err: unknown): string {
  const status = httpStatusFromError(err)
  if (status === 404) {
    return 'Handoffs are not available on this Prometheus version (requires /api/handoffs).'
  }
  const sentence = daemonErrorSentence(err)
  if (sentence) return sentence
  if (status === 403) return 'Refused by external egress or owner-only policy.'
  if (status === 409) return 'Refused: daemon is paused or brief confirmation changed.'
  if (status === 503) return 'Outside-agent confinement floor is unavailable on this host.'
  return err instanceof Error ? err.message : String(err)
}

export function fmtHandoffTime(ts?: number | null, nowMs: number = Date.now()): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return '—'
  const ms = ts > 1e12 ? ts : ts * 1000
  const sec = Math.max(0, Math.round((nowMs - ms) / 1000))
  if (sec < 60) return `${sec}s ago`
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`
  return `${Math.floor(sec / 86400)}d ago`
}
