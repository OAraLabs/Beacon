import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyEvent, type PointerEvent as ReactPointerEvent } from 'react'
import {
  isUsableSelection,
  normalizeRect,
  overflowPresets,
  pinnedBarPresets,
  placeActionBar,
  type LassoDisplayFrame,
  type LassoPreset,
  type LassoRect
} from '@shared/lasso'

// Screen Lasso overlay (#lasso) — fullscreen frozen-display region selector with a floating pill
// bar right below the selection. Uses Beacon design tokens exclusively (lint:tokens / lint:opacity).

const VEIL_BG = 'color-mix(in srgb, var(--c-base) 52%, transparent)'
const BAR_EST_W = 460
const BAR_EST_H = 44

const rootStyle: CSSProperties = {
  position: 'fixed',
  inset: 0,
  overflow: 'hidden',
  userSelect: 'none',
  cursor: 'crosshair',
  background: 'var(--c-base)'
}

const backdropStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  objectFit: 'fill',
  pointerEvents: 'none',
  display: 'block'
}

const hintPillStyle: CSSProperties = {
  position: 'fixed',
  top: 22,
  left: '50%',
  transform: 'translateX(-50%)',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 8,
  padding: '6px 14px',
  borderRadius: 'var(--r-round)',
  background: 'var(--c-raise)',
  border: '1px solid var(--c-line-bright)',
  color: 'var(--c-text)',
  fontSize: 12,
  fontFamily: 'var(--font-mono)',
  pointerEvents: 'none',
  zIndex: 20
}

const sizeBadgeStyle: CSSProperties = {
  position: 'absolute',
  top: -26,
  left: 0,
  padding: '2px 7px',
  borderRadius: 'var(--r-1)',
  background: 'var(--c-raise)',
  border: '1px solid var(--c-line-bright)',
  color: 'var(--c-text)',
  fontSize: 11,
  fontFamily: 'var(--font-mono)',
  whiteSpace: 'nowrap',
  pointerEvents: 'none'
}

const barStyle = (left: number, top: number): CSSProperties => ({
  position: 'fixed',
  left,
  top,
  zIndex: 30,
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  padding: '5px 7px',
  borderRadius: 'var(--r-round)',
  background: 'var(--c-raise)',
  border: '1px solid var(--c-line-bright)',
  boxShadow: '0 8px 28px color-mix(in srgb, var(--c-base) 72%, transparent)',
  cursor: 'default'
})

const chipBtn = (primary: boolean, disabled: boolean): CSSProperties => ({
  padding: '5px 11px',
  borderRadius: 'var(--r-round)',
  border: `1px solid ${primary ? 'var(--sang)' : 'var(--c-line)'}`,
  background: primary ? 'var(--sang)' : 'var(--c-inset)',
  color: disabled ? 'var(--c-text-faint)' : primary ? 'var(--on-sang)' : 'var(--c-text)',
  fontSize: 12,
  fontWeight: primary ? 600 : 500,
  fontFamily: 'inherit',
  cursor: disabled ? 'not-allowed' : 'pointer',
  whiteSpace: 'nowrap',
  lineHeight: 1.2
})

const askInputStyle = (disabled: boolean): CSSProperties => ({
  width: 260,
  padding: '5px 10px',
  borderRadius: 'var(--r-round)',
  border: '1px solid var(--c-line-bright)',
  background: 'var(--c-inset)',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
  fontSize: 12,
  fontFamily: 'inherit',
  outline: 'none'
})

const menuStyle: CSSProperties = {
  position: 'absolute',
  top: 'calc(100% + 6px)',
  right: 0,
  minWidth: 170,
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  padding: 5,
  borderRadius: 'var(--r-3)',
  background: 'var(--c-raise)',
  border: '1px solid var(--c-line-bright)',
  boxShadow: '0 10px 28px color-mix(in srgb, var(--c-base) 75%, transparent)',
  zIndex: 40
}

const menuItemBtn = (disabled: boolean): CSSProperties => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 10,
  width: '100%',
  textAlign: 'left',
  padding: '6px 10px',
  borderRadius: 'var(--r-2)',
  border: 'none',
  background: 'transparent',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
  fontSize: 12,
  fontFamily: 'inherit',
  cursor: disabled ? 'not-allowed' : 'pointer'
})

export function LassoOverlay() {
  const [frame, setFrame] = useState<LassoDisplayFrame | null>(null)
  const [dragging, setDragging] = useState(false)
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null)
  const [rect, setRect] = useState<LassoRect | null>(null)
  const [askMode, setAskMode] = useState<'none' | 'ask' | 'act'>('none')
  const [askText, setAskText] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const askInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const b = window.beacon
    if (!b) return
    void b.lasso
      .frame()
      .then((f) => {
        if (!f) b.lasso.cancel()
        else setFrame(f)
      })
      .catch(() => b.lasso.cancel())
  }, [])

  useEffect(() => {
    if (askMode !== 'none') askInputRef.current?.focus()
  }, [askMode])

  const cancel = useCallback((): void => {
    window.beacon?.lasso.cancel()
  }, [])

  const commitCopy = useCallback(async (): Promise<void> => {
    if (!frame || !rect || !isUsableSelection(rect) || busy) return
    setBusy(true)
    setError('')
    const res = await window.beacon?.lasso.commit({ frameId: frame.frameId, rect, action: 'copy' })
    if (res && !res.ok) {
      setError(res.error)
      setBusy(false)
    }
  }, [frame, rect, busy])

  const commitSave = useCallback(async (): Promise<void> => {
    if (!frame || !rect || !isUsableSelection(rect) || busy) return
    setBusy(true)
    setMoreOpen(false)
    setError('')
    const res = await window.beacon?.lasso.commit({ frameId: frame.frameId, rect, action: 'save' })
    if (res && !res.ok) {
      setError(res.error)
      setBusy(false)
    }
  }, [frame, rect, busy])

  const commitRecord = useCallback(
    async (targetRect?: LassoRect): Promise<void> => {
      const box = targetRect ?? rect
      if (!frame || !box || !isUsableSelection(box) || busy) return
      setBusy(true)
      setMoreOpen(false)
      setError('')
      const res = await window.beacon?.lasso.commit({ frameId: frame.frameId, rect: box, action: 'record' })
      if (res && !res.ok) {
        setError(res.error)
        setBusy(false)
      }
    },
    [frame, rect, busy]
  )

  const commitHandoff = useCallback(
    async (
      prompt: string,
      autoSend: boolean,
      label: string,
      opts?: { mode?: 'chat' | 'act'; targetRect?: LassoRect; skillName?: string }
    ): Promise<void> => {
      const box = opts?.targetRect ?? rect
      if (!frame || !box || !isUsableSelection(box) || busy) return
      setBusy(true)
      setMoreOpen(false)
      setError('')
      const res = await window.beacon?.lasso.commit({
        frameId: frame.frameId,
        rect: box,
        action: 'handoff',
        mode: opts?.mode ?? 'chat',
        prompt,
        autoSend: opts?.mode === 'act' ? false : autoSend,
        label,
        skillName: opts?.skillName
      })
      if (res && !res.ok) {
        setError(res.error)
        setBusy(false)
      }
    },
    [frame, rect, busy]
  )

  const runPreset = useCallback(
    (preset: LassoPreset): void => {
      if (preset.kind === 'ask') {
        setMoreOpen(false)
        setAskMode('ask')
        return
      }
      void commitHandoff(preset.prompt, preset.autoSend, preset.label)
    },
    [commitHandoff]
  )

  // Global keyboard shortcuts inside the overlay: Esc cancels, ⌘C copies current box.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (askMode !== 'none') {
          setAskMode('none')
          setAskText('')
          return
        }
        if (moreOpen) {
          setMoreOpen(false)
          return
        }
        cancel()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && askMode === 'none' && isUsableSelection(rect)) {
        e.preventDefault()
        void commitCopy()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [askMode, moreOpen, rect, cancel, commitCopy])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || busy) return
    // Only start dragging on the backdrop/veil, never when clicking the floating bar.
    if ((e.target as HTMLElement).closest('[data-lasso-bar="true"]')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setAskMode('none')
    setAskText('')
    setMoreOpen(false)
    setError('')
    setDragging(true)
    setAnchor({ x: e.clientX, y: e.clientY })
    setRect({ x: e.clientX, y: e.clientY, width: 0, height: 0 })
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!dragging || !anchor) return
    setRect(normalizeRect(anchor.x, anchor.y, e.clientX, e.clientY, window.innerWidth, window.innerHeight))
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!dragging || !anchor) return
    setDragging(false)
    const finalRect = normalizeRect(anchor.x, anchor.y, e.clientX, e.clientY, window.innerWidth, window.innerHeight)
    const usable = isUsableSelection(finalRect)
    setRect(usable ? finalRect : null)
    setAnchor(null)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (usable && frame?.mode === 'record') {
      void commitRecord(finalRect)
    } else if (usable && frame?.mode === 'act') {
      void commitHandoff(frame.seedGoal ?? '', false, frame.skillName ? `Run ${frame.skillName}` : 'Act', {
        mode: 'act',
        targetRect: finalRect,
        skillName: frame.skillName
      })
    }
  }

  const onAskKeyDown = (e: ReactKeyEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      const q = askText.trim()
      if (askMode === 'act') {
        void commitHandoff(q || 'Fill out this form or complete the highlighted task.', false, 'Act', { mode: 'act' })
      } else {
        void commitHandoff(q, q.length > 0, 'Ask')
      }
    }
  }

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const hasSelection = isUsableSelection(rect)
  const pinned = frame ? pinnedBarPresets(frame.prefs) : []
  const overflow = frame ? overflowPresets(frame.prefs) : []
  const barPos = rect && hasSelection ? placeActionBar(rect, askMode !== 'none' ? 420 : BAR_EST_W + 56, BAR_EST_H, vw, vh) : null

  return (
    <div
      style={rootStyle}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      role="application"
      aria-label="Beacon Screen Lasso"
    >
      {frame ? <img src={frame.dataUrl} alt="" style={backdropStyle} draggable={false} /> : null}

      {/* Dimming veil: full-screen before dragging, or 4 non-overlapping panels around the box. */}
      {!rect || rect.width === 0 || rect.height === 0 ? (
        <div style={{ position: 'absolute', inset: 0, background: VEIL_BG, pointerEvents: 'none' }} />
      ) : (
        <>
          <div style={{ position: 'absolute', left: 0, top: 0, right: 0, height: rect.y, background: VEIL_BG, pointerEvents: 'none' }} />
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: rect.y,
              width: rect.x,
              height: rect.height,
              background: VEIL_BG,
              pointerEvents: 'none'
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: rect.x + rect.width,
              top: rect.y,
              right: 0,
              height: rect.height,
              background: VEIL_BG,
              pointerEvents: 'none'
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: rect.y + rect.height,
              right: 0,
              bottom: 0,
              background: VEIL_BG,
              pointerEvents: 'none'
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: rect.x,
              top: rect.y,
              width: rect.width,
              height: rect.height,
              border: '1.5px solid var(--sang)',
              boxSizing: 'border-box',
              pointerEvents: 'none'
            }}
          >
            <div style={sizeBadgeStyle}>
              {rect.width} × {rect.height}
            </div>
          </div>
        </>
      )}

      {!hasSelection && !dragging ? (
        <div style={hintPillStyle}>
          <span>
            {frame?.mode === 'record'
              ? 'Drag a box around the area to record a skill'
              : frame?.mode === 'act'
                ? frame.skillName
                  ? `Drag a box over the target area for "${frame.skillName}"`
                  : 'Drag a box over the form or app to act on (approval-gated)'
                : 'Drag a box over anything on screen'}
          </span>
          <span style={{ color: 'var(--c-text-faint)' }}>· Esc to cancel</span>
        </div>
      ) : null}

      {hasSelection && !dragging && barPos ? (
        <div data-lasso-bar="true" style={barStyle(barPos.left, barPos.top)} role="toolbar" aria-label="Screen selection actions">
          {askMode !== 'none' ? (
            <>
              <input
                ref={askInputRef}
                type="text"
                style={askInputStyle(busy)}
                value={askText}
                onChange={(e) => setAskText(e.target.value)}
                onKeyDown={onAskKeyDown}
                placeholder={
                  askMode === 'act'
                    ? 'What should OAra do here? (e.g. Fill out this form)'
                    : 'Ask about this box… (Enter to send)'
                }
                aria-label={askMode === 'act' ? 'Goal for computer use' : 'Ask about this selection'}
                disabled={busy}
              />
              <button
                style={chipBtn(true, busy)}
                disabled={busy}
                onClick={() => {
                  const q = askText.trim()
                  if (askMode === 'act') {
                    void commitHandoff(q || 'Fill out this form or complete the highlighted task.', false, 'Act', {
                      mode: 'act'
                    })
                  } else {
                    void commitHandoff(q, q.length > 0, 'Ask')
                  }
                }}
              >
                {askMode === 'act' ? 'Review & Act' : askText.trim() ? 'Send' : 'Open'}
              </button>
              <button
                style={chipBtn(false, busy)}
                disabled={busy}
                onClick={() => {
                  setAskMode('none')
                  setAskText('')
                }}
              >
                Back
              </button>
            </>
          ) : (
            <>
              {pinned.map((preset, idx) => (
                <button
                  key={preset.id}
                  style={chipBtn(idx === 0, busy)}
                  disabled={busy}
                  onClick={() => runPreset(preset)}
                  title={preset.kind === 'ask' ? 'Ask a question about this box' : preset.prompt}
                >
                  {preset.label}
                </button>
              ))}
              <button
                style={chipBtn(false, busy)}
                disabled={busy}
                onClick={() => {
                  setMoreOpen(false)
                  setAskMode('act')
                }}
                title="Fill a form or take action on this box (always requires approval)"
              >
                Act
              </button>
              <button
                style={chipBtn(false, busy)}
                disabled={busy}
                onClick={() => void commitRecord()}
                title="Record this region as a reusable skill"
              >
                Record
              </button>
              <button style={chipBtn(false, busy)} disabled={busy} onClick={() => void commitCopy()} title="Copy cropped PNG (⌘C)">
                Copy
              </button>
              <div style={{ position: 'relative' }}>
                <button
                  style={chipBtn(false, busy)}
                  disabled={busy}
                  onClick={() => setMoreOpen((v) => !v)}
                  aria-expanded={moreOpen}
                  aria-label="More actions"
                  title="More actions & customize"
                >
                  ⋯
                </button>
                {moreOpen ? (
                  <div style={menuStyle} role="menu">
                    {overflow.map((preset) => (
                      <button
                        key={preset.id}
                        style={menuItemBtn(busy)}
                        disabled={busy}
                        role="menuitem"
                        onClick={() => runPreset(preset)}
                      >
                        <span>{preset.label}</span>
                      </button>
                    ))}
                    <button style={menuItemBtn(busy)} disabled={busy} role="menuitem" onClick={() => void commitSave()}>
                      <span>Save PNG…</span>
                    </button>
                    <button
                      style={menuItemBtn(busy)}
                      disabled={busy}
                      role="menuitem"
                      onClick={() => window.beacon?.lasso.openSettings()}
                    >
                      <span>Customize actions…</span>
                    </button>
                  </div>
                ) : null}
              </div>
              <button
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--c-text-dim)',
                  cursor: busy ? 'not-allowed' : 'pointer',
                  padding: '2px 6px',
                  fontSize: 15,
                  lineHeight: 1
                }}
                disabled={busy}
                onClick={cancel}
                aria-label="Cancel"
                title="Cancel (Esc)"
              >
                ×
              </button>
            </>
          )}
          {error ? (
            <span style={{ color: 'var(--c-err)', fontSize: 11, marginLeft: 4 }} role="alert">
              {error}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
