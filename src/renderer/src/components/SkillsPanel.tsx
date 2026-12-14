import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { asList, isAuthError, mergeSkillPins, type SkillDTO, type SkillDraftDTO, type SkillListDTO } from '@shared/daemon-api'
import { buildSkillRunGoal } from '@shared/lasso'
import { formatRecordElapsed, idleSkillRecordState, type SkillRecordState } from '@shared/skill-record'
import { usePreview } from '../preview-store'
import { NotAuthorized } from './NotAuthorized'

// Skills view (Codex SkillForge Stage) — record a workflow once, import walkthrough videos or URLs,
// review proposed skill drafts (accept/reject), and manage installed + pinned skills.

type ViewMode = 'cards' | 'list'
const SKILLS_VIEW_KEY = 'beacon:skills:viewMode'

function loadInitialViewMode(): ViewMode {
  try {
    return window.localStorage.getItem(SKILLS_VIEW_KEY) === 'list' ? 'list' : 'cards'
  } catch {
    return 'cards'
  }
}

function age(iso?: string): string {
  const t = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(t)) return ''
  const s = Math.max(0, Math.round((Date.now() - t) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

function DraftCard({ draft, onResolved }: { draft: SkillDraftDTO; onResolved?: (action: 'accept' | 'reject') => void }) {
  const [content, setContent] = useState<string | null>(null)
  const [edited, setEdited] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const toggle = async (): Promise<void> => {
    const b = window.beacon
    if (!b) return
    const next = !open
    setOpen(next)
    if (next && content === null) {
      try {
        const res = (await b.daemon.get(`/api/learning/skill-drafts/${encodeURIComponent(draft.draft_id)}`)) as { content?: string }
        setContent(res?.content ?? '(no content)')
      } catch (e) {
        setContent(`failed to load: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }

  const resolve = async (action: 'accept' | 'reject'): Promise<void> => {
    const b = window.beacon
    if (!b) return
    setBusy(true)
    setError(null)
    try {
      const body = action === 'accept' && edited !== null && edited !== content ? { content: edited } : undefined
      await b.daemon.write(`/api/learning/skill-drafts/${encodeURIComponent(draft.draft_id)}/${action}`, body, 'POST')
      onResolved?.(action)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setError(msg.includes('422') ? 'Daemon rejected the content (missing/invalid frontmatter name:) — edit the draft and retry.' : msg)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="cd-card cd-card-hero">
      <div className="cd-card-head">
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong className="cd-mono" style={{ fontSize: 13.5, color: 'var(--ink)' }}>
              {draft.title ?? draft.name ?? draft.draft_id}
            </strong>
            <span className="cd-pill cd-pill-warn">Proposed Draft</span>
          </div>
          <div className="cd-hint" style={{ marginTop: 3 }}>
            {draft.description || 'No description provided'}
          </div>
        </div>
        <div className="cd-pills">
          <span className="cd-pill">{draft.source ?? 'recording'} · {age(draft.created_at)}</span>
          <span className="cd-pill">
            {draft.step_count ?? 0} steps{typeof draft.parameter_count === 'number' ? ` · ${draft.parameter_count} params` : ''}
          </span>
        </div>
      </div>

      {open ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <textarea
            className="cd-textarea cd-mono"
            value={edited ?? content ?? ''}
            onChange={(e) => setEdited(e.target.value)}
            readOnly={content === null}
            spellCheck={false}
            style={{ minHeight: 170, maxHeight: 340, resize: 'vertical', lineHeight: 1.5 }}
          />
          {content === null ? <div className="cd-hint">Loading draft SKILL.md…</div> : null}
          {edited !== null && edited !== content ? (
            <div className="cd-pill cd-pill-warn" style={{ alignSelf: 'flex-start' }}>Edited — accepting installs your version</div>
          ) : null}
        </div>
      ) : null}

      {error ? <div className="cd-banner cd-banner-err" style={{ fontSize: 12 }}>{error}</div> : null}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="cd-btn cd-btn-sm" onClick={() => void toggle()}>
          {open ? 'Hide SKILL.md' : 'Inspect & Edit SKILL.md'}
        </button>
        <div className="cd-pills">
          <button type="button" className="cd-btn cd-btn-primary cd-btn-sm" disabled={busy} onClick={() => void resolve('accept')}>
            {busy ? 'Working…' : 'Accept & Install'}
          </button>
          <button type="button" className="cd-btn cd-btn-danger cd-btn-sm" disabled={busy} onClick={() => void resolve('reject')}>
            Reject
          </button>
        </div>
      </div>
    </div>
  )
}

export function SkillsPanel() {
  const [section, setSection] = useState<'installed' | 'drafts'>('installed')
  const [viewMode, setViewMode] = useState<ViewMode>(loadInitialViewMode)
  const [query, setQuery] = useState('')
  const [drafts, setDrafts] = useState<SkillDraftDTO[]>([])
  const [installed, setInstalled] = useState<SkillDTO[]>([])
  const [pins, setPins] = useState<Record<string, { pinned: boolean; state?: string }>>({})
  const [pinBusy, setPinBusy] = useState<string | null>(null)
  const [authErr, setAuthErr] = useState(false)
  const [seen, setSeen] = useState(false)
  const [urlOpen, setUrlOpen] = useState(false)
  const [recState, setRecState] = useState<SkillRecordState>(idleSkillRecordState)
  const [recordMicAudio, setRecordMicAudio] = useState(false)
  const [urlInput, setUrlInput] = useState('')
  const [nowMs, setNowMs] = useState(() => Date.now())
  const { open: openPreview } = usePreview()
  const mountedRef = useRef(true)

  const changeViewMode = (mode: ViewMode): void => {
    setViewMode(mode)
    try {
      window.localStorage.setItem(SKILLS_VIEW_KEY, mode)
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadInstalled = useCallback((): void => {
    const b = window.beacon
    if (!b) return
    void Promise.all([
      b.daemon.get('/api/skills').catch(() => []),
      b.daemon.get('/api/skills/list').catch(() => null)
    ]).then(([rawSkills, rawList]) => {
      if (!mountedRef.current) return
      setInstalled(asList<SkillDTO>(rawSkills))
      const map: Record<string, { pinned: boolean; state?: string }> = {}
      for (const s of asList<SkillListDTO>(rawList)) {
        map[s.name] = { pinned: !!s.pinned, state: s.state }
      }
      setPins(map)
    })
  }, [])

  const poll = useCallback((): void => {
    const b = window.beacon
    if (!b) return
    void b.daemon
      .get('/api/learning/skill-drafts')
      .then((d) => {
        if (!mountedRef.current) return
        const list = (d as { drafts?: SkillDraftDTO[] })?.drafts
        setDrafts(Array.isArray(list) ? list : [])
        setAuthErr(false)
        setSeen(true)
      })
      .catch((e) => {
        if (!mountedRef.current) return
        if (isAuthError(e)) setAuthErr(true)
        setSeen(true)
      })
  }, [])

  useEffect(() => {
    loadInstalled()
    poll()
    const id = setInterval(poll, 5000)
    return () => clearInterval(id)
  }, [loadInstalled, poll])

  const mergedSkills = useMemo(() => {
    const all = mergeSkillPins(installed, pins)
    const q = query.trim().toLowerCase()
    if (!q) return all
    return all.filter(
      (s) => s.name.toLowerCase().includes(q) || (s.description ?? '').toLowerCase().includes(q)
    )
  }, [installed, pins, query])

  const togglePin = async (name: string, pinned: boolean): Promise<void> => {
    const b = window.beacon
    if (!b) return
    setPinBusy(name)
    setPins((p) => ({ ...p, [name]: { ...p[name], pinned: !pinned } }))
    try {
      await b.daemon.write(`/api/skills/${encodeURIComponent(name)}/pin`, undefined, pinned ? 'DELETE' : 'POST')
      loadInstalled()
    } catch {
      loadInstalled()
    } finally {
      setPinBusy(null)
    }
  }

  const viewSkill = (name: string): void => {
    const b = window.beacon
    if (!b) return
    void b.daemon
      .get(`/api/skills/${encodeURIComponent(name)}`)
      .then((d) => {
        const s = (d ?? {}) as { content?: string }
        openPreview({ kind: 'text', title: `skill: ${name}`, body: s.content || '(empty skill file)' })
      })
      .catch(() => openPreview({ kind: 'text', title: `skill: ${name}`, body: '(could not load the definition)' }))
  }

  useEffect(() => {
    const b = window.beacon
    if (!b) return
    void b.skillRecord.state().then(setRecState).catch(() => undefined)
    void b.lasso
      .getPrefs()
      .then((snap) => {
        if (mountedRef.current) setRecordMicAudio(Boolean(snap.prefs.recordMicAudio))
      })
      .catch(() => undefined)
    return b.skillRecord.onChanged(setRecState)
  }, [])

  useEffect(() => {
    if (recState.status === 'queued') {
      poll()
    }
    if (recState.draftId) {
      poll()
      setSection('drafts')
    }
  }, [recState.status, recState.draftId, poll])

  const toggleRecordMicAudio = async (checked: boolean): Promise<void> => {
    setRecordMicAudio(checked)
    const b = window.beacon
    if (!b) return
    try {
      const snap = await b.lasso.getPrefs()
      const next = await b.lasso.setPrefs({ ...snap.prefs, recordMicAudio: checked })
      if (mountedRef.current) setRecordMicAudio(Boolean(next.prefs.recordMicAudio))
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    if (recState.status !== 'recording') return
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [recState.status])

  if (authErr) {
    return (
      <div className="cd-shell">
        <div className="cd-scroll"><NotAuthorized what="skills" /></div>
      </div>
    )
  }

  const recBusy = recState.status === 'submitting'
  const isRecording = recState.status === 'recording'
  const totalInstalled = mergeSkillPins(installed, pins).length

  return (
    <div className="cd-shell">
      <div className="cd-scroll">
        <div className="cd-max">
          {/* SkillForge Hero */}
          <div className="cd-hero">
            <div className="cd-hero-copy">
              <h2 className="cd-hero-title">SkillForge — Record Once, Re-run Forever</h2>
              <p className="cd-hero-sub">
                Record your screen with optional voice narration, import a walkthrough video, or paste a link — Prometheus compiles a reviewable skill draft.
              </p>
            </div>
            <div className="cd-hero-actions">
              {isRecording ? (
                <>
                  <button
                    type="button"
                    className="cd-btn cd-btn-primary"
                    onClick={() => void window.beacon?.skillRecord.stop()}
                  >
                    ■ Stop &amp; Create ({formatRecordElapsed(recState.startedAt ?? nowMs, nowMs)})
                  </button>
                  <button
                    type="button"
                    className="cd-btn cd-btn-danger"
                    onClick={() => void window.beacon?.skillRecord.cancel()}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="cd-btn cd-btn-primary"
                    disabled={recBusy}
                    onClick={() => void window.beacon?.lasso.start({ mode: 'record' })}
                    title="Draw a region on screen and demonstrate a workflow once"
                  >
                    ● Record Workflow
                  </button>
                  <button
                    type="button"
                    className="cd-btn cd-btn-sm"
                    disabled={recBusy}
                    onClick={() => void window.beacon?.skillRecord.pickVideo()}
                  >
                    Import Video…
                  </button>
                  <button
                    type="button"
                    className="cd-btn cd-btn-sm"
                    disabled={recBusy}
                    onClick={() => setUrlOpen((v) => !v)}
                  >
                    {urlOpen ? 'Close URL' : 'Paste URL…'}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Optional URL ingest / recording preferences strip */}
          {urlOpen && !isRecording ? (
            <div className="cd-card cd-card-subtle" style={{ padding: '12px 14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="url"
                  className="cd-input"
                  style={{ flex: 1, minWidth: 220, padding: '6px 10px', fontSize: 12.5 }}
                  disabled={recBusy}
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && urlInput.trim()) {
                      void window.beacon?.skillRecord.ingestUrl(urlInput.trim()).then((r) => {
                        if (r?.ok) {
                          setUrlInput('')
                          setUrlOpen(false)
                        }
                      })
                    }
                  }}
                  placeholder="Paste walkthrough video URL…"
                  aria-label="Walkthrough video URL"
                />
                <button
                  type="button"
                  className="cd-btn cd-btn-primary cd-btn-sm"
                  disabled={recBusy || !urlInput.trim()}
                  onClick={() =>
                    void window.beacon?.skillRecord.ingestUrl(urlInput.trim()).then((r) => {
                      if (r?.ok) {
                        setUrlInput('')
                        setUrlOpen(false)
                      }
                    })
                  }
                >
                  Ingest URL
                </button>
                <button
                  type="button"
                  className="cd-btn cd-btn-sm"
                  disabled={recBusy}
                  onClick={() => void window.beacon?.skillRecord.openFolder()}
                  title="Open ~/.prometheus/data/skill_recordings/"
                >
                  Recordings Folder
                </button>
              </div>
            </div>
          ) : null}

          {recState.detail ? (
            <div
              className={`cd-banner ${recState.status === 'error' ? 'cd-banner-err' : recState.status === 'queued' ? 'cd-banner-ok' : ''}`}
              role="status"
            >
              <span style={{ fontSize: 12.5 }}>{recState.detail}</span>
              {recState.source && recState.source.toLowerCase().endsWith('.mov') && recState.status !== 'recording' ? (
                <button
                  type="button"
                  className="cd-btn cd-btn-sm"
                  onClick={() => void window.beacon?.skillRecord.reveal(recState.source)}
                >
                  Show recording
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Section Switcher + Mic Narration + Cards/List */}
          <div className="ws-toolbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div className="cd-seg" role="tablist" aria-label="Skills sections">
                <button
                  type="button"
                  role="tab"
                  aria-selected={section === 'installed'}
                  className={`cd-seg-btn${section === 'installed' ? ' is-active' : ''}`}
                  onClick={() => setSection('installed')}
                >
                  Installed &amp; Pinned · {totalInstalled}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={section === 'drafts'}
                  className={`cd-seg-btn${section === 'drafts' ? ' is-active' : ''}`}
                  onClick={() => setSection('drafts')}
                >
                  Proposed Drafts{drafts.length > 0 ? ` · ${drafts.length}` : ''}
                </button>
              </div>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 11.5,
                  color: 'var(--ink2)',
                  cursor: recBusy ? 'not-allowed' : 'pointer'
                }}
                title="Record voice narration alongside screen clips (macOS)"
              >
                <input
                  type="checkbox"
                  checked={recordMicAudio}
                  disabled={recBusy}
                  onChange={(e) => void toggleRecordMicAudio(e.target.checked)}
                />
                Mic narration
              </label>
            </div>

            {section === 'installed' ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="cd-input"
                  style={{ width: 190, padding: '5px 10px', fontSize: 12 }}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter skills…"
                  aria-label="Filter skills"
                  spellCheck={false}
                />
                <div className="cd-seg" role="group" aria-label="Skills layout">
                  <button
                    type="button"
                    className={`cd-seg-btn${viewMode === 'cards' ? ' is-active' : ''}`}
                    aria-pressed={viewMode === 'cards'}
                    onClick={() => changeViewMode('cards')}
                  >
                    Cards
                  </button>
                  <button
                    type="button"
                    className={`cd-seg-btn${viewMode === 'list' ? ' is-active' : ''}`}
                    aria-pressed={viewMode === 'list'}
                    onClick={() => changeViewMode('list')}
                  >
                    List
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Pending Drafts Nudge when viewing Installed */}
          {section === 'installed' && drafts.length > 0 ? (
            <div className="cd-banner cd-banner-warn">
              <span style={{ fontSize: 12.5 }}>
                <strong>{drafts.length} proposed skill draft{drafts.length === 1 ? '' : 's'}</strong> waiting for your review before installation.
              </span>
              <button type="button" className="cd-btn cd-btn-primary cd-btn-sm" onClick={() => setSection('drafts')}>
                Review Drafts →
              </button>
            </div>
          ) : null}

          {/* Tab Panel Content */}
          <div role="tabpanel" aria-label={section === 'installed' ? 'Installed and pinned skills' : 'Proposed skill drafts'}>
            {section === 'installed' ? (
              mergedSkills.length === 0 ? (
                <div className="cd-card cd-card-subtle" style={{ alignItems: 'center', textAlign: 'center', padding: '32px 20px' }}>
                  <strong style={{ fontSize: 14, color: 'var(--ink)' }}>
                    {totalInstalled === 0 ? 'No skills installed yet' : 'No matching skills'}
                  </strong>
                  <p className="cd-hero-sub" style={{ maxWidth: 460 }}>
                    {totalInstalled === 0
                      ? 'Click Record Workflow above to teach Prometheus a task once, or accept a proposed skill draft.'
                      : `No skill matches “${query.trim()}”.`}
                  </p>
                </div>
              ) : viewMode === 'cards' ? (
                <div className="ws-grid">
                  {mergedSkills.map((s) => (
                    <div key={s.name} className={`ws-card${s.pinned ? ' ws-card-pinned' : ''}`}>
                      <div className="cd-card-head">
                        <span className="cd-mono" style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {s.name}
                        </span>
                        <div className="cd-pills">
                          {s.pinned ? <span className="cd-pill cd-pill-ok">★ Pinned</span> : null}
                          {s.source ? <span className="cd-pill">{s.source}</span> : null}
                        </div>
                      </div>
                      {s.description ? (
                        <p style={{ margin: 0, fontSize: 12, color: 'var(--ink2)', lineHeight: 1.45 }}>{s.description}</p>
                      ) : null}
                      <div className="cd-pills" style={{ marginTop: 'auto', paddingTop: 4 }}>
                        <button
                          type="button"
                          className="cd-btn cd-btn-primary cd-btn-sm"
                          disabled={isRecording}
                          title="Draw a box over the target app to run this skill behind approvals"
                          onClick={() =>
                            void window.beacon?.lasso.start({
                              mode: 'act',
                              skillName: s.name,
                              seedGoal: buildSkillRunGoal(s.name)
                            })
                          }
                        >
                          Run on screen
                        </button>
                        <button type="button" className="cd-btn cd-btn-sm" onClick={() => viewSkill(s.name)}>
                          View SKILL.md
                        </button>
                        {s.pinnable ? (
                          <button
                            type="button"
                            className="cd-btn cd-btn-sm"
                            disabled={pinBusy === s.name}
                            onClick={() => void togglePin(s.name, !!s.pinned)}
                          >
                            {s.pinned ? 'Unpin' : 'Pin'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="ws-list">
                  {mergedSkills.map((s) => (
                    <div key={s.name} className="ws-list-row">
                      <span className="cd-mono" style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)', minWidth: 160 }}>{s.name}</span>
                      <span className="cd-hint" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {s.description || ''}
                      </span>
                      {s.pinned ? <span className="cd-pill cd-pill-ok" style={{ fontSize: 9.5, padding: '1px 6px' }}>★ Pinned</span> : null}
                      <button
                        type="button"
                        className="cd-btn cd-btn-primary cd-btn-sm"
                        style={{ padding: '2px 9px', fontSize: 11 }}
                        disabled={isRecording}
                        onClick={() =>
                          void window.beacon?.lasso.start({
                            mode: 'act',
                            skillName: s.name,
                            seedGoal: buildSkillRunGoal(s.name)
                          })
                        }
                      >
                        Run
                      </button>
                      {s.pinnable ? (
                        <button
                          type="button"
                          className="cd-btn cd-btn-sm"
                          style={{ padding: '2px 8px', fontSize: 11 }}
                          disabled={pinBusy === s.name}
                          onClick={() => void togglePin(s.name, !!s.pinned)}
                        >
                          {s.pinned ? 'Unpin' : 'Pin'}
                        </button>
                      ) : null}
                      <button type="button" className="cd-btn cd-btn-sm" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => viewSkill(s.name)}>
                        Inspect
                      </button>
                    </div>
                  ))}
                </div>
              )
            ) : seen && drafts.length === 0 ? (
              <div className="cd-card cd-card-subtle" style={{ alignItems: 'center', textAlign: 'center', padding: '32px 20px' }}>
                <strong style={{ fontSize: 14, color: 'var(--ink)' }}>No pending skill drafts</strong>
                <p className="cd-hero-sub" style={{ maxWidth: 460 }}>
                  Click <strong>Record Workflow</strong> above, import a walkthrough video, or send a browser trace from the OAra Chrome extension.
                </p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {drafts.map((d) => (
                  <DraftCard
                    key={d.draft_id}
                    draft={d}
                    onResolved={(action) => {
                      poll()
                      if (action === 'accept') loadInstalled()
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
