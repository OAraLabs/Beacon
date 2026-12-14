import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from 'react'
import {
  addTask,
  compilePayload,
  contractPickerEntries,
  extractDaemonError,
  parseLoopContract,
  parseTasks,
  removeTask,
  setTaskDone,
  taskRatio,
  DEFAULT_LOOP_MD,
  DEFAULT_TASKS_MD,
  LOOP_PROJECT_COLORS,
  type LoopProject,
  type LoopProjectColor,
  type LoopTask
} from '@shared/loop'
import type { CodingLaunchRequest, CodingLaunchResult } from '@shared/coding'
import { isAuthError, joinFilePath } from '@shared/daemon-api'
import { docBreadcrumbs, docsListPath, docsReadPath, type DocEntry, type DocListDTO, type DocReadDTO } from '@shared/documents'
import { LoopRunView } from './LoopRunView'

// Loop Manager (Codex Forge UX) — multi-task project board over /api/code: register local repos,
// edit TASKS.md / LOOP.md from the board, compile a run, fire /api/code, and watch it stream live.

export type LoopMode = 'autonomous' | 'composed' | 'supervised'

const MONO = 'var(--font-mono)'

const MODE_COPY: Record<LoopMode, { label: string; hint: string; explain: string; cta: string }> = {
  autonomous: {
    label: 'Autonomous',
    hint: 'Fire & walk away',
    explain: 'Runs the selected task end-to-end in an isolated sandbox until its verification check passes or a cap is reached.',
    cta: '▶ Fire & Walk Away'
  },
  composed: {
    label: 'Composed',
    hint: 'Review contract & payload before firing',
    explain: 'Keeps the verification contract and compiled payload expanded so you can inspect every detail before launching.',
    cta: '▶ Review & Launch'
  },
  supervised: {
    label: 'Supervised',
    hint: 'Watch live rounds with a Stop button',
    explain: 'Streams each round live as Prometheus works so you can monitor progress and stop at any time.',
    cta: '▶ Launch & Watch'
  }
}

const panel: CSSProperties = { flex: 1, minWidth: 0, minHeight: 0, display: 'flex', overflow: 'hidden' }
const sidebar: CSSProperties = { width: 256, flexShrink: 0, minHeight: 0, display: 'flex', flexDirection: 'column', borderRight: '1px solid var(--c-line)', background: 'var(--node)' }
const sideHead: CSSProperties = { padding: '12px 12px', borderBottom: '1px solid var(--c-line)', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }
const workspace: CSSProperties = { flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }
const dim: CSSProperties = { color: 'var(--c-text-dim)', fontSize: 12.5 }
const mono: CSSProperties = { fontFamily: MONO, fontSize: 12 }

const COLOR_VAR: Record<LoopProjectColor, string> = {
  arc: 'var(--c-arc)',
  amber: 'var(--c-amber)',
  violet: 'var(--c-violet)',
  ok: 'var(--c-ok)',
  err: 'var(--c-err)'
}

function joinPath(root: string, name: string): string {
  return `${root.replace(/\/+$/, '')}/${name}`
}

function shortPath(p: string): string {
  const parts = p.split('/').filter(Boolean)
  if (parts.length <= 2) return p
  return `…/${parts.slice(-2).join('/')}`
}

/** Strip raw Electron IPC prefix ("Error invoking remote method 'loop:file:read': Error: ..."). */
function cleanIpcError(e: unknown): string {
  const raw = e instanceof Error && e.message ? e.message : String(e ?? 'unknown error')
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
}

function isMissingFile(e: unknown): boolean {
  const msg = cleanIpcError(e)
  return /ENOENT|no such file/i.test(msg)
}

function isMissingFolder(e: unknown): boolean {
  const msg = cleanIpcError(e)
  return /path does not exist|ENOTDIR/i.test(msg)
}

function pickerError(e: unknown): string {
  return isAuthError(e) ? 'Not authorized — set the daemon token in Connection Settings.' : extractDaemonError(cleanIpcError(e))
}

// ── top-level panel: registry sidebar + selected workspace ────────────────────

type ProjectHealth = { done: number; total: number } | 'missing-folder' | 'no-tasks'

export function LoopManagerPanel() {
  const [projects, setProjects] = useState<LoopProject[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [health, setHealth] = useState<Record<string, ProjectHealth>>({})
  const [runningId, setRunningId] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)

  const refresh = useCallback(async () => {
    const b = window.beacon
    if (!b) return
    const list = await b.loop.listProjects().catch(() => [] as LoopProject[])
    setProjects(list)
    setLoading(false)
    const entries = await Promise.all(
      list.map(async (p) => {
        try {
          const { content } = await b.loop.readFile(joinPath(p.rootPath, 'TASKS.md'))
          return [p.id, taskRatio(parseTasks(content).tasks)] as const
        } catch (err) {
          if (isMissingFolder(err)) return [p.id, 'missing-folder'] as const
          return [p.id, 'no-tasks'] as const
        }
      })
    )
    setHealth(Object.fromEntries(entries))
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const id = setInterval(() => void refresh(), 4000)
    return () => clearInterval(id)
  }, [refresh])

  const addProject = useCallback(
    async (p: { label: string; rootPath: string; color: LoopProjectColor }) => {
      const b = window.beacon
      if (!b) return
      const prevIds = new Set(projects.map((x) => x.id))
      const next = [...projects, { id: crypto.randomUUID(), label: p.label, rootPath: p.rootPath, color: p.color }]
      const saved = await b.loop.saveProjects(next).catch(() => next)
      setProjects(saved)
      setAddOpen(false)
      const created = saved.find((x) => !prevIds.has(x.id))
      if (created) setSelectedId(created.id)
      void refresh()
    },
    [projects, refresh]
  )

  const removeProject = useCallback(
    async (id: string) => {
      const b = window.beacon
      if (!b) return
      const proj = projects.find((p) => p.id === id)
      if (!window.confirm(`Remove "${proj?.label ?? id}" from the board?\n\nThis only forgets it in Beacon — your local files are untouched.`)) return
      const next = projects.filter((p) => p.id !== id)
      const saved = await b.loop.saveProjects(next).catch(() => next)
      setProjects(saved)
      if (selectedId === id) setSelectedId(null)
      void refresh()
    },
    [projects, selectedId, refresh]
  )

  const selected = projects.find((p) => p.id === selectedId) ?? null

  return (
    <div style={panel}>
      <div style={sidebar}>
        <div style={sideHead}>
          <span className="cd-eyebrow">Projects ({projects.length})</span>
          <button
            type="button"
            className={`cd-btn cd-btn-sm${addOpen ? '' : ' cd-btn-primary'}`}
            onClick={() => setAddOpen((o) => !o)}
            title="Register a local repository"
          >
            {addOpen ? 'Close' : '+ Add'}
          </button>
        </div>
        {addOpen ? <AddProjectForm onAdd={addProject} onCancel={() => setAddOpen(false)} /> : null}
        <div style={{ flex: 1, overflowY: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
          {loading ? (
            <div style={{ padding: 6, ...dim }}>Loading projects…</div>
          ) : projects.length === 0 ? (
            <div className="cd-card cd-card-subtle" style={{ padding: 12, gap: 6 }}>
              <strong style={{ fontSize: 12.5, color: 'var(--ink)' }}>No repositories yet</strong>
              <span style={{ fontSize: 11.5, color: 'var(--ink3)', lineHeight: 1.45 }}>
                Click <strong>+ Add</strong> to register a local git folder with a <code style={mono}>TASKS.md</code> board.
              </span>
            </div>
          ) : (
            projects.map((p) => (
              <ProjectCard
                key={p.id}
                project={p}
                active={p.id === selectedId}
                health={health[p.id] ?? 'no-tasks'}
                running={runningId === p.id}
                onSelect={() => setSelectedId(p.id)}
                onRemove={() => void removeProject(p.id)}
              />
            ))
          )}
        </div>
      </div>

      {selected ? (
        <LoopWorkspace
          key={selected.id}
          project={selected}
          onTasksChanged={() => void refresh()}
          onRunStateChange={(active) => setRunningId(active ? selected.id : null)}
          onRemoveProject={() => void removeProject(selected.id)}
        />
      ) : (
        <div style={{ ...workspace, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <div className="cd-card cd-card-hero" style={{ maxWidth: 460, textAlign: 'center', alignItems: 'center', gap: 10, padding: 24 }}>
            <span className="cd-pill cd-pill-arc">Loop Manager</span>
            <h2 className="cd-hero-title" style={{ fontSize: 22 }}>Pick a Repository</h2>
            <p className="cd-hero-sub">
              Loop Manager reads each project&apos;s <code style={mono}>TASKS.md</code> and <code style={mono}>LOOP.md</code>,
              compiles a sandboxed coding run, and streams progress live — leaving results on a review-only branch.
            </p>
            {projects.length === 0 ? (
              <button type="button" className="cd-btn cd-btn-primary" style={{ marginTop: 4 }} onClick={() => setAddOpen(true)}>
                + Add Your First Project
              </button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}

function ProjectCard({
  project,
  active,
  health,
  running,
  onSelect,
  onRemove
}: {
  project: LoopProject
  active: boolean
  health: ProjectHealth
  running: boolean
  onSelect: () => void
  onRemove: () => void
}) {
  const pill = running
    ? { text: 'Running', cls: 'cd-pill cd-pill-warn' }
    : health === 'missing-folder'
      ? { text: 'Missing', cls: 'cd-pill cd-pill-warn' }
      : health === 'no-tasks'
        ? { text: 'Setup', cls: 'cd-pill' }
        : health.total > 0 && health.done === health.total
          ? { text: 'Done', cls: 'cd-pill cd-pill-ok' }
          : { text: `${health.done}/${health.total}`, cls: 'cd-pill cd-pill-ok' }

  return (
    <div className={`cd-proj-card${active ? ' is-active' : ''}`}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button
          type="button"
          onClick={onSelect}
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            background: 'transparent',
            border: 'none',
            padding: 0,
            cursor: 'pointer',
            textAlign: 'left',
            font: 'inherit'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, width: '100%' }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: COLOR_VAR[project.color], flexShrink: 0 }} />
            <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {project.label}
            </span>
            <span className={pill.cls} style={{ fontSize: 9.5, padding: '1px 6px' }}>{pill.text}</span>
          </div>
          <span style={{ fontFamily: MONO, fontSize: 10, color: 'var(--ink3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', width: '100%' }}>
            {shortPath(project.rootPath)}
          </span>
        </button>
        <button
          type="button"
          onClick={onRemove}
          title="Remove project from board"
          style={{ padding: '2px 5px', background: 'transparent', border: 'none', color: 'var(--c-text-faint)', cursor: 'pointer', font: 'inherit', fontSize: 11, flexShrink: 0 }}
        >
          ✕
        </button>
      </div>
    </div>
  )
}

function AddProjectForm({ onAdd, onCancel }: { onAdd: (p: { label: string; rootPath: string; color: LoopProjectColor }) => void; onCancel: () => void }) {
  const [labelText, setLabelText] = useState('')
  const [rootPath, setRootPath] = useState('')
  const [color, setColor] = useState<LoopProjectColor>('arc')
  const ready = rootPath.trim().length > 0
  return (
    <div style={{ padding: 12, borderBottom: '1px solid var(--c-line)', display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--card-surface)' }}>
      <div className="cd-eyebrow">Register Local Repo</div>
      <input className="cd-input" style={{ padding: '6px 9px', fontSize: 12 }} placeholder="Display name (optional)" value={labelText} onChange={(e) => setLabelText(e.target.value)} />
      <input className="cd-input cd-mono" style={{ padding: '6px 9px', fontSize: 11.5 }} placeholder="/abs/path/to/local/repo" value={rootPath} onChange={(e) => setRootPath(e.target.value)} spellCheck={false} />
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        {LOOP_PROJECT_COLORS.map((c) => (
          <button key={c} type="button" onClick={() => setColor(c)} title={c} style={{ width: 16, height: 16, borderRadius: '50%', background: COLOR_VAR[c], border: color === c ? '2px solid var(--c-text)' : '2px solid transparent', cursor: 'pointer', padding: 0 }} />
        ))}
        <span style={{ flex: 1 }} />
        <button type="button" className="cd-btn cd-btn-sm" onClick={onCancel}>Cancel</button>
        <button
          type="button"
          className="cd-btn cd-btn-primary cd-btn-sm"
          disabled={!ready}
          onClick={() => {
            const clean = rootPath.trim()
            const fallbackName = clean.split('/').filter(Boolean).pop() || clean
            onAdd({ label: labelText.trim() || fallbackName, rootPath: clean, color })
          }}
        >
          Add
        </button>
      </div>
      <div className="cd-hint" style={{ fontSize: 10.5 }}>Path on the computer running Prometheus.</div>
    </div>
  )
}

// ── per-project workspace ─────────────────────────────────────────────────────

function LoopWorkspace({
  project,
  onTasksChanged,
  onRunStateChange,
  onRemoveProject
}: {
  project: LoopProject
  onTasksChanged: () => void
  onRunStateChange: (active: boolean) => void
  onRemoveProject: () => void
}) {
  const tasksPath = joinPath(project.rootPath, 'TASKS.md')
  const loopPath = joinPath(project.rootPath, 'LOOP.md')

  const [mode, setMode] = useState<LoopMode>('autonomous')
  const [tasks, setTasks] = useState<string | null>(null)
  const [tasksMissing, setTasksMissing] = useState(false)
  const tasksRef = useRef<string | null>(null)
  const tasksMtime = useRef(0)
  const [contract, setContract] = useState<string | null>(null)
  const [contractMissing, setContractMissing] = useState(false)
  const [folderMissing, setFolderMissing] = useState(false)
  const [selectedLine, setSelectedLine] = useState<number | null>(null)
  const [newTask, setNewTask] = useState('')
  const [run, setRun] = useState<{ codingId: string; managedId: string } | null>(null)
  const [firing, setFiring] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [authErr, setAuthErr] = useState(false)

  const tasksCardRef = useRef<HTMLDivElement | null>(null)
  const addTaskInputRef = useRef<HTMLInputElement | null>(null)
  const contractCardRef = useRef<HTMLDivElement | null>(null)
  const [contractExpandNonce, setContractExpandNonce] = useState(0)

  useEffect(() => {
    tasksRef.current = tasks
  }, [tasks])

  useEffect(() => {
    onRunStateChange(!!run)
  }, [run, onRunStateChange])

  // Initial load of both files.
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let alive = true
    void b.loop
      .readFile(tasksPath)
      .then((r) => {
        if (!alive) return
        setFolderMissing(false)
        setTasks(r.content)
        tasksMtime.current = r.mtimeMs
        const undone = parseTasks(r.content).tasks.find((t) => !t.done)
        setSelectedLine(undone?.lineIndex ?? null)
      })
      .catch((e) => {
        if (!alive) return
        if (isAuthError(e)) setAuthErr(true)
        else if (isMissingFolder(e)) {
          setFolderMissing(true)
          setTasksMissing(true)
        } else if (isMissingFile(e)) setTasksMissing(true)
        else setErr(`Could not read TASKS.md: ${cleanIpcError(e)}`)
      })
    void b.loop
      .readFile(loopPath)
      .then((r) => {
        if (!alive) return
        setFolderMissing(false)
        setContract(r.content)
      })
      .catch((e) => {
        if (!alive) return
        if (isMissingFolder(e)) {
          setFolderMissing(true)
          setContractMissing(true)
        } else if (isMissingFile(e)) setContractMissing(true)
        else if (!isAuthError(e)) setErr(`Could not read LOOP.md: ${cleanIpcError(e)}`)
      })
    return () => {
      alive = false
    }
  }, [tasksPath, loopPath])

  // Reconcile external TASKS.md edits while idle.
  useEffect(() => {
    if (run || folderMissing) return
    const b = window.beacon
    if (!b) return
    let alive = true
    const id = setInterval(() => {
      void b.loop
        .readFile(tasksPath)
        .then((r) => {
          if (!alive) return
          setTasksMissing(false)
          if (r.content !== tasksRef.current) {
            setTasks(r.content)
            tasksMtime.current = r.mtimeMs
          }
        })
        .catch(() => undefined)
    }, 1500)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [tasksPath, run, folderMissing])

  const writeTasks = useCallback(
    async (next: string) => {
      const b = window.beacon
      if (!b) return
      setTasks(next)
      try {
        const { mtimeMs } = await b.loop.writeFile(tasksPath, next)
        tasksMtime.current = mtimeMs
        onTasksChanged()
      } catch (e) {
        if (isAuthError(e)) setAuthErr(true)
        else setErr(`Could not write TASKS.md: ${cleanIpcError(e)}`)
      }
    },
    [tasksPath, onTasksChanged]
  )

  const parsed = useMemo(() => (tasks != null ? parseTasks(tasks) : null), [tasks])
  const selectedTask: LoopTask | null = useMemo(
    () => parsed?.tasks.find((t) => t.lineIndex === selectedLine) ?? null,
    [parsed, selectedLine]
  )

  const parsedContract = useMemo(() => (contract != null ? parseLoopContract(contract) : null), [contract])

  const compiled = useMemo(() => {
    if (parsedContract == null) return null
    return compilePayload(parsedContract, selectedTask?.text ?? '', project.rootPath)
  }, [parsedContract, selectedTask, project.rootPath])

  const readiness = {
    project: project.rootPath.trim().length > 0 && !folderMissing,
    task: (selectedTask?.text ?? '').trim().length > 0,
    acceptance: !!parsedContract?.acceptanceCommand?.trim()
  }

  const focusTasks = useCallback(() => {
    tasksCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    addTaskInputRef.current?.focus()
  }, [])

  const focusContract = useCallback(() => {
    setContractExpandNonce((n) => n + 1)
    contractCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])

  const fire = useCallback(async () => {
    const b = window.beacon
    if (!b || !compiled || compiled.errors.length > 0) return
    setFiring(true)
    setErr(null)
    try {
      const res = (await b.daemon.write('/api/code', compiled.payload)) as CodingLaunchResult
      setRun({ codingId: res.coding_task_id, managedId: res.task_id })
    } catch (e) {
      if (isAuthError(e)) setAuthErr(true)
      else setErr('Launch failed — verify this folder is a valid git repository and your Prometheus connection is active.')
    } finally {
      setFiring(false)
    }
  }, [compiled])

  const createFile = useCallback(
    async (which: 'tasks' | 'loop') => {
      const b = window.beacon
      if (!b) return
      const path = which === 'tasks' ? tasksPath : loopPath
      const seed = which === 'tasks' ? DEFAULT_TASKS_MD : DEFAULT_LOOP_MD
      try {
        await b.loop.writeFile(path, seed)
        if (which === 'tasks') {
          setTasks(seed)
          setTasksMissing(false)
          onTasksChanged()
        } else {
          setContract(seed)
          setContractMissing(false)
        }
      } catch (e) {
        if (isAuthError(e)) setAuthErr(true)
        else setErr(`Could not create ${which === 'tasks' ? 'TASKS.md' : 'LOOP.md'}: ${cleanIpcError(e)}`)
      }
    },
    [tasksPath, loopPath, onTasksChanged]
  )

  const modeMeta = MODE_COPY[mode]

  return (
    <div style={workspace}>
      <div className="cd-scroll">
        <div className="cd-max">
          <div className="cd-hero">
            <div className="cd-hero-copy">
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: COLOR_VAR[project.color], flexShrink: 0 }} />
                <h2 className="cd-hero-title">{project.label}</h2>
                <span className="cd-pill" style={{ fontSize: 10 }}>{shortPath(project.rootPath)}</span>
              </div>
              <p className="cd-hero-sub">{modeMeta.explain}</p>
            </div>
            <div className="cd-hero-actions">
              <ModeSelector mode={mode} onChange={setMode} disabled={!!run} />
            </div>
          </div>

          {authErr ? (
            <div className="cd-banner cd-banner-err">
              <span>Not authorized — the daemon rejected a request. Check your API token in Settings (⌘,).</span>
            </div>
          ) : null}

          {folderMissing ? (
            <div className="cd-banner cd-banner-warn">
              <div style={{ minWidth: 0 }}>
                <strong style={{ display: 'block', fontSize: 13 }}>Folder not found on this computer</strong>
                <div style={{ fontSize: 12, marginTop: 2 }}>
                  No local directory exists at <code style={mono}>{project.rootPath}</code>. Pick another project on the left or remove this entry from the board.
                </div>
              </div>
              <button type="button" className="cd-btn cd-btn-sm" onClick={onRemoveProject}>
                Remove from board
              </button>
            </div>
          ) : null}

          {err ? (
            <div className="cd-banner cd-banner-err" style={{ fontSize: 12.5 }}>
              {err}
            </div>
          ) : null}

          {run ? (
            <>
              <div className="cd-banner">
                <span style={{ fontSize: 12.5, color: 'var(--ink2)' }}>
                  {mode === 'supervised'
                    ? 'Supervised run live — watch rounds stream below and click Stop if needed.'
                    : mode === 'autonomous'
                      ? 'Autonomous run live — you can walk away while Prometheus iterates to green.'
                      : 'Composed run live.'}
                </span>
              </div>
              <LoopRunView codingId={run.codingId} managedId={run.managedId} onClear={() => setRun(null)} />
            </>
          ) : (
            <>
              <TaskBoard
                cardRef={tasksCardRef}
                addInputRef={addTaskInputRef}
                parsed={parsed}
                missing={tasksMissing}
                folderMissing={folderMissing}
                selectedLine={selectedLine}
                newTask={newTask}
                onNewTaskChange={setNewTask}
                onSelect={setSelectedLine}
                onToggle={(line, done) => tasks != null && void writeTasks(setTaskDone(tasks, line, done))}
                onAdd={() => {
                  if (tasks == null || !newTask.trim()) return
                  void writeTasks(addTask(tasks, newTask))
                  setNewTask('')
                }}
                onDelete={(line) => {
                  if (tasks == null) return
                  if (selectedLine === line) setSelectedLine(null)
                  void writeTasks(removeTask(tasks, line))
                }}
                onCreate={() => void createFile('tasks')}
              />

              <ContractEditor
                cardRef={contractCardRef}
                contract={contract}
                parsedAcceptance={parsedContract?.acceptanceCommand ?? ''}
                missing={contractMissing}
                folderMissing={folderMissing}
                loopPath={loopPath}
                expanded={mode === 'composed' || (!folderMissing && (contractMissing || (parsedContract != null && !readiness.acceptance)))}
                expandNonce={contractExpandNonce}
                onChange={setContract}
                onSave={async (text) => {
                  const b = window.beacon
                  if (!b) return
                  try {
                    await b.loop.writeFile(loopPath, text)
                    setContract(text)
                  } catch (e) {
                    if (isAuthError(e)) setAuthErr(true)
                    else setErr(`Could not write LOOP.md: ${cleanIpcError(e)}`)
                  }
                }}
                onGenerate={() => void createFile('loop')}
              />

              <div className="cd-card cd-card-hero">
                <div className="cd-card-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                    <span className={`cd-step-num${compiled && compiled.errors.length === 0 ? ' is-done' : ''}`}>3</span>
                    <span className="cd-eyebrow">Ready to Launch</span>
                  </div>
                  <button
                    type="button"
                    className="cd-btn cd-btn-primary"
                    disabled={!compiled || compiled.errors.length > 0 || firing || folderMissing}
                    onClick={() => void fire()}
                  >
                    {firing ? 'Launching…' : modeMeta.cta}
                  </button>
                </div>
                {compiled && compiled.errors.length === 0 && !folderMissing ? (
                  <PayloadPreview payload={compiled.payload} selectedTask={selectedTask?.text ?? ''} showJson={mode === 'composed'} />
                ) : (
                  <ReadinessChecklist
                    steps={[
                      {
                        ok: readiness.project,
                        what: 'Repository folder accessible',
                        detail: readiness.project ? project.rootPath : undefined,
                        fix: folderMissing ? 'folder does not exist on this computer — remove or add a valid local repo' : 'register a local repo path with + Add'
                      },
                      {
                        ok: readiness.task,
                        what: 'Task selected',
                        fix: 'pick a task in Step 1 (or add one)',
                        onFix: folderMissing ? undefined : focusTasks
                      },
                      {
                        ok: readiness.acceptance,
                        what: 'Verification check configured in LOOP.md',
                        fix: contractMissing
                          ? 'create LOOP.md in Step 2 (Generate template)'
                          : 'add an "Acceptance: <command>" line in Step 2',
                        onFix: folderMissing ? undefined : focusContract
                      }
                    ]}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function ModeSelector({ mode, onChange, disabled }: { mode: LoopMode; onChange: (m: LoopMode) => void; disabled: boolean }) {
  const modes: LoopMode[] = ['autonomous', 'composed', 'supervised']
  return (
    <div className="cd-seg" role="tablist" aria-label="Loop run mode">
      {modes.map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={mode === id}
          disabled={disabled}
          title={MODE_COPY[id].hint}
          onClick={() => onChange(id)}
          className={`cd-seg-btn${mode === id ? ' is-active' : ''}`}
        >
          {MODE_COPY[id].label}
        </button>
      ))}
    </div>
  )
}

function ReadinessChecklist({
  steps
}: {
  steps: { ok: boolean; what: string; detail?: string; fix: string; onFix?: () => void }[]
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      {steps.map((s, i) => (
        <div key={s.what} style={{ display: 'flex', alignItems: 'baseline', gap: 9, fontSize: 12.5 }}>
          <span style={{ fontFamily: MONO, color: s.ok ? 'var(--c-ok)' : 'var(--c-amber)', flexShrink: 0 }}>{s.ok ? '✓' : '○'}</span>
          <span style={{ color: s.ok ? 'var(--c-text-dim)' : 'var(--c-text)', minWidth: 0 }}>
            {i + 1}. {s.what}
            {s.ok && s.detail ? (
              <span style={{ color: 'var(--c-text-faint)', fontFamily: MONO, fontSize: 11 }}> — {s.detail}</span>
            ) : null}
            {!s.ok ? (
              <>
                {' — '}
                {s.onFix ? (
                  <button
                    type="button"
                    onClick={s.onFix}
                    style={{ background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', font: 'inherit', fontSize: 12.5, color: 'var(--c-arc)', textDecoration: 'underline' }}
                  >
                    {s.fix}
                  </button>
                ) : (
                  <span style={{ color: 'var(--c-text-dim)' }}>{s.fix}</span>
                )}
              </>
            ) : null}
          </span>
        </div>
      ))}
    </div>
  )
}

function TaskBoard({
  cardRef,
  addInputRef,
  parsed,
  missing,
  folderMissing,
  selectedLine,
  newTask,
  onNewTaskChange,
  onSelect,
  onToggle,
  onAdd,
  onDelete,
  onCreate
}: {
  cardRef: Ref<HTMLDivElement>
  addInputRef: Ref<HTMLInputElement>
  parsed: ReturnType<typeof parseTasks> | null
  missing: boolean
  folderMissing: boolean
  selectedLine: number | null
  newTask: string
  onNewTaskChange: (s: string) => void
  onSelect: (line: number) => void
  onToggle: (line: number, done: boolean) => void
  onAdd: () => void
  onDelete: (line: number) => void
  onCreate: () => void
}) {
  const hasSelection = selectedLine != null && parsed?.tasks.some((t) => t.lineIndex === selectedLine)
  return (
    <div className="cd-card" ref={cardRef}>
      <div className="cd-card-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <span className={`cd-step-num${hasSelection ? ' is-done' : ''}`}>{hasSelection ? '✓' : '1'}</span>
          <span className="cd-eyebrow">Pick a Task (TASKS.md)</span>
        </div>
        {parsed ? (
          <span className="cd-pill">{taskRatio(parsed.tasks).done}/{taskRatio(parsed.tasks).total} done</span>
        ) : null}
      </div>

      {folderMissing ? (
        <div style={dim}>Unavailable until the repository folder is accessible on this computer.</div>
      ) : missing ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <span style={dim}>No <code style={mono}>TASKS.md</code> in this project yet.</span>
          <button type="button" className="cd-btn cd-btn-primary cd-btn-sm" onClick={onCreate}>Create TASKS.md</button>
        </div>
      ) : parsed == null ? (
        <div style={dim}>Loading tasks…</div>
      ) : (
        <>
          {parsed.tasks.length === 0 ? <div style={dim}>No tasks yet — add one below to start.</div> : null}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {parsed.tasks.map((t) => {
              const sel = t.lineIndex === selectedLine
              return (
                <div
                  key={t.lineIndex}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 9,
                    padding: '8px 10px',
                    borderRadius: 'var(--r-2)',
                    background: sel ? 'var(--sang-soft)' : 'var(--paper)',
                    border: `1px solid ${sel ? 'color-mix(in srgb, var(--sang) 48%, transparent)' : 'var(--line)'}`
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onToggle(t.lineIndex, !t.done)}
                    title={t.done ? 'Mark not done' : 'Mark done'}
                    style={{
                      width: 18,
                      height: 18,
                      flexShrink: 0,
                      borderRadius: 4,
                      border: `1px solid ${t.done ? 'var(--c-ok)' : 'var(--c-line-bright)'}`,
                      background: t.done ? 'var(--c-ok-soft)' : 'transparent',
                      color: 'var(--c-ok)',
                      cursor: 'pointer',
                      padding: 0,
                      lineHeight: 1,
                      fontSize: 12
                    }}
                  >
                    {t.done ? '✓' : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelect(t.lineIndex)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      textAlign: 'left',
                      background: 'transparent',
                      border: 'none',
                      cursor: 'pointer',
                      font: 'inherit',
                      color: t.done ? 'var(--c-text-faint)' : 'var(--c-text)',
                      fontSize: 13,
                      textDecoration: t.done ? 'line-through' : 'none',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {t.text || '(empty)'}
                  </button>
                  {sel ? <span className="cd-pill cd-pill-ok" style={{ fontSize: 9.5, padding: '1px 7px' }}>Selected</span> : null}
                  {t.tag ? <span className="cd-pill" style={{ fontSize: 10 }}>{t.tag}</span> : null}
                  <button
                    type="button"
                    onClick={() => onDelete(t.lineIndex)}
                    title="Delete task"
                    style={{ padding: '2px 5px', background: 'transparent', border: 'none', color: 'var(--c-text-faint)', cursor: 'pointer', font: 'inherit', flexShrink: 0 }}
                  >
                    ✕
                  </button>
                </div>
              )
            })}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              ref={addInputRef}
              className="cd-input"
              placeholder="Add a task (e.g. Fix flaky retry test [Bugfix])"
              value={newTask}
              onChange={(e) => onNewTaskChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onAdd()
              }}
            />
            <button type="button" className="cd-btn" disabled={!newTask.trim()} onClick={onAdd}>+ Add</button>
          </div>
          <div className="cd-hint">Click any task to select it as the run target. Append <code style={mono}>[Tag]</code> for an optional label.</div>
        </>
      )}
    </div>
  )
}

function ContractEditor({
  cardRef,
  contract,
  parsedAcceptance,
  missing,
  folderMissing,
  loopPath,
  expanded,
  expandNonce,
  onChange,
  onSave,
  onGenerate
}: {
  cardRef: Ref<HTMLDivElement>
  contract: string | null
  parsedAcceptance: string
  missing: boolean
  folderMissing: boolean
  loopPath: string
  expanded: boolean
  expandNonce: number
  onChange: (s: string) => void
  onSave: (text: string) => void
  onGenerate: () => void
}) {
  const [open, setOpen] = useState(expanded)
  const [dirty, setDirty] = useState(false)
  const [picker, setPicker] = useState<{ path: string; entries: DocEntry[] | null; error: string | null } | null>(null)
  const pickerSeq = useRef(0)

  useEffect(() => {
    if (expanded) setOpen(true)
  }, [expanded, expandNonce])

  const dropIn = useCallback(async () => {
    const b = window.beacon
    if (!b) return
    const picked = await b.loop.pickFile().catch(() => null)
    if (picked) {
      onChange(picked.content)
      setDirty(true)
      setOpen(true)
    }
  }, [onChange])

  const browseDocs = useCallback(async (dir: string) => {
    const b = window.beacon
    if (!b) return
    const seq = ++pickerSeq.current
    setPicker({ path: dir, entries: null, error: null })
    try {
      const d = (await b.daemon.get(docsListPath(dir))) as DocListDTO | null
      if (pickerSeq.current !== seq) return
      setPicker({ path: dir, entries: contractPickerEntries(d?.entries), error: null })
    } catch (e) {
      if (pickerSeq.current !== seq) return
      setPicker({ path: dir, entries: [], error: pickerError(e) })
    }
  }, [])

  const closePicker = useCallback(() => {
    pickerSeq.current++
    setPicker(null)
  }, [])

  const loadDoc = useCallback(
    async (rel: string) => {
      const b = window.beacon
      if (!b) return
      const seq = ++pickerSeq.current
      try {
        const d = (await b.daemon.get(docsReadPath(rel))) as DocReadDTO | null
        if (pickerSeq.current !== seq) return
        if (!d || d.binary) throw new Error(`not a text file: ${rel}`)
        onChange(d.content ?? '')
        setDirty(true)
        setOpen(true)
        setPicker(null)
      } catch (e) {
        if (pickerSeq.current !== seq) return
        setPicker((p) => (p ? { ...p, error: pickerError(e) } : p))
      }
    },
    [onChange]
  )

  const hasAcceptance = Boolean(parsedAcceptance.trim())

  return (
    <div className="cd-card" ref={cardRef}>
      <div className="cd-card-head">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 9, background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', font: 'inherit' }}
        >
          <span className={`cd-step-num${hasAcceptance ? ' is-done' : ''}`}>{hasAcceptance ? '✓' : '2'}</span>
          <span className="cd-eyebrow">{open ? '▾' : '▸'} Verification Rules (LOOP.md)</span>
        </button>
        <div className="cd-pills">
          {hasAcceptance ? (
            <span className="cd-pill cd-pill-ok" title={parsedAcceptance}>
              ✓ {parsedAcceptance.length > 28 ? `${parsedAcceptance.slice(0, 28)}…` : parsedAcceptance}
            </span>
          ) : null}
          <button
            type="button"
            className="cd-btn cd-btn-sm"
            onClick={() => void (picker ? closePicker() : browseDocs(''))}
            title="Load a contract from Prometheus Documents"
          >
            From Documents…
          </button>
          <button type="button" className="cd-btn cd-btn-sm" onClick={() => void dropIn()} title="Load a local .md file">
            Drop in .md
          </button>
          {missing && !folderMissing ? (
            <button type="button" className="cd-btn cd-btn-primary cd-btn-sm" onClick={onGenerate}>
              Generate template
            </button>
          ) : null}
        </div>
      </div>

      {picker ? (
        <div style={{ border: '1px solid var(--c-line)', borderRadius: 8, background: 'var(--paper)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '7px 10px', borderBottom: '1px solid var(--c-line)' }}>
            {docBreadcrumbs(picker.path).map((c, i, arr) => (
              <span key={c.path} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
                {i > 0 ? <span style={{ color: 'var(--c-text-faint)', fontSize: 11 }}>/</span> : null}
                <button
                  type="button"
                  onClick={() => void browseDocs(c.path)}
                  disabled={i === arr.length - 1}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    cursor: i === arr.length - 1 ? 'default' : 'pointer',
                    font: 'inherit',
                    fontSize: 12,
                    color: i === arr.length - 1 ? 'var(--c-text)' : 'var(--c-text-dim)',
                    padding: 0
                  }}
                >
                  {c.name}
                </button>
              </span>
            ))}
            <span style={{ flex: 1 }} />
            <button type="button" onClick={closePicker} title="Close" style={{ background: 'transparent', border: 'none', color: 'var(--c-text-faint)', cursor: 'pointer', font: 'inherit' }}>✕</button>
          </div>
          {picker.error ? (
            <div style={{ color: 'var(--c-err)', fontSize: 12, padding: 10 }}>{picker.error}</div>
          ) : picker.entries == null ? (
            <div style={{ ...dim, padding: 10 }}>Loading…</div>
          ) : picker.entries.length === 0 ? (
            <div style={{ ...dim, padding: 10 }}>No .md files here.</div>
          ) : (
            <div style={{ maxHeight: 220, overflowY: 'auto' }}>
              {picker.entries.map((en) => {
                const rel = joinFilePath(picker.path, en.name)
                return (
                  <button
                    key={en.name}
                    type="button"
                    onClick={() => void (en.type === 'dir' ? browseDocs(rel) : loadDoc(rel))}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '6px 10px', background: 'transparent', border: 'none', cursor: 'pointer', font: 'inherit', fontSize: 13, color: 'var(--c-text)' }}
                  >
                    <span style={{ color: en.type === 'dir' ? 'var(--c-arc)' : 'var(--c-text-faint)', fontSize: 11, width: 14, flexShrink: 0 }}>{en.type === 'dir' ? '▸' : '≡'}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{en.type === 'dir' ? `${en.name}/` : en.name}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      ) : null}

      {open ? (
        <>
          <div className="cd-hint">
            The <code style={mono}>Acceptance:</code> command must exit 0 for the run to succeed — Prometheus iterates until it goes green or hits your budget cap.
          </div>
          {folderMissing ? (
            <div style={dim}>Unavailable until the repository folder exists on this computer.</div>
          ) : missing ? (
            <div style={dim}>No <code style={mono}>LOOP.md</code> yet — click <strong>Generate template</strong> or load one from Documents.</div>
          ) : contract == null ? (
            <div style={dim}>Loading contract…</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <textarea
                className="cd-textarea cd-mono"
                style={{ minHeight: 150, resize: 'vertical', lineHeight: 1.5 }}
                value={contract}
                spellCheck={false}
                onChange={(e) => {
                  onChange(e.target.value)
                  setDirty(true)
                }}
              />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span className="cd-hint cd-mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{loopPath}</span>
                <button
                  type="button"
                  className="cd-btn cd-btn-primary cd-btn-sm"
                  disabled={!dirty}
                  onClick={() => {
                    onSave(contract)
                    setDirty(false)
                  }}
                >
                  {dirty ? 'Save LOOP.md' : 'Saved'}
                </button>
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  )
}

function PayloadPreview({ payload, selectedTask, showJson }: { payload: CodingLaunchRequest; selectedTask: string; showJson: boolean }) {
  const [inspectOpen, setInspectOpen] = useState(showJson)
  useEffect(() => {
    if (showJson) setInspectOpen(true)
  }, [showJson])

  const copy = (): void => void navigator.clipboard?.writeText(JSON.stringify(payload, null, 2)).catch(() => undefined)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="cd-pills">
        <span className="cd-pill cd-pill-ok">✓ Folder verified</span>
        <span className="cd-pill cd-pill-ok">✓ Task: {selectedTask.length > 42 ? `${selectedTask.slice(0, 42)}…` : selectedTask}</span>
        <span className="cd-pill cd-pill-ok">
          ✓ Check: {payload.max_rounds ?? 30}r / {Math.round((payload.max_wall_seconds ?? 1200) / 60)}m
        </span>
        <button type="button" className="cd-chip" onClick={() => setInspectOpen((v) => !v)}>
          {inspectOpen ? 'Hide JSON' : 'Inspect JSON'}
        </button>
      </div>
      {inspectOpen ? (
        <div>
          <pre style={{ ...mono, margin: 0, padding: 10, background: 'var(--paper)', border: '1px solid var(--line)', borderRadius: 6, overflowX: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'var(--c-text)' }}>
            {JSON.stringify(payload, null, 2)}
          </pre>
          <button type="button" className="cd-btn cd-btn-sm" style={{ marginTop: 8 }} onClick={copy}>Copy payload</button>
        </div>
      ) : null}
    </div>
  )
}
