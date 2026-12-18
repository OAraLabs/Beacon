import { useCallback, useEffect, useRef, type CSSProperties } from 'react'
import {
  EMBED_IFRAME_SANDBOX,
  INTEGRATION_EMBED_SCHEME,
  buildEmbedSrc,
  type ManifestView,
  type PromotedEmbedWorkspace
} from '@shared/integrations'

// Sandboxed embedded workspace renderer (contract `type: "embed"`).
// Served exclusively via main's `beacon-integration://<id>/...` reverse proxy:
// main owns upstream URLs and keychain tokens; the iframe runs on an isolated
// per-integration origin with zero access to `window.beacon`.

const errCard: CSSProperties = {
  margin: 20,
  padding: 16,
  borderRadius: 10,
  border: '1px solid var(--c-line)',
  background: 'var(--c-base)',
  color: 'var(--c-text)',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 10,
  maxWidth: 520
}

const actionBtn: CSSProperties = {
  padding: '6px 12px',
  borderRadius: 6,
  cursor: 'pointer',
  fontSize: 12,
  border: '1px solid var(--c-arc)',
  background: 'var(--c-inset)',
  color: 'var(--c-text)'
}

export function EmbedFrame({
  id,
  view,
  fullBleed = false
}: {
  id: string
  view: ManifestView
  fullBleed?: boolean
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const src = buildEmbedSrc(id, view)
  const targetOrigin = `${INTEGRATION_EMBED_SCHEME}://${encodeURIComponent(id.toLowerCase())}`

  const syncTheme = useCallback(() => {
    const cs = getComputedStyle(document.documentElement)
    const tokens = {
      bg: cs.getPropertyValue('--c-base').trim(),
      raise: cs.getPropertyValue('--c-raise').trim(),
      line: cs.getPropertyValue('--c-line').trim(),
      ink: cs.getPropertyValue('--c-text').trim(),
      muted: cs.getPropertyValue('--c-text-dim').trim(),
      accent: cs.getPropertyValue('--c-arc').trim()
    }
    iframeRef.current?.contentWindow?.postMessage({ type: 'beacon:theme', tokens }, targetOrigin)
  }, [targetOrigin])

  // Re-sync theme tokens live whenever Beacon's active skin changes.
  useEffect(() => {
    const obs = new MutationObserver(() => syncTheme())
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'data-skin', 'style']
    })
    return () => obs.disconnect()
  }, [syncTheme])

  if (!src) {
    return (
      <div style={{ ...errCard, color: 'var(--c-err)' }}>
        embed view “{view.title}” has an invalid endpoint and cannot be rendered.
      </div>
    )
  }

  return (
    <iframe
      ref={iframeRef}
      data-testid={`integration-embed-${id}`}
      title={view.title}
      src={src}
      onLoad={syncTheme}
      sandbox={EMBED_IFRAME_SANDBOX}
      allow="autoplay"
      referrerPolicy="no-referrer"
      style={
        fullBleed
          ? {
              width: '100%',
              height: '100%',
              flex: 1,
              minHeight: 0,
              border: 'none',
              display: 'block',
              background: 'var(--c-base)'
            }
          : {
              width: '100%',
              flex: 1,
              minHeight: view.embed?.min_height_px ?? 640,
              border: '1px solid var(--c-line)',
              borderRadius: 10,
              background: 'var(--c-base)'
            }
      }
    />
  )
}

/** Full-bleed promoted workspace surface rendered directly under Workspace's SubNav. */
export function EmbedWorkspaceSurface({
  id,
  workspace,
  onOpenIntegrations
}: {
  id: string
  workspace: PromotedEmbedWorkspace | null
  onOpenIntegrations: () => void
}) {
  if (!workspace) {
    return (
      <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 28 }} data-testid="embed-workspace-unavailable">
        <div style={errCard}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>Extension workspace unavailable</div>
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)', lineHeight: 1.5 }}>
            “{id}” is disconnected, unreachable, or no longer advertising an embedded workspace.
          </div>
          <button type="button" style={actionBtn} onClick={onOpenIntegrations}>
            Open Integrations
          </button>
        </div>
      </div>
    )
  }

  return (
    <div
      style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      data-testid="embed-workspace-surface"
      data-embed-id={workspace.id}
    >
      <EmbedFrame key={workspace.id} id={workspace.id} view={workspace.view} fullBleed />
    </div>
  )
}
