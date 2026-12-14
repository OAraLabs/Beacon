import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { asList, isAuthError } from '@shared/daemon-api'
import {
  BLACKBOARD_MISSION_KEY,
  BLACKBOARD_REPO_KEY,
  acceptanceCommandOf,
  blackboardBoardPath,
  blackboardPillarRevokePath,
  buildMissionCreateBody,
  classifyBlackboardError,
  extractBlackboardPillars,
  itemStatusLabel,
  itemStatusTone,
  summarizeOverlay,
  type BlackboardBoardResponseDTO,
  type BlackboardEscalationDTO,
  type BlackboardItemDTO,
  type BlackboardLiveWorktreeDTO,
  type BlackboardOverlayDTO,
  type BlackboardPillarStatusDTO,
  type BlackboardTone
} from '@shared/blackboard'
import { NotAuthorized } from './NotAuthorized'

// Blackboard B3 Mission Overlay & Owner Controls (Codex Forge UX, Prometheus PR 1023 & 1024).
// Displays git-verified mission status computed by Prometheus open code (never a mutable status
// column): roadmap DAG, stale evidence, open escalations, live worktrees, pinned mission.md,
// append-only interpretations, plus owner-only mission init, roadmap amend, and pillar status/revoke.

const MONO = 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)'

interface ChatProjectChoice {
  id: string
  name?: string
  folder?: string
}

interface MilestoneRow {
  id: string
  title: string
  dependsOn: string
  acceptance: string
  expectedExitCode: string
  ownerHint: string
}

const DEFAULT_MILESTONES: MilestoneRow[] = [
  { id: 'm.1', title: 'First milestone', dependsOn: '-', acceptance: 'pytest', expectedExitCode: '0', ownerHint: 'coder' }
]

function sanitizeCell(raw: string, fallback = '-'): string {
  const clean = raw.replace(/\|/g, '/').replace(/\r?\n/g, ' ').trim()
  return clean || fallback
}

function milestonesToRoadmapMd(rows: MilestoneRow[]): string {
  const header = '| id | title | depends_on | acceptance | expected_exit_code | owner_hint |\n|---|---|---|---|---|---|\n'
  const body = rows
    .map((r, i) => {
      const id = sanitizeCell(r.id, `m.${i + 1}`)
      const title = sanitizeCell(r.title, `Milestone ${i + 1}`)
      const dep = sanitizeCell(r.dependsOn, '-')
      const accRaw = sanitizeCell(r.acceptance, 'pytest').replace(/^`+|`+$/g, '')
      const exitCode = /^\d+$/.test(r.expectedExitCode.trim()) ? r.expectedExitCode.trim() : '0'
      const owner = sanitizeCell(r.ownerHint, 'coder')
      return `| ${id} | ${title} | ${dep} | \`${accRaw}\` | ${exitCode} | ${owner} |`
    })
    .join('\n')
  return `${header}${body}\n`
}

function parseRoadmapMdToMilestones(md: string): MilestoneRow[] | null {
  const lines = md
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('|') && l.endsWith('|'))
  if (lines.length < 3) return null
  const dataLines = lines.slice(2)
  const parsed: MilestoneRow[] = []
  for (const line of dataLines) {
    const cells = line
      .slice(1, -1)
      .split('|')
      .map((c) => c.trim())
    if (cells.length < 6) return null
    parsed.push({
      id: cells[0] || `m.${parsed.length + 1}`,
      title: cells[1] || '',
      dependsOn: cells[2] || '-',
      acceptance: (cells[3] || '').replace(/^`+|`+$/g, ''),
      expectedExitCode: cells[4] || '0',
      ownerHint: cells[5] || 'coder'
    })
  }
  return parsed.length > 0 ? parsed : null
}

function shortRepoName(p: string): string {
  const parts = p.split('/').filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : 'Not selected'
}

const preBox: CSSProperties = {
  margin: 0,
  padding: 12,
  borderRadius: 8,
  border: '1px solid var(--line)',
  background: 'var(--paper)',
  fontFamily: MONO,
  fontSize: 12,
  color: 'var(--c-text)',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  maxHeight: 240,
  overflowY: 'auto'
}

function pillClass(tone: BlackboardTone): string {
  if (tone === 'ok') return 'cd-pill cd-pill-ok'
  if (tone === 'err') return 'cd-pill cd-pill-err'
  if (tone === 'arc') return 'cd-pill cd-pill-arc'
  if (tone === 'warn') return 'cd-pill cd-pill-warn'
  return 'cd-pill'
}

function bridge() {
  const b = window.beacon
  if (!b) throw new Error('bridge unavailable')
  return b
}

export function BlackboardPanel() {
  const [repo, setRepo] = useState('')
  const [missionId, setMissionId] = useState('')
  const [projects, setProjects] = useState<ChatProjectChoice[]>([])
  const [board, setBoard] = useState<BlackboardOverlayDTO | null>(null)
  const [loading, setLoading] = useState(false)
  const [authErr, setAuthErr] = useState(false)
  const [errState, setErrState] = useState<{ kind: string; message: string } | null>(null)
  const [expandedItem, setExpandedItem] = useState<string | null>(null)
  const [runBusyItem, setRunBusyItem] = useState<string | null>(null)
  const [actionBanner, setActionBanner] = useState<{ ok: boolean; text: string } | null>(null)

  // Owner drawers
  const [drawer, setDrawer] = useState<'none' | 'create' | 'amend' | 'pillars'>('none')
  const [newMissionMd, setNewMissionMd] = useState('# Mission\n')
  const [milestones, setMilestones] = useState<MilestoneRow[]>(DEFAULT_MILESTONES)
  const [roadmapEditorMode, setRoadmapEditorMode] = useState<'visual' | 'raw'>('visual')
  const [newRoadmapMd, setNewRoadmapMd] = useState(() => milestonesToRoadmapMd(DEFAULT_MILESTONES))
  const [allowOutsideWorkers, setAllowOutsideWorkers] = useState(false)
  const [newAllowedAgents, setNewAllowedAgents] = useState('')
  const [newProjectId, setNewProjectId] = useState('')
  const [amendRoadmapMd, setAmendRoadmapMd] = useState('')
  const [pillars, setPillars] = useState<BlackboardPillarStatusDTO[]>([])
  const [pillarsLoading, setPillarsLoading] = useState(false)
  const [drawerBusy, setDrawerBusy] = useState(false)

  const syncMilestones = useCallback((next: MilestoneRow[]) => {
    setMilestones(next)
    setNewRoadmapMd(milestonesToRoadmapMd(next))
  }, [])

  const loadPillars = useCallback(async () => {
    setPillarsLoading(true)
    try {
      const res = await bridge().daemon.get('/api/devices')
      setPillars(extractBlackboardPillars(res))
    } catch {
      // Non-fatal: keep existing pillar list when /api/devices is temporarily unavailable.
    } finally {
      setPillarsLoading(false)
    }
  }, [])

  useEffect(() => {
    void (bridge().daemon.get('/api/chat-projects') as Promise<{ projects?: ChatProjectChoice[] }>)
      .then((res) => setProjects(asList<ChatProjectChoice>(res?.projects)))
      .catch(() => undefined)
    void loadPillars()
  }, [loadPillars])

  const loadBoard = useCallback(
    async (r: string = repo, mid: string = missionId) => {
      const cleanR = r.trim()
      const cleanM = mid.trim()
      if (!cleanR || !cleanM) return
      void bridge().settings.set(BLACKBOARD_REPO_KEY, cleanR).catch(() => undefined)
      void bridge().settings.set(BLACKBOARD_MISSION_KEY, cleanM).catch(() => undefined)
      setLoading(true)
      setErrState(null)
      setAuthErr(false)
      try {
        const res = (await bridge().daemon.get(blackboardBoardPath(cleanR, cleanM))) as BlackboardBoardResponseDTO
        setBoard(res?.board ?? null)
      } catch (e) {
        if (isAuthError(e)) setAuthErr(true)
        else setErrState(classifyBlackboardError(e))
        setBoard(null)
      } finally {
        setLoading(false)
      }
    },
    [repo, missionId]
  )

  useEffect(() => {
    let alive = true
    void Promise.all([
      bridge().settings.get(BLACKBOARD_REPO_KEY).catch(() => null),
      bridge().settings.get(BLACKBOARD_MISSION_KEY).catch(() => null)
    ]).then(([savedRepo, savedMission]) => {
      if (!alive) return
      const r = (savedRepo ?? '').trim()
      const m = (savedMission ?? '').trim()
      if (r) setRepo(r)
      if (m) setMissionId(m)
      if (r && m) void loadBoard(r, m)
    })
    return () => {
      alive = false
    }
    // Load per-Prometheus saved mission once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const startNativeRun = useCallback(
    async (item: BlackboardItemDTO) => {
      if (!board) return
      setRunBusyItem(item.id)
      setActionBanner(null)
      try {
        const res = (await bridge().daemon.write(
          '/api/blackboard/run',
          {
            repo: repo.trim(),
            mission_id: board.mission_id,
            item_id: item.id,
            worker_kind: 'native'
          },
          'POST'
        )) as { run?: { run_id?: string; branch?: string } }
        setActionBanner({
          ok: true,
          text: `Started run ${res?.run?.run_id ?? ''} for ${item.id} on ${res?.run?.branch ?? 'worker branch'}.`
        })
        await loadBoard(repo, board.mission_id)
      } catch (e) {
        const info = classifyBlackboardError(e)
        setActionBanner({ ok: false, text: info.message })
      } finally {
        setRunBusyItem(null)
      }
    },
    [board, repo, loadBoard]
  )

  const handleCreateMission = useCallback(async () => {
    setDrawerBusy(true)
    setActionBanner(null)
    try {
      const body = buildMissionCreateBody({
        repo,
        missionId,
        missionMd: newMissionMd,
        roadmapMd: newRoadmapMd,
        allowedAcpAgents: allowOutsideWorkers ? newAllowedAgents : '',
        projectId: allowOutsideWorkers ? newProjectId : ''
      })
      const res = (await bridge().daemon.write('/api/blackboard/missions', body, 'POST')) as {
        mission?: { mission_id?: string; roadmap_sha256?: string }
      }
      setActionBanner({
        ok: true,
        text: `Mission "${res?.mission?.mission_id ?? missionId}" created and pinned (${String(res?.mission?.roadmap_sha256 ?? '').slice(0, 12)}…).`
      })
      setDrawer('none')
      await loadBoard(repo, res?.mission?.mission_id ?? missionId)
    } catch (e) {
      setActionBanner({ ok: false, text: classifyBlackboardError(e).message })
    } finally {
      setDrawerBusy(false)
    }
  }, [repo, missionId, newMissionMd, newRoadmapMd, allowOutsideWorkers, newAllowedAgents, newProjectId, loadBoard])

  const handleAmendRoadmap = useCallback(async () => {
    if (!missionId.trim()) return
    setDrawerBusy(true)
    setActionBanner(null)
    try {
      const body: Record<string, unknown> = {
        repo: repo.trim(),
        roadmap_md: amendRoadmapMd
      }
      const res = (await bridge().daemon.write(
        `/api/blackboard/missions/${encodeURIComponent(missionId.trim())}/amend`,
        body,
        'POST'
      )) as { amendment?: { roadmap_sha256?: string; added_items?: string[]; changed_items?: string[] } }
      setActionBanner({
        ok: true,
        text: `Roadmap amended and re-pinned (${String(res?.amendment?.roadmap_sha256 ?? '').slice(0, 12)}…).`
      })
      setDrawer('none')
      await loadBoard(repo, missionId)
    } catch (e) {
      setActionBanner({ ok: false, text: classifyBlackboardError(e).message })
    } finally {
      setDrawerBusy(false)
    }
  }, [repo, missionId, amendRoadmapMd, loadBoard])

  const handleRevokePillar = useCallback(
    async (pillarId: string, pillarLabel: string) => {
      const clean = pillarId.trim()
      if (!clean) return
      setDrawerBusy(true)
      setActionBanner(null)
      try {
        await bridge().daemon.write(blackboardPillarRevokePath(clean), undefined, 'DELETE')
        setActionBanner({ ok: true, text: `Revoked pillar "${pillarLabel}" (${clean}).` })
        await loadPillars()
      } catch (e) {
        setActionBanner({ ok: false, text: classifyBlackboardError(e).message })
      } finally {
        setDrawerBusy(false)
      }
    },
    [loadPillars]
  )

  if (authErr) return <NotAuthorized what="Blackboard" />

  const summary = summarizeOverlay(board)
  const items = asList<BlackboardItemDTO>(board?.items)
  const escalations = asList<BlackboardEscalationDTO>(board?.escalations).filter((e) => e.open !== false)
  const worktrees = asList<BlackboardLiveWorktreeDTO>(board?.live_worktrees)
  const activePillars = pillars.filter((p) => !p.revoked_at).length

  return (
    <div className="cd-shell">
      <div className="cd-scroll">
        <div className="cd-max">
          {/* Codex Forge Hero */}
          <div className="cd-hero">
            <div className="cd-hero-copy">
              <h2 className="cd-hero-title">Blackboard Missions</h2>
              <p className="cd-hero-sub">
                Pin a shared constitution and milestone roadmap so multiple coding workers stay aligned, isolated, and git-verified.
              </p>
            </div>
            <div className="cd-hero-actions">
              <button
                type="button"
                className={`cd-btn cd-btn-sm${drawer === 'create' ? ' cd-btn-primary' : ' cd-btn-primary'}`}
                onClick={() => setDrawer(drawer === 'create' ? 'none' : 'create')}
              >
                {drawer === 'create' ? 'Close Builder' : '+ New Mission'}
              </button>
              <button
                type="button"
                className="cd-btn cd-btn-sm"
                disabled={!board}
                onClick={() => setDrawer(drawer === 'amend' ? 'none' : 'amend')}
              >
                Amend Roadmap
              </button>
              <button
                type="button"
                className="cd-btn cd-btn-sm"
                onClick={() => {
                  const next = drawer === 'pillars' ? 'none' : 'pillars'
                  setDrawer(next)
                  if (next === 'pillars') void loadPillars()
                }}
              >
                Pillar Status {activePillars > 0 ? `(${activePillars})` : ''}
              </button>
            </div>
          </div>

          {/* KPI Summary Strip */}
          <div className="cd-kpi-row">
            <div className="cd-kpi">
              <span className="cd-kpi-label">Repository</span>
              <span className="cd-kpi-val is-mono" title={repo || undefined}>{shortRepoName(repo)}</span>
            </div>
            <div className="cd-kpi">
              <span className="cd-kpi-label">Milestones</span>
              <span className="cd-kpi-val">
                {board ? `${summary.merged}/${summary.total}` : milestones.length}{' '}
                <span style={{ fontSize: 12, color: 'var(--ink3)', fontFamily: 'var(--font-mono)' }}>
                  {board ? `(${summary.progressPct}%)` : 'draft'}
                </span>
              </span>
            </div>
            <div className="cd-kpi">
              <span className="cd-kpi-label">Constitution</span>
              <span className="cd-kpi-val is-mono" style={{ color: board ? 'var(--c-ok-text)' : 'var(--ink2)' }}>
                {board ? '✓ SHA-256 Pinned' : 'SHA-256 Pin'}
              </span>
            </div>
            <div className="cd-kpi">
              <span className="cd-kpi-label">Workers &amp; Pillars</span>
              <span className="cd-kpi-val is-mono" style={{ color: activePillars > 0 ? 'var(--c-ok-text)' : 'var(--ink2)' }}>
                {board ? `${worktrees.length} live` : allowOutsideWorkers ? 'Native + ACP' : 'Native Only'}
              </span>
            </div>
          </div>

          {/* Mission Loader Bar */}
          <div className="cd-card">
            <div className="cd-card-head">
              <span className="cd-eyebrow">Load Existing Mission</span>
              {projects.some((p) => p.folder) ? (
                <div className="cd-chips">
                  {projects
                    .filter((p) => p.folder)
                    .map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`cd-chip${repo.trim() === (p.folder ?? '').trim() ? ' is-sel' : ''}`}
                        onClick={() => {
                          if (p.folder) setRepo(p.folder)
                          setNewProjectId(p.id)
                        }}
                      >
                        {p.name || p.id}
                      </button>
                    ))}
                </div>
              ) : null}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,2fr) minmax(0,1fr) auto', gap: 10, alignItems: 'end' }}>
              <label className="cd-field-group">
                <span className="cd-hint">Repository folder</span>
                <input className="cd-input cd-mono" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="/path/to/git/repo" />
              </label>
              <label className="cd-field-group">
                <span className="cd-hint">Mission ID</span>
                <input className="cd-input cd-mono" value={missionId} onChange={(e) => setMissionId(e.target.value)} placeholder="auth-hardening" />
              </label>
              <button
                type="button"
                className="cd-btn cd-btn-primary"
                disabled={loading || !repo.trim() || !missionId.trim()}
                onClick={() => void loadBoard()}
              >
                {loading ? 'Loading…' : 'Load Board'}
              </button>
            </div>
          </div>

          {actionBanner ? (
            <div className={`cd-banner ${actionBanner.ok ? 'cd-banner-ok' : 'cd-banner-err'} cd-mono`} style={{ fontSize: 12 }}>
              {actionBanner.text}
            </div>
          ) : null}

          {errState ? (
            <div
              className={`cd-banner ${errState.kind === 'disabled' || errState.kind === 'unsupported' ? '' : 'cd-banner-err'}`}
              style={{ fontSize: 12.5 }}
            >
              {errState.message}
            </div>
          ) : null}

          {/* Owner Start New Mission Drawer (Visual Milestone Builder + Raw Markdown toggle) */}
          {drawer === 'create' ? (
            <div className="cd-card cd-card-hero">
              <div className="cd-card-head">
                <div>
                  <span className="cd-eyebrow">Start a New Mission</span>
                  <div className="cd-hint" style={{ marginTop: 2 }}>
                    Pins <code className="cd-mono">mission.md</code> and <code className="cd-mono">roadmap.md</code> hashes in Prometheus&apos;s data dir.
                  </div>
                </div>
                <div className="cd-seg" role="tablist" aria-label="Roadmap editor mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={roadmapEditorMode === 'visual'}
                    className={`cd-seg-btn${roadmapEditorMode === 'visual' ? ' is-active' : ''}`}
                    onClick={() => {
                      const parsed = parseRoadmapMdToMilestones(newRoadmapMd)
                      if (parsed) setMilestones(parsed)
                      setRoadmapEditorMode('visual')
                    }}
                  >
                    Visual Builder
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={roadmapEditorMode === 'raw'}
                    className={`cd-seg-btn${roadmapEditorMode === 'raw' ? ' is-active' : ''}`}
                    onClick={() => setRoadmapEditorMode('raw')}
                  >
                    Raw Markdown
                  </button>
                </div>
              </div>

              {/* Allowed Workers clean toggle */}
              <div className="cd-field-group">
                <div className="cd-label-row">
                  <span>Allowed Workers</span>
                  <span className="cd-hint">Native Prometheus workers stay local; outside ACP requires egress</span>
                </div>
                <div className="cd-chips">
                  <button
                    type="button"
                    className={`cd-chip${!allowOutsideWorkers ? ' is-ok' : ''}`}
                    onClick={() => setAllowOutsideWorkers(false)}
                  >
                    ✓ Prometheus Native Only
                  </button>
                  <button
                    type="button"
                    className={`cd-chip${allowOutsideWorkers ? ' is-sel' : ''}`}
                    onClick={() => setAllowOutsideWorkers(true)}
                  >
                    + Allow Outside ACP Agents
                  </button>
                </div>
                {allowOutsideWorkers ? (
                  <div className="cd-two-equal" style={{ marginTop: 4 }}>
                    <label className="cd-field-group">
                      <span className="cd-hint">Outside agent names (comma-separated)</span>
                      <input className="cd-input cd-mono" value={newAllowedAgents} onChange={(e) => setNewAllowedAgents(e.target.value)} placeholder="claude, codex" />
                    </label>
                    <label className="cd-field-group">
                      <span className="cd-hint">Egress project ID</span>
                      <input className="cd-input cd-mono" value={newProjectId} onChange={(e) => setNewProjectId(e.target.value)} placeholder="my-project" />
                    </label>
                  </div>
                ) : null}
              </div>

              {/* Mission Constitution */}
              <label className="cd-field-group">
                <div className="cd-label-row">
                  <span>Mission Constitution (mission.md)</span>
                  <span className="cd-hint">Immutable once pinned</span>
                </div>
                <textarea
                  className="cd-textarea"
                  rows={3}
                  value={newMissionMd}
                  onChange={(e) => setNewMissionMd(e.target.value)}
                  placeholder="Describe the mission objective, constraints, and non-negotiables…"
                />
              </label>

              {/* Milestones: Visual Builder OR Raw Markdown */}
              {roadmapEditorMode === 'visual' ? (
                <div className="cd-field-group">
                  <div className="cd-label-row">
                    <span>Roadmap Milestones (auto-compiled to roadmap.md)</span>
                    <button
                      type="button"
                      className="cd-btn cd-btn-sm"
                      onClick={() =>
                        syncMilestones([
                          ...milestones,
                          {
                            id: `m.${milestones.length + 1}`,
                            title: '',
                            dependsOn: milestones.length > 0 ? milestones[milestones.length - 1].id : '-',
                            acceptance: 'pytest',
                            expectedExitCode: '0',
                            ownerHint: 'coder'
                          }
                        ])
                      }
                    >
                      + Add Milestone
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {milestones.map((row, idx) => (
                      <div key={idx} className="cd-ms-row">
                        <input
                          className="cd-input cd-mono"
                          style={{ padding: '6px 7px', fontSize: 11.5 }}
                          value={row.id}
                          aria-label="Milestone ID"
                          placeholder="m.1"
                          onChange={(e) => {
                            const next = milestones.map((m, i) => (i === idx ? { ...m, id: e.target.value } : m))
                            syncMilestones(next)
                          }}
                        />
                        <input
                          className="cd-input"
                          style={{ padding: '6px 8px', fontSize: 12 }}
                          value={row.title}
                          aria-label="Milestone title"
                          placeholder="What gets built or verified"
                          onChange={(e) => {
                            const next = milestones.map((m, i) => (i === idx ? { ...m, title: e.target.value } : m))
                            syncMilestones(next)
                          }}
                        />
                        <input
                          className="cd-input cd-mono"
                          style={{ padding: '6px 8px', fontSize: 11.5 }}
                          value={row.acceptance}
                          aria-label="Verification command"
                          placeholder="pytest tests/"
                          onChange={(e) => {
                            const next = milestones.map((m, i) => (i === idx ? { ...m, acceptance: e.target.value } : m))
                            syncMilestones(next)
                          }}
                        />
                        <input
                          className="cd-input cd-mono"
                          style={{ padding: '6px 7px', fontSize: 11 }}
                          value={row.ownerHint}
                          aria-label="Role"
                          placeholder="coder"
                          onChange={(e) => {
                            const next = milestones.map((m, i) => (i === idx ? { ...m, ownerHint: e.target.value } : m))
                            syncMilestones(next)
                          }}
                        />
                        <input
                          className="cd-input cd-mono"
                          style={{ padding: '6px 7px', fontSize: 11 }}
                          value={row.dependsOn}
                          aria-label="Depends on"
                          placeholder="dep (-)"
                          title="Depends on milestone ID (or - for none)"
                          onChange={(e) => {
                            const next = milestones.map((m, i) => (i === idx ? { ...m, dependsOn: e.target.value } : m))
                            syncMilestones(next)
                          }}
                        />
                        <button
                          type="button"
                          className="cd-btn cd-btn-sm"
                          style={{ padding: '5px 8px' }}
                          disabled={milestones.length <= 1}
                          title="Remove milestone"
                          onClick={() => syncMilestones(milestones.filter((_, i) => i !== idx))}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <label className="cd-field-group">
                  <div className="cd-label-row">
                    <span>roadmap.md (Markdown table)</span>
                    <span className="cd-hint">SHA-256 pinned in daemon data dir</span>
                  </div>
                  <textarea className="cd-textarea cd-mono" rows={5} value={newRoadmapMd} onChange={(e) => setNewRoadmapMd(e.target.value)} />
                </label>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="cd-btn cd-btn-primary"
                    disabled={drawerBusy || !repo.trim() || !missionId.trim()}
                    onClick={() => void handleCreateMission()}
                  >
                    {drawerBusy ? 'Creating…' : 'Create & Pin Mission'}
                  </button>
                  <button type="button" className="cd-btn" disabled={drawerBusy} onClick={() => setDrawer('none')}>
                    Close
                  </button>
                </div>
                {!repo.trim() || !missionId.trim() ? (
                  <span className="cd-hint">Enter a repository folder and Mission ID above to create.</span>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Owner Amend Roadmap Drawer */}
          {drawer === 'amend' ? (
            <div className="cd-card">
              <span className="cd-eyebrow">Amend Mission Roadmap</span>
              <div className="cd-hint">
                Updates <code className="cd-mono">roadmap.md</code> and re-pins the daemon digest while keeping <code className="cd-mono">mission.md</code> immutable.
              </div>
              <label className="cd-field-group">
                <span className="cd-hint">Updated roadmap.md</span>
                <textarea
                  className="cd-textarea cd-mono"
                  rows={6}
                  value={amendRoadmapMd}
                  onChange={(e) => setAmendRoadmapMd(e.target.value)}
                  placeholder="| id | title | depends_on | acceptance | expected_exit_code | owner_hint |"
                />
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="cd-btn cd-btn-primary"
                  disabled={drawerBusy || !amendRoadmapMd.trim()}
                  onClick={() => void handleAmendRoadmap()}
                >
                  {drawerBusy ? 'Amending…' : 'Amend & Re-pin'}
                </button>
                <button type="button" className="cd-btn" disabled={drawerBusy} onClick={() => setDrawer('none')}>
                  Close
                </button>
              </div>
            </div>
          ) : null}

          {/* Owner Pillar Status & Revocation Drawer */}
          {drawer === 'pillars' ? (
            <div className="cd-card">
              <div className="cd-card-head">
                <span className="cd-eyebrow">Blackboard Pillar Status</span>
                <button type="button" className="cd-btn cd-btn-sm" disabled={pillarsLoading} onClick={() => void loadPillars()}>
                  {pillarsLoading ? 'Refreshing…' : '↻ Refresh'}
                </button>
              </div>
              <div className="cd-hint" style={{ lineHeight: 1.5 }}>
                Pillar credentials are minted and delivered exclusively by Prometheus&apos;s launcher via a private
                <code className="cd-mono"> 0600 </code>
                scratch file (never displayed or stored by hand) and revoked automatically on stop, restart, and Pause.
              </div>
              {pillars.length === 0 ? (
                <div className="cd-hint">No Blackboard pillar is currently active or enrolled on this Prometheus.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {pillars.map((p) => {
                    const revoked = Boolean(p.revoked_at)
                    return (
                      <div
                        key={p.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '9px 12px',
                          borderRadius: 8,
                          border: '1px solid var(--line)',
                          background: 'var(--paper)',
                          flexWrap: 'wrap'
                        }}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)' }}>{p.name}</span>
                            <span className={pillClass(revoked ? 'warn' : 'ok')}>{revoked ? 'Revoked' : 'Active'}</span>
                          </div>
                          <div className="cd-hint cd-mono" style={{ fontSize: 11 }}>
                            id: {p.id}
                            {p.last_seen_at ? ` · last seen: ${String(p.last_seen_at)}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="cd-btn cd-btn-danger cd-btn-sm"
                          disabled={drawerBusy || revoked}
                          onClick={() => void handleRevokePillar(p.id, p.name)}
                        >
                          {revoked ? 'Revoked' : 'Revoke'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ) : null}

          {/* Live B3 Overlay */}
          {board ? (
            <>
              <div className="cd-card cd-card-hero">
                <div className="cd-card-head">
                  <div className="cd-pills">
                    <strong className="cd-mono" style={{ fontSize: 14, color: 'var(--ink)', marginRight: 4 }}>{board.mission_id}</strong>
                    <span className="cd-pill cd-pill-ok">
                      {summary.merged}/{summary.total} merged ({summary.progressPct}%)
                    </span>
                    {summary.running > 0 ? <span className="cd-pill cd-pill-arc">{summary.running} running</span> : null}
                    {summary.branchGreen > 0 ? <span className="cd-pill cd-pill-arc">{summary.branchGreen} branch-green</span> : null}
                    {summary.blocked > 0 ? <span className="cd-pill cd-pill-err">{summary.blocked} blocked</span> : null}
                    {summary.staleCount > 0 ? <span className="cd-pill cd-pill-err">{summary.staleCount} stale evidence</span> : null}
                    {board.paused ? <span className="cd-pill cd-pill-err">PAUSED</span> : null}
                    <span className={board.interpretations_append_only_ok === false ? 'cd-pill cd-pill-err' : 'cd-pill cd-pill-ok'}>
                      {board.interpretations_append_only_ok === false ? 'Interpretations integrity violated' : 'Interpretations append-only OK'}
                    </span>
                  </div>
                  <button type="button" className="cd-btn cd-btn-sm" disabled={loading} onClick={() => void loadBoard()}>
                    ↻ Refresh
                  </button>
                </div>
                <div className="cd-hint cd-mono" style={{ fontSize: 11.5 }}>
                  integration: {board.integration_branch} ({board.integration_tip.slice(0, 10)}) · board: {board.board_ref} ({board.board_commit.slice(0, 10)})
                </div>
              </div>

              {escalations.length > 0 ? (
                <div className="cd-banner cd-banner-err" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <strong style={{ fontSize: 13 }}>Open Escalations — Supervised Mode ({escalations.length})</strong>
                  {escalations.map((esc) => (
                    <div key={esc.escalation_id} className="cd-mono" style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <div>[{esc.item_id}] {esc.reason} (by {esc.escalated_by ?? 'unknown'})</div>
                      {esc.evidence ? <div style={{ color: 'var(--ink)' }}>{esc.evidence}</div> : null}
                    </div>
                  ))}
                </div>
              ) : null}

              {/* Roadmap Items */}
              <div className="cd-card">
                <span className="cd-eyebrow">Roadmap Milestones ({items.length})</span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {items.map((item) => {
                    const isOpen = expandedItem === item.id
                    const acc = acceptanceCommandOf(item)
                    const canStart = item.status !== 'merged' && !item.claimed && (item.missing_dependencies?.length ?? 0) === 0 && !board.paused
                    return (
                      <div key={item.id} style={{ border: '1px solid var(--line)', borderRadius: 8, background: 'var(--paper)', overflow: 'hidden' }}>
                        <div style={{ padding: '9px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            onClick={() => setExpandedItem(isOpen ? null : item.id)}
                            style={{
                              border: 'none',
                              background: 'transparent',
                              color: 'var(--ink)',
                              cursor: 'pointer',
                              textAlign: 'left',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              flex: 1,
                              minWidth: 180,
                              font: 'inherit',
                              padding: 0
                            }}
                          >
                            <span className="cd-mono" style={{ fontWeight: 600, color: 'var(--c-arc)' }}>{item.id}</span>
                            <span style={{ fontSize: 13 }}>{item.title}</span>
                          </button>
                          <div className="cd-pills">
                            {item.owner_hint ? <span className="cd-pill cd-pill-warn">{item.owner_hint}</span> : null}
                            <span className={pillClass(itemStatusTone(item.status))}>{itemStatusLabel(item.status)}</span>
                            {item.stale_evidence ? <span className="cd-pill cd-pill-err">Stale evidence</span> : null}
                            {item.escalated ? <span className="cd-pill cd-pill-err">Escalated</span> : null}
                            <button
                              type="button"
                              className="cd-btn cd-btn-sm"
                              disabled={!canStart || runBusyItem === item.id}
                              onClick={() => void startNativeRun(item)}
                            >
                              {runBusyItem === item.id ? 'Starting…' : 'Start Run'}
                            </button>
                          </div>
                        </div>
                        {(item.depends_on?.length ?? 0) > 0 ? (
                          <div style={{ padding: '0 12px 8px' }} className="cd-hint cd-mono">
                            depends on: {item.depends_on?.join(', ')}
                            {(item.missing_dependencies?.length ?? 0) > 0 ? (
                              <span style={{ color: 'var(--c-err-text)' }}> · waiting on: {item.missing_dependencies?.join(', ')}</span>
                            ) : null}
                          </div>
                        ) : null}
                        {isOpen ? (
                          <div style={{ borderTop: '1px solid var(--line)', padding: 12, background: 'var(--node)', fontSize: 12, fontFamily: MONO, display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div>verification (exit {acc.expectedExitCode}): {acc.command || '—'}</div>
                            {item.live_run ? (
                              <div style={{ color: 'var(--c-arc)' }}>
                                live run {item.live_run.run_id}: {item.live_run.acting_agent} on {item.live_run.branch} (delegated by {item.live_run.delegated_by})
                              </div>
                            ) : null}
                            {item.landed_merged_result ? (
                              <div style={{ color: 'var(--c-ok-text)' }}>
                                landed merge {item.landed_merged_result.merge_id ?? ''}: tree {String(item.landed_merged_result.tree ?? '').slice(0, 10)} (exit {item.landed_merged_result.exit_code})
                              </div>
                            ) : null}
                            {item.stale_files && item.stale_files.length > 0 ? (
                              <div style={{ color: 'var(--c-err-text)' }}>stale files modified after merge: {item.stale_files.join(', ')}</div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="cd-two-equal">
                <div className="cd-card">
                  <span className="cd-eyebrow">Live Mission Worktrees ({worktrees.length})</span>
                  {worktrees.length === 0 ? (
                    <div className="cd-hint">No active worker worktrees.</div>
                  ) : (
                    <pre style={preBox}>
                      {worktrees.map((w) => `${w.branch ?? '(detached)'} @ ${w.head.slice(0, 10)} — ${w.path}`).join('\n')}
                    </pre>
                  )}
                </div>
                <div className="cd-card">
                  <span className="cd-eyebrow">Pinned Mission Constitution (mission.md)</span>
                  <pre style={preBox}>{board.mission_md || '—'}</pre>
                </div>
              </div>

              {board.interpretations_md ? (
                <div className="cd-card">
                  <span className="cd-eyebrow">Interpretations (append-only)</span>
                  <pre style={preBox}>{board.interpretations_md}</pre>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
