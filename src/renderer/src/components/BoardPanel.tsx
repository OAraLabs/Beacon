import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import type { SessionSummary } from '@shared/ipc'
import {
  STORY_COLUMNS,
  groupStoriesByStatus,
  isAuthError,
  nextStoryPosition,
  asList,
  storyBlockedLine,
  httpStatusFromError,
  type ProjectDTO,
  type StoryDTO,
  type StoryStatus,
  type StoryPriority
} from '@shared/daemon-api'
import { NotAuthorized } from './NotAuthorized'
import { DOCS_CONTENT_PATH, docsListPath, docsReadPath, type DocListDTO, type DocReadDTO } from '@shared/documents'
import {
  duplicateStoryIds,
  listHitCap,
  planFileFor,
  planStateFrom,
  DOCS_LIST_CAP,
  PLAN_BANNERS,
  PLAN_DIR,
  type PlanResolution,
  type PlanState
} from '@shared/plan'
import { setTaskDone } from '@shared/loop'
import { PlanDrawer, badge } from './PlanSection'

// Board view (Codex Kanban) — projects/stories from /api/projects & /api/stories.
// Auto-numbered Story IDs, human-friendly chat session picker for dispatch, and Codex card lanes.

const PRIORITY_PILL: Record<StoryPriority, string> = {
  low: 'cd-pill',
  medium: 'cd-pill cd-pill-arc',
  high: 'cd-pill cd-pill-err'
}

function cleanErr(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  const match = m.match(/\{"error":"([^"]+)"\}/)
  return match ? match[1] : m
}

/** Suggest the next sequential US-### story ID based on existing board stories. */
function suggestNextStoryId(stories: StoryDTO[]): string {
  let maxNum = 0
  for (const s of stories) {
    const m = /^US-(\d+)$/i.exec((s.story_id || '').trim())
    if (m) {
      const n = Number(m[1])
      if (Number.isFinite(n) && n > maxNum) maxNum = n
    }
  }
  return `US-${String(maxNum + 1).padStart(3, '0')}`
}

function sessionLabel(sessions: SessionSummary[], key: string): string {
  const hit = sessions.find((s) => s.id === key)
  return hit?.title?.trim() || key
}

function Card({
  story,
  color,
  sessions,
  onDragStart,
  onEdit,
  onDispatch,
  onDelete,
  plan,
  onPlan
}: {
  story: StoryDTO
  color?: string
  sessions: SessionSummary[]
  onDragStart: () => void
  onEdit: () => void
  onDispatch: () => void
  onDelete: () => void
  plan: PlanResolution
  onPlan: () => void
}) {
  return (
    <div
      draggable
      onDragStart={onDragStart}
      className="ws-story"
      style={{ borderLeft: `3px solid ${color ?? 'var(--line)'}` }}
    >
      <div onClick={onEdit} style={{ cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 5 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span className="cd-mono" style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--c-arc)' }}>{story.story_id}</span>
          <span className={PRIORITY_PILL[story.priority]} style={{ fontSize: 9.5, padding: '1px 6px' }}>{story.priority}</span>
          {plan.kind === 'one' ? (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.stopPropagation(); onPlan() }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); onPlan() } }}
              title="Open this story's plan"
              className="cd-pill cd-pill-arc"
              style={{ fontSize: 9.5, padding: '1px 6px', cursor: 'pointer' }}
            >
              plan
            </span>
          ) : plan.kind === 'ambiguous' ? (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.stopPropagation(); onPlan() }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); onPlan() } }}
              title={`${plan.paths.length} files match this story_id: ${plan.paths.join(', ')}`}
              className="cd-pill cd-pill-warn"
              style={{ fontSize: 9.5, padding: '1px 6px', cursor: 'pointer' }}
            >
              ⚠ {plan.paths.length} plans
            </span>
          ) : plan.nearMisses.length ? (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.stopPropagation(); onPlan() }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); onPlan() } }}
              title={`${plan.nearMisses.length} file(s) start with this story id but are not claimed: ${plan.nearMisses.join(', ')}`}
              className="cd-pill"
              style={{ fontSize: 9.5, padding: '1px 6px', cursor: 'pointer' }}
            >
              ? {plan.nearMisses.length} near
            </span>
          ) : null}
        </div>
        <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)', lineHeight: 1.35 }}>{story.title}</div>
        {storyBlockedLine(story) ? (
          <div data-testid="story-blocked-reason" title="Why it is blocked" style={{ fontSize: 11.5, color: 'var(--c-err-text)', lineHeight: 1.35, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {storyBlockedLine(story)}
          </div>
        ) : null}
        {story.labels.length ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {story.labels.map((l) => (
              <span key={l} style={{ ...badge, fontSize: 9.5 }}>{l}</span>
            ))}
          </div>
        ) : null}
        {story.session_key ? (
          <span className="cd-pill cd-pill-ok" style={{ alignSelf: 'flex-start', fontSize: 9.5, padding: '1px 7px' }} title={story.session_key}>
            ● {sessionLabel(sessions, story.session_key)}
          </span>
        ) : null}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, paddingTop: 2 }}>
        <button type="button" className="cd-btn cd-btn-sm" style={{ padding: '3px 9px', fontSize: 11 }} onClick={onDispatch} title="Send this story to a chat session">
          Send to chat →
        </button>
        <button type="button" className="cd-btn cd-btn-danger cd-btn-sm" style={{ padding: '3px 8px', fontSize: 11 }} onClick={onDelete} title="Delete story">
          Delete
        </button>
      </div>
    </div>
  )
}

function Overlay({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'var(--c-scrim)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        className="cd-card cd-card-hero"
        style={{ width: 'min(480px, 94vw)', maxHeight: '88vh', overflowY: 'auto', padding: 20, gap: 12 }}
      >
        {children}
      </div>
    </div>
  )
}

const modalTitle: CSSProperties = { fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 500, color: 'var(--ink)', margin: 0 }

function StoryModal({
  story,
  suggestedId,
  projects,
  defaultProject,
  onClose,
  onSaved
}: {
  story: StoryDTO | null
  suggestedId: string
  projects: ProjectDTO[]
  defaultProject: string
  onClose: () => void
  onSaved: () => void
}) {
  const [storyId, setStoryId] = useState(story?.story_id ?? suggestedId)
  const [title, setTitle] = useState(story?.title ?? '')
  const [description, setDescription] = useState(story?.description ?? '')
  const [priority, setPriority] = useState<StoryPriority>(story?.priority ?? 'medium')
  const [status, setStatus] = useState<StoryStatus>(story?.status ?? 'todo')
  const [projectId, setProjectId] = useState(story?.project_id ?? defaultProject ?? '')
  const [labels, setLabels] = useState((story?.labels ?? []).join(', '))
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const canSave = storyId.trim().length > 0 && title.trim().length > 0

  const save = async (): Promise<void> => {
    const b = window.beacon
    if (!b) return
    setBusy(true)
    setErr(null)
    const body = {
      story_id: storyId.trim(),
      title: title.trim(),
      description: description.trim() || null,
      priority,
      status,
      project_id: projectId || null,
      labels: labels.split(',').map((s) => s.trim()).filter(Boolean)
    }
    try {
      if (story) await b.daemon.write(`/api/stories/${encodeURIComponent(story.id)}`, body, 'PUT')
      else await b.daemon.write('/api/stories', body, 'POST')
      onSaved()
    } catch (e) {
      setErr(cleanErr(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Overlay onClose={onClose}>
      <h2 style={modalTitle}>{story ? `Edit ${story.story_id}` : 'New Story'}</h2>
      <div style={{ display: 'grid', gridTemplateColumns: '110px minmax(0,1fr)', gap: 8 }}>
        <label className="cd-field-group">
          <span className="cd-hint">Story ID</span>
          <input className="cd-input cd-mono" placeholder="US-001" value={storyId} onChange={(e) => setStoryId(e.target.value)} />
        </label>
        <label className="cd-field-group">
          <span className="cd-hint">Title</span>
          <input className="cd-input" autoFocus placeholder="What needs to be done?" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
      </div>
      <label className="cd-field-group">
        <span className="cd-hint">Details (sent to Prometheus when dispatched)</span>
        <textarea className="cd-textarea" style={{ minHeight: 74, resize: 'vertical' }} placeholder="Acceptance criteria, context, or files to look at…" value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <div className="cd-two-equal">
        <label className="cd-field-group">
          <span className="cd-hint">Column</span>
          <select className="cd-select" value={status} onChange={(e) => setStatus(e.target.value as StoryStatus)}>
            {STORY_COLUMNS.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>
        </label>
        <label className="cd-field-group">
          <span className="cd-hint">Priority</span>
          <select className="cd-select" value={priority} onChange={(e) => setPriority(e.target.value as StoryPriority)}>
            {(['low', 'medium', 'high'] as StoryPriority[]).map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="cd-two-equal">
        <label className="cd-field-group">
          <span className="cd-hint">Project</span>
          <select className="cd-select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
        <label className="cd-field-group">
          <span className="cd-hint">Labels (comma-separated)</span>
          <input className="cd-input" placeholder="ui, release" value={labels} onChange={(e) => setLabels(e.target.value)} />
        </label>
      </div>
      {err ? <div className="cd-banner cd-banner-err" style={{ fontSize: 12 }}>{err}</div> : null}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', paddingTop: 4 }}>
        <button type="button" className="cd-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="cd-btn cd-btn-primary" disabled={!canSave || busy} onClick={save}>
          {busy ? 'Saving…' : story ? 'Save Changes' : 'Create Story'}
        </button>
      </div>
    </Overlay>
  )
}

function DispatchModal({
  story,
  sessions,
  active,
  onClose,
  onDone
}: {
  story: StoryDTO
  sessions: SessionSummary[]
  active: string
  onClose: () => void
  onDone: () => void
}) {
  const [key, setKey] = useState(active || sessions[0]?.id || '')
  const [customOpen, setCustomOpen] = useState(sessions.length === 0)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const send = async (): Promise<void> => {
    const b = window.beacon
    if (!b) return
    setBusy(true)
    setErr(null)
    try {
      await b.daemon.write(`/api/stories/${encodeURIComponent(story.id)}/dispatch`, { session_key: key.trim() }, 'POST')
      onDone()
    } catch (e) {
      setErr(cleanErr(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Overlay onClose={onClose}>
      <h2 style={modalTitle}>Send “{story.title}” to Chat</h2>
      <p className="cd-hero-sub">
        Pick a chat session to receive this story. Prometheus will start working on it and move the card to <strong>In Progress</strong>.
      </p>
      {sessions.length > 0 ? (
        <div className="cd-field-group">
          <span className="cd-hint">Choose a conversation</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 210, overflowY: 'auto' }}>
            {sessions.slice(0, 12).map((s) => {
              const isSelected = key === s.id
              const isActive = s.id === active
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setKey(s.id)
                    setCustomOpen(false)
                  }}
                  className={`cd-proj-card${isSelected ? ' is-active' : ''}`}
                  style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {s.title?.trim() || s.id}
                    </span>
                    <div className="cd-pills">
                      {isActive ? <span className="cd-pill cd-pill-ok" style={{ fontSize: 9.5, padding: '1px 6px' }}>Current</span> : null}
                      {isSelected ? <span className="cd-pill cd-pill-arc" style={{ fontSize: 9.5, padding: '1px 6px' }}>Selected</span> : null}
                    </div>
                  </div>
                  {s.title?.trim() ? (
                    <span className="cd-hint cd-mono" style={{ fontSize: 10, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.id}</span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </div>
      ) : null}

      <div>
        <button type="button" className="cd-chip" onClick={() => setCustomOpen((o) => !o)}>
          {customOpen ? 'Hide custom session key' : 'Or enter custom session key…'}
        </button>
        {customOpen ? (
          <input
            className="cd-input cd-mono"
            style={{ marginTop: 8 }}
            placeholder="session key (e.g. desktop:main)"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        ) : null}
      </div>

      {err ? <div className="cd-banner cd-banner-err" style={{ fontSize: 12 }}>{err}</div> : null}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', paddingTop: 4 }}>
        <button type="button" className="cd-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="cd-btn cd-btn-primary" disabled={!key.trim() || busy} onClick={send}>
          {busy ? 'Sending…' : 'Send to Chat'}
        </button>
      </div>
    </Overlay>
  )
}

export function BoardPanel({ sessions, active }: { sessions: SessionSummary[]; active: string }) {
  const [projects, setProjects] = useState<ProjectDTO[]>([])
  const [stories, setStories] = useState<StoryDTO[]>([])
  const [selProject, setSelProject] = useState('')
  const [editing, setEditing] = useState<StoryDTO | 'new' | null>(null)
  const [dispatchFor, setDispatchFor] = useState<StoryDTO | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [authErr, setAuthErr] = useState(false)
  const [storiesErr, setStoriesErr] = useState<string | null>(null)
  const [planFiles, setPlanFiles] = useState<string[]>([])
  const [planFilesErr, setPlanFilesErr] = useState<string | null>(null)
  const [planDirMissing, setPlanDirMissing] = useState(false)
  const [planListCapped, setPlanListCapped] = useState(false)
  const [planFor, setPlanFor] = useState<{ story: StoryDTO; state: PlanState | null; err: string | null } | null>(null)

  const reload = useCallback((): void => {
    const b = window.beacon
    if (!b) return
    void b.daemon
      .get('/api/projects')
      .then((d) => {
        setAuthErr(false)
        setProjects(asList<ProjectDTO>(d))
      })
      .catch((e) => {
        if (isAuthError(e)) setAuthErr(true)
      })
    const path = selProject ? `/api/stories?project_id=${encodeURIComponent(selProject)}` : '/api/stories'
    void b.daemon
      .get(path)
      .then((d) => {
        setStoriesErr(null)
        setStories(asList<StoryDTO>(d))
      })
      .catch((e) => {
        if (isAuthError(e)) setAuthErr(true)
        else setStoriesErr(cleanErr(e))
      })
    void b.daemon
      .get(docsListPath(PLAN_DIR))
      .then((d) => {
        setPlanFilesErr(null)
        setPlanDirMissing(false)
        const entries = (d as DocListDTO | null)?.entries ?? []
        setPlanListCapped(listHitCap(entries.length))
        setPlanFiles(entries.filter((e) => e.type === 'file').map((e) => e.name))
      })
      .catch((e) => {
        if (httpStatusFromError(e) === 404) {
          setPlanDirMissing(true)
          setPlanFilesErr(null)
          setPlanFiles([])
          setPlanListCapped(false)
        } else setPlanFilesErr(cleanErr(e))
      })
  }, [selProject])

  useEffect(() => reload(), [reload])

  const openPlan = useCallback(
    (story: StoryDTO): void => {
      const b = window.beacon
      if (!b) return
      const res = planFileFor(planFiles, story.story_id)
      if (res.kind !== 'one') {
        setPlanFor({ story, state: planStateFrom(res, null), err: null })
        return
      }
      setPlanFor({ story, state: null, err: null })
      void b.daemon
        .get(docsReadPath(`${PLAN_DIR}/${res.path}`))
        .then((d) => {
          const doc = d as DocReadDTO | null
          setPlanFor({ story, state: planStateFrom(res, doc?.content ?? '', doc?.truncated === true), err: null })
        })
        .catch((e) => setPlanFor({ story, state: null, err: cleanErr(e) }))
    },
    [planFiles]
  )

  const togglePlanTask = useCallback((path: string, content: string, lineIndex: number, done: boolean, truncated: boolean): void => {
    const b = window.beacon
    if (!b) return
    if (truncated) return
    const next = setTaskDone(content, lineIndex, done)
    setPlanFor((cur) => (cur && cur.state && cur.state.kind === 'checklist' ? { ...cur, state: planStateFrom({ kind: 'one', path }, next) } : cur))
    void b.daemon
      .write(DOCS_CONTENT_PATH, { path: `${PLAN_DIR}/${path}`, content: next }, 'PUT')
      .catch((e) => setPlanFor((cur) => (cur ? { ...cur, err: cleanErr(e) } : cur)))
  }, [])

  const cols = groupStoriesByStatus(stories)

  const dropTo = (status: StoryStatus): void => {
    const id = dragId
    setDragId(null)
    if (!id) return
    const story = stories.find((s) => s.id === id)
    if (!story || story.status === status) return
    const b = window.beacon
    if (!b) return
    void b.daemon
      .write(`/api/stories/${encodeURIComponent(id)}`, { status, position: nextStoryPosition(stories, status) }, 'PUT')
      .then(reload)
      .catch(() => undefined)
  }

  const del = (id: string): void => {
    const b = window.beacon
    if (!b) return
    void b.daemon.write(`/api/stories/${encodeURIComponent(id)}`, undefined, 'DELETE').then(reload).catch(() => undefined)
  }

  const [namingProject, setNamingProject] = useState(false)
  const [projectName, setProjectName] = useState('')
  const newProject = (): void => {
    const name = projectName.trim()
    if (!name) return
    const b = window.beacon
    if (!b) return
    setProjectName('')
    setNamingProject(false)
    void b.daemon.write('/api/projects', { name }, 'POST').then(reload).catch(() => undefined)
  }

  if (authErr) {
    return (
      <div className="cd-shell">
        <div className="cd-scroll"><NotAuthorized what="the board" /></div>
      </div>
    )
  }

  const projColor = Object.fromEntries(projects.map((p) => [p.id, p.color]))
  const nextId = suggestNextStoryId(stories)
  const isFreshEmpty = projects.length === 0 && stories.length === 0 && !storiesErr

  return (
    <div className="cd-shell">
      <div className="cd-scroll" style={{ overflow: 'hidden', gap: 12 }}>
        {/* Codex Hero */}
        <div className="cd-hero" style={{ flexShrink: 0 }}>
          <div className="cd-hero-copy">
            <h2 className="cd-hero-title">Project Board</h2>
            <p className="cd-hero-sub">
              Auto-numbered stories (<code className="cd-mono">{nextId}</code> next) — drag across lanes or send any story straight into a chat session.
            </p>
          </div>
          <div className="cd-hero-actions">
            <select
              className="cd-select"
              style={{ width: 'auto', padding: '5px 10px', fontSize: 12 }}
              value={selProject}
              onChange={(e) => setSelProject(e.target.value)}
              title="Filter by project"
            >
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            {namingProject ? (
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <input
                  className="cd-input"
                  style={{ width: 150, padding: '5px 9px', fontSize: 12 }}
                  autoFocus
                  placeholder="Project name"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') newProject()
                    else if (e.key === 'Escape') setNamingProject(false)
                  }}
                />
                <button type="button" className="cd-btn cd-btn-primary cd-btn-sm" onClick={newProject} disabled={!projectName.trim()}>
                  Add
                </button>
                <button type="button" className="cd-btn cd-btn-sm" onClick={() => setNamingProject(false)}>Cancel</button>
              </span>
            ) : (
              <button type="button" className="cd-btn cd-btn-sm" onClick={() => setNamingProject(true)}>+ Project</button>
            )}
            <button type="button" className="cd-btn cd-btn-primary cd-btn-sm" onClick={() => setEditing('new')}>+ New Story</button>
            <button type="button" className="cd-btn cd-btn-sm" onClick={reload} title="Refresh board">↻</button>
          </div>
        </div>

        {/* Named failures & plan notices (keeps shared PLAN_BANNERS contract intact) */}
        {storiesErr ? (
          <div className="cd-banner cd-banner-err" style={{ fontSize: 12, flexShrink: 0 }}>{PLAN_BANNERS.storiesUnread(storiesErr)}</div>
        ) : null}
        {planFilesErr ? (
          <div className="cd-banner cd-banner-warn" style={{ fontSize: 12, flexShrink: 0 }}>{PLAN_BANNERS.listFailed(planFilesErr)}</div>
        ) : null}
        {planDirMissing && !isFreshEmpty ? (
          <div className="cd-banner" style={{ fontSize: 12, flexShrink: 0 }}>{PLAN_BANNERS.noneSavedYet(PLAN_DIR)}</div>
        ) : null}
        {planListCapped ? (
          <div className="cd-banner cd-banner-warn" style={{ fontSize: 12, flexShrink: 0 }}>{PLAN_BANNERS.listingCapped(DOCS_LIST_CAP)}</div>
        ) : null}
        {duplicateStoryIds(stories).length ? (
          <div className="cd-banner cd-banner-warn" style={{ fontSize: 12, flexShrink: 0 }}>{PLAN_BANNERS.duplicateIds(duplicateStoryIds(stories))}</div>
        ) : null}

        {isFreshEmpty ? (
          <div className="cd-card cd-card-subtle" style={{ alignItems: 'center', textAlign: 'center', padding: '36px 24px' }}>
            <span className="cd-pill cd-pill-arc">Shared Kanban</span>
            <h3 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 21, fontWeight: 500, color: 'var(--ink)' }}>
              Nothing on the board yet
            </h3>
            <p className="cd-hero-sub" style={{ maxWidth: 460 }}>
              Create your first project or story to track work alongside Prometheus, or ask Prometheus in chat to plan a project for you.
            </p>
            <div className="cd-pills" style={{ marginTop: 4 }}>
              <button type="button" className="cd-btn cd-btn-primary" onClick={() => setEditing('new')}>+ New Story ({nextId})</button>
              <button type="button" className="cd-btn" onClick={() => setNamingProject(true)}>+ New Project</button>
            </div>
          </div>
        ) : (
          <div className="ws-kanban">
            {STORY_COLUMNS.map((col) => (
              <div key={col.id} className="ws-kcol" onDragOver={(e) => e.preventDefault()} onDrop={() => dropTo(col.id)}>
                <div className="ws-kcol-head">
                  <span>{col.label}</span>
                  <span className="cd-pill" style={{ fontSize: 10, padding: '1px 7px' }}>{cols[col.id].length}</span>
                </div>
                <div className="ws-kcol-body">
                  {cols[col.id].length === 0 ? (
                    <div className="cd-hint" style={{ textAlign: 'center', padding: '18px 0' }}>Drop stories here</div>
                  ) : (
                    cols[col.id].map((s) => (
                      <Card
                        key={s.id}
                        story={s}
                        color={s.project_id ? projColor[s.project_id] : undefined}
                        sessions={sessions}
                        onDragStart={() => setDragId(s.id)}
                        onEdit={() => setEditing(s)}
                        onDispatch={() => setDispatchFor(s)}
                        onDelete={() => del(s.id)}
                        plan={planFileFor(planFiles, s.story_id)}
                        onPlan={() => openPlan(s)}
                      />
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {editing ? (
        <StoryModal
          story={editing === 'new' ? null : editing}
          suggestedId={nextId}
          projects={projects}
          defaultProject={selProject}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            reload()
          }}
        />
      ) : null}

      {dispatchFor ? (
        <DispatchModal
          story={dispatchFor}
          sessions={sessions}
          active={active}
          onClose={() => setDispatchFor(null)}
          onDone={() => {
            setDispatchFor(null)
            reload()
          }}
        />
      ) : null}

      {planFor ? (
        <PlanDrawer
          story={planFor.story}
          state={planFor.state}
          err={planFor.err}
          onToggle={togglePlanTask}
          onClose={() => setPlanFor(null)}
        />
      ) : null}
    </div>
  )
}
