import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyEvent,
  type PointerEvent as ReactPointerEvent
} from 'react'
import {
  compilePresetPrompt,
  cursorForHandle,
  filterPresetsByQuery,
  findWindowAtPoint,
  formatLassoDestination,
  isUsableSelection,
  lassoHostedBlockedReason,
  normalizeRect,
  overflowPresets,
  pinnedBarPresets,
  placeActionBar,
  resizeOrMoveRect,
  resolveCardDelivery,
  summarizePreset,
  type LassoDisplayFrame,
  type LassoDragHandle,
  type LassoPreset,
  type LassoRect,
  type LassoReplyDelivery,
  type LassoWindowTarget
} from '@shared/lasso'
import { SKILL_RECORD_COUNTDOWN_START, SKILL_RECORD_COUNTDOWN_STEP_MS } from '@shared/skill-record'

// Screen Lasso overlay (#lasso) — fullscreen frozen-display window & region selector with a
// floating action bar + searchable Micro-Soul card deck. Uses Beacon design tokens exclusively.

const VEIL_BG = 'color-mix(in srgb, var(--c-base) 52%, transparent)'
const BAR_EST_W = 520
const BAR_EST_H = 44
const CLICK_DRAG_THRESHOLD_PX = 6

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
  zIndex: 20,
  whiteSpace: 'nowrap'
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

const windowBadgeStyle = (top: number, left: number): CSSProperties => ({
  position: 'fixed',
  top,
  left,
  zIndex: 25,
  display: 'inline-flex',
  alignItems: 'center',
  gap: 8,
  padding: '4px 6px 4px 10px',
  borderRadius: 'var(--r-round)',
  background: 'var(--c-raise)',
  border: '1px solid var(--sang)',
  boxShadow: '0 6px 22px color-mix(in srgb, var(--c-base) 72%, transparent)',
  color: 'var(--c-text)',
  fontSize: 11,
  cursor: 'default'
})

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

const deckMenuStyle = (openUpward: boolean): CSSProperties => ({
  position: 'absolute',
  ...(openUpward ? { bottom: 'calc(100% + 6px)' } : { top: 'calc(100% + 6px)' }),
  right: 0,
  width: 290,
  maxHeight: 360,
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  padding: 6,
  borderRadius: 'var(--r-3)',
  background: 'var(--c-raise)',
  border: '1px solid var(--c-line-bright)',
  boxShadow: '0 10px 28px color-mix(in srgb, var(--c-base) 78%, transparent)',
  zIndex: 40
})

const deckSearchStyle: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '6px 9px',
  borderRadius: 'var(--r-2)',
  border: '1px solid var(--c-line)',
  background: 'var(--c-inset)',
  color: 'var(--c-text)',
  fontSize: 12,
  fontFamily: 'inherit',
  outline: 'none'
}

const menuItemBtn = (disabled: boolean): CSSProperties => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'stretch',
  gap: 2,
  width: '100%',
  textAlign: 'left',
  padding: '6px 9px',
  borderRadius: 'var(--r-2)',
  border: 'none',
  background: 'transparent',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
  fontSize: 12,
  fontFamily: 'inherit',
  cursor: disabled ? 'not-allowed' : 'pointer'
})

function deliveryHintLabel(delivery: LassoReplyDelivery): string {
  if (delivery === 'silent-copy') return 'Auto-copy'
  if (delivery === 'quick-capture-copy') return 'Stream + copy'
  return 'Composer'
}

const cornerKnobStyle = (pos: 'nw' | 'ne' | 'sw' | 'se'): CSSProperties => ({
  position: 'absolute',
  ...(pos.includes('n') ? { top: -7 } : { bottom: -7 }),
  ...(pos.includes('w') ? { left: -7 } : { right: -7 }),
  width: 14,
  height: 14,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: cursorForHandle(pos),
  zIndex: 18
})

const cornerDotStyle: CSSProperties = {
  width: 9,
  height: 9,
  borderRadius: 'var(--r-round)',
  background: 'var(--c-raise)',
  border: '2px solid var(--sang)',
  boxSizing: 'border-box',
  pointerEvents: 'none'
}

const edgeHandleStyle = (edge: 'n' | 's' | 'e' | 'w'): CSSProperties => {
  if (edge === 'n' || edge === 's') {
    return {
      position: 'absolute',
      left: 7,
      right: 7,
      ...(edge === 'n' ? { top: -5 } : { bottom: -5 }),
      height: 10,
      cursor: cursorForHandle(edge),
      zIndex: 16
    }
  }
  return {
    position: 'absolute',
    top: 7,
    bottom: 7,
    ...(edge === 'w' ? { left: -5 } : { right: -5 }),
    width: 10,
    cursor: cursorForHandle(edge),
    zIndex: 16
  }
}

const countdownOverlayStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  pointerEvents: 'none',
  zIndex: 25
}

const countdownCircleStyle: CSSProperties = {
  width: 72,
  height: 72,
  borderRadius: 'var(--r-round)',
  background: 'var(--c-raise)',
  border: '2px solid var(--sang)',
  boxShadow: '0 10px 30px color-mix(in srgb, var(--c-base) 76%, transparent)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: 34,
  fontWeight: 700,
  fontFamily: 'var(--font-mono)',
  color: 'var(--sang)'
}

const countdownLabelStyle: CSSProperties = {
  padding: '4px 10px',
  borderRadius: 'var(--r-round)',
  background: 'var(--c-raise)',
  border: '1px solid var(--c-line-bright)',
  color: 'var(--c-text)',
  fontSize: 11,
  fontFamily: 'var(--font-mono)'
}

export function LassoOverlay() {
  const [frame, setFrame] = useState<LassoDisplayFrame | null>(null)
  const [dragging, setDragging] = useState(false)
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null)
  const [adjusting, setAdjusting] = useState<{
    handle: LassoDragHandle
    startRect: LassoRect
    startX: number
    startY: number
  } | null>(null)
  const [countdown, setCountdown] = useState<{ count: number; rect: LassoRect } | null>(null)
  const [rect, setRect] = useState<LassoRect | null>(null)
  const [selectedWindowLabel, setSelectedWindowLabel] = useState<string | undefined>(undefined)
  const [hoveredWindow, setHoveredWindow] = useState<LassoWindowTarget | null>(null)
  const [askMode, setAskMode] = useState<'none' | 'ask' | 'act'>('none')
  const [askText, setAskText] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const [deckQuery, setDeckQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const askInputRef = useRef<HTMLInputElement>(null)
  const deckSearchRef = useRef<HTMLInputElement>(null)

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

  useEffect(() => {
    if (moreOpen) {
      setDeckQuery('')
      setTimeout(() => deckSearchRef.current?.focus(), 0)
    }
  }, [moreOpen])

  const cancel = useCallback((): void => {
    window.beacon?.lasso.cancel()
  }, [])

  const commitCopy = useCallback(
    async (targetRect?: LassoRect, windowLabel?: string): Promise<void> => {
      const box = targetRect ?? rect
      if (!frame || !box || !isUsableSelection(box) || busy) return
      setBusy(true)
      setError('')
      const res = await window.beacon?.lasso.commit({
        frameId: frame.frameId,
        rect: box,
        action: 'copy',
        windowLabel: windowLabel ?? selectedWindowLabel
      })
      if (res && !res.ok) {
        setError(res.error)
        setBusy(false)
      }
    },
    [frame, rect, selectedWindowLabel, busy]
  )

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

  const beginRecordCountdown = useCallback(
    (targetRect?: LassoRect): void => {
      const box = targetRect ?? rect
      if (!frame || !box || !isUsableSelection(box) || busy || countdown) return
      setMoreOpen(false)
      setAskMode('none')
      setError('')
      setRect(box)
      setCountdown({ count: SKILL_RECORD_COUNTDOWN_START, rect: box })
    },
    [frame, rect, busy, countdown]
  )

  useEffect(() => {
    if (!countdown) return
    const timer = setTimeout(() => {
      if (countdown.count > 1) {
        setCountdown((cur) => (cur ? { ...cur, count: cur.count - 1 } : null))
      } else {
        const target = countdown.rect
        setCountdown(null)
        void commitRecord(target)
      }
    }, SKILL_RECORD_COUNTDOWN_STEP_MS)
    return () => clearTimeout(timer)
  }, [countdown, commitRecord])

  const commitHandoff = useCallback(
    async (
      prompt: string,
      autoSend: boolean,
      label: string,
      opts?: { mode?: 'chat' | 'act'; targetRect?: LassoRect; skillName?: string; delivery?: LassoReplyDelivery }
    ): Promise<void> => {
      const box = opts?.targetRect ?? rect
      if (!frame || !box || !isUsableSelection(box) || busy) return
      const blocked = lassoHostedBlockedReason(frame.destination, frame.prefs.allowHostedCaptures)
      if (blocked) {
        setMoreOpen(false)
        setError(blocked)
        return
      }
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
        skillName: opts?.skillName,
        delivery: opts?.mode === 'act' ? 'quick-capture' : opts?.delivery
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
      if (!frame) return
      if (preset.kind === 'ask') {
        setMoreOpen(false)
        setAskMode('ask')
        return
      }
      const compiled = compilePresetPrompt(preset)
      const delivery = resolveCardDelivery(preset, frame.prefs)
      void commitHandoff(compiled, preset.autoSend, preset.label, { delivery })
    },
    [frame, commitHandoff]
  )

  // Global keyboard shortcuts inside the overlay: Esc cancels, ⌘C copies, Arrow keys nudge box.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (countdown) {
          setCountdown(null)
          return
        }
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
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && askMode === 'none' && !moreOpen) {
        if (isUsableSelection(rect)) {
          e.preventDefault()
          void commitCopy()
        } else if (hoveredWindow) {
          e.preventDefault()
          void commitCopy(hoveredWindow.rect, hoveredWindow.app)
        }
      } else if (
        askMode === 'none' &&
        !moreOpen &&
        isUsableSelection(rect) &&
        rect &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      ) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        setRect((cur) => (cur ? resizeOrMoveRect(cur, 'move', dx, dy, window.innerWidth, window.innerHeight) : cur))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [countdown, askMode, moreOpen, rect, hoveredWindow, cancel, commitCopy])

  const startAdjust = (handle: LassoDragHandle, e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || busy || !rect || !isUsableSelection(rect)) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setMoreOpen(false)
    setError('')
    if (handle !== 'move') setSelectedWindowLabel(undefined)
    setAdjusting({
      handle,
      startRect: { ...rect },
      startX: e.clientX,
      startY: e.clientY
    })
  }

  const onAdjustMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!adjusting) return
    e.stopPropagation()
    setRect(
      resizeOrMoveRect(
        adjusting.startRect,
        adjusting.handle,
        e.clientX - adjusting.startX,
        e.clientY - adjusting.startY,
        window.innerWidth,
        window.innerHeight
      )
    )
  }

  const onAdjustUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!adjusting) return
    e.stopPropagation()
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    setAdjusting(null)
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || busy || countdown) return
    // Never start a fresh drag when clicking the floating bar, window quick-copy pill, or resize/move handles.
    if ((e.target as HTMLElement).closest('[data-lasso-bar="true"], [data-lasso-winpill="true"], [data-lasso-handle="true"]')) {
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    setAskMode('none')
    setAskText('')
    setMoreOpen(false)
    setError('')
    setSelectedWindowLabel(undefined)
    setDragging(true)
    setAnchor({ x: e.clientX, y: e.clientY })
    setRect({ x: e.clientX, y: e.clientY, width: 0, height: 0 })
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (adjusting) {
      setRect(
        resizeOrMoveRect(
          adjusting.startRect,
          adjusting.handle,
          e.clientX - adjusting.startX,
          e.clientY - adjusting.startY,
          window.innerWidth,
          window.innerHeight
        )
      )
      return
    }
    if (dragging && anchor) {
      const dx = Math.abs(e.clientX - anchor.x)
      const dy = Math.abs(e.clientY - anchor.y)
      if (dx >= CLICK_DRAG_THRESHOLD_PX || dy >= CLICK_DRAG_THRESHOLD_PX) {
        setHoveredWindow(null)
      }
      setRect(normalizeRect(anchor.x, anchor.y, e.clientX, e.clientY, window.innerWidth, window.innerHeight))
      return
    }
    // Hover-to-highlight windows when no box is locked yet.
    if (!rect && frame?.prefs.windowHighlight && frame.windows.length > 0) {
      const hit = findWindowAtPoint(frame.windows, e.clientX, e.clientY)
      setHoveredWindow((prev) => (prev?.id === hit?.id ? prev : hit))
    }
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!dragging || !anchor) return
    setDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }

    const dx = Math.abs(e.clientX - anchor.x)
    const dy = Math.abs(e.clientY - anchor.y)
    const isClick = dx < CLICK_DRAG_THRESHOLD_PX && dy < CLICK_DRAG_THRESHOLD_PX

    // Click without drag while hovering a highlighted window: ⌘-click copies immediately, plain click locks window.
    if (isClick && frame?.prefs.windowHighlight && frame.windows.length > 0) {
      const hit = findWindowAtPoint(frame.windows, e.clientX, e.clientY)
      setAnchor(null)
      if (hit && isUsableSelection(hit.rect)) {
        if (e.metaKey || e.ctrlKey) {
          setRect(null)
          void commitCopy(hit.rect, hit.app)
          return
        }
        setHoveredWindow(null)
        setSelectedWindowLabel(hit.app)
        setRect(hit.rect)
        if (frame.mode === 'record') {
          beginRecordCountdown(hit.rect)
        } else if (frame.mode === 'act') {
          void commitHandoff(frame.seedGoal ?? '', false, frame.skillName ? `Run ${frame.skillName}` : 'Act', {
            mode: 'act',
            targetRect: hit.rect,
            skillName: frame.skillName
          })
        }
        return
      }
    }

    const finalRect = normalizeRect(anchor.x, anchor.y, e.clientX, e.clientY, window.innerWidth, window.innerHeight)
    const usable = isUsableSelection(finalRect)
    setRect(usable ? finalRect : null)
    setAnchor(null)
    if (usable && frame?.mode === 'record') {
      beginRecordCountdown(finalRect)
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
        void commitHandoff(q, q.length > 0, 'Ask', { delivery: 'quick-capture' })
      }
    }
  }

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const hasSelection = isUsableSelection(rect)
  const pinned = useMemo(() => (frame ? pinnedBarPresets(frame.prefs) : []), [frame])
  const overflow = useMemo(() => (frame ? overflowPresets(frame.prefs) : []), [frame])
  const deckMatches = useMemo(() => {
    if (!frame) return []
    const pool = deckQuery.trim()
      ? frame.prefs.presets.filter((p) => p.kind === 'prompt')
      : overflow
    return filterPresetsByQuery(pool, deckQuery)
  }, [frame, overflow, deckQuery])

  const barPos =
    rect && hasSelection ? placeActionBar(rect, askMode !== 'none' ? 420 : BAR_EST_W, BAR_EST_H, vw, vh) : null
  const deckOpenUpward = barPos !== null && barPos.top > vh - 380

  // Active highlight cutout: user's dragged/locked selection takes priority, otherwise hovered window.
  const cutout = rect && rect.width > 0 && rect.height > 0 ? rect : !dragging && hoveredWindow ? hoveredWindow.rect : null
  const showingWindowHover = !hasSelection && !dragging && hoveredWindow !== null

  const winBadgeTop = hoveredWindow ? Math.max(12, Math.min(vh - 44, hoveredWindow.rect.y + 10)) : 12
  const winBadgeLeft = hoveredWindow ? Math.max(12, Math.min(vw - 380, hoveredWindow.rect.x + 10)) : 12

  const hasWindowSupport = Boolean(frame?.prefs.windowHighlight && (frame?.windows.length ?? 0) > 0)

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

      {/* Dimming veil: full-screen when idle, or 4 non-overlapping panels around the active box/window. */}
      {!cutout ? (
        <div style={{ position: 'absolute', inset: 0, background: VEIL_BG, pointerEvents: 'none' }} />
      ) : (
        <>
          <div style={{ position: 'absolute', left: 0, top: 0, right: 0, height: cutout.y, background: VEIL_BG, pointerEvents: 'none' }} />
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: cutout.y,
              width: cutout.x,
              height: cutout.height,
              background: VEIL_BG,
              pointerEvents: 'none'
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: cutout.x + cutout.width,
              top: cutout.y,
              right: 0,
              height: cutout.height,
              background: VEIL_BG,
              pointerEvents: 'none'
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: cutout.y + cutout.height,
              right: 0,
              bottom: 0,
              background: VEIL_BG,
              pointerEvents: 'none'
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: cutout.x,
              top: cutout.y,
              width: cutout.width,
              height: cutout.height,
              border: showingWindowHover ? '2px solid var(--sang)' : '1.5px solid var(--sang)',
              boxSizing: 'border-box',
              pointerEvents: hasSelection && !dragging ? 'auto' : 'none',
              cursor: adjusting ? cursorForHandle(adjusting.handle) : hasSelection && !dragging ? 'move' : 'crosshair'
            }}
            data-lasso-handle={hasSelection && !dragging ? 'true' : undefined}
            onPointerDown={hasSelection && !dragging ? (e) => startAdjust('move', e) : undefined}
            onPointerMove={adjusting ? onAdjustMove : undefined}
            onPointerUp={adjusting ? onAdjustUp : undefined}
          >
            {!showingWindowHover ? (
              <div style={sizeBadgeStyle}>
                {selectedWindowLabel ? `${selectedWindowLabel} · ` : ''}
                {cutout.width} × {cutout.height}
              </div>
            ) : null}

            {/* Interactive edge & corner resize handles once a box is locked */}
            {hasSelection && !dragging && !countdown ? (
              <>
                {(['n', 's', 'e', 'w'] as const).map((edge) => (
                  <div
                    key={edge}
                    data-lasso-handle="true"
                    data-lasso-edge={edge}
                    style={edgeHandleStyle(edge)}
                    onPointerDown={(e) => startAdjust(edge, e)}
                    onPointerMove={onAdjustMove}
                    onPointerUp={onAdjustUp}
                  />
                ))}
                {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                  <div
                    key={corner}
                    data-lasso-handle="true"
                    data-lasso-corner={corner}
                    style={cornerKnobStyle(corner)}
                    onPointerDown={(e) => startAdjust(corner, e)}
                    onPointerMove={onAdjustMove}
                    onPointerUp={onAdjustUp}
                  >
                    <div style={cornerDotStyle} />
                  </div>
                ))}
              </>
            ) : null}

            {/* 3… 2… 1… Recording countdown inside the selected region */}
            {countdown ? (
              <div style={countdownOverlayStyle} role="status" aria-live="assertive" data-testid="lasso-record-countdown">
                <div style={countdownCircleStyle}>{countdown.count}</div>
                <div style={countdownLabelStyle}>Recording starts in {countdown.count}… · Esc to cancel</div>
              </div>
            ) : null}
          </div>
        </>
      )}

      {/* Window hover pill: shows hovered app/window + 1-click Copy Window button. */}
      {showingWindowHover && hoveredWindow ? (
        <div data-lasso-winpill="true" style={windowBadgeStyle(winBadgeTop, winBadgeLeft)}>
          <span style={{ fontWeight: 600, color: 'var(--c-text)' }}>{hoveredWindow.app}</span>
          <span style={{ color: 'var(--c-text-dim)' }}>
            {frame?.mode === 'record'
              ? 'Click to record · or drag a box'
              : frame?.mode === 'act'
                ? 'Click to target · or drag a box'
                : 'Click to select · ⌘-Click to copy · or drag'}
          </span>
          {frame?.mode === 'default' ? (
            <button
              style={chipBtn(true, busy)}
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation()
                void commitCopy(hoveredWindow.rect, hoveredWindow.app)
              }}
              title="Copy this window to clipboard immediately"
            >
              Copy
            </button>
          ) : null}
        </div>
      ) : null}

      {!hasSelection && !dragging && !showingWindowHover ? (
        <div style={hintPillStyle}>
          <span>
            {frame?.mode === 'record'
              ? 'Click a window or drag a box to record a skill'
              : frame?.mode === 'act'
                ? frame.skillName
                  ? `Click a window or drag a box for "${frame.skillName}"`
                  : 'Click a window or drag a box to act on (approval-gated)'
                : hasWindowSupport
                  ? 'Click any window to select, ⌘-Click to copy, or drag a box'
                  : 'Drag a box over anything on screen'}
          </span>
          <span style={{ color: 'var(--c-text-faint)' }}>· Esc to cancel</span>
        </div>
      ) : null}

      {hasSelection && !dragging && !adjusting && !countdown && barPos ? (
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
                    void commitHandoff(q, q.length > 0, 'Ask', { delivery: 'quick-capture' })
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
              {pinned.map((preset, idx) => {
                const effDelivery = frame ? resolveCardDelivery(preset, frame.prefs) : 'quick-capture'
                const summary = summarizePreset(preset)
                const destLabel = formatLassoDestination(frame?.destination)
                const tip =
                  preset.kind === 'ask'
                    ? `Ask a question about this box → ${destLabel}`
                    : `${summary} (${deliveryHintLabel(effDelivery)} → ${destLabel})`
                return (
                  <button
                    key={preset.id}
                    style={chipBtn(idx === 0, busy)}
                    disabled={busy}
                    onClick={() => runPreset(preset)}
                    title={tip}
                  >
                    {preset.label}
                  </button>
                )
              })}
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
                onClick={() => beginRecordCountdown()}
                title="Record this region as a reusable skill (3-2-1 countdown)"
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
                  aria-label="Card deck and more actions"
                  title="Micro-Soul card deck, Save PNG & Settings"
                >
                  Deck ⋯
                </button>
                {moreOpen ? (
                  <div style={deckMenuStyle(deckOpenUpward)} role="menu" aria-label="Micro-Soul card deck">
                    <div
                      style={{
                        fontSize: 10.5,
                        fontFamily: 'var(--font-mono)',
                        padding: '3px 7px',
                        borderRadius: 'var(--r-1)',
                        background:
                          frame && lassoHostedBlockedReason(frame.destination, frame.prefs.allowHostedCaptures)
                            ? 'var(--c-amber-soft)'
                            : 'var(--c-inset)',
                        color:
                          frame && lassoHostedBlockedReason(frame.destination, frame.prefs.allowHostedCaptures)
                            ? 'var(--c-amber-text)'
                            : 'var(--c-text-dim)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                      title={formatLassoDestination(frame?.destination)}
                    >
                      Model: {formatLassoDestination(frame?.destination)}
                    </div>
                    <input
                      ref={deckSearchRef}
                      type="text"
                      style={deckSearchStyle}
                      value={deckQuery}
                      onChange={(e) => setDeckQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && deckMatches.length > 0) {
                          e.preventDefault()
                          runPreset(deckMatches[0])
                        }
                      }}
                      placeholder="Filter cards… (Enter to run)"
                      aria-label="Filter Micro-Soul cards"
                    />
                    <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 220 }}>
                      {deckMatches.length === 0 ? (
                        <div style={{ padding: '8px 10px', fontSize: 11, color: 'var(--c-text-faint)' }}>
                          No matching cards
                        </div>
                      ) : (
                        deckMatches.map((preset) => {
                          const eff = frame ? resolveCardDelivery(preset, frame.prefs) : 'quick-capture'
                          return (
                            <button
                              key={preset.id}
                              style={menuItemBtn(busy)}
                              disabled={busy}
                              role="menuitem"
                              onClick={() => runPreset(preset)}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                                <span style={{ fontWeight: 600 }}>{preset.label}</span>
                                <span style={{ fontSize: 10, color: 'var(--c-text-faint)', fontFamily: 'var(--font-mono)' }}>
                                  {preset.category ? `${preset.category} · ` : ''}
                                  {deliveryHintLabel(eff)}
                                </span>
                              </div>
                              <div
                                style={{
                                  fontSize: 11,
                                  color: 'var(--c-text-dim)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap'
                                }}
                              >
                                {summarizePreset(preset)}
                              </div>
                            </button>
                          )
                        })
                      )}
                    </div>
                    <div style={{ borderTop: '1px solid var(--c-line)', paddingTop: 4, display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <button style={menuItemBtn(busy)} disabled={busy} role="menuitem" onClick={() => void commitSave()}>
                        <span>Save PNG…</span>
                      </button>
                      <button
                        style={menuItemBtn(busy)}
                        disabled={busy}
                        role="menuitem"
                        onClick={() => window.beacon?.lasso.openSettings()}
                      >
                        <span>Manage Micro-Soul deck &amp; settings…</span>
                      </button>
                    </div>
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
          {frame ? (
            <span
              style={{
                fontSize: 10.5,
                fontFamily: 'var(--font-mono)',
                padding: '2px 7px',
                borderRadius: 'var(--r-round)',
                background: lassoHostedBlockedReason(frame.destination, frame.prefs.allowHostedCaptures)
                  ? 'var(--c-amber-soft)'
                  : 'var(--c-inset)',
                color: lassoHostedBlockedReason(frame.destination, frame.prefs.allowHostedCaptures)
                  ? 'var(--c-amber-text)'
                  : 'var(--c-text-dim)',
                maxWidth: 210,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
              data-testid="lasso-destination-badge"
              title={`Destination: ${formatLassoDestination(frame.destination)}`}
            >
              {formatLassoDestination(frame.destination)}
            </span>
          ) : null}
          {error ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 4 }} role="alert">
              <span style={{ color: 'var(--c-err)', fontSize: 11, maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={error}>
                {error}
              </span>
              {error.includes('Settings → Screen Lasso') ? (
                <button
                  style={chipBtn(false, busy)}
                  disabled={busy}
                  onClick={() => window.beacon?.lasso.openSettings()}
                >
                  Open Settings
                </button>
              ) : null}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
