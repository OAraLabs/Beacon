import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { asList, isAuthError, mergeSkillPins, type SkillDTO, type SkillDraftDTO, type SkillListDTO } from '@shared/daemon-api'
import { buildSkillRunGoal } from '@shared/lasso'
import { formatRecordElapsed, idleSkillRecordState, type SkillRecordState } from '@shared/skill-record'
import { usePreview } from '../preview-store'
import { NotAuthorized } from './NotAuthorized'

// Skills view (Gap 4): the GEPA skill-draft review loop, formerly Telegram-only. Polls the daemon's
// pending drafts (GET /api/learning/skill-drafts), shows the proposed SKILL.md, and resolves it
// binary (accept / reject) over the same REST paths the Telegram reviewer uses. Polling matches the
// approvals pattern (REST-poll, no WS push).

const panel: CSSProperties = { flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }
const head: CSSProperties = { padding: '10px 16px', borderBottom: '1px solid var(--c-line)', background: 'var(--c-raise)', flexShrink: 0 }
const body: CSSProperties = { flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }
const card: CSSProperties = { background: 'var(--c-base)', border: '1px solid var(--c-line)', borderRadius: 10, overflow: 'hidden', flexShrink: 0 }
const cardHead: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: '1px solid var(--c-line)', background: 'var(--c-raise)' }
const cardBody: CSSProperties = { padding: '10px 14px' }
// Disabled is a visible state (see DevicesPanel btn): the flag drives prop + style together.
const btn = (c: string, disabled = false): CSSProperties => ({
  padding: '5px 12px',
  fontSize: 12,
  fontWeight: 600,
  background: 'transparent',
  border: `1px solid ${disabled ? 'var(--c-line)' : c}`,
  borderRadius: 6,
  color: disabled ? 'var(--c-text-faint)' : c,
  cursor: disabled ? 'not-allowed' : 'pointer',
  font: 'inherit'
})
const empty: CSSProperties = { padding: 40, textAlign: 'center', color: 'var(--c-text-dim)', fontSize: 13, lineHeight: 1.6 }
const primaryBtn = (disabled = false): CSSProperties => ({
  padding: '5px 12px',
  fontSize: 12,
  fontWeight: 600,
  background: disabled ? 'var(--c-inset)' : 'var(--sang)',
  border: `1px solid ${disabled ? 'var(--c-line)' : 'var(--sang)'}`,
  borderRadius: 6,
  color: disabled ? 'var(--c-text-faint)' : 'var(--on-sang)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  font: 'inherit',
  whiteSpace: 'nowrap'
})
const urlInputStyle = (disabled = false): CSSProperties => ({
  flex: 1,
  minWidth: 180,
  padding: '5px 10px',
  fontSize: 12,
  borderRadius: 6,
  border: '1px solid var(--c-line)',
  background: 'var(--c-inset)',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
  font: 'inherit'
})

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

  // Lazy-fetch the draft body on first expand — the list endpoint ships sidecars only.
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
      // Beacon redline: an edited draft is accepted as-edited (the daemon persists the edit).
      const body = action === 'accept' && edited !== null && edited !== content ? { content: edited } : undefined
      await b.daemon.write(`/api/learning/skill-drafts/${encodeURIComponent(draft.draft_id)}/${action}`, body, 'POST')
      onResolved?.(action)
      // Refresh immediately (and the 5s poll reconciles); an accept rejected (422) throws,
      // leaving the draft in place with the reason surfaced inline.
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setError(msg.includes('422') ? 'Daemon rejected the content (missing/invalid frontmatter name:) — edit the draft file and retry.' : msg)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={card}>
      <div style={cardHead}>
        <span style={{ fontSize: 14 }}>🧠</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>{draft.title ?? draft.name ?? draft.draft_id}</div>
          <div style={{ fontSize: 11, color: 'var(--c-text-dim)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {draft.description || 'no description'}
          </div>
        </div>
        <span style={{ fontSize: 11, color: 'var(--c-text-faint)', flexShrink: 0 }}>
          {draft.source ?? '?'} · {age(draft.created_at)}
        </span>
        <span style={{ fontSize: 11, color: 'var(--c-text-faint)', flexShrink: 0 }}>
          {draft.step_count ?? 0} steps{typeof draft.parameter_count === 'number' ? ` · ${draft.parameter_count} params` : ''}
        </span>
      </div>
      <div style={cardBody}>
        <button
          style={{ ...btn('var(--c-text-dim)'), marginBottom: open ? 8 : 0, fontSize: 11 }}
          onClick={() => void toggle()}
        >
          {open ? 'Hide draft' : 'Show draft'}
        </button>
        {open && (
          <>
          <textarea
            value={edited ?? content ?? ''}
            onChange={(e) => setEdited(e.target.value)}
            readOnly={content === null}
            spellCheck={false}
            style={{
              width: '100%',
              margin: 0,
              padding: '10px 12px',
              background: 'var(--c-inset)',
              border: '1px solid var(--c-line)',
              borderRadius: 6,
              color: 'var(--c-text)',
              fontFamily: 'var(--font-mono, monospace)',
              fontSize: 12,
              lineHeight: 1.5,
              minHeight: 160,
              maxHeight: 320,
              resize: 'vertical',
              overflowY: 'auto'
            }}
          >
            {content ?? ''}
          </textarea>
          {content === null && <div style={{ marginTop: 4, fontSize: 11, color: 'var(--c-text-faint)' }}>loading…</div>}
          </>
        )}
        {edited !== null && edited !== content && (
          <div style={{ marginTop: 6, fontSize: 11, color: 'var(--c-warn)' }}>edited — accepting will install your version</div>
        )}
        {error && (
          <div style={{ marginTop: 8, fontSize: 12, color: 'var(--c-err)' }}>{error}</div>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <button style={btn('var(--c-ok)', busy)} disabled={busy} title={busy ? 'Working…' : undefined} onClick={() => void resolve('accept')}>
            Accept
          </button>
          <button style={btn('var(--c-err)', busy)} disabled={busy} title={busy ? 'Working…' : undefined} onClick={() => void resolve('reject')}>
            Reject
          </button>
        </div>
      </div>
    </div>
  )
}

export function SkillsPanel() {
  const [section, setSection] = useState<'installed' | 'drafts'>('installed')
  const [drafts, setDrafts] = useState<SkillDraftDTO[]>([])
  const [installed, setInstalled] = useState<SkillDTO[]>([])
  const [pins, setPins] = useState<Record<string, { pinned: boolean; state?: string }>>({})
  const [pinBusy, setPinBusy] = useState<string | null>(null)
  const [authErr, setAuthErr] = useState(false)
  const [seen, setSeen] = useState(false)
  const [recOpen, setRecOpen] = useState(false)
  const [recState, setRecState] = useState<SkillRecordState>(idleSkillRecordState)
  const [recordMicAudio, setRecordMicAudio] = useState(false)
  const [urlInput, setUrlInput] = useState('')
  const [nowMs, setNowMs] = useState(() => Date.now())
  const { open: openPreview } = usePreview()
  const mountedRef = useRef(true)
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

  const mergedSkills = mergeSkillPins(installed, pins)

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

  if (authErr)
    return (
      <div style={panel}>
        <div style={head}>
          <p style={{ fontSize: 12, color: 'var(--c-text-dim)', margin: 0 }}>Skills</p>
        </div>
        <NotAuthorized what="skills" />
      </div>
    )

  const recBusy = recState.status === 'submitting'
  const isRecording = recState.status === 'recording'

  return (
    <div style={panel}>
      <div className="wiki-mode-bar" style={{ justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flexWrap: 'wrap' }}>
          <div className="wiki-mode-seg" role="tablist" aria-label="Skills sections">
            <button role="tab" aria-selected={section === 'installed'} className={`wiki-mode-btn${section === 'installed' ? ' is-active' : ''}`} onClick={() => setSection('installed')}>
              Installed &amp; Pinned · {mergedSkills.length}
            </button>
            <button role="tab" aria-selected={section === 'drafts'} className={`wiki-mode-btn${section === 'drafts' ? ' is-active' : ''}`} onClick={() => setSection('drafts')}>
              Proposed Drafts{drafts.length > 0 ? ` · ${drafts.length}` : ''}
            </button>
          </div>
          <span className="wiki-mode-meta">
            {section === 'installed'
              ? 'Active skills on this Prometheus — pin auto-skills to keep them loaded'
              : 'Proposed drafts awaiting review — accept to install under skills/auto/'}
          </span>
        </div>
        {isRecording ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button style={primaryBtn(false)} onClick={() => void window.beacon?.skillRecord.stop()}>
              Stop &amp; Create ({formatRecordElapsed(recState.startedAt ?? nowMs, nowMs)})
            </button>
            <button style={btn('var(--c-text-dim)', false)} onClick={() => void window.beacon?.skillRecord.cancel()}>
              Cancel
            </button>
          </div>
        ) : (
          <button
            style={recOpen ? btn('var(--c-text-dim)', recBusy) : primaryBtn(recBusy)}
            disabled={recBusy}
            onClick={() => setRecOpen((v) => !v)}
          >
            {recOpen ? 'Close' : 'Record skill'}
          </button>
        )}
      </div>

      {recOpen || recState.status !== 'idle' ? (
        <div
          style={{
            padding: '10px 16px',
            borderBottom: '1px solid var(--c-line)',
            background: 'var(--c-base)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            flexShrink: 0
          }}
        >
          {recOpen && !isRecording ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                style={primaryBtn(recBusy)}
                disabled={recBusy}
                onClick={() => {
                  setRecOpen(false)
                  void window.beacon?.lasso.start({ mode: 'record' })
                }}
              >
                Draw box &amp; record
              </button>
              <button
                style={btn('var(--c-text)', recBusy)}
                disabled={recBusy}
                onClick={() => void window.beacon?.skillRecord.pickVideo()}
              >
                Import video…
              </button>
              <button
                style={btn('var(--c-text-dim)', recBusy)}
                disabled={recBusy}
                onClick={() => void window.beacon?.skillRecord.openFolder()}
                title="Open ~/.prometheus/data/skill_recordings/"
              >
                Recordings folder
              </button>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 12,
                  color: 'var(--c-text-dim)',
                  cursor: recBusy ? 'not-allowed' : 'pointer',
                  whiteSpace: 'nowrap'
                }}
                title="Record voice narration alongside the screen clip (macOS)"
              >
                <input
                  type="checkbox"
                  checked={recordMicAudio}
                  disabled={recBusy}
                  onChange={(e) => void toggleRecordMicAudio(e.target.checked)}
                />
                Mic narration
              </label>
              <input
                type="url"
                style={urlInputStyle(recBusy)}
                disabled={recBusy}
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && urlInput.trim()) {
                    void window.beacon?.skillRecord.ingestUrl(urlInput.trim()).then((r) => {
                      if (r?.ok) setUrlInput('')
                    })
                  }
                }}
                placeholder="Or paste walkthrough video URL…"
                aria-label="Walkthrough video URL"
              />
              <button
                style={btn('var(--c-text)', recBusy || !urlInput.trim())}
                disabled={recBusy || !urlInput.trim()}
                onClick={() =>
                  void window.beacon?.skillRecord.ingestUrl(urlInput.trim()).then((r) => {
                    if (r?.ok) setUrlInput('')
                  })
                }
              >
                Ingest URL
              </button>
            </div>
          ) : null}

          {recState.detail ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div
                role="status"
                style={{
                  fontSize: 12,
                  color:
                    recState.status === 'error'
                      ? 'var(--c-err)'
                      : recState.status === 'queued'
                        ? 'var(--c-ok)'
                        : 'var(--c-text-dim)'
                }}
              >
                {recState.detail}
              </div>
              {recState.source && recState.source.toLowerCase().endsWith('.mov') && recState.status !== 'recording' ? (
                <button
                  style={btn('var(--c-text-dim)', false)}
                  onClick={() => void window.beacon?.skillRecord.reveal(recState.source)}
                >
                  Show recording
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div style={body} role="tabpanel" aria-label={section === 'installed' ? 'Installed and pinned skills' : 'Proposed skill drafts'}>
        {section === 'installed' ? (
          mergedSkills.length === 0 ? (
            <div style={empty}>
              No skills installed on this Prometheus yet.
              <br />
              Skills you accept from drafts or add to your Prometheus skills directory appear here.
            </div>
          ) : (
            mergedSkills.map((s) => (
              <div key={s.name} style={card}>
                <div style={cardHead}>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--c-text)' }}>{s.name}</span>
                  {s.pinned ? (
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--c-warn-text)' }}>pinned</span>
                  ) : null}
                  {s.source ? (
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--c-text-faint)' }}>{s.source}</span>
                  ) : null}
                  <span style={{ flex: 1 }} />
                  <button
                    style={btn('var(--sang)', isRecording)}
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
                  {s.pinnable ? (
                    <button
                      style={btn(s.pinned ? 'var(--c-warn)' : 'var(--c-text-dim)', pinBusy === s.name)}
                      disabled={pinBusy === s.name}
                      onClick={() => void togglePin(s.name, !!s.pinned)}
                    >
                      {s.pinned ? 'Unpin' : 'Pin'}
                    </button>
                  ) : null}
                  <button style={btn('var(--c-text-dim)')} onClick={() => viewSkill(s.name)}>
                    Inspect
                  </button>
                </div>
                {s.description ? (
                  <div style={cardBody}>
                    <p style={{ margin: 0, fontSize: 12.5, color: 'var(--c-text-dim)', lineHeight: 1.5 }}>{s.description}</p>
                  </div>
                ) : null}
              </div>
            ))
          )
        ) : seen && drafts.length === 0 ? (
          <div style={empty}>
            No pending skill drafts.
            <br />
            Click <strong>Record skill</strong> above, use Screen Lasso, or send a browser trace from the OAra Chrome extension.
          </div>
        ) : (
          drafts.map((d) => (
            <DraftCard
              key={d.draft_id}
              draft={d}
              onResolved={(action) => {
                poll()
                if (action === 'accept') loadInstalled()
              }}
            />
          ))
        )}
      </div>
    </div>
  )
}
