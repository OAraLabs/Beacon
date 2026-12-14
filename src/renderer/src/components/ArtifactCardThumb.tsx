import { useEffect, useRef, useState } from 'react'
import type { ArtifactEntry } from '@shared/ipc'
import {
  ARTIFACT_RENDER_MAX_BYTES,
  artifactThumbUrl,
  extractArtifactSnippet,
  isThumbnailableImage,
  previewKindFor,
  renderKindFor,
  renderTargetFor,
  shortType,
  type ArtifactSnippet
} from '@shared/artifacts'

const IFRAME_VIRTUAL_WIDTH = 960
const IFRAME_VIRTUAL_HEIGHT = 600
const MAX_SNIPPET_CACHE = 60

const snippetCache = new Map<string, ArtifactSnippet | null>()

function setCachedSnippet(key: string, val: ArtifactSnippet | null): void {
  if (snippetCache.size >= MAX_SNIPPET_CACHE) {
    const oldest = snippetCache.keys().next().value
    if (oldest !== undefined) snippetCache.delete(oldest)
  }
  snippetCache.set(key, val)
}

function TypePlate({ label, accent }: { label: string; accent?: boolean }) {
  return (
    <div className={`ws-thumb-plate${accent ? ' is-accent' : ''}`} aria-hidden>
      <div className="ws-thumb-plate-sheet">
        <span className="ws-thumb-plate-badge">{label.toUpperCase()}</span>
        <span className="ws-thumb-plate-rule ws-thumb-plate-rule-lg" />
        <span className="ws-thumb-plate-rule ws-thumb-plate-rule-md" />
        <span className="ws-thumb-plate-rule ws-thumb-plate-rule-sm" />
      </div>
    </div>
  )
}

export function ArtifactCardThumb({
  artifact,
  disabled = false,
  onOpen
}: {
  artifact: ArtifactEntry
  disabled?: boolean
  onOpen: () => void
}) {
  const hostRef = useRef<HTMLButtonElement | null>(null)
  const [visible, setVisible] = useState(false)
  const [boxWidth, setBoxWidth] = useState(320)
  const [imgFailed, setImgFailed] = useState(false)
  const cacheKey = `${artifact.id}:${artifact.mtime ?? 0}`
  const [snippet, setSnippet] = useState<ArtifactSnippet | null | undefined>(() =>
    snippetCache.has(cacheKey) ? snippetCache.get(cacheKey) : undefined
  )

  const rk = renderKindFor(artifact.mime, artifact.name)
  const isHtmlApp = rk === 'html' && (typeof artifact.size !== 'number' || artifact.size <= ARTIFACT_RENDER_MAX_BYTES)
  const isSvg = rk === 'svg' && (typeof artifact.size !== 'number' || artifact.size <= ARTIFACT_RENDER_MAX_BYTES)
  const isRaster = !isHtmlApp && !isSvg && isThumbnailableImage(artifact.mime, artifact.name, artifact.size)
  const isTextDoc = !isHtmlApp && !isSvg && !isRaster && rk !== 'pdf' && previewKindFor(artifact.mime, artifact.name) === 'text'

  useEffect(() => {
    setImgFailed(false)
    setSnippet(snippetCache.has(cacheKey) ? snippetCache.get(cacheKey) : undefined)
  }, [cacheKey])

  useEffect(() => {
    const el = hostRef.current
    if (!el || visible) return
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          obs.disconnect()
        }
      },
      { rootMargin: '120px' }
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [visible])

  useEffect(() => {
    if (!isHtmlApp) return
    const el = hostRef.current
    if (!el) return
    const update = (): void => {
      const w = el.clientWidth
      if (w > 0) setBoxWidth(w)
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [isHtmlApp])

  useEffect(() => {
    if (!visible || !isTextDoc) return
    if (snippetCache.has(cacheKey)) {
      setSnippet(snippetCache.get(cacheKey) ?? null)
      return
    }
    const b = window.beacon
    if (!b) return
    let alive = true
    void b.artifacts
      .read(artifact.id, artifact.name, artifact.mime, artifact.size)
      .then((res) => {
        if (!alive) return
        if (res && res.kind === 'text' && res.text.trim()) {
          const parsed = extractArtifactSnippet(res.text, artifact.mime, artifact.name)
          setCachedSnippet(cacheKey, parsed)
          setSnippet(parsed)
        } else {
          setCachedSnippet(cacheKey, null)
          setSnippet(null)
        }
      })
      .catch(() => {
        if (!alive) return
        setCachedSnippet(cacheKey, null)
        setSnippet(null)
      })
    return () => {
      alive = false
    }
  }, [visible, isTextDoc, cacheKey, artifact.id, artifact.name, artifact.mime, artifact.size])

  const label = shortType(artifact.mime, artifact.name)
  const scale = boxWidth / IFRAME_VIRTUAL_WIDTH

  return (
    <button
      ref={hostRef}
      type="button"
      className={`ws-thumb${isHtmlApp ? ' ws-thumb-app' : ''}`}
      onClick={onOpen}
      disabled={disabled}
      title={isHtmlApp ? `Open ${artifact.name}` : `Preview ${artifact.name}`}
      aria-label={isHtmlApp ? `Open interactive app ${artifact.name}` : `Preview ${artifact.name}`}
    >
      {isHtmlApp ? (
        visible ? (
          <div className="ws-thumb-frame-wrap" aria-hidden>
            <iframe
              className="ws-thumb-iframe"
              sandbox="allow-scripts"
              src={renderTargetFor(artifact, 'html').url}
              title=""
              tabIndex={-1}
              loading="lazy"
              style={{
                width: IFRAME_VIRTUAL_WIDTH,
                height: IFRAME_VIRTUAL_HEIGHT,
                transform: `scale(${scale})`
              }}
            />
          </div>
        ) : (
          <TypePlate label="HTML APP" accent />
        )
      ) : isSvg && !imgFailed ? (
        visible ? (
          <div className="ws-thumb-svg-wrap" aria-hidden>
            <img
              className="ws-thumb-svg"
              src={renderTargetFor(artifact, 'svg').url}
              alt=""
              loading="lazy"
              onError={() => setImgFailed(true)}
            />
          </div>
        ) : (
          <TypePlate label="SVG" />
        )
      ) : isRaster && !imgFailed ? (
        visible ? (
          <img
            className="ws-thumb-img"
            src={artifactThumbUrl(artifact.id)}
            alt=""
            loading="lazy"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <TypePlate label={label} />
        )
      ) : isTextDoc && snippet ? (
        snippet.kind === 'csv' ? (
          <div className="ws-thumb-csv" aria-hidden>
            {snippet.headers.length > 0 ? (
              <div className="ws-thumb-csv-row is-head">
                {snippet.headers.map((h, i) => (
                  <span key={i} className="ws-thumb-csv-cell">{h}</span>
                ))}
              </div>
            ) : null}
            {snippet.rows.map((r, ri) => (
              <div key={ri} className="ws-thumb-csv-row">
                {r.map((c, ci) => (
                  <span key={ci} className="ws-thumb-csv-cell">{c}</span>
                ))}
              </div>
            ))}
          </div>
        ) : snippet.kind === 'code' ? (
          <div className="ws-thumb-code" aria-hidden>
            {snippet.lines.map((line, i) => (
              <div key={i} className="ws-thumb-code-line">{line}</div>
            ))}
          </div>
        ) : (
          <div className="ws-thumb-doc" aria-hidden>
            {snippet.heading ? <div className="ws-thumb-doc-head">{snippet.heading}</div> : null}
            {snippet.lines.map((line, i) => (
              <div key={i} className="ws-thumb-doc-line">{line}</div>
            ))}
          </div>
        )
      ) : (
        <TypePlate label={rk === 'pdf' ? 'PDF' : label} accent={rk === 'pdf'} />
      )}
      <span className="ws-thumb-fade" aria-hidden />
    </button>
  )
}
