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
  parseAgentAllowlist,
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

// Blackboard B3 Mission Overlay & Owner Controls (Phase 2, Prometheus PR 1023 and PR 1024).
// Displays git-verified mission status computed by Prometheus open code (never a mutable status
// column): roadmap DAG, stale evidence, open escalations, live worktrees, pinned mission.md,
// append-only interpretations, plus owner-only mission init, roadmap amend, and pillar status/revoke.

const MONO = 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)'

interface ChatProjectChoice {
  id: string
  name?: string
  folder?: string
}

const panel: CSSProperties = { flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }
const head: CSSProperties = { padding: '10px 16px', borderBottom: '1px solid var(--c-line)', background: 'var(--c-raise)', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }
const bodyWrap: CSSProperties = { flex: 1, overflow: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }
const card: CSSProperties = { border: '1px solid var(--c-line)', borderRadius: 8, padding: 14, background: 'var(--c-raise)', display: 'flex', flexDirection: 'column', gap: 10 }
const field: CSSProperties = { fontSize: 13, padding: '7px 10px', borderRadius: 6, border: '1px solid var(--c-line)', background: 'var(--c-void)', color: 'var(--c-text)', outline: 'none', font: 'inherit', width: '100%', boxSizing: 'border-box' }
const monoField: CSSProperties = { ...field, fontFamily: MONO }
const labelStyle: CSSProperties = { fontSize: 12, color: 'var(--c-text-dim)', display: 'flex', flexDirection: 'column', gap: 4 }
const preBox: CSSProperties = { margin: 0, padding: 10, borderRadius: 6, border: '1px solid var(--c-line)', background: 'var(--c-void)', fontFamily: MONO, fontSize: 12, color: 'var(--c-text)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 240, overflowY: 'auto' }

const btn = (disabled = false, variant: 'default' | 'primary' | 'danger' = 'default'): CSSProperties => ({
  fontSize: 12,
  padding: '6px 12px',
  borderRadius: 6,
  border: `1px solid ${variant === 'primary' ? 'var(--c-arc)' : variant === 'danger' ? 'var(--c-err)' : 'var(--c-line)'}`,
  background: disabled ? 'var(--c-base)' : variant === 'primary' ? 'var(--c-arc)' : 'var(--c-inset)',
  color: disabled ? 'var(--c-text-faint)' : variant === 'primary' ? 'var(--c-on-arc)' : variant === 'danger' ? 'var(--c-err-text)' : 'var(--c-text)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  font: 'inherit'
})

const badge = (tone: BlackboardTone): CSSProperties => ({
  fontSize: 11,
  fontFamily: MONO,
  padding: '2px 7px',
  borderRadius: 4,
  border: `1px solid ${tone === 'ok' ? 'var(--c-ok)' : tone === 'err' ? 'var(--c-err)' : tone === 'arc' ? 'var(--c-arc)' : 'var(--c-line)'}`,
  background: tone === 'ok' ? 'var(--c-ok-soft)' : tone === 'err' ? 'var(--c-err-soft)' : tone === 'arc' ? 'var(--c-arc-soft)' : 'var(--c-base)',
  color: tone === 'ok' ? 'var(--c-ok-text)' : tone === 'err' ? 'var(--c-err-text)' : tone === 'arc' ? 'var(--c-arc)' : 'var(--c-text-dim)',
  whiteSpace: 'nowrap'
})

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

  // Collapsible owner drawers
  const [drawer, setDrawer] = useState<'none' | 'create' | 'amend' | 'pillars'>('none')
  const [newMissionMd, setNewMissionMd] = useState('# Mission\n')
  const [newRoadmapMd, setNewRoadmapMd] = useState(
    '| id | title | depends_on | acceptance | expected_exit_code | owner_hint |\n|---|---|---|---|---|---|\n| m.1 | First item | - | `pytest` | 0 | coder |\n'
  )
  const [newAllowedAgents, setNewAllowedAgents] = useState('')
  const [newProjectId, setNewProjectId] = useState('')
  const [amendRoadmapMd, setAmendRoadmapMd] = useState('')
  const [pillars, setPillars] = useState<BlackboardPillarStatusDTO[]>([])
  const [pillarsLoading, setPillarsLoading] = useState(false)
  const [drawerBusy, setDrawerBusy] = useState(false)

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
        allowedAcpAgents: newAllowedAgents,
        projectId: newProjectId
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
  }, [repo, missionId, newMissionMd, newRoadmapMd, newAllowedAgents, newProjectId, loadBoard])

  const handleAmendRoadmap = useCallback(async () => {
    if (!missionId.trim()) return
    setDrawerBusy(true)
    setActionBanner(null)
    try {
      const body: Record<string, unknown> = {
        repo: repo.trim(),
        roadmap_md: amendRoadmapMd
      }
      if (newAllowedAgents.trim()) body.allowed_acp_agents = parseAgentAllowlist(newAllowedAgents)
      if (newProjectId.trim()) body.project_id = newProjectId.trim()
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
  }, [repo, missionId, amendRoadmapMd, newAllowedAgents, newProjectId, loadBoard])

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

  return (
    <div style={panel}>
      <div style={head}>
        <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--c-text)' }}>Blackboard Mission Overlay</span>
        <span style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>Git-verified status · Pinned roadmap &amp; constitution</span>
        <div style={{ flex: 1 }} />
        <button style={btn(false, drawer === 'create' ? 'primary' : 'default')} onClick={() => setDrawer(drawer === 'create' ? 'none' : 'create')}>
          New mission…
        </button>
        <button style={btn(!board, drawer === 'amend' ? 'primary' : 'default')} disabled={!board} onClick={() => setDrawer(drawer === 'amend' ? 'none' : 'amend')}>
          Amend roadmap…
        </button>
        <button
          style={btn(false, drawer === 'pillars' ? 'primary' : 'default')}
          onClick={() => {
            const next = drawer === 'pillars' ? 'none' : 'pillars'
            setDrawer(next)
            if (next === 'pillars') void loadPillars()
          }}
        >
          Pillar status…
        </button>
      </div>

      <div style={bodyWrap}>
        {/* Target bar */}
        <div style={card}>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr auto', gap: 8, alignItems: 'end' }}>
            <label style={labelStyle}>
              Repository (absolute path)
              <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="/path/to/git/repo" style={monoField} />
            </label>
            <label style={labelStyle}>
              Mission ID
              <input value={missionId} onChange={(e) => setMissionId(e.target.value)} placeholder="auth" style={monoField} />
            </label>
            <button style={btn(loading || !repo.trim() || !missionId.trim(), 'primary')} disabled={loading || !repo.trim() || !missionId.trim()} onClick={() => void loadBoard()}>
              {loading ? 'Loading…' : 'Load board'}
            </button>
          </div>
          {projects.some((p) => p.folder) ? (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>Folders:</span>
              {projects
                .filter((p) => p.folder)
                .map((p) => (
                  <button
                    key={p.id}
                    style={btn(false)}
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

        {actionBanner ? (
          <div
            style={{
              ...card,
              borderColor: actionBanner.ok ? 'var(--c-ok)' : 'var(--c-err)',
              background: actionBanner.ok ? 'var(--c-ok-soft)' : 'var(--c-err-soft)',
              color: actionBanner.ok ? 'var(--c-ok-text)' : 'var(--c-err-text)',
              fontSize: 12,
              fontFamily: MONO
            }}
          >
            {actionBanner.text}
          </div>
        ) : null}

        {errState ? (
          <div
            style={{
              ...card,
              borderColor: errState.kind === 'disabled' || errState.kind === 'unsupported' ? 'var(--c-line)' : 'var(--c-err)',
              background: errState.kind === 'disabled' || errState.kind === 'unsupported' ? 'var(--c-raise)' : 'var(--c-err-soft)',
              color: errState.kind === 'disabled' || errState.kind === 'unsupported' ? 'var(--c-text-dim)' : 'var(--c-err-text)',
              fontSize: 13
            }}
          >
            {errState.message}
          </div>
        ) : null}

        {/* Owner Create Mission Drawer */}
        {drawer === 'create' ? (
          <div style={card}>
            <strong style={{ fontSize: 13, color: 'var(--c-text)' }}>Initialize Mission (`POST /api/blackboard/missions`)</strong>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={labelStyle}>
                Allowed outside ACP agents (comma-separated, empty = native only)
                <input value={newAllowedAgents} onChange={(e) => setNewAllowedAgents(e.target.value)} placeholder="claude, codex" style={monoField} />
              </label>
              <label style={labelStyle}>
                Egress project ID (required only if allowing ACP agents)
                <input value={newProjectId} onChange={(e) => setNewProjectId(e.target.value)} placeholder="my-project" style={monoField} />
              </label>
            </div>
            <label style={labelStyle}>
              mission.md (immutable constitution, SHA-256 pinned)
              <textarea rows={3} value={newMissionMd} onChange={(e) => setNewMissionMd(e.target.value)} style={monoField} />
            </label>
            <label style={labelStyle}>
              roadmap.md (Markdown table — SHA-256 pinned in daemon data dir)
              <textarea rows={5} value={newRoadmapMd} onChange={(e) => setNewRoadmapMd(e.target.value)} style={monoField} />
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={btn(drawerBusy || !repo.trim() || !missionId.trim(), 'primary')} disabled={drawerBusy || !repo.trim() || !missionId.trim()} onClick={() => void handleCreateMission()}>
                {drawerBusy ? 'Creating…' : 'Create & pin mission'}
              </button>
              <button style={btn(drawerBusy)} disabled={drawerBusy} onClick={() => setDrawer('none')}>
                Close
              </button>
            </div>
          </div>
        ) : null}

        {/* Owner Amend Roadmap Drawer */}
        {drawer === 'amend' ? (
          <div style={card}>
            <strong style={{ fontSize: 13, color: 'var(--c-text)' }}>Amend Roadmap (`POST /api/blackboard/missions/{missionId}/amend`)</strong>
            <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
              Updates `roadmap.md` / `roadmap.json` and re-pins the daemon digest while keeping `mission.md` immutable.
            </div>
            <label style={labelStyle}>
              New roadmap.md
              <textarea rows={6} value={amendRoadmapMd} onChange={(e) => setAmendRoadmapMd(e.target.value)} placeholder="| id | title | depends_on | acceptance | expected_exit_code | owner_hint |" style={monoField} />
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={btn(drawerBusy || !amendRoadmapMd.trim(), 'primary')} disabled={drawerBusy || !amendRoadmapMd.trim()} onClick={() => void handleAmendRoadmap()}>
                {drawerBusy ? 'Amending…' : 'Amend & re-pin'}
              </button>
              <button style={btn(drawerBusy)} disabled={drawerBusy} onClick={() => setDrawer('none')}>
                Close
              </button>
            </div>
          </div>
        ) : null}

        {/* Owner Pillar Status & Revocation Drawer */}
        {drawer === 'pillars' ? (
          <div style={card}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <strong style={{ fontSize: 13, color: 'var(--c-text)' }}>Blackboard Pillar Status</strong>
              <button style={btn(pillarsLoading)} disabled={pillarsLoading} onClick={() => void loadPillars()}>
                {pillarsLoading ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
            <div style={{ fontSize: 12, color: 'var(--c-text-dim)', lineHeight: 1.5 }}>
              Pillar credentials are minted and delivered exclusively by Prometheus&apos;s launcher via a private
              <span style={{ fontFamily: MONO }}> 0600 </span>
              scratch file (never displayed or stored by hand) and revoked automatically on stop, restart, and Pause.
            </div>
            {pillars.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                No Blackboard pillar is currently active or enrolled on this Prometheus.
              </div>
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
                        padding: '8px 10px',
                        borderRadius: 6,
                        border: '1px solid var(--c-border)',
                        background: 'var(--c-raise)',
                        flexWrap: 'wrap'
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>{p.name}</span>
                          <span style={badge(revoked ? 'warn' : 'ok')}>{revoked ? 'Revoked' : 'Active'}</span>
                        </div>
                        <div style={{ fontSize: 11, fontFamily: MONO, color: 'var(--c-text-dim)' }}>
                          id: {p.id}
                          {p.last_seen_at ? ` · last seen: ${String(p.last_seen_at)}` : ''}
                        </div>
                      </div>
                      <button
                        style={btn(drawerBusy || revoked, 'danger')}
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
            <div style={card}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 14, fontFamily: MONO, color: 'var(--c-text)' }}>{board.mission_id}</strong>
                  <span style={badge('ok')}>
                    {summary.merged}/{summary.total} merged ({summary.progressPct}%)
                  </span>
                  {summary.running > 0 ? <span style={badge('arc')}>{summary.running} running</span> : null}
                  {summary.branchGreen > 0 ? <span style={badge('arc')}>{summary.branchGreen} branch-green</span> : null}
                  {summary.blocked > 0 ? <span style={badge('err')}>{summary.blocked} blocked</span> : null}
                  {summary.staleCount > 0 ? <span style={badge('err')}>{summary.staleCount} stale evidence</span> : null}
                  {board.paused ? <span style={badge('err')}>PAUSED</span> : null}
                  <span style={badge(board.interpretations_append_only_ok === false ? 'err' : 'ok')}>
                    {board.interpretations_append_only_ok === false ? 'Interpretations integrity violated' : 'Interpretations append-only OK'}
                  </span>
                </div>
                <button style={btn(loading)} disabled={loading} onClick={() => void loadBoard()}>
                  Refresh
                </button>
              </div>
              <div style={{ fontSize: 12, fontFamily: MONO, color: 'var(--c-text-dim)' }}>
                integration: {board.integration_branch} ({board.integration_tip.slice(0, 10)}) · board: {board.board_ref} ({board.board_commit.slice(0, 10)})
              </div>
            </div>

            {escalations.length > 0 ? (
              <div style={{ ...card, borderColor: 'var(--c-err)', background: 'var(--c-err-soft)' }}>
                <strong style={{ fontSize: 13, color: 'var(--c-err-text)' }}>
                  Open Escalations — Supervised Mode ({escalations.length})
                </strong>
                {escalations.map((esc) => (
                  <div key={esc.escalation_id} style={{ fontSize: 12, fontFamily: MONO, color: 'var(--c-err-text)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <div>
                      [{esc.item_id}] {esc.reason} (by {esc.escalated_by ?? 'unknown'})
                    </div>
                    {esc.evidence ? <div style={{ color: 'var(--c-text)' }}>{esc.evidence}</div> : null}
                  </div>
                ))}
              </div>
            ) : null}

            {/* Roadmap Items */}
            <div style={card}>
              <strong style={{ fontSize: 13, color: 'var(--c-text)' }}>Roadmap Items ({items.length})</strong>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {items.map((item) => {
                  const isOpen = expandedItem === item.id
                  const acc = acceptanceCommandOf(item)
                  const canStart = item.status !== 'merged' && !item.claimed && (item.missing_dependencies?.length ?? 0) === 0 && !board.paused
                  return (
                    <div key={item.id} style={{ border: '1px solid var(--c-line)', borderRadius: 6, background: 'var(--c-base)', overflow: 'hidden' }}>
                      <div style={{ padding: '8px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          onClick={() => setExpandedItem(isOpen ? null : item.id)}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--c-text)',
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
                          <span style={{ fontFamily: MONO, fontWeight: 600, fontSize: 12 }}>{item.id}</span>
                          <span style={{ fontSize: 13 }}>{item.title}</span>
                        </button>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          {item.owner_hint ? <span style={badge('warn')}>{item.owner_hint}</span> : null}
                          <span style={badge(itemStatusTone(item.status))}>{itemStatusLabel(item.status)}</span>
                          {item.stale_evidence ? <span style={badge('err')}>Stale evidence</span> : null}
                          {item.escalated ? <span style={badge('err')}>Escalated</span> : null}
                          <button
                            style={btn(!canStart || runBusyItem === item.id)}
                            disabled={!canStart || runBusyItem === item.id}
                            onClick={() => void startNativeRun(item)}
                          >
                            {runBusyItem === item.id ? 'Starting…' : 'Start run'}
                          </button>
                        </div>
                      </div>
                      {(item.depends_on?.length ?? 0) > 0 ? (
                        <div style={{ padding: '0 10px 6px', fontSize: 11, fontFamily: MONO, color: 'var(--c-text-dim)' }}>
                          depends_on: {item.depends_on?.join(', ')}
                          {(item.missing_dependencies?.length ?? 0) > 0 ? (
                            <span style={{ color: 'var(--c-err-text)' }}> · missing: {item.missing_dependencies?.join(', ')}</span>
                          ) : null}
                        </div>
                      ) : null}
                      {isOpen ? (
                        <div style={{ borderTop: '1px solid var(--c-line)', padding: 10, background: 'var(--c-void)', fontSize: 12, fontFamily: MONO, display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div>
                            acceptance (exit {acc.expectedExitCode}): {acc.command || '—'}
                          </div>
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

            {/* Worktrees, Pinned Constitution, and Append-Only Interpretations */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div style={card}>
                <strong style={{ fontSize: 13, color: 'var(--c-text)' }}>Live Mission Worktrees ({worktrees.length})</strong>
                {worktrees.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>No active worker worktrees.</div>
                ) : (
                  <pre style={preBox}>
                    {worktrees.map((w) => `${w.branch ?? '(detached)'} @ ${w.head.slice(0, 10)} — ${w.path}`).join('\n')}
                  </pre>
                )}
              </div>
              <div style={card}>
                <strong style={{ fontSize: 13, color: 'var(--c-text)' }}>Pinned Mission Constitution (`mission.md`)</strong>
                <pre style={preBox}>{board.mission_md || '—'}</pre>
              </div>
            </div>
            {board.interpretations_md ? (
              <div style={card}>
                <strong style={{ fontSize: 13, color: 'var(--c-text)' }}>Interpretations (`interpretations.md`, append-only)</strong>
                <pre style={preBox}>{board.interpretations_md}</pre>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  )
}
