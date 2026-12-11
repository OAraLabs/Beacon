import { useCallback, useEffect, useRef, useState } from 'react'
import type { ArtifactEntry } from '@shared/ipc'
import type { ViewId } from '@shared/views'
import { viewVisible } from '@shared/ui-mode'
import { asList } from '@shared/daemon-api'
import { fmtArtifactTime, fmtSize, previewNotice, renderKindFor, renderTargetFor, sortArtifacts } from '@shared/artifacts'
import {
  boundWorkspacePath,
  fmtCheckpointLabel,
  fmtCheckpointStats,
  fmtCheckpointTime,
  sortCheckpoints,
  type CheckpointListDTO,
  type CheckpointRow,
  type SessionWorkspaceDTO
} from '@shared/checkpoints'
import { usePreview } from '../preview-store'
import { useUiMode } from '../ui-mode-store'
import { useDeviceRole } from './OwnerOnlyNote'
import { Icon } from './Icon'
import { FileTypeIcon } from './ServiceBadge'

// Conversation Items pane (dock ⌘5): workspace folder, turn checkpoints, and recent artifacts right
// beside the open conversation so you don't have to leave Chats to inspect files, undo turns, or
// preview an agent output.

const MAX_CHECKPOINTS = 8
const MAX_ARTIFACTS = 8

export function ItemsPane({
  sessionId,
  onOpenView
}: {
  sessionId: string | null
  onOpenView?: (view: ViewId) => void
}) {
  const role = useDeviceRole()
  const uiMode = useUiMode()
  const limited = role === 'limited'
  const roleHeard = role !== undefined
  const preview = usePreview()
  const reqSeqRef = useRef(0)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const [workspace, setWorkspace] = useState<SessionWorkspaceDTO | null | 'loading' | 'unavailable'>('loading')
  const [checkpoints, setCheckpoints] = useState<CheckpointRow[] | 'loading' | 'unavailable'>('loading')
  const [artifacts, setArtifacts] = useState<ArtifactEntry[] | 'loading' | 'unavailable'>('loading')
  const [openingId, setOpeningId] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const refresh = useCallback(() => {
    const b = window.beacon
    if (!b) return
    const seq = ++reqSeqRef.current
    const isCurrent = (): boolean => mountedRef.current && reqSeqRef.current === seq
    setNote(null)

    if (!roleHeard || limited) {
      setArtifacts(limited ? 'unavailable' : 'loading')
    } else {
      setArtifacts('loading')
      void b.artifacts
        .list()
        .then((rows) => {
          if (isCurrent()) setArtifacts(sortArtifacts(Array.isArray(rows) ? rows : []))
        })
        .catch(() => {
          if (isCurrent()) setArtifacts([])
        })
    }

    if (!sessionId) {
      setWorkspace(null)
      setCheckpoints([])
      return
    }
    if (!roleHeard || limited) {
      setWorkspace(limited ? 'unavailable' : 'loading')
      setCheckpoints(limited ? 'unavailable' : 'loading')
      return
    }

    setWorkspace('loading')
    setCheckpoints('loading')

    void b.daemon
      .get(`/api/sessions/${encodeURIComponent(sessionId)}/workspace`)
      .then((d) => {
        if (isCurrent()) setWorkspace((d as SessionWorkspaceDTO) ?? null)
      })
      .catch(() => {
        if (isCurrent()) setWorkspace('unavailable')
      })

    void b.daemon
      .get(`/api/sessions/${encodeURIComponent(sessionId)}/checkpoints`)
      .then((d) => {
        if (isCurrent()) setCheckpoints(sortCheckpoints(asList<CheckpointRow>((d as CheckpointListDTO)?.checkpoints)))
      })
      .catch(() => {
        if (isCurrent()) setCheckpoints('unavailable')
      })
  }, [sessionId, roleHeard, limited])

  useEffect(() => {
    refresh()
  }, [refresh])

  const openArtifact = (a: ArtifactEntry): void => {
    if (renderKindFor(a.mime, a.name) === 'pdf') {
      preview.open(renderTargetFor(a, 'pdf'))
      return
    }
    setOpeningId(a.id)
    setNote(null)
    void window.beacon?.artifacts
      .read(a.id, a.name, a.mime, a.size)
      .then((p) => {
        setOpeningId(null)
        if (!p) return
        const notice = previewNotice(p, a.name)
        const rk = renderKindFor(a.mime, a.name)
        if (rk && p.kind === 'text') preview.open(renderTargetFor(a, rk, { text: p.text, truncated: p.truncated }))
        else if (p.kind === 'text') preview.open({ kind: 'text', title: notice, body: p.text })
        else if (p.kind === 'image') preview.open({ kind: 'image', dataUrl: p.dataUrl, title: a.name })
        else {
          preview.open({ kind: 'text', title: a.name, body: notice })
          setNote(notice)
        }
      })
      .catch((e) => {
        setOpeningId(null)
        setNote(`Could not open ${a.name}: ${e instanceof Error ? e.message : String(e)}`)
      })
  }

  const wsPath = workspace && workspace !== 'loading' && workspace !== 'unavailable' ? boundWorkspacePath(workspace) : null

  return (
    <div className="items-pane" data-testid="items-pane">
      <div className="items-pane-bar">
        <span className="items-pane-sub">{sessionId ? 'This conversation' : 'No conversation open'}</span>
        <button className="items-pane-refresh" onClick={refresh} title="Refresh items" aria-label="Refresh items">
          <Icon name="refresh" size={12} />
        </button>
      </div>

      {!sessionId ? (
        <div className="items-pane-empty">Open or start a conversation to see its work folder, checkpoints, and outputs beside the thread.</div>
      ) : (
        <div className="items-pane-scroll">
          {/* 1. Work Folder */}
          <section className="items-section" aria-label="Work folder">
            <div className="items-section-head">
              <span className="items-section-title">Work folder</span>
              {onOpenView && !limited && viewVisible('files', uiMode) ? (
                <button className="items-section-link" onClick={() => onOpenView('files')}>
                  Files
                </button>
              ) : null}
            </div>
            {workspace === 'loading' ? (
              <div className="items-muted">Reading…</div>
            ) : workspace === 'unavailable' ? (
              <div className="items-muted">{limited ? 'Workspace folders are managed by the owner.' : 'Not reported by this Prometheus.'}</div>
            ) : wsPath ? (
              <div className="items-card" title={wsPath}>
                <div className="items-card-mono">{wsPath.split('/').filter(Boolean).pop() ?? wsPath}</div>
                <div className="items-card-meta">{wsPath}</div>
              </div>
            ) : (
              <div className="items-muted">No folder bound to this conversation yet.</div>
            )}
          </section>

          {/* 2. Turn Checkpoints */}
          <section className="items-section" aria-label="Checkpoints">
            <div className="items-section-head">
              <span className="items-section-title">
                Checkpoints
                {Array.isArray(checkpoints) && checkpoints.length > 0 ? <span className="items-count">{checkpoints.length}</span> : null}
              </span>
              {onOpenView && !limited && viewVisible('checkpoints', uiMode) ? (
                <button className="items-section-link" onClick={() => onOpenView('checkpoints')}>
                  Manage
                </button>
              ) : null}
            </div>
            {checkpoints === 'loading' ? (
              <div className="items-muted">Reading…</div>
            ) : checkpoints === 'unavailable' ? (
              <div className="items-muted">{limited ? 'Checkpoints are available to the owner.' : 'No checkpoint list from this Prometheus.'}</div>
            ) : checkpoints.length === 0 ? (
              <div className="items-muted">No file checkpoints recorded for this chat yet.</div>
            ) : (
              <ul className="items-list">
                {checkpoints.slice(0, MAX_CHECKPOINTS).map((cp) => (
                  <li key={cp.id} className="items-row">
                    <div className="items-row-main">
                      <span className="items-card-mono">{fmtCheckpointLabel(cp)}</span>
                      <span className="items-card-meta">
                        {fmtCheckpointTime(cp)}
                        {fmtCheckpointStats(cp) ? ` · ${fmtCheckpointStats(cp)}` : ''}
                      </span>
                    </div>
                    {onOpenView && !limited && viewVisible('checkpoints', uiMode) ? (
                      <button className="items-row-btn" onClick={() => onOpenView('checkpoints')}>
                        Inspect
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 3. Recent Artifacts */}
          <section className="items-section" aria-label="Artifacts">
            <div className="items-section-head">
              <span className="items-section-title">
                Artifacts
                {Array.isArray(artifacts) && artifacts.length > 0 ? <span className="items-count">{artifacts.length}</span> : null}
              </span>
              {onOpenView && !limited && viewVisible('artifacts', uiMode) ? (
                <button className="items-section-link" onClick={() => onOpenView('artifacts')}>
                  All
                </button>
              ) : null}
            </div>
            {note ? <div className="items-note" role="status">{note}</div> : null}
            {artifacts === 'loading' ? (
              <div className="items-muted">Reading…</div>
            ) : artifacts === 'unavailable' ? (
              <div className="items-muted">Artifacts are available to the owner.</div>
            ) : artifacts.length === 0 ? (
              <div className="items-muted">No agent artifacts yet. Files Prometheus outputs appear here.</div>
            ) : (
              <ul className="items-list">
                {artifacts.slice(0, MAX_ARTIFACTS).map((a) => (
                  <li key={a.id} className="items-row">
                    <button
                      className="items-artifact-btn"
                      onClick={() => openArtifact(a)}
                      disabled={openingId === a.id}
                      title={`${a.path} (${fmtSize(a.size)})`}
                    >
                      <FileTypeIcon name={a.name} size={14} />
                      <span className="items-row-main">
                        <span className="items-card-title">{a.name}</span>
                        <span className="items-card-meta">
                          {fmtSize(a.size)} · {fmtArtifactTime(a.mtime)}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
