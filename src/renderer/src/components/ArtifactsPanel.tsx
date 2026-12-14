import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ArtifactEntry } from '@shared/ipc'
import {
  filterArtifacts,
  fmtArtifactTime,
  fmtSize,
  previewKindFor,
  previewNotice,
  renderKindFor,
  renderTargetFor,
  shortType,
  sortArtifacts
} from '@shared/artifacts'
import { ARTIFACT_STARTER_APPS } from '@shared/artifact-runtime'
import { usePreview } from '../preview-store'
import { ArtifactCardThumb } from './ArtifactCardThumb'
import { Icon } from './Icon'

// Artifacts (Codex Gallery + List View) — the agent's outbox as a first-class surface.
// Card gallery by default so interactive mini-apps stand out; 1-click List toggle for scanning
// large artifact collections cleanly.

type ArtifactCategory = 'all' | 'apps' | 'docs' | 'media'
type ViewMode = 'cards' | 'list'

const VIEW_MODE_KEY = 'beacon:artifacts:viewMode'

function loadInitialViewMode(): ViewMode {
  try {
    return window.localStorage.getItem(VIEW_MODE_KEY) === 'list' ? 'list' : 'cards'
  } catch {
    return 'cards'
  }
}

function artifactCategory(a: ArtifactEntry): Exclude<ArtifactCategory, 'all'> {
  const rk = renderKindFor(a.mime, a.name)
  if (rk === 'html') return 'apps'
  const pk = previewKindFor(a.mime, a.name)
  if (pk === 'image' || rk === 'svg' || /^audio\/|^video\//i.test(a.mime || '')) return 'media'
  return 'docs'
}

export function ArtifactsPanel({ onBuildArtifact }: { onBuildArtifact?: (prompt: string) => void } = {}) {
  const [items, setItems] = useState<ArtifactEntry[] | null>(null)
  const [filter, setFilter] = useState('')
  const [category, setCategory] = useState<ArtifactCategory>('all')
  const [viewMode, setViewMode] = useState<ViewMode>(loadInitialViewMode)
  const [busy, setBusy] = useState<string | null>(null)
  const [rowNote, setRowNote] = useState<Record<string, string>>({})
  const preview = usePreview()

  const changeViewMode = (mode: ViewMode): void => {
    setViewMode(mode)
    try {
      window.localStorage.setItem(VIEW_MODE_KEY, mode)
    } catch {
      // ignore storage refusal
    }
  }

  const load = useCallback(() => {
    const b = window.beacon
    if (!b) return
    void b.artifacts
      .list()
      .then((rows) => setItems(Array.isArray(rows) ? rows : []))
      .catch(() => setItems([]))
  }, [])

  useEffect(() => load(), [load])

  const counts = useMemo(() => {
    const list = items ?? []
    let apps = 0
    let docs = 0
    let media = 0
    for (const a of list) {
      const c = artifactCategory(a)
      if (c === 'apps') apps++
      else if (c === 'media') media++
      else docs++
    }
    return { all: list.length, apps, docs, media }
  }, [items])

  const rows = useMemo(() => {
    const sorted = sortArtifacts(filterArtifacts(items ?? [], filter))
    if (category === 'all') return sorted
    return sorted.filter((a) => artifactCategory(a) === category)
  }, [items, filter, category])

  const open = (a: ArtifactEntry): void => {
    if (renderKindFor(a.mime, a.name) === 'pdf') {
      preview.open(renderTargetFor(a, 'pdf'))
      return
    }
    setBusy(a.id)
    setRowNote((n) => ({ ...n, [a.id]: '' }))
    void window.beacon?.artifacts
      .read(a.id, a.name, a.mime, a.size)
      .then((p) => {
        setBusy(null)
        if (!p) return
        const notice = previewNotice(p, a.name)
        const rk = renderKindFor(a.mime, a.name)
        if (rk && p.kind === 'text') preview.open(renderTargetFor(a, rk, { text: p.text, truncated: p.truncated }))
        else if (p.kind === 'text') preview.open({ kind: 'text', title: notice, body: p.text })
        else if (p.kind === 'image') preview.open({ kind: 'image', dataUrl: p.dataUrl, title: a.name })
        else {
          preview.open({ kind: 'text', title: a.name, body: notice })
          setRowNote((n) => ({ ...n, [a.id]: notice }))
        }
      })
      .catch((err) => {
        setBusy(null)
        setRowNote((n) => ({ ...n, [a.id]: `Could not read it: ${err?.message ?? err}` }))
      })
  }

  const download = (a: ArtifactEntry): void => {
    setRowNote((n) => ({ ...n, [a.id]: 'saving…' }))
    void window.beacon?.artifacts
      .download(a.id, a.name)
      .then((r) => setRowNote((n) => ({ ...n, [a.id]: r && r.ok ? 'saved to Downloads ✓' : 'download failed — retry' })))
      .catch(() => setRowNote((n) => ({ ...n, [a.id]: 'download failed — retry' })))
  }

  return (
    <div className="cd-shell">
      <div className="cd-scroll">
        <div className="cd-max">
          {/* Codex Hero */}
          <div className="cd-hero">
            <div className="cd-hero-copy">
              <h2 className="cd-hero-title">Agent Artifacts &amp; Mini-Apps</h2>
              <p className="cd-hero-sub">
                Open interactive offline HTML apps right inside Beacon, preview generated reports, or save files to Downloads.
              </p>
            </div>
            <div className="cd-hero-actions">
              {onBuildArtifact ? (
                <div className="cd-chips">
                  {ARTIFACT_STARTER_APPS.map((app, i) => (
                    <button
                      key={app.id}
                      type="button"
                      className={i === 0 ? 'cd-btn cd-btn-primary cd-btn-sm' : 'cd-btn cd-btn-sm'}
                      onClick={() => onBuildArtifact(app.prompt)}
                      title={app.prompt}
                    >
                      + {app.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          {/* Filter + Cards/List Toggle Toolbar */}
          <div className="ws-toolbar">
            <div className="cd-chips" role="tablist" aria-label="Filter by artifact type">
              {(
                [
                  { id: 'all', label: `All (${counts.all})` },
                  { id: 'apps', label: `Interactive Apps (${counts.apps})` },
                  { id: 'docs', label: `Reports & Docs (${counts.docs})` },
                  { id: 'media', label: `Media (${counts.media})` }
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={category === tab.id}
                  className={`cd-chip${category === tab.id ? ' is-sel' : ''}`}
                  onClick={() => setCategory(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="cd-input"
                style={{ width: 200, padding: '5px 10px', fontSize: 12 }}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter artifacts…"
                aria-label="Filter artifacts"
                spellCheck={false}
              />
              <div className="cd-seg" role="group" aria-label="View layout">
                <button
                  type="button"
                  className={`cd-seg-btn${viewMode === 'cards' ? ' is-active' : ''}`}
                  aria-pressed={viewMode === 'cards'}
                  onClick={() => changeViewMode('cards')}
                  title="Card gallery view"
                >
                  Cards
                </button>
                <button
                  type="button"
                  className={`cd-seg-btn${viewMode === 'list' ? ' is-active' : ''}`}
                  aria-pressed={viewMode === 'list'}
                  onClick={() => changeViewMode('list')}
                  title="Compact line-item list view"
                >
                  List
                </button>
              </div>
              <button type="button" className="cd-btn cd-btn-sm" onClick={load} title="Refresh artifacts" aria-label="Refresh artifacts">
                <Icon name="refresh" size={13} />
              </button>
            </div>
          </div>

          {/* Content: Empty / Cards / Compact List */}
          {items === null ? (
            <div className="cd-card"><span className="cd-hint">Loading artifacts…</span></div>
          ) : rows.length === 0 ? (
            <div className="cd-card cd-card-subtle" style={{ alignItems: 'center', textAlign: 'center', padding: '32px 20px' }}>
              <strong style={{ fontSize: 14, color: 'var(--ink)' }}>
                {items.length === 0 ? 'No artifacts yet' : 'No matching artifacts'}
              </strong>
              <p className="cd-hero-sub" style={{ maxWidth: 440 }}>
                {items.length === 0
                  ? 'Interactive offline mini-apps, reports, CSVs, and files Prometheus creates land here automatically.'
                  : filter.trim()
                    ? `Nothing matches “${filter.trim()}” in this category.`
                    : 'No artifacts in this category yet.'}
              </p>
            </div>
          ) : viewMode === 'cards' ? (
            <div className="ws-grid">
              {rows.map((a) => {
                const kind = previewKindFor(a.mime, a.name)
                const rk = renderKindFor(a.mime, a.name)
                const isApp = rk === 'html'
                const when = fmtArtifactTime(a.mtime)
                return (
                  <div key={a.id} className={`ws-card ws-card-gallery${isApp ? ' ws-card-featured' : ''}`}>
                    <ArtifactCardThumb artifact={a} disabled={busy === a.id} onOpen={() => open(a)} />
                    <div className="ws-card-body">
                      <div className="cd-card-head">
                        <span className={isApp ? 'cd-pill cd-pill-arc' : 'cd-pill'}>
                          {isApp ? '✦ Interactive App' : shortType(a.mime, a.name)}
                        </span>
                        <span className="cd-hint cd-mono" style={{ fontSize: 10.5 }}>
                          {fmtSize(a.size)}{when ? ` · ${when}` : ''}
                        </span>
                      </div>
                      <div className="ws-card-title" title={a.name}>{a.name}</div>
                      {rowNote[a.id] ? (
                        <div className="cd-hint" role="status">{rowNote[a.id]}</div>
                      ) : null}
                      <div className="cd-pills" style={{ marginTop: 'auto', paddingTop: 2 }}>
                        <button
                          type="button"
                          className={`cd-btn cd-btn-sm${isApp ? ' cd-btn-primary' : ''}`}
                          disabled={busy === a.id}
                          onClick={() => open(a)}
                          title={kind === 'binary' ? `${a.name} — no inline preview for this type` : `Preview ${a.name}`}
                        >
                          {busy === a.id ? 'Opening…' : isApp ? 'Open App' : 'Preview'}
                        </button>
                        <button
                          type="button"
                          className="cd-btn cd-btn-sm"
                          onClick={() => download(a)}
                          title={`Download ${a.name}`}
                          aria-label={`Download ${a.name}`}
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="ws-list">
              {rows.map((a) => {
                const kind = previewKindFor(a.mime, a.name)
                const rk = renderKindFor(a.mime, a.name)
                const isApp = rk === 'html'
                const when = fmtArtifactTime(a.mtime)
                return (
                  <div key={a.id} style={{ borderBottom: '1px solid var(--line)' }}>
                    <div className="ws-list-row">
                      <span style={{ display: 'inline-flex', color: 'var(--c-text-faint)', flexShrink: 0 }} aria-hidden>
                        <Icon name="document" size={14} />
                      </span>
                      <button
                        type="button"
                        onClick={() => open(a)}
                        disabled={busy === a.id}
                        title={kind === 'binary' ? `${a.name} — no inline preview for this type` : `Preview ${a.name}`}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          textAlign: 'left',
                          background: 'transparent',
                          border: 'none',
                          color: busy === a.id ? 'var(--c-text-faint)' : 'var(--c-text)',
                          cursor: busy === a.id ? 'not-allowed' : 'pointer',
                          font: 'inherit',
                          fontSize: 13,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {a.name}
                      </button>
                      {isApp ? <span className="cd-pill cd-pill-arc" style={{ fontSize: 9.5, padding: '1px 7px' }}>App</span> : null}
                      <span className="cd-hint cd-mono" style={{ maxWidth: 96, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right' }} title={a.mime || 'unknown type'}>
                        {shortType(a.mime, a.name)}
                      </span>
                      <span className="cd-hint cd-mono" style={{ fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                        {fmtSize(a.size)}
                      </span>
                      {when ? <span className="cd-hint cd-mono" style={{ flexShrink: 0, minWidth: 54, textAlign: 'right' }}>{when}</span> : null}
                      <button
                        type="button"
                        className="cd-btn cd-btn-sm"
                        style={{ padding: '2px 9px', fontSize: 11 }}
                        onClick={() => download(a)}
                        title={`Download ${a.name}`}
                        aria-label={`Download ${a.name}`}
                      >
                        Save
                      </button>
                    </div>
                    {rowNote[a.id] ? (
                      <div style={{ padding: '0 14px 8px 38px', fontSize: 11, color: 'var(--c-text-dim)' }} role="status">
                        {rowNote[a.id]}
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
