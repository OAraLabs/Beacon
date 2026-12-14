import { Component, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { usePreview } from '../preview-store'
import { isMarkdownPreview, previewTitle, previewImageSrc, stripPreviewTruncation, type PreviewTarget } from '@shared/preview'
import { artifactRenderUrl } from '@shared/artifacts'
import {
  ARTIFACT_CDN_SETTING_KEY,
  detectBeaconThemeMode,
  formatArtifactFeedbackPrompt,
  parseArtifactBridgeMessage
} from '@shared/artifact-runtime'
import { fmtBytes, isAuthError, type FileReadDTO } from '@shared/daemon-api'
import { NotAuthorized } from './NotAuthorized'
import { RunInspector } from './RunInspector'
import { WikiPageBody } from './WikiPageBody'
import { FileTypeIcon, ServiceBadge } from './ServiceBadge'

// Hermes preview pane (Phase 7). Renders the one open PreviewTarget (file / image / text / render /
// summary). On the chat view it is EMBEDDED as the dock's inspector pane (R3: one dock slot on the
// right of the thread, so this is no longer a second dock of its own there); on every other view
// it is still the standalone right-hand pane beside the surface.

const MONO = 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)'
const pane: CSSProperties = {
  width: 'min(46%, 560px)',
  minWidth: 320,
  flexShrink: 0,
  borderLeft: '1px solid var(--c-line)',
  background: 'var(--c-base)',
  display: 'flex',
  flexDirection: 'column',
  height: '100vh'
}
const header: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '8px 12px',
  borderBottom: '1px solid var(--c-line)',
  background: 'var(--c-raise)',
  flexShrink: 0
}
const bodyStyle: CSSProperties = { flex: 1, overflow: 'auto', padding: 12 }
const preStyle: CSSProperties = { margin: 0, fontFamily: MONO, fontSize: 12, color: 'var(--c-text)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }
const toolbar: CSSProperties = { display: 'flex', gap: 6, marginBottom: 10 }
const copyBtn = (disabled = false): CSSProperties => ({
  font: 'inherit',
  fontSize: 11,
  padding: '3px 9px',
  borderRadius: 6,
  border: '1px solid var(--c-line)',
  background: 'var(--c-raise)',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
  cursor: disabled ? 'not-allowed' : 'pointer'
})

function copyText(s: string): void {
  void navigator.clipboard?.writeText(s).catch(() => undefined)
}

function nextTwoFrames(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
}

async function captureElementToPng(el: HTMLElement | null, name: string): Promise<{ ok: boolean; error?: string }> {
  const b = window.beacon
  if (!b) return { ok: false, error: 'not connected' }
  if (!el) return { ok: false, error: 'nothing visible to capture' }
  await nextTwoFrames()
  const r = el.getBoundingClientRect()
  return b.artifacts.exportPng({
    name,
    rect: { x: r.left, y: r.top, width: r.width, height: r.height }
  })
}

interface ExportMenuItem {
  id: string
  label: string
  hint?: string
  disabled?: boolean
  onSelect: () => void
}

function ExportMenu({ busy, items }: { busy: string | null; items: ExportMenuItem[] }) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={wrapRef} className="pv-export-wrap">
      <button
        type="button"
        style={activeCopyBtn(open, Boolean(busy))}
        disabled={Boolean(busy)}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title="Export this artifact as PNG, PDF, or standalone source"
      >
        {busy ? busy : 'Export ▾'}
      </button>
      {open ? (
        <div className="pv-export-menu" role="menu">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className="pv-export-item"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false)
                item.onSelect()
              }}
            >
              <span className="pv-export-item-label">{item.label}</span>
              {item.hint ? <span className="pv-export-item-hint">{item.hint}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function MarkdownModeToggle({ view, onChange }: { view: 'rendered' | 'source'; onChange: (v: 'rendered' | 'source') => void }) {
  return (
    <div className="preview-md-seg" role="group" aria-label="Markdown view mode">
      <button
        type="button"
        className={`preview-md-seg-btn${view === 'rendered' ? ' is-active' : ''}`}
        aria-pressed={view === 'rendered'}
        onClick={() => onChange('rendered')}
      >
        Rendered
      </button>
      <button
        type="button"
        className={`preview-md-seg-btn${view === 'source' ? ' is-active' : ''}`}
        aria-pressed={view === 'source'}
        onClick={() => onChange('source')}
      >
        Source
      </button>
    </div>
  )
}

class MarkdownErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }
  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

function MarkdownPreviewBody({ content, view, truncatedNote }: { content: string; view: 'rendered' | 'source'; truncatedNote?: string }) {
  const sourceFallback = (
    <pre style={preStyle} data-testid="preview-md-source">
      {content}
      {truncatedNote ? `\n\n${truncatedNote}` : ''}
    </pre>
  )
  if (view === 'source') return sourceFallback
  return (
    <MarkdownErrorBoundary key={content.length} fallback={sourceFallback}>
      <div className="preview-md-doc" data-testid="preview-md-rendered">
        <WikiPageBody content={content} />
        {truncatedNote ? <div className="preview-md-note">{truncatedNote}</div> : null}
      </div>
    </MarkdownErrorBoundary>
  )
}

function FilePreview({ path }: { path: string }) {
  const [data, setData] = useState<FileReadDTO | null>(null)
  const [err, setErr] = useState(false)
  const [authErr, setAuthErr] = useState(false)
  const isMd = isMarkdownPreview({ kind: 'file', path })
  const [view, setView] = useState<'rendered' | 'source'>('rendered')
  useEffect(() => setView('rendered'), [path])
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let alive = true
    setData(null)
    setErr(false)
    setAuthErr(false)
    void b.daemon
      .get(`/api/files/read?path=${encodeURIComponent(path)}`)
      .then((r) => {
        if (alive) setData(r as FileReadDTO)
      })
      .catch((e) => {
        if (!alive) return
        // A 401 is an auth failure, not a "bad file" — show the same Open-Settings state every
        // other panel shows, not a generic "Failed to read file." (the documented PreviewPane gap).
        if (isAuthError(e)) setAuthErr(true)
        else setErr(true)
      })
    return () => {
      alive = false
    }
  }, [path])
  // The auth state replaces the whole preview body — no toolbar over a 401.
  if (authErr) return <NotAuthorized what="this file" />
  const canCopyContent = !!data && !data.binary && data.content != null
  return (
    <div>
      <div className="preview-md-bar">
        {isMd ? <MarkdownModeToggle view={view} onChange={setView} /> : null}
        <div className="preview-md-actions">
          <button type="button" style={copyBtn()} title={`Copy path: ${path}`} onClick={() => copyText(path)}>
            ⧉ Copy path
          </button>
          <button
            type="button"
            style={copyBtn(!canCopyContent)}
            disabled={!canCopyContent}
            title="Copy file content"
            onClick={() => data?.content != null && copyText(data.content)}
          >
            ⧉ Copy
          </button>
        </div>
      </div>
      {err ? (
        <div style={{ color: 'var(--c-err)', fontSize: 13 }}>Failed to read file.</div>
      ) : !data ? (
        <div style={{ color: 'var(--c-text-dim)', fontSize: 13 }}>Loading…</div>
      ) : data.binary ? (
        <div style={{ color: 'var(--c-text-dim)', fontSize: 13 }}>Binary file — no preview ({fmtBytes(data.size)}).</div>
      ) : isMd ? (
        <MarkdownPreviewBody
          content={data.content ?? ''}
          view={view}
          truncatedNote={data.truncated ? '… (truncated at 256 KB)' : undefined}
        />
      ) : (
        <pre style={preStyle}>
          {data.content}
          {data.truncated ? '\n\n… (truncated at 256 KB)' : ''}
        </pre>
      )}
    </div>
  )
}

interface ArtifactVersionEntry {
  version_id: string
  number: number
  size: number
  mtime: number
  current: boolean
}

const activeCopyBtn = (active: boolean, disabled = false): CSSProperties => ({
  font: 'inherit',
  fontSize: 11,
  padding: '3px 9px',
  borderRadius: 6,
  border: `1px solid ${active && !disabled ? 'var(--c-arc)' : 'var(--c-line)'}`,
  background: 'var(--c-raise)',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  whiteSpace: 'nowrap'
})

const primaryActionBtn = (disabled = false): CSSProperties => ({
  font: 'inherit',
  fontSize: 11,
  fontWeight: 600,
  padding: '3px 10px',
  borderRadius: 6,
  border: `1px solid ${disabled ? 'var(--c-line)' : 'var(--sang)'}`,
  background: disabled ? 'var(--c-inset)' : 'var(--sang)',
  color: disabled ? 'var(--c-text-faint)' : 'var(--on-sang)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  whiteSpace: 'nowrap'
})

// Rendered artifact — a beacon-artifact:// document in a sandboxed iframe (html)
// or an <img> (svg, script-inert by spec), with a Rendered ⇄ Source toggle, persistent
// per-artifact state bridge (window.oara.state), version history/restore, and 1-click
// anchored comments back into chat.
function RenderPreview({
  target,
  onSendToChat
}: {
  target: Extract<PreviewTarget, { kind: 'render' }>
  onSendToChat?: (text: string) => void
}) {
  const [view, setView] = useState<'rendered' | 'source'>('rendered')
  const [liveArtifactId, setLiveArtifactId] = useState<string>(target.artifactId || '')
  const [versions, setVersions] = useState<ArtifactVersionEntry[]>([])
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [stateCount, setStateCount] = useState(0)
  const [stateStatus, setStateStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [allowCdn, setAllowCdn] = useState(false)
  const [commentOpen, setCommentOpen] = useState(false)
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState<{ tag: string; snippet: string } | null>(null)
  const [commentText, setCommentText] = useState('')
  const [feedbackNote, setFeedbackNote] = useState<string | null>(null)
  const [exportBusy, setExportBusy] = useState<string | null>(null)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const svgImgRef = useRef<HTMLImageElement | null>(null)
  const pickingRef = useRef(false)
  const inflightBridgeRef = useRef(0)

  const artifactRef = liveArtifactId || target.artifactId || ''

  useEffect(() => {
    setView('rendered')
    setLiveArtifactId(target.artifactId || '')
    setSelectedVersionId(null)
    setPicked(null)
    setPicking(false)
    setFeedbackNote(null)
  }, [target.url, target.artifactId])

  const pushThemeToIframe = useCallback(() => {
    const win = iframeRef.current?.contentWindow
    if (!win) return
    const plate = document.documentElement.getAttribute('data-theme') || 'dark'
    const mode = detectBeaconThemeMode(plate)
    try {
      win.postMessage({ oara: 'theme', mode, plate }, '*')
    } catch {
      // ignore
    }
  }, [])

  // Keep rendered HTML artifacts visually synced whenever Beacon's skin plate changes.
  useEffect(() => {
    if (target.renderKind !== 'html') return
    const obs = new MutationObserver(() => pushThemeToIframe())
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => obs.disconnect()
  }, [target.renderKind, pushThemeToIframe])

  // Auto-detect when Prometheus rewrites this HTML artifact (v1 -> v2) while it is open beside
  // chat, seamlessly advancing the live preview while preserving window.oara.state.
  useEffect(() => {
    if (target.renderKind !== 'html' || !artifactRef || selectedVersionId !== null) return
    const b = window.beacon
    if (!b) return
    let alive = true
    const id = setInterval(() => {
      void b.artifacts
        .list()
        .then((rows) => {
          if (!alive || !Array.isArray(rows)) return
          const match = rows.find((r) =>
            target.stateKey ? r.state_key === target.stateKey : r.name === target.title
          )
          if (match && match.id && match.id !== artifactRef) {
            setLiveArtifactId(match.id)
            setReloadNonce((n) => n + 1)
            setFeedbackNote('Updated to latest version.')
          }
        })
        .catch(() => undefined)
    }, 4000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [target.renderKind, target.stateKey, target.title, artifactRef, selectedVersionId])

  const loadMeta = useCallback(() => {
    const b = window.beacon
    if (!b || !artifactRef || target.renderKind !== 'html') return
    void b.settings
      .get(ARTIFACT_CDN_SETTING_KEY)
      .then((val) => setAllowCdn(val === '1'))
      .catch(() => undefined)
    void b.daemon
      .get(`/api/artifacts/${encodeURIComponent(artifactRef)}/versions`)
      .then((res) => {
        const list = (res as { versions?: ArtifactVersionEntry[] } | null)?.versions
        setVersions(Array.isArray(list) ? list : [])
      })
      .catch(() => setVersions([]))
    void b.daemon
      .get(`/api/artifacts/${encodeURIComponent(artifactRef)}/state`)
      .then((res) => {
        const data = (res as { data?: Record<string, unknown> } | null)?.data
        setStateCount(data && typeof data === 'object' ? Object.keys(data).length : 0)
      })
      .catch(() => setStateCount(0))
  }, [artifactRef, target.renderKind])

  useEffect(() => {
    loadMeta()
  }, [loadMeta])

  // Scoped postMessage bridge: only messages originating from THIS iframe's contentWindow are
  // accepted, every daemon call is pinned to THIS artifact's id (never caller-supplied),
  // historical version previews are read-only, and picked events require active user pick mode.
  useEffect(() => {
    if (target.renderKind !== 'html' || !artifactRef) return
    const isHistoricalPreview = selectedVersionId !== null
    const MAX_INFLIGHT_BRIDGE = 12
    const onMessage = (e: MessageEvent): void => {
      const win = iframeRef.current?.contentWindow
      if (!win || e.source !== win) return
      const msg = parseArtifactBridgeMessage(e.data)
      if (!msg) return
      if (msg.oara === 'pick-cancel') {
        pickingRef.current = false
        setPicking(false)
        return
      }
      if (msg.oara === 'picked') {
        if (!pickingRef.current) return
        pickingRef.current = false
        setPicking(false)
        setPicked({ tag: msg.tag, snippet: msg.snippet })
        setCommentOpen(true)
        return
      }
      const reply = (payload: { result?: unknown; error?: string }): void => {
        try {
          win.postMessage({ oara: 'reply', id: msg.id, ...payload }, '*')
        } catch {
          // iframe navigated or closed
        }
      }
      if (msg.op === 'info') {
        reply({ result: { id: artifactRef, name: target.title, stateKey: target.stateKey ?? artifactRef } })
        return
      }
      if (isHistoricalPreview && (msg.op === 'set' || msg.op === 'delete' || msg.op === 'clear')) {
        reply({ error: 'read-only preview of historical version' })
        return
      }
      const b = window.beacon
      if (!b) {
        reply({ error: 'not connected' })
        return
      }
      if (inflightBridgeRef.current >= MAX_INFLIGHT_BRIDGE) {
        reply({ error: 'too many concurrent state requests' })
        return
      }
      const runBridged = <T,>(work: Promise<T>, onOk: (res: T) => void, onErr?: () => void): void => {
        inflightBridgeRef.current += 1
        void work
          .then((res) => {
            onOk(res)
          })
          .catch((err) => {
            onErr?.()
            reply({ error: err instanceof Error ? err.message : String(err) })
          })
          .finally(() => {
            inflightBridgeRef.current = Math.max(0, inflightBridgeRef.current - 1)
          })
      }
      const base = `/api/artifacts/${encodeURIComponent(artifactRef)}/state`
      if (msg.op === 'getAll') {
        runBridged(b.daemon.get(base), (res) => {
          const data = (res as { data?: Record<string, unknown> } | null)?.data ?? {}
          setStateCount(Object.keys(data).length)
          reply({ result: data })
        })
        return
      }
      if (msg.op === 'get' && msg.key) {
        const key = msg.key
        runBridged(b.daemon.get(base), (res) => {
          const data = (res as { data?: Record<string, unknown> } | null)?.data ?? {}
          reply({ result: Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null })
        })
        return
      }
      if (msg.op === 'set' && msg.key) {
        setStateStatus('saving')
        runBridged(
          b.daemon.write(`${base}/${encodeURIComponent(msg.key)}`, { value: msg.value }, 'PUT'),
          (res) => {
            setStateStatus('saved')
            setStateCount((c) => Math.max(c, 1))
            reply({ result: res })
          },
          () => setStateStatus('error')
        )
        return
      }
      if (msg.op === 'delete' && msg.key) {
        setStateStatus('saving')
        runBridged(
          b.daemon.write(`${base}/${encodeURIComponent(msg.key)}`, undefined, 'DELETE'),
          (res) => {
            setStateStatus('saved')
            if ((res as { deleted?: boolean } | null)?.deleted) {
              setStateCount((c) => Math.max(0, c - 1))
            }
            reply({ result: res })
          },
          () => setStateStatus('error')
        )
        return
      }
      if (msg.op === 'clear') {
        setStateStatus('saving')
        runBridged(
          b.daemon.write(base, undefined, 'DELETE'),
          (res) => {
            setStateStatus('saved')
            setStateCount(0)
            reply({ result: res })
          },
          () => setStateStatus('error')
        )
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [artifactRef, selectedVersionId, target.renderKind, target.title, target.stateKey])

  const togglePick = (): void => {
    const next = !picking
    pickingRef.current = next
    setPicking(next)
    if (next) setCommentOpen(true)
    try {
      iframeRef.current?.contentWindow?.postMessage({ oara: 'pick', active: next }, '*')
    } catch {
      pickingRef.current = false
      setPicking(false)
    }
  }

  const handleResetState = async (): Promise<void> => {
    const b = window.beacon
    if (!b || !artifactRef) return
    setStateStatus('saving')
    try {
      await b.daemon.write(`/api/artifacts/${encodeURIComponent(artifactRef)}/state`, undefined, 'DELETE')
      setStateCount(0)
      setStateStatus('saved')
      setReloadNonce((n) => n + 1)
    } catch {
      setStateStatus('error')
    }
  }

  const handleRestoreVersion = async (): Promise<void> => {
    const b = window.beacon
    if (!b || !artifactRef || !selectedVersionId) return
    setRestoring(true)
    setFeedbackNote(null)
    try {
      const res = (await b.daemon.write(
        `/api/artifacts/${encodeURIComponent(artifactRef)}/versions/${encodeURIComponent(selectedVersionId)}/restore`,
        undefined,
        'POST'
      )) as { new_id?: string } | null
      if (res && typeof res.new_id === 'string' && /^[0-9a-f]{16}$/.test(res.new_id)) {
        setLiveArtifactId(res.new_id)
      }
      setSelectedVersionId(null)
      setReloadNonce((n) => n + 1)
      loadMeta()
      setFeedbackNote('Version restored.')
    } catch (err) {
      setFeedbackNote(`Restore failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setRestoring(false)
    }
  }

  const handleSendComment = (): void => {
    if (!onSendToChat || !commentText.trim()) return
    const prompt = formatArtifactFeedbackPrompt(target.title, commentText, picked)
    onSendToChat(prompt)
    setCommentText('')
    setPicked(null)
    setPicking(false)
    setCommentOpen(false)
    setFeedbackNote('Sent to chat composer.')
  }

  const handleExportPng = async (): Promise<void> => {
    setExportBusy('Saving PNG…')
    setFeedbackNote(null)
    try {
      const el = target.renderKind === 'svg' ? svgImgRef.current : iframeRef.current
      const res = await captureElementToPng(el, target.title)
      setFeedbackNote(res.ok ? 'Saved PNG to Downloads.' : `PNG export failed: ${res.error || 'unknown error'}`)
    } catch (err) {
      setFeedbackNote(`PNG export failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setExportBusy(null)
    }
  }

  const handleExportPdf = async (): Promise<void> => {
    const b = window.beacon
    if (!b || !artifactRef || (target.renderKind !== 'html' && target.renderKind !== 'svg')) return
    setExportBusy('Saving PDF…')
    setFeedbackNote(null)
    try {
      const res = await b.artifacts.exportPdf({
        kind: 'artifact',
        id: artifactRef,
        renderKind: target.renderKind,
        name: target.title,
        versionId: selectedVersionId ?? undefined
      })
      setFeedbackNote(res.ok ? 'Saved PDF to Downloads.' : `PDF export failed: ${res.error || 'unknown error'}`)
    } catch (err) {
      setFeedbackNote(`PDF export failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setExportBusy(null)
    }
  }

  const handleExportSource = async (): Promise<void> => {
    const b = window.beacon
    if (!b) return
    const label = target.renderKind === 'svg' ? 'SVG' : 'HTML'
    setExportBusy(`Saving ${label}…`)
    setFeedbackNote(null)
    try {
      const res = artifactRef
        ? await b.artifacts.download(artifactRef, target.title, selectedVersionId ?? undefined)
        : target.source != null
          ? await b.artifacts.exportText({ name: target.title, content: target.source, ext: target.renderKind === 'svg' ? 'svg' : 'html' })
          : { ok: false, error: 'no source available' }
      setFeedbackNote(res.ok ? `Saved ${label} to Downloads.` : `${label} download failed.`)
    } catch {
      setFeedbackNote(`${label} download failed.`)
    } finally {
      setExportBusy(null)
    }
  }

  const toggle = (v: 'rendered' | 'source', label: string) => (
    <button
      key={v}
      style={activeCopyBtn(view === v)}
      aria-pressed={view === v}
      onClick={() => setView(v)}
    >
      {label}
    </button>
  )
  // A pdf rides Chromium's own viewer: no source toggle (there is no useful text source), and no
  // sandbox attribute — a sandboxed frame disables the plugin viewer and shows nothing. The
  // content-type is pinned by the protocol (kind=pdf → application/pdf + nosniff), so what loads
  // here is data for PDFium, never a document that can script.
  if (target.renderKind === 'pdf') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
        {artifactRef ? (
          <div style={{ ...toolbar, alignItems: 'center' }}>
            <button
              type="button"
              style={copyBtn(Boolean(exportBusy))}
              disabled={Boolean(exportBusy)}
              onClick={() =>
                void window.beacon?.artifacts
                  .download(artifactRef, target.title)
                  .then((r) => setFeedbackNote(r && r.ok ? 'Saved PDF to Downloads.' : 'Download failed.'))
                  .catch(() => setFeedbackNote('Download failed.'))
              }
            >
              Download PDF
            </button>
            {feedbackNote ? (
              <span role="status" style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>{feedbackNote}</span>
            ) : null}
          </div>
        ) : null}
        <iframe
          src={target.url}
          title={target.title}
          style={{ flex: 1, width: '100%', minHeight: 420, border: '1px solid var(--c-line)', borderRadius: 8, background: 'var(--c-render-paper)' }}
        />
      </div>
    )
  }

  const activeIframeSrc =
    target.renderKind === 'html' && artifactRef
      ? artifactRenderUrl(artifactRef, 'html', selectedVersionId ?? undefined)
      : target.url

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div style={{ ...toolbar, flexWrap: 'wrap', alignItems: 'center' }}>
        {toggle('rendered', '▶ Rendered')}
        {toggle('source', '⌗ Source')}
        {target.renderKind === 'html' && versions.length > 1 ? (
          <>
            <select
              aria-label="Artifact version"
              value={selectedVersionId ?? ''}
              onChange={(e) => setSelectedVersionId(e.target.value || null)}
              style={{
                font: 'inherit',
                fontSize: 11,
                padding: '3px 7px',
                borderRadius: 6,
                border: '1px solid var(--c-line)',
                background: 'var(--c-inset)',
                color: 'var(--c-text)'
              }}
            >
              <option value="">Latest (v{versions.length})</option>
              {versions
                .filter((v) => !v.current)
                .map((v) => (
                  <option key={v.version_id} value={v.version_id}>
                    v{v.number}
                  </option>
                ))}
            </select>
            {selectedVersionId ? (
              <button
                type="button"
                style={primaryActionBtn(restoring)}
                disabled={restoring}
                onClick={() => void handleRestoreVersion()}
              >
                {restoring ? 'Restoring…' : 'Restore'}
              </button>
            ) : null}
          </>
        ) : null}
        {target.renderKind === 'html' && onSendToChat ? (
          <button
            type="button"
            style={activeCopyBtn(commentOpen)}
            aria-pressed={commentOpen}
            onClick={() => setCommentOpen((v) => !v)}
            title="Leave feedback on this artifact and send it to chat"
          >
            Comment
          </button>
        ) : null}
        {(target.renderKind === 'html' || target.renderKind === 'svg') ? (
          <ExportMenu
            busy={exportBusy}
            items={[
              {
                id: 'png',
                label: 'Save as PNG',
                hint: view === 'source' ? 'Rendered view only' : 'Snapshot',
                disabled: view === 'source',
                onSelect: () => void handleExportPng()
              },
              {
                id: 'pdf',
                label: 'Save as PDF',
                hint: 'Vector page',
                disabled: !artifactRef,
                onSelect: () => void handleExportPdf()
              },
              {
                id: 'source',
                label: target.renderKind === 'svg' ? 'Download SVG' : 'Download HTML',
                hint: 'Standalone file',
                disabled: !artifactRef && target.source == null,
                onSelect: () => void handleExportSource()
              }
            ]}
          />
        ) : null}
        {target.renderKind === 'html' && stateCount > 0 ? (
          <button
            type="button"
            style={copyBtn(stateStatus === 'saving')}
            disabled={stateStatus === 'saving'}
            onClick={() => void handleResetState()}
            title="Clear saved interactive state for this artifact"
          >
            Reset state ({stateCount})
          </button>
        ) : null}
        <span style={{ flex: 1 }} />
        {target.renderKind === 'html' && stateStatus === 'saved' ? (
          <span style={{ fontSize: 10.5, color: 'var(--c-ok)' }}>Saved</span>
        ) : null}
        {target.renderKind === 'html' && allowCdn ? (
          <span
            style={{
              fontSize: 10.5,
              padding: '1px 6px',
              borderRadius: 4,
              background: 'var(--c-amber-soft)',
              color: 'var(--c-amber-text)'
            }}
            title="External CDN libraries are enabled in Settings → Appearance"
          >
            CDNs on
          </span>
        ) : null}
      </div>

      {commentOpen && target.renderKind === 'html' && onSendToChat ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            padding: '8px 10px',
            marginBottom: 8,
            borderRadius: 8,
            border: '1px solid var(--c-line)',
            background: 'var(--c-raise)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              style={activeCopyBtn(picking)}
              aria-pressed={picking}
              onClick={togglePick}
              title="Click any element inside the artifact to quote it in your feedback"
            >
              {picking ? 'Click element in page… (Esc)' : 'Pick element'}
            </button>
            {picked ? (
              <span
                style={{
                  fontSize: 11,
                  color: 'var(--c-text-dim)',
                  background: 'var(--c-inset)',
                  border: '1px solid var(--c-line)',
                  borderRadius: 5,
                  padding: '2px 7px',
                  maxWidth: 260,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
              >
                &lt;{picked.tag}&gt; {picked.snippet || '(selected)'}
              </span>
            ) : null}
            {picked ? (
              <button type="button" style={copyBtn()} onClick={() => setPicked(null)}>
                Clear
              </button>
            ) : null}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && commentText.trim()) handleSendComment()
              }}
              placeholder="What should Prometheus change in this artifact?"
              aria-label="Artifact feedback"
              style={{
                flex: 1,
                minWidth: 0,
                padding: '5px 9px',
                fontSize: 12,
                borderRadius: 6,
                border: '1px solid var(--c-line)',
                background: 'var(--c-inset)',
                color: 'var(--c-text)',
                font: 'inherit'
              }}
            />
            <button
              type="button"
              style={primaryActionBtn(!commentText.trim())}
              disabled={!commentText.trim()}
              onClick={handleSendComment}
            >
              Send to chat
            </button>
          </div>
        </div>
      ) : null}

      {feedbackNote ? (
        <div role="status" style={{ fontSize: 11, color: 'var(--c-text-dim)', marginBottom: 6 }}>
          {feedbackNote}
        </div>
      ) : null}

      {view === 'source' ? (
        <pre style={{ ...preStyle, overflow: 'auto', flex: 1, minHeight: 0 }}>
          {target.source}
          {target.sourceTruncated ? '\n\n… (source view shows the first 512 KB — the rendered view is the whole file)' : ''}
        </pre>
      ) : target.renderKind === 'svg' ? (
        <img
          ref={svgImgRef}
          src={target.url}
          alt={target.title}
          style={{ maxWidth: '100%', borderRadius: 8, border: '1px solid var(--c-line)', background: 'var(--c-render-paper)', display: 'block' }}
        />
      ) : (
        <iframe
          key={`${activeIframeSrc}:${reloadNonce}`}
          ref={iframeRef}
          onLoad={pushThemeToIframe}
          // allow-scripts WITHOUT allow-same-origin or allow-modals: opaque origin, no modal
          // spoofing/DoS, and zero network by default (or curated CDNs only when opted in).
          sandbox="allow-scripts"
          src={activeIframeSrc}
          title={target.title}
          style={{
            flex: 1,
            minHeight: 0,
            width: '100%',
            border: '1px solid var(--c-line)',
            borderRadius: 8,
            background: 'var(--c-render-paper)'
          }}
        />
      )}
    </div>
  )
}

function TextMarkdownPreview({ title, body }: { title: string; body: string }) {
  const [view, setView] = useState<'rendered' | 'source'>('rendered')
  const [exportBusy, setExportBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const docWrapRef = useRef<HTMLDivElement | null>(null)

  const exportPng = async (): Promise<void> => {
    setExportBusy('Saving PNG…')
    setNote(null)
    try {
      const res = await captureElementToPng(docWrapRef.current, title)
      setNote(res.ok ? 'Saved PNG to Downloads.' : `PNG export failed: ${res.error || 'unknown error'}`)
    } catch {
      setNote('PNG export failed.')
    } finally {
      setExportBusy(null)
    }
  }

  const exportPdf = async (): Promise<void> => {
    const b = window.beacon
    if (!b) return
    setExportBusy('Saving PDF…')
    setNote(null)
    try {
      const res = await b.artifacts.exportPdf({ kind: 'markdown', name: title, markdown: body })
      setNote(res.ok ? 'Saved PDF to Downloads.' : `PDF export failed: ${res.error || 'unknown error'}`)
    } catch {
      setNote('PDF export failed.')
    } finally {
      setExportBusy(null)
    }
  }

  const exportMd = async (): Promise<void> => {
    const b = window.beacon
    if (!b) return
    setExportBusy('Saving MD…')
    setNote(null)
    try {
      const res = await b.artifacts.exportText({ name: title, content: body, ext: 'md' })
      setNote(res.ok ? 'Saved Markdown to Downloads.' : 'Download failed.')
    } catch {
      setNote('Download failed.')
    } finally {
      setExportBusy(null)
    }
  }

  return (
    <div>
      <div className="preview-md-bar">
        <MarkdownModeToggle view={view} onChange={setView} />
        <div className="preview-md-actions">
          <ExportMenu
            busy={exportBusy}
            items={[
              {
                id: 'png',
                label: 'Save as PNG',
                hint: view === 'source' ? 'Rendered view only' : 'Snapshot',
                disabled: view === 'source',
                onSelect: () => void exportPng()
              },
              {
                id: 'pdf',
                label: 'Save as PDF',
                hint: 'Print layout',
                onSelect: () => void exportPdf()
              },
              {
                id: 'md',
                label: 'Download Markdown',
                hint: '.md source',
                onSelect: () => void exportMd()
              }
            ]}
          />
          <button type="button" style={copyBtn()} title="Copy markdown source" onClick={() => copyText(body)}>
            ⧉ Copy
          </button>
        </div>
      </div>
      {note ? (
        <div role="status" style={{ fontSize: 11, color: 'var(--c-text-dim)', marginBottom: 8 }}>
          {note}
        </div>
      ) : null}
      <div ref={docWrapRef}>
        <MarkdownPreviewBody content={body} view={view} />
      </div>
    </div>
  )
}

function ImagePreview({ target }: { target: Extract<PreviewTarget, { kind: 'image' }> }) {
  const src = previewImageSrc(target)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const exportPng = async (): Promise<void> => {
    setBusy(true)
    setNote(null)
    try {
      const res = await captureElementToPng(imgRef.current, target.title ?? 'image')
      setNote(res.ok ? 'Saved PNG to Downloads.' : `PNG export failed: ${res.error || 'unknown error'}`)
    } catch {
      setNote('PNG export failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div style={{ ...toolbar, alignItems: 'center' }}>
        <button type="button" style={copyBtn(busy)} disabled={busy} onClick={() => void exportPng()}>
          {busy ? 'Saving PNG…' : 'Save as PNG'}
        </button>
        {note ? <span role="status" style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>{note}</span> : null}
      </div>
      <img
        ref={imgRef}
        src={src}
        alt={target.title ?? 'image'}
        style={{ maxWidth: '100%', borderRadius: 8, border: '1px solid var(--c-line)', display: 'block' }}
      />
    </div>
  )
}

function SummaryPreview({
  target,
  onOpenSession
}: {
  target: Extract<PreviewTarget, { kind: 'summary' }>
  onOpenSession?: (id: string) => void
}) {
  const [view, setView] = useState<'rendered' | 'source'>('rendered')
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="preview-md-bar">
        <MarkdownModeToggle view={view} onChange={setView} />
        <div style={{ fontSize: 11, color: 'var(--c-text-dim)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span>
            {/* The honest claim: a count, not a position. See PreviewTarget's summary kind. */}
            covers {target.anchorCount} compressed message{target.anchorCount === 1 ? '' : 's'}
          </span>
          <span style={{ color: 'var(--c-text-faint)' }}>depth {target.depth}</span>
          {onOpenSession ? (
            <button
              type="button"
              onClick={() => onOpenSession(target.sessionId)}
              style={{ fontSize: 11, padding: '2px 8px', borderRadius: 6, border: '1px solid var(--c-line)', background: 'var(--c-raise)', color: 'var(--c-text)', cursor: 'pointer' }}
            >
              Open session
            </button>
          ) : null}
        </div>
      </div>
      <MarkdownPreviewBody content={target.body} view={view} />
    </div>
  )
}

function PreviewBody({
  target,
  onOpenSession,
  onSendToChat
}: {
  target: PreviewTarget
  onOpenSession?: (id: string) => void
  onSendToChat?: (text: string) => void
}) {
  if (target.kind === 'file') return <FilePreview key={target.path} path={target.path} />
  if (target.kind === 'render') return <RenderPreview key={target.url} target={target} onSendToChat={onSendToChat} />
  if (target.kind === 'run') return <RunInspector target={target} />
  if (target.kind === 'image') {
    return <ImagePreview key={target.url || target.dataUrl || target.title} target={target} />
  }
  if (target.kind === 'summary') {
    return <SummaryPreview key={`${target.sessionId}\0${target.title}\0${target.body.length}`} target={target} onOpenSession={onOpenSession} />
  }
  if (isMarkdownPreview(target)) {
    return <TextMarkdownPreview key={`${target.title}\0${target.body.length}`} title={target.title} body={target.body} />
  }
  return <pre style={preStyle}>{target.body}</pre>
}

export function PreviewPane({
  onOpenSession,
  onSendToChat,
  embedded = false
}: {
  onOpenSession?: (id: string) => void
  onSendToChat?: (text: string) => void
  embedded?: boolean
} = {}) {
  const { target, close } = usePreview()
  if (!target) {
    if (!embedded) return null
    // The inspector with nothing selected says what selects something, rather than showing a void.
    return (
      <div style={{ ...bodyStyle, color: 'var(--ink4)', fontSize: 13, fontFamily: 'var(--font-body)' }} data-testid="inspector-empty">
        Nothing selected. Click a tool call in the thread to inspect its arguments and result here.
      </div>
    )
  }
  const title = previewTitle(target)
  const isSkillTarget = target.kind === 'text' && target.title.startsWith('skill: ')
  const showFileIcon = !isSkillTarget && (target.kind === 'file' || target.kind === 'render' || (target.kind === 'text' && isMarkdownPreview(target)))
  return (
    <aside style={embedded ? { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0 } : pane} data-embedded={embedded || undefined}>
      <div className={embedded ? 'preview-subhead' : undefined} style={embedded ? undefined : header}>
        {isSkillTarget ? (
          <ServiceBadge id="skills" size={14} framed={false} />
        ) : showFileIcon ? (
          <FileTypeIcon name={stripPreviewTruncation(title)} size={14} />
        ) : null}
        <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--c-text)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {title}
        </span>
        <button
          type="button"
          onClick={close}
          title={embedded ? 'Clear the inspector' : 'Close preview'}
          aria-label={embedded ? 'Clear the inspector' : 'Close preview'}
          className={embedded ? 'preview-clear-btn' : undefined}
          style={embedded ? undefined : { background: 'transparent', border: 'none', color: 'var(--c-text-dim)', cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: 0 }}
        >
          {embedded ? 'Clear' : '✕'}
        </button>
      </div>
      <div style={bodyStyle}>
        <PreviewBody target={target} onOpenSession={onOpenSession} onSendToChat={onSendToChat} />
      </div>
    </aside>
  )
}
