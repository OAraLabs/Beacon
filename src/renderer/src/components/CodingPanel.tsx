import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { asList, isAuthError } from '@shared/daemon-api'
import {
  CODING_DEFAULTS,
  codingGitCommands,
  codingStateLabel,
  diffLineTone,
  elapsedSeconds,
  reportFromStatus,
  roundKey,
  runPhase,
  type CodingDiffResult,
  type CodingLaunchResult,
  type CodingRoundLive,
  type CodingRunLive,
  type CodingRunReport,
  type CodingRunStatus
} from '@shared/coding'
import { NotAuthorized } from './NotAuthorized'
import { useGateway } from '../gateway-store'

// Coding surface (Phase C + Codex Forge UX) — launch a sandboxed iterate-to-green coding run on
// the daemon (POST /api/code), watch it, and review the terminal artifact. REVIEW-ONLY: no merge,
// no push from Beacon — the artifact branch lives in the daemon-side sandbox clone and the owner
// acts on it via the copy-able git commands shown here.

const MONO = 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)'
const POLL_MS = 2_500

interface ChatProjectChoice {
  id: string
  name?: string
  folder?: string
}

const VERIFY_PRESETS = [
  { label: 'pytest', cmd: 'PYTHONPATH=src python3 -m pytest tests/ -q' },
  { label: 'npm test', cmd: 'npm test' },
  { label: 'cargo test', cmd: 'cargo test' },
  { label: 'go test', cmd: 'go test ./...' }
] as const

const BUDGET_PRESETS = [
  { key: 'quick', label: 'Quick · 10r / 5m', rounds: '10', wall: '300' },
  { key: 'standard', label: 'Standard · 30r / 20m', rounds: String(CODING_DEFAULTS.maxRounds), wall: String(CODING_DEFAULTS.maxWallSeconds) },
  { key: 'deep', label: 'Deep · 60r / 45m', rounds: '60', wall: '2700' }
] as const

const pre: CSSProperties = { margin: 0, fontFamily: MONO, fontSize: 12, color: 'var(--c-text)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }
const dim: CSSProperties = { fontSize: 12, color: 'var(--c-text-dim)' }
const toneColor = (t: 'ok' | 'warn' | 'err'): string => (t === 'ok' ? 'var(--c-ok)' : t === 'err' ? 'var(--c-err)' : 'var(--c-warn)')

function copyText(s: string): void {
  void navigator.clipboard?.writeText(s).catch(() => undefined)
}

function fmtMinutes(wallStr: string): string {
  const secs = Number(wallStr)
  if (!Number.isFinite(secs) || secs <= 0) return ''
  if (secs < 60) return `${Math.round(secs)} sec`
  const mins = Math.round(secs / 60)
  return `${mins} min`
}

interface ActiveRun {
  managedId: string
  codingId: string
}

export function CodingPanel() {
  // Launch form
  const [repo, setRepo] = useState('')
  const [task, setTask] = useState('')
  const [acceptance, setAcceptance] = useState('')
  const [maxRounds, setMaxRounds] = useState(String(CODING_DEFAULTS.maxRounds))
  const [maxWall, setMaxWall] = useState(String(CODING_DEFAULTS.maxWallSeconds))
  const [customBudget, setCustomBudget] = useState(false)
  const [projects, setProjects] = useState<ChatProjectChoice[]>([])
  const [launching, setLaunching] = useState(false)
  const [formErr, setFormErr] = useState<string | null>(null)
  const [authErr, setAuthErr] = useState(false)

  // Active run
  const [run, setRun] = useState<ActiveRun | null>(null)
  const [status, setStatus] = useState<CodingRunStatus | null>(null)
  const [report, setReport] = useState<CodingRunReport | null>(null)
  const [, forceTick] = useState(0) // re-render the elapsed clock while running
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Optional helper: load known project folders for 1-click repo selection.
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let alive = true
    void (b.daemon.get('/api/chat-projects') as Promise<{ projects?: ChatProjectChoice[] }>)
      .then((res) => {
        if (!alive) return
        setProjects(asList<ChatProjectChoice>(res?.projects).filter((p) => Boolean(p.folder)))
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const launch = useCallback(async (): Promise<void> => {
    const b = window.beacon
    if (!b) return
    setLaunching(true)
    setFormErr(null)
    setAuthErr(false)
    try {
      const body = {
        repo: repo.trim(),
        description: task.trim(),
        acceptance_command: acceptance.trim(),
        max_rounds: Number(maxRounds) || CODING_DEFAULTS.maxRounds,
        max_wall_seconds: Number(maxWall) || CODING_DEFAULTS.maxWallSeconds
      }
      const res = (await b.daemon.write('/api/code', body)) as CodingLaunchResult
      setRun({ managedId: res.task_id, codingId: res.coding_task_id })
      setStatus(null)
      setReport(null)
    } catch (e) {
      if (isAuthError(e)) setAuthErr(true)
      else setFormErr(String(e instanceof Error ? e.message : e))
    } finally {
      setLaunching(false)
    }
  }, [repo, task, acceptance, maxRounds, maxWall])

  // Poll the managed task while a run is active and not yet in review.
  useEffect(() => {
    if (!run) return
    let alive = true
    const tick = async (): Promise<void> => {
      const b = window.beacon
      if (!b) return
      try {
        const s = (await b.daemon.get(`/api/code/${encodeURIComponent(run.managedId)}`)) as CodingRunStatus
        if (!alive) return
        setStatus(s)
        const rep = reportFromStatus(s)
        if (rep) setReport(rep)
        if (runPhase(s.status, !!rep) === 'review' && timerRef.current) {
          clearInterval(timerRef.current)
          timerRef.current = null
        }
      } catch (e) {
        if (!alive) return
        if (isAuthError(e)) {
          setAuthErr(true)
          if (timerRef.current) clearInterval(timerRef.current)
        }
      }
    }
    void tick()
    timerRef.current = setInterval(tick, POLL_MS)
    const clock = setInterval(() => forceTick((n) => n + 1), 1_000)
    return () => {
      alive = false
      if (timerRef.current) clearInterval(timerRef.current)
      clearInterval(clock)
    }
  }, [run])

  const [stopping, setStopping] = useState(false)
  const stop = useCallback(async (): Promise<void> => {
    const b = window.beacon
    if (!b || !run) return
    setStopping(true)
    try {
      await b.daemon.write(`/api/code/${encodeURIComponent(run.managedId)}/stop`)
    } catch (e) {
      if (isAuthError(e)) setAuthErr(true)
    } finally {
      setStopping(false)
    }
  }, [run])

  const reset = (): void => {
    setRun(null)
    setStatus(null)
    setReport(null)
    setFormErr(null)
    setStopping(false)
  }

  if (authErr) {
    return (
      <div className="cd-shell">
        <div className="cd-scroll">
          <NotAuthorized what="coding runs" />
        </div>
      </div>
    )
  }

  const { codingRuns } = useGateway()
  const live = run ? (codingRuns[`coding:${run.codingId}`] ?? null) : null
  const phase = run ? runPhase(status?.status, !!report) : 'launch'

  return (
    <div className="cd-shell">
      <div className="cd-scroll">
        <div className="cd-max">
          <div className="cd-hero">
            <div className="cd-hero-copy">
              <h2 className="cd-hero-title">
                {phase === 'launch' ? 'Run a Sandboxed Coding Task' : phase === 'running' ? 'Coding Run in Progress' : 'Review Run Artifact'}
              </h2>
              <p className="cd-hero-sub">
                Prometheus copies your repository into an isolated sandbox, iterates until your verification check passes, and leaves a clean branch for review.
              </p>
            </div>
            <div className="cd-hero-actions">
              {run ? (
                <button className="cd-btn" onClick={reset} title="Start a new coding run">
                  + New run
                </button>
              ) : (
                <div className="cd-pills">
                  <span className="cd-pill cd-pill-ok">✓ Isolated Copy</span>
                  <span className="cd-pill cd-pill-arc">Branch Only</span>
                  <span className="cd-pill">Never Merges/Pushes</span>
                </div>
              )}
            </div>
          </div>

          {phase === 'launch' ? (
            <LaunchForm
              {...{
                repo,
                setRepo,
                task,
                setTask,
                acceptance,
                setAcceptance,
                maxRounds,
                setMaxRounds,
                maxWall,
                setMaxWall,
                customBudget,
                setCustomBudget,
                projects,
                launching,
                formErr
              }}
              onLaunch={() => void launch()}
            />
          ) : phase === 'running' ? (
            <LiveRun run={run!} status={status} live={live} onStop={() => void stop()} stopping={stopping} />
          ) : (
            <ArtifactReview run={run!} status={status} report={report} />
          )}
        </div>
      </div>
    </div>
  )
}

function LaunchForm(props: {
  repo: string; setRepo: (s: string) => void
  task: string; setTask: (s: string) => void
  acceptance: string; setAcceptance: (s: string) => void
  maxRounds: string; setMaxRounds: (s: string) => void
  maxWall: string; setMaxWall: (s: string) => void
  customBudget: boolean; setCustomBudget: (b: boolean) => void
  projects: ChatProjectChoice[]
  launching: boolean; formErr: string | null
  onLaunch: () => void
}) {
  const ready = Boolean(props.repo.trim() && props.task.trim() && props.acceptance.trim() && !props.launching)
  const activeBudgetKey = BUDGET_PRESETS.find((p) => p.rounds === props.maxRounds && p.wall === props.maxWall)?.key ?? null

  return (
    <div className="cd-two-col">
      <div className="cd-card">
        <div className="cd-field-group">
          <div className="cd-label-row">
            <span>1. Project Folder</span>
            <span className="cd-hint">Git repo on the Prometheus machine</span>
          </div>
          <input
            className="cd-input cd-mono"
            value={props.repo}
            onChange={(e) => props.setRepo(e.target.value)}
            placeholder="/path/to/your-project"
            spellCheck={false}
          />
          {props.projects.length > 0 ? (
            <div className="cd-chips">
              {props.projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`cd-chip${props.repo.trim() === (p.folder ?? '').trim() ? ' is-sel' : ''}`}
                  onClick={() => p.folder && props.setRepo(p.folder)}
                  title={p.folder}
                >
                  {p.name || p.id}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="cd-field-group">
          <div className="cd-label-row">
            <span>2. What should Prometheus build or fix?</span>
            <span className="cd-hint">Plain English works best</span>
          </div>
          <textarea
            className="cd-textarea"
            style={{ minHeight: 84, resize: 'vertical', lineHeight: 1.5 }}
            value={props.task}
            onChange={(e) => props.setTask(e.target.value)}
            placeholder="Describe the feature, bugfix, or refactor…"
          />
        </div>

        <div className="cd-field-group">
          <div className="cd-label-row">
            <span>3. Verification Check</span>
            <span className="cd-hint">Passes when exit code = 0</span>
          </div>
          <input
            className="cd-input cd-mono"
            value={props.acceptance}
            onChange={(e) => props.setAcceptance(e.target.value)}
            placeholder="PYTHONPATH=src python3 -m pytest tests/ -q"
            spellCheck={false}
          />
          <div className="cd-chips">
            {VERIFY_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={`cd-chip${props.acceptance.trim() === preset.cmd ? ' is-sel' : ''}`}
                onClick={() => props.setAcceptance(preset.cmd)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="cd-field-group">
          <div className="cd-label-row">
            <span>4. Safety Budget</span>
            <span className="cd-hint">
              {props.maxRounds || CODING_DEFAULTS.maxRounds} rounds · {fmtMinutes(props.maxWall) || '20 min'} max
            </span>
          </div>
          <div className="cd-chips">
            {BUDGET_PRESETS.map((preset) => (
              <button
                key={preset.key}
                type="button"
                className={`cd-chip${!props.customBudget && activeBudgetKey === preset.key ? ' is-sel' : ''}`}
                onClick={() => {
                  props.setMaxRounds(preset.rounds)
                  props.setMaxWall(preset.wall)
                  props.setCustomBudget(false)
                }}
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              className={`cd-chip${props.customBudget || !activeBudgetKey ? ' is-sel' : ''}`}
              onClick={() => props.setCustomBudget(!props.customBudget)}
            >
              Custom…
            </button>
          </div>
          {props.customBudget || !activeBudgetKey ? (
            <div className="cd-two-equal" style={{ marginTop: 4 }}>
              <label className="cd-field-group">
                <span className="cd-hint">Max rounds</span>
                <input
                  className="cd-input cd-mono"
                  type="number"
                  min={1}
                  value={props.maxRounds}
                  onChange={(e) => props.setMaxRounds(e.target.value)}
                />
              </label>
              <label className="cd-field-group">
                <span className="cd-hint">Max wall seconds ({fmtMinutes(props.maxWall) || '—'})</span>
                <input
                  className="cd-input cd-mono"
                  type="number"
                  min={30}
                  value={props.maxWall}
                  onChange={(e) => props.setMaxWall(e.target.value)}
                />
              </label>
            </div>
          ) : null}
        </div>

        {props.formErr ? <div className="cd-banner cd-banner-err" style={{ fontSize: 12 }}>{props.formErr}</div> : null}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', paddingTop: 2 }}>
          <button type="button" className="cd-btn cd-btn-primary" disabled={!ready} onClick={props.onLaunch}>
            {props.launching ? 'Launching…' : '▶ Launch Sandboxed Run'}
          </button>
          <span className="cd-hint">Zero changes to your working tree</span>
        </div>
      </div>

      <div className="cd-card cd-card-subtle">
        <div className="cd-eyebrow">How a Run Works</div>
        <div className="cd-guide-list">
          <div className="cd-guide-item">
            <span className="cd-step-num">1</span>
            <div>
              <strong>Clones into a sandbox</strong>
              <span>Your real checkout and uncommitted edits are never touched.</span>
            </div>
          </div>
          <div className="cd-guide-item">
            <span className="cd-step-num">2</span>
            <div>
              <strong>Iterates until green</strong>
              <span>Runs your verification check after edits and self-corrects failures.</span>
            </div>
          </div>
          <div className="cd-guide-item">
            <span className="cd-step-num">3</span>
            <div>
              <strong>Stops cleanly on budget</strong>
              <span>Automatically halts at your round or time limit if it stops converging.</span>
            </div>
          </div>
          <div className="cd-guide-item">
            <span className="cd-step-num is-done">✓</span>
            <div>
              <strong>Review-ready branch &amp; diff</strong>
              <span>Inspect the unified diff and copy git review commands — Beacon never merges or pushes.</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function LiveRun({ run, status, live, onStop, stopping }: { run: ActiveRun; status: CodingRunStatus | null; live: CodingRunLive | null; onStop: () => void; stopping: boolean }) {
  const elapsed = elapsedSeconds(status?.started_at, status?.ended_at, Date.now())
  const rounds = live?.rounds ?? []
  const scrollRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [rounds.length])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 840 }}>
      <div className="cd-card cd-card-hero">
        <div className="cd-card-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Spinner />
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--c-text)' }}>
              {live?.complete ? 'Finishing…' : status?.status === 'running' || !status ? 'Running in sandbox' : status.status}
            </span>
            <span className="cd-pill">{elapsed}s</span>
            {rounds.length ? <span className="cd-pill cd-pill-arc">round {rounds[rounds.length - 1].roundIndex}</span> : null}
          </div>
          <button className="cd-btn cd-btn-danger cd-btn-sm" disabled={stopping} onClick={onStop} title="Stop this coding run">
            {stopping ? 'Stopping…' : 'Stop run'}
          </button>
        </div>
        <div style={dim}>
          Branch <code style={{ fontFamily: MONO, color: 'var(--c-arc)' }}>coding/{run.codingId}</code> · task{' '}
          <code style={{ fontFamily: MONO }}>{run.managedId}</code>
        </div>
      </div>

      {live?.streamError ? (
        <div className="cd-banner cd-banner-warn">
          <div>
            <strong style={{ display: 'block', fontSize: 12.5 }}>Live updates interrupted</strong>
            <div style={{ fontSize: 12, marginTop: 2 }}>
              The round stream hit an error ({live.streamError}). The run continues on Prometheus and the final report will load when it ends.
            </div>
          </div>
        </div>
      ) : null}

      <div className="cd-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span className="cd-eyebrow">Live Rounds</span>
          <span className="cd-hint">{rounds.length} completed</span>
        </div>
        {rounds.length === 0 ? (
          <div style={{ ...dim, padding: 16 }}>Waiting for the first round… (the model is starting up)</div>
        ) : (
          <div ref={scrollRef} style={{ maxHeight: 420, overflow: 'auto' }}>
            {rounds.map((r, i) => (
              <RoundRow key={roundKey(r)} r={r} divider={i > 0} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function RoundRow({ r, divider }: { r: CodingRoundLive; divider: boolean }) {
  const ok = r.outcome === 'success'
  return (
    <div
      style={{
        display: 'flex', alignItems: 'center', gap: 12, padding: '8px 14px',
        borderTop: divider ? '1px solid var(--c-line)' : 'none',
        fontFamily: MONO, fontSize: 12
      }}
    >
      <span style={{ color: 'var(--c-text-dim)', minWidth: 64 }}>round {r.roundIndex}</span>
      <span style={{ color: ok ? 'var(--c-ok)' : 'var(--c-err)', minWidth: 60 }}>{r.outcome}</span>
      <span style={{ color: 'var(--c-text-dim)' }}>{r.inputTokens ?? '–'}→{r.outputTokens ?? '–'} tok</span>
      {r.durationMs != null ? <span style={{ color: 'var(--c-text-faint)' }}>{Math.round(r.durationMs)}ms</span> : null}
      {r.thinking ? <span style={{ color: 'var(--c-arc)' }} title="thinking on">◇</span> : null}
      <div style={{ flex: 1 }} />
      {r.stopReason ? <span style={{ color: 'var(--c-text-faint)' }}>{r.stopReason}</span> : null}
    </div>
  )
}

function ArtifactReview({ run, status, report }: { run: ActiveRun; status: CodingRunStatus | null; report: CodingRunReport | null }) {
  const verdict = codingStateLabel(report, status?.status)
  const cmds = codingGitCommands(report)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 920 }}>
      <div className="cd-card cd-card-hero">
        <div className="cd-card-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: toneColor(verdict.tone) }}>{verdict.text}</span>
            {report?.acceptance_exit != null ? (
              <span className={`cd-pill${report.acceptance_exit === 0 ? ' cd-pill-ok' : ' cd-pill-err'}`}>
                exit {report.acceptance_exit}
              </span>
            ) : null}
          </div>
          <div className="cd-pills">
            {report?.rounds_used != null ? <span className="cd-pill">{report.rounds_used} rounds</span> : null}
            {report?.episodes != null ? <span className="cd-pill">{report.episodes} episodes</span> : null}
            {report?.wall_seconds != null ? <span className="cd-pill">{Math.round(report.wall_seconds)}s</span> : null}
          </div>
        </div>
        {report?.reason ? <div style={dim}>{report.reason}</div> : null}
      </div>

      <div className="cd-card">
        <span className="cd-eyebrow">Branch</span>
        <code style={{ fontFamily: MONO, color: 'var(--c-arc)', fontSize: 13 }}>{report?.branch ?? `coding/${run.codingId}`}</code>
        {report?.diff_stat ? <pre style={{ ...pre, marginTop: 4 }}>{report.diff_stat}</pre> : null}
      </div>

      <DiffView managedId={run.managedId} />

      <div className="cd-card">
        <span className="cd-eyebrow">Final Verification Output</span>
        {report?.acceptance_output_tail ? (
          <pre style={pre}>{report.acceptance_output_tail}</pre>
        ) : (
          <div style={dim}>{status?.error ? status.error : 'No verification output captured.'}</div>
        )}
      </div>

      {cmds.length ? (
        <div className="cd-card">
          <div className="cd-card-head">
            <div>
              <div className="cd-eyebrow">Review It Yourself</div>
              <div style={{ ...dim, marginTop: 2 }}>Review-only — Beacon never merges or pushes. Run on the Prometheus machine:</div>
            </div>
            <button className="cd-btn cd-btn-sm" onClick={() => copyText(cmds.join('\n'))}>Copy commands</button>
          </div>
          <pre style={{ ...pre, padding: 10, borderRadius: 6, background: 'var(--paper)', border: '1px solid var(--line)' }}>{cmds.join('\n')}</pre>
        </div>
      ) : null}
    </div>
  )
}

const diffToneColor: Record<string, string> = {
  add: 'var(--c-ok)',
  del: 'var(--c-err)',
  hunk: 'var(--c-arc)',
  meta: 'var(--c-text-dim)',
  context: 'var(--c-text)'
}

function DiffView({ managedId }: { managedId: string }) {
  const [state, setState] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading')
  const [diff, setDiff] = useState('')
  const [truncated, setTruncated] = useState(false)
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let alive = true
    setState('loading')
    void b.daemon
      .get(`/api/code/${encodeURIComponent(managedId)}/diff`)
      .then((r) => {
        if (!alive) return
        const res = r as CodingDiffResult
        if (!res.ready || !res.diff) {
          setState('empty')
          return
        }
        setDiff(res.diff)
        setTruncated(!!res.truncated)
        setState('ready')
      })
      .catch(() => {
        if (alive) setState('error')
      })
    return () => {
      alive = false
    }
  }, [managedId])

  if (state === 'loading') return <div className="cd-card"><span style={dim}>Loading diff…</span></div>
  if (state === 'error') return <div className="cd-card"><span style={dim}>Couldn&apos;t load the diff. Use the git commands below.</span></div>
  if (state === 'empty') return <div className="cd-card"><span style={dim}>No diff (the run produced no committed artifact — e.g. stopped or errored early).</span></div>
  const lines = diff.split('\n')
  return (
    <div className="cd-card" style={{ padding: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
        <span className="cd-eyebrow">Unified Diff</span>
        <button className="cd-btn cd-btn-sm" onClick={() => copyText(diff)}>Copy diff</button>
      </div>
      <pre style={{ ...pre, padding: 14, overflow: 'auto', maxHeight: 520, lineHeight: 1.5 }}>
        {lines.map((ln, i) => (
          <div key={i} style={{ color: diffToneColor[diffLineTone(ln)] }}>{ln || ' '}</div>
        ))}
      </pre>
      {truncated ? <div style={{ ...dim, padding: '0 14px 12px' }}>… diff truncated at 256 KB — use the git commands below for the full change.</div> : null}
    </div>
  )
}

function Spinner() {
  return (
    <span
      style={{ width: 9, height: 9, borderRadius: '50%', background: 'var(--c-arc)', boxShadow: '0 0 6px var(--c-arc)', display: 'inline-block', flexShrink: 0 }}
      aria-hidden
    />
  )
}
