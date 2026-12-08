import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { asList, isAuthError } from '@shared/daemon-api'
import {
  buildCreateDraftBody,
  canCancelHandoff,
  canSendDraft,
  egressSummary,
  fmtHandoffTime,
  handoffErrorLine,
  handoffStatusLabel,
  handoffStatusTone,
  type HandoffAgentDTO,
  type HandoffAgentsListDTO,
  type HandoffListDTO,
  type HandoffRecordDTO,
  type HandoffTone,
  type ProjectEgressDTO
} from '@shared/handoffs'
import { NotAuthorized } from './NotAuthorized'
import { InlineConfirm } from './InlineDialogs'

// Outside-agent Handoffs surface (Phase 1, Prometheus PR 1015).
// Owner-only: external egress is OFF by default per project, folder-bound, and permanently locked
// for restricted projects. Every handoff compiles a server-side brief preview first; nothing leaves
// the machine until the owner reviews the exact brief and confirms its brief_sha256.

const MONO = 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)'
const POLL_MS = 3_000

interface ChatProjectChoice {
  id: string
  name?: string
  folder?: string
}

const panel: CSSProperties = { position: 'relative', flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }
const head: CSSProperties = { padding: '10px 16px', borderBottom: '1px solid var(--c-line)', background: 'var(--c-raise)', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }
const bodyWrap: CSSProperties = { flex: 1, overflow: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }
const card: CSSProperties = { border: '1px solid var(--c-line)', borderRadius: 8, padding: 14, background: 'var(--c-raise)', display: 'flex', flexDirection: 'column', gap: 10 }
const field: CSSProperties = { fontSize: 13, padding: '7px 10px', borderRadius: 6, border: '1px solid var(--c-line)', background: 'var(--c-void)', color: 'var(--c-text)', outline: 'none', font: 'inherit', width: '100%', boxSizing: 'border-box' }
const monoField: CSSProperties = { ...field, fontFamily: MONO }
const labelStyle: CSSProperties = { fontSize: 12, color: 'var(--c-text-dim)', display: 'flex', flexDirection: 'column', gap: 4 }
const preBox: CSSProperties = { margin: 0, padding: 10, borderRadius: 6, border: '1px solid var(--c-line)', background: 'var(--c-void)', fontFamily: MONO, fontSize: 12, color: 'var(--c-text)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 280, overflowY: 'auto' }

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

const badge = (tone: HandoffTone): CSSProperties => ({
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

export function HandoffsPanel() {
  const [agents, setAgents] = useState<HandoffAgentDTO[]>([])
  const [handoffs, setHandoffs] = useState<HandoffRecordDTO[]>([])
  const [projects, setProjects] = useState<ChatProjectChoice[]>([])
  const [authErr, setAuthErr] = useState(false)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Project + Egress state
  const [projectId, setProjectId] = useState('')
  const [cwd, setCwd] = useState('')
  const [egress, setEgress] = useState<ProjectEgressDTO | null>(null)
  const [egressBusy, setEgressBusy] = useState(false)
  const [egressErr, setEgressErr] = useState<string | null>(null)
  const [confirmEnableEgress, setConfirmEnableEgress] = useState(false)

  // Draft composer state
  const [agent, setAgent] = useState('')
  const [isolation, setIsolation] = useState<'worktree' | 'workspace' | ''>('')
  const [goal, setGoal] = useState('')
  const [acceptanceCriteria, setAcceptanceCriteria] = useState('')
  const [filesText, setFilesText] = useState('')
  const [includePromMd, setIncludePromMd] = useState(true)
  const [draftBusy, setDraftBusy] = useState(false)
  const [draftErr, setDraftErr] = useState<string | null>(null)

  // Selected / active handoff
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const [actionErr, setActionErr] = useState<string | null>(null)

  const refreshAll = useCallback(async () => {
    setLoading(true)
    setLoadErr(null)
    setAuthErr(false)
    try {
      const [agentsRes, listRes] = await Promise.all([
        bridge().daemon.get('/api/handoffs/agents') as Promise<HandoffAgentsListDTO>,
        bridge().daemon.get('/api/handoffs') as Promise<HandoffListDTO>
      ])
      const agentList = asList<HandoffAgentDTO>(agentsRes?.agents)
      setAgents(agentList)
      setAgent((prev) => prev || agentList.find((a) => a.available)?.name || agentList[0]?.name || '')
      setHandoffs(asList<HandoffRecordDTO>(listRes?.handoffs))
    } catch (e) {
      if (isAuthError(e)) setAuthErr(true)
      else setLoadErr(handoffErrorLine(e))
    } finally {
      setLoading(false)
    }
    // Optional helper: load Chat Projects to offer quick project_id / folder picks.
    try {
      const projRes = (await bridge().daemon.get('/api/chat-projects')) as { projects?: ChatProjectChoice[] }
      setProjects(asList<ChatProjectChoice>(projRes?.projects))
    } catch {
      // Optional on older daemons.
    }
  }, [])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  // Poll while any handoff is running.
  const hasRunning = handoffs.some((h) => h.status === 'running')
  useEffect(() => {
    if (!hasRunning) return
    const t = setInterval(() => {
      void (bridge().daemon.get('/api/handoffs') as Promise<HandoffListDTO>)
        .then((r) => setHandoffs(asList<HandoffRecordDTO>(r?.handoffs)))
        .catch(() => undefined)
    }, POLL_MS)
    return () => clearInterval(t)
  }, [hasRunning])

  const egressReqRef = useRef(0)

  const loadEgress = useCallback(async (pid: string) => {
    const reqId = ++egressReqRef.current
    const clean = pid.trim()
    if (!clean) {
      setEgress(null)
      setEgressErr(null)
      setEgressBusy(false)
      return
    }
    setEgressBusy(true)
    setEgressErr(null)
    try {
      const st = (await bridge().daemon.get(`/api/handoffs/egress/${encodeURIComponent(clean)}`)) as ProjectEgressDTO
      if (reqId !== egressReqRef.current) return
      setEgress(st)
      if (st.folder) setCwd((prev) => prev || st.folder || '')
    } catch (e) {
      if (reqId !== egressReqRef.current) return
      if (isAuthError(e)) {
        setAuthErr(true)
        return
      }
      setEgress(null)
      setEgressErr(handoffErrorLine(e))
    } finally {
      if (reqId === egressReqRef.current) setEgressBusy(false)
    }
  }, [])

  const updateEgress = useCallback(
    async (allowExternal: boolean) => {
      const clean = projectId.trim()
      if (!clean) return
      if (allowExternal && (egress?.restricted || !cwd.trim())) return
      setEgressBusy(true)
      setEgressErr(null)
      setConfirmEnableEgress(false)
      try {
        const payload: Record<string, unknown> = { allow_external: allowExternal }
        if (allowExternal && cwd.trim()) payload.folder = cwd.trim()
        const st = (await bridge().daemon.write(`/api/handoffs/egress/${encodeURIComponent(clean)}`, payload, 'PUT')) as ProjectEgressDTO
        setEgress(st)
      } catch (e) {
        if (isAuthError(e)) {
          setAuthErr(true)
          return
        }
        setEgressErr(handoffErrorLine(e))
      } finally {
        setEgressBusy(false)
      }
    },
    [projectId, cwd, egress]
  )

  const compileDraft = useCallback(async () => {
    setDraftBusy(true)
    setDraftErr(null)
    setActionErr(null)
    try {
      const files = filesText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
      const body = buildCreateDraftBody({
        agent,
        projectId,
        cwd,
        isolation,
        goal,
        acceptanceCriteria,
        includePrometheusMd: includePromMd,
        files
      })
      const created = (await bridge().daemon.write('/api/handoffs', body, 'POST')) as HandoffRecordDTO
      setHandoffs((prev) => [created, ...prev.filter((h) => h.id !== created.id)])
      setSelectedId(created.id)
    } catch (e) {
      setDraftErr(handoffErrorLine(e))
    } finally {
      setDraftBusy(false)
    }
  }, [agent, projectId, cwd, isolation, goal, acceptanceCriteria, includePromMd, filesText])

  const confirmAndSend = useCallback(async (rec: HandoffRecordDTO) => {
    setActionBusy(true)
    setActionErr(null)
    try {
      const updated = (await bridge().daemon.write(
        `/api/handoffs/${encodeURIComponent(rec.id)}/send`,
        { brief_sha256: (rec.brief_sha256 ?? '').trim() },
        'POST'
      )) as HandoffRecordDTO
      setHandoffs((prev) => prev.map((h) => (h.id === updated.id ? updated : h)))
    } catch (e) {
      setActionErr(handoffErrorLine(e))
    } finally {
      setActionBusy(false)
    }
  }, [])

  const cancelHandoff = useCallback(async (rec: HandoffRecordDTO) => {
    setActionBusy(true)
    setActionErr(null)
    try {
      const updated = (await bridge().daemon.write(`/api/handoffs/${encodeURIComponent(rec.id)}/cancel`, {}, 'POST')) as HandoffRecordDTO
      setHandoffs((prev) => prev.map((h) => (h.id === updated.id ? updated : h)))
    } catch (e) {
      setActionErr(handoffErrorLine(e))
    } finally {
      setActionBusy(false)
    }
  }, [])

  if (authErr) return <NotAuthorized what="Handoffs" />

  const selected = handoffs.find((h) => h.id === selectedId) ?? handoffs[0] ?? null
  const egInfo = egressSummary(egress)
  const canCompile = !draftBusy && Boolean(agent.trim() && projectId.trim() && cwd.trim() && goal.trim())

  return (
    <div style={panel}>
      <div style={head}>
        <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--c-text)' }}>Outside-Agent Handoffs</span>
        <span style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>Per-project egress gate · Server-compiled brief preview</span>
        <div style={{ flex: 1 }} />
        <button style={btn(loading)} disabled={loading} onClick={() => void refreshAll()}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      <div style={bodyWrap}>
        {loadErr ? (
          <div style={{ ...card, borderColor: 'var(--c-err)', background: 'var(--c-err-soft)', color: 'var(--c-err-text)', fontSize: 13 }}>
            {loadErr}
          </div>
        ) : null}

        {/* Configured ACP outside agents */}
        <div style={card}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13, color: 'var(--c-text)' }}>Configured Outside Agents (`acp.clients`)</strong>
            <span style={{ fontSize: 12, color: 'var(--c-text-dim)', fontFamily: MONO }}>{agents.length} configured</span>
          </div>
          {agents.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
              No outside ACP agents configured in `acp.clients` on this Prometheus.
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {agents.map((a) => (
                <div
                  key={a.name}
                  style={{
                    padding: '6px 10px',
                    borderRadius: 6,
                    border: '1px solid var(--c-line)',
                    background: 'var(--c-base)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12
                  }}
                >
                  <span style={{ fontFamily: MONO, fontWeight: 600, color: 'var(--c-text)' }}>{a.name}</span>
                  <span style={badge(a.available ? 'ok' : 'err')}>{a.available ? 'Ready' : 'Missing binary'}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Per-project Egress Gate */}
        <div style={card}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13, color: 'var(--c-text)' }}>Per-Project External Egress Policy</strong>
            <span style={badge(egInfo.tone)}>{egInfo.label}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8, alignItems: 'end' }}>
            <label style={labelStyle}>
              Project ID
              <input
                value={projectId}
                onChange={(e) => {
                  setProjectId(e.target.value)
                  setEgress(null)
                  setConfirmEnableEgress(false)
                }}
                placeholder="my-project"
                list="handoff-chat-projects"
                style={monoField}
              />
              <datalist id="handoff-chat-projects">
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name || p.id}
                  </option>
                ))}
              </datalist>
            </label>
            <label style={labelStyle}>
              Workspace folder (absolute path)
              <input
                value={cwd}
                onChange={(e) => setCwd(e.target.value)}
                placeholder="/path/to/repo"
                style={monoField}
              />
            </label>
            <button style={btn(egressBusy || !projectId.trim())} disabled={egressBusy || !projectId.trim()} onClick={() => void loadEgress(projectId)}>
              {egressBusy ? 'Checking…' : 'Check egress'}
            </button>
          </div>
          {projects.length > 0 ? (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>Projects:</span>
              {projects.map((p) => (
                <button
                  key={p.id}
                  style={btn(false)}
                  onClick={() => {
                    setProjectId(p.id)
                    setEgress(null)
                    setConfirmEnableEgress(false)
                    setCwd(p.folder ?? '')
                    void loadEgress(p.id)
                  }}
                >
                  {p.name || p.id}
                </button>
              ))}
            </div>
          ) : null}
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>{egInfo.detail}</div>
          {egressErr ? <div style={{ fontSize: 12, color: 'var(--c-err-text)', fontFamily: MONO }}>{egressErr}</div> : null}
          {egress && !egress.restricted ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {egress.allow_external ? (
                <button style={btn(egressBusy, 'danger')} disabled={egressBusy} onClick={() => void updateEgress(false)}>
                  Disable external egress
                </button>
              ) : (
                <button style={btn(egressBusy || !cwd.trim())} disabled={egressBusy || !cwd.trim()} onClick={() => setConfirmEnableEgress(true)}>
                  Enable external egress for this folder…
                </button>
              )}
              {!egress.allow_external && !cwd.trim() ? (
                <span style={{ fontSize: 12, color: 'var(--c-text-faint)' }}>Enter the absolute workspace folder first to bind egress.</span>
              ) : null}
            </div>
          ) : null}
          {confirmEnableEgress ? (
            <InlineConfirm
              title={`Allow project "${projectId.trim()}" to send reviewed briefs from "${cwd.trim()}" to configured external ACP agents? You will still confirm every compiled brief before it is sent.`}
              confirmLabel="Enable egress"
              onConfirm={() => void updateEgress(true)}
              onCancel={() => setConfirmEnableEgress(false)}
            />
          ) : null}
        </div>

        {/* Step 1: Compile Brief Draft */}
        <div style={card}>
          <strong style={{ fontSize: 13, color: 'var(--c-text)' }}>1. Compile Handoff Brief Preview (Nothing Sent Yet)</strong>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <label style={labelStyle}>
              Outside agent
              <select value={agent} onChange={(e) => setAgent(e.target.value)} style={field}>
                <option value="">Select agent…</option>
                {agents.map((a) => (
                  <option key={a.name} value={a.name}>
                    {a.name} {a.available ? '' : '(missing binary)'}
                  </option>
                ))}
              </select>
            </label>
            <label style={labelStyle}>
              Isolation
              <select value={isolation} onChange={(e) => setIsolation(e.target.value as 'worktree' | 'workspace' | '')} style={field}>
                <option value="">Auto (worktree for git repos)</option>
                <option value="worktree">Git worktree</option>
                <option value="workspace">Direct workspace</option>
              </select>
            </label>
          </div>
          <label style={labelStyle}>
            Goal
            <textarea
              rows={3}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="Describe the concrete coding task to hand off…"
              style={field}
            />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <label style={labelStyle}>
              Acceptance criteria (optional)
              <textarea
                rows={2}
                value={acceptanceCriteria}
                onChange={(e) => setAcceptanceCriteria(e.target.value)}
                placeholder="Tests or verification commands…"
                style={field}
              />
            </label>
            <label style={labelStyle}>
              Files to include (one relative path per line, optional)
              <textarea
                rows={2}
                value={filesText}
                onChange={(e) => setFilesText(e.target.value)}
                placeholder="src/app.py"
                style={monoField}
              />
            </label>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--c-text-dim)' }}>
            <input type="checkbox" checked={includePromMd} onChange={(e) => setIncludePromMd(e.target.checked)} />
            Include repo PROMETHEUS.md context in compiled brief
          </label>
          {draftErr ? <div style={{ fontSize: 12, color: 'var(--c-err-text)', fontFamily: MONO }}>{draftErr}</div> : null}
          <div>
            <button style={btn(!canCompile, 'primary')} disabled={!canCompile} onClick={() => void compileDraft()}>
              {draftBusy ? 'Compiling preview…' : 'Compile brief preview'}
            </button>
          </div>
        </div>

        {/* Step 2 & Runs Inspector */}
        <div style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: 12, minHeight: 260 }}>
          <div style={card}>
            <strong style={{ fontSize: 13, color: 'var(--c-text)' }}>Handoffs ({handoffs.length})</strong>
            {handoffs.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>No handoffs yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, overflowY: 'auto', maxHeight: 380 }}>
                {handoffs.map((h) => {
                  const activeRow = selected?.id === h.id
                  return (
                    <button
                      key={h.id}
                      onClick={() => setSelectedId(h.id)}
                      style={{
                        textAlign: 'left',
                        padding: '8px 10px',
                        borderRadius: 6,
                        border: `1px solid ${activeRow ? 'var(--c-arc)' : 'var(--c-line)'}`,
                        background: activeRow ? 'var(--c-arc-soft)' : 'var(--c-base)',
                        color: 'var(--c-text)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                        font: 'inherit'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontFamily: MONO, fontSize: 12, fontWeight: 600 }}>{h.agent}</span>
                        <span style={badge(handoffStatusTone(h.status))}>{handoffStatusLabel(h.status)}</span>
                      </div>
                      <div style={{ fontSize: 11, fontFamily: MONO, color: 'var(--c-text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {h.project_id} · {fmtHandoffTime(h.created_at)}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div style={card}>
            {!selected ? (
              <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>Compile a brief preview or select a handoff to review its compiled brief, delegation chain, and status.</div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: 13, fontFamily: MONO, color: 'var(--c-text)' }}>{selected.id}</strong>
                    <span style={badge(handoffStatusTone(selected.status))}>{handoffStatusLabel(selected.status)}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {canSendDraft(selected) ? (
                      <button style={btn(actionBusy, 'primary')} disabled={actionBusy} onClick={() => void confirmAndSend(selected)}>
                        {actionBusy ? 'Sending…' : 'Confirm & Send brief'}
                      </button>
                    ) : null}
                    {canCancelHandoff(selected) ? (
                      <button style={btn(actionBusy, 'danger')} disabled={actionBusy} onClick={() => void cancelHandoff(selected)}>
                        Cancel
                      </button>
                    ) : null}
                  </div>
                </div>
                {actionErr ? <div style={{ fontSize: 12, color: 'var(--c-err-text)', fontFamily: MONO }}>{actionErr}</div> : null}
                <div style={{ fontSize: 12, fontFamily: MONO, color: 'var(--c-text-dim)', display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <div>agent: {selected.agent} · isolation: {selected.isolation} · project: {selected.project_id}</div>
                  <div>cwd: {selected.cwd}</div>
                  <div>brief_sha256: {selected.brief_sha256}</div>
                  {selected.delegation_chain?.length ? <div>delegation: {selected.delegation_chain.join(' → ')}</div> : null}
                  {selected.worktree_path ? <div>worktree: {selected.worktree_path}{selected.wip_branch ? ` (${selected.wip_branch})` : ''}</div> : null}
                </div>
                {selected.error ? (
                  <div style={{ fontSize: 12, fontFamily: MONO, color: 'var(--c-err-text)', background: 'var(--c-err-soft)', padding: '6px 8px', borderRadius: 4 }}>
                    {selected.error}
                  </div>
                ) : null}
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-text-dim)' }}>
                  Exact Brief Preview (verified by `brief_sha256` on send)
                </div>
                <pre style={preBox}>{selected.brief_preview}</pre>
                {selected.events && selected.events.length > 0 ? (
                  <>
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-text-dim)' }}>Events ({selected.events.length})</div>
                    <pre style={{ ...preBox, maxHeight: 160 }}>
                      {selected.events.map((ev, idx) => `${idx + 1}. [${ev.kind ?? 'event'}] ${ev.summary ?? JSON.stringify(ev)}`).join('\n')}
                    </pre>
                  </>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
