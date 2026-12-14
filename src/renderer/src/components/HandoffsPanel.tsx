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

// Outside-agent Handoffs surface (Codex Forge UX, Prometheus PR 1015).
// Owner-only: external egress is OFF by default per project, folder-bound, and permanently locked
// for restricted projects. Every handoff compiles a server-side brief preview first; nothing leaves
// the machine until the owner reviews the exact brief and confirms its brief_sha256.

const MONO = 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)'
const POLL_MS = 3_000

const ACP_YAML_SNIPPET = `acp:
  clients:
    claude:
      command: ["claude", "--acp"]
    codex:
      command: ["codex", "--acp"]`

interface ChatProjectChoice {
  id: string
  name?: string
  folder?: string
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
  maxHeight: 280,
  overflowY: 'auto'
}

function pillClass(tone: HandoffTone): string {
  if (tone === 'ok') return 'cd-pill cd-pill-ok'
  if (tone === 'err') return 'cd-pill cd-pill-err'
  if (tone === 'arc') return 'cd-pill cd-pill-arc'
  return 'cd-pill'
}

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
  const [copiedYaml, setCopiedYaml] = useState(false)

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

  const step1Done = Boolean(agent.trim() && projectId.trim() && cwd.trim())
  const step2Done = Boolean(egress?.allow_external && !egress?.restricted)
  const step3Done = Boolean(selected)

  const friendlyEgressPill = !egress
    ? { label: '🔒 Locked by Default', cls: 'cd-pill' }
    : egress.restricted
      ? { label: '🔒 Permanently Restricted', cls: 'cd-pill cd-pill-err' }
      : egress.allow_external
        ? { label: '✓ Allowed · Folder-Bound', cls: 'cd-pill cd-pill-ok' }
        : { label: '🔒 Locked · Local Only', cls: 'cd-pill cd-pill-arc' }

  return (
    <div className="cd-shell">
      <div className="cd-scroll">
        <div className="cd-max">
          <div className="cd-hero">
            <div className="cd-hero-copy">
              <h2 className="cd-hero-title">Outside-Agent Handoffs</h2>
              <p className="cd-hero-sub">
                Delegate a scoped coding task to Claude Code, Codex, or another external CLI — with folder-bound egress and hash-verified brief approval before anything leaves your machine.
              </p>
            </div>
            <div className="cd-hero-actions">
              <button type="button" className="cd-btn cd-btn-sm" disabled={loading} onClick={() => void refreshAll()}>
                {loading ? 'Refreshing…' : '↻ Refresh'}
              </button>
            </div>
          </div>

          <div className="cd-flow-bar">
            <div className={`cd-flow-step${step1Done ? ' is-done' : ' is-active'}`}>
              <span className={`cd-step-num${step1Done ? ' is-done' : ' is-active'}`}>{step1Done ? '✓' : '1'}</span>
              <div>
                <b>Pick Agent &amp; Repo</b>
                <small>Scoped to one folder</small>
              </div>
            </div>
            <div className={`cd-flow-step${step2Done ? ' is-done' : step1Done ? ' is-active' : ''}`}>
              <span className={`cd-step-num${step2Done ? ' is-done' : step1Done ? ' is-active' : ''}`}>{step2Done ? '✓' : '2'}</span>
              <div>
                <b>Unlock Egress Gate</b>
                <small>Off by default per project</small>
              </div>
            </div>
            <div className={`cd-flow-step${step3Done ? ' is-done' : step2Done ? ' is-active' : ''}`}>
              <span className={`cd-step-num${step3Done ? ' is-done' : step2Done ? ' is-active' : ''}`}>{step3Done ? '✓' : '3'}</span>
              <div>
                <b>Inspect &amp; Confirm Brief</b>
                <small>Verified by SHA-256 hash</small>
              </div>
            </div>
          </div>

          {loadErr ? <div className="cd-banner cd-banner-err" style={{ fontSize: 12.5 }}>{loadErr}</div> : null}

          <div className="cd-two-equal">
            {/* Outside Agents card */}
            <div className="cd-card">
              <div className="cd-card-head">
                <span className="cd-eyebrow">Outside Agents</span>
                <span className={`cd-pill${agents.length > 0 ? ' cd-pill-ok' : ' cd-pill-warn'}`}>
                  {agents.length} configured
                </span>
              </div>
              {agents.length === 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink2)', lineHeight: 1.5 }}>
                    Connect an external coding agent (such as Claude Code or Codex) in your Prometheus config to delegate tasks from Beacon.
                  </p>
                  <div className="cd-pills">
                    <button
                      type="button"
                      className="cd-btn cd-btn-sm"
                      onClick={() => {
                        void navigator.clipboard?.writeText(ACP_YAML_SNIPPET).catch(() => undefined)
                        setCopiedYaml(true)
                        setTimeout(() => setCopiedYaml(false), 2200)
                      }}
                    >
                      {copiedYaml ? '✓ Copied YAML snippet' : 'Copy YAML Example'}
                    </button>
                    <span className="cd-hint">Add under <code className="cd-mono">acp.clients</code> in prometheus.yaml</span>
                  </div>
                </div>
              ) : (
                <div className="cd-chips">
                  {agents.map((a) => (
                    <button
                      key={a.name}
                      type="button"
                      className={`cd-chip${agent === a.name ? ' is-sel' : ''}`}
                      onClick={() => setAgent(a.name)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '6px 10px' }}
                    >
                      <span style={{ fontWeight: 600 }}>{a.name}</span>
                      <span className={a.available ? 'cd-pill cd-pill-ok' : 'cd-pill cd-pill-err'} style={{ fontSize: 9.5, padding: '1px 6px' }}>
                        {a.available ? 'Ready' : 'Missing binary'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Folder Egress Gate card */}
            <div className="cd-card">
              <div className="cd-card-head">
                <span className="cd-eyebrow">Folder Egress Gate</span>
                <span className={friendlyEgressPill.cls}>{friendlyEgressPill.label}</span>
              </div>

              {projects.length > 0 ? (
                <div className="cd-chips">
                  {projects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`cd-chip${projectId === p.id ? ' is-sel' : ''}`}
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

              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.2fr) auto', gap: 8, alignItems: 'end' }}>
                <label className="cd-field-group">
                  <span className="cd-hint">Project ID</span>
                  <input
                    className="cd-input cd-mono"
                    value={projectId}
                    onChange={(e) => {
                      setProjectId(e.target.value)
                      setEgress(null)
                      setConfirmEnableEgress(false)
                    }}
                    placeholder="my-project"
                    list="handoff-chat-projects"
                  />
                  <datalist id="handoff-chat-projects">
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>{p.name || p.id}</option>
                    ))}
                  </datalist>
                </label>
                <label className="cd-field-group">
                  <span className="cd-hint">Workspace folder</span>
                  <input
                    className="cd-input cd-mono"
                    value={cwd}
                    onChange={(e) => setCwd(e.target.value)}
                    placeholder="/path/to/repo"
                  />
                </label>
                <button type="button" className="cd-btn cd-btn-sm" disabled={egressBusy || !projectId.trim()} onClick={() => void loadEgress(projectId)}>
                  {egressBusy ? 'Checking…' : 'Check'}
                </button>
              </div>

              <div className="cd-hint">{egInfo.detail}</div>
              {egressErr ? <div className="cd-banner cd-banner-err cd-mono" style={{ fontSize: 11.5 }}>{egressErr}</div> : null}

              {egress && !egress.restricted ? (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  {egress.allow_external ? (
                    <button type="button" className="cd-btn cd-btn-danger cd-btn-sm" disabled={egressBusy} onClick={() => void updateEgress(false)}>
                      Lock egress (disable)
                    </button>
                  ) : (
                    <button type="button" className="cd-btn cd-btn-sm" disabled={egressBusy || !cwd.trim()} onClick={() => setConfirmEnableEgress(true)}>
                      Unlock egress for this folder…
                    </button>
                  )}
                  {!egress.allow_external && !cwd.trim() ? (
                    <span className="cd-hint">Enter the folder path first to bind egress.</span>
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
          </div>

          {/* Compose Handoff Brief */}
          <div className="cd-card">
            <div className="cd-card-head">
              <span className="cd-eyebrow">Compose Handoff Brief</span>
              <span className="cd-pill cd-pill-ok">✓ Preview Only — Nothing Sent Yet</span>
            </div>

            <div className="cd-two-equal">
              <label className="cd-field-group">
                <span className="cd-label-row"><span>Outside Agent</span></span>
                <select className="cd-select" value={agent} onChange={(e) => setAgent(e.target.value)}>
                  <option value="">Select configured agent…</option>
                  {agents.map((a) => (
                    <option key={a.name} value={a.name}>
                      {a.name} {a.available ? '' : '(missing binary)'}
                    </option>
                  ))}
                </select>
              </label>
              <label className="cd-field-group">
                <span className="cd-label-row"><span>Workspace Isolation</span></span>
                <select className="cd-select" value={isolation} onChange={(e) => setIsolation(e.target.value as 'worktree' | 'workspace' | '')}>
                  <option value="">Auto (isolated git worktree)</option>
                  <option value="worktree">Git worktree</option>
                  <option value="workspace">Direct workspace</option>
                </select>
              </label>
            </div>

            <label className="cd-field-group">
              <span className="cd-label-row">
                <span>What should the outside agent build or fix?</span>
                <span className="cd-hint">Compiled server-side into an audited brief</span>
              </span>
              <textarea
                className="cd-textarea"
                rows={3}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="Describe the concrete coding task to hand off…"
              />
            </label>

            <div className="cd-two-equal">
              <label className="cd-field-group">
                <span className="cd-label-row">
                  <span>Verification checks (optional)</span>
                </span>
                <textarea
                  className="cd-textarea"
                  rows={2}
                  value={acceptanceCriteria}
                  onChange={(e) => setAcceptanceCriteria(e.target.value)}
                  placeholder="Tests or verification commands…"
                />
              </label>
              <label className="cd-field-group">
                <span className="cd-label-row">
                  <span>Focus files (optional, one per line)</span>
                </span>
                <textarea
                  className="cd-textarea cd-mono"
                  rows={2}
                  value={filesText}
                  onChange={(e) => setFilesText(e.target.value)}
                  placeholder="src/app.py"
                />
              </label>
            </div>

            {draftErr ? <div className="cd-banner cd-banner-err cd-mono" style={{ fontSize: 12 }}>{draftErr}</div> : null}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <button type="button" className="cd-btn cd-btn-primary" disabled={!canCompile} onClick={() => void compileDraft()}>
                {draftBusy ? 'Compiling preview…' : 'Inspect Compiled Brief'}
              </button>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--c-text-dim)', cursor: 'pointer' }}>
                <input type="checkbox" checked={includePromMd} onChange={(e) => setIncludePromMd(e.target.checked)} />
                Include repo PROMETHEUS.md context
              </label>
            </div>
          </div>

          {/* Handoffs Roster & Audited Brief Inspector */}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 280px) minmax(0, 1fr)', gap: 14, minHeight: 240 }}>
            <div className="cd-card">
              <div className="cd-card-head">
                <span className="cd-eyebrow">Handoffs ({handoffs.length})</span>
              </div>
              {handoffs.length === 0 ? (
                <div className="cd-hint">No handoffs compiled yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, overflowY: 'auto', maxHeight: 380 }}>
                  {handoffs.map((h) => {
                    const activeRow = selected?.id === h.id
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => setSelectedId(h.id)}
                        className={`cd-proj-card${activeRow ? ' is-active' : ''}`}
                        style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit' }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <span className="cd-mono" style={{ fontWeight: 600, color: 'var(--ink)' }}>{h.agent}</span>
                          <span className={pillClass(handoffStatusTone(h.status))} style={{ fontSize: 9.5, padding: '1px 6px' }}>
                            {handoffStatusLabel(h.status)}
                          </span>
                        </div>
                        <div className="cd-mono" style={{ fontSize: 10.5, color: 'var(--ink3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {h.project_id} · {fmtHandoffTime(h.created_at)}
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="cd-card">
              {!selected ? (
                <div className="cd-hint" style={{ padding: '10px 0' }}>
                  Compile a brief preview above or pick a handoff on the left to inspect its exact text, SHA-256 hash, delegation chain, and status.
                </div>
              ) : (
                <>
                  <div className="cd-card-head">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong className="cd-mono" style={{ fontSize: 13, color: 'var(--ink)' }}>{selected.id}</strong>
                      <span className={pillClass(handoffStatusTone(selected.status))}>{handoffStatusLabel(selected.status)}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      {canSendDraft(selected) ? (
                        <button type="button" className="cd-btn cd-btn-primary cd-btn-sm" disabled={actionBusy} onClick={() => void confirmAndSend(selected)}>
                          {actionBusy ? 'Sending…' : 'Confirm & Send Brief'}
                        </button>
                      ) : null}
                      {canCancelHandoff(selected) ? (
                        <button type="button" className="cd-btn cd-btn-danger cd-btn-sm" disabled={actionBusy} onClick={() => void cancelHandoff(selected)}>
                          Cancel
                        </button>
                      ) : null}
                    </div>
                  </div>
                  {actionErr ? <div className="cd-banner cd-banner-err cd-mono" style={{ fontSize: 11.5 }}>{actionErr}</div> : null}
                  <div className="cd-pills">
                    <span className="cd-pill">agent: {selected.agent}</span>
                    <span className="cd-pill">isolation: {selected.isolation}</span>
                    <span className="cd-pill">project: {selected.project_id}</span>
                    {selected.brief_sha256 ? <span className="cd-pill">sha256: {selected.brief_sha256.slice(0, 12)}…</span> : null}
                  </div>
                  <div className="cd-hint cd-mono" style={{ fontSize: 11 }}>
                    cwd: {selected.cwd}
                    {selected.delegation_chain?.length ? ` · chain: ${selected.delegation_chain.join(' → ')}` : ''}
                    {selected.worktree_path ? ` · worktree: ${selected.worktree_path}${selected.wip_branch ? ` (${selected.wip_branch})` : ''}` : ''}
                  </div>
                  {selected.error ? (
                    <div className="cd-banner cd-banner-err cd-mono" style={{ fontSize: 11.5 }}>{selected.error}</div>
                  ) : null}
                  <div className="cd-eyebrow">Exact Brief Preview (verified by hash on send)</div>
                  <pre style={preBox}>{selected.brief_preview}</pre>
                  {selected.events && selected.events.length > 0 ? (
                    <>
                      <div className="cd-eyebrow">Events ({selected.events.length})</div>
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
    </div>
  )
}
