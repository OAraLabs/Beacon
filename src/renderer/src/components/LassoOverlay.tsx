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
  compileAskPrompt,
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
import { appendDictation, parseDictationOutcome } from '@shared/dictation'
import {
  LASSO_ANNOTATION_COLORS,
  LASSO_DEFAULT_FONT_SIZE,
  LASSO_DEFAULT_STROKE_WIDTH,
  LASSO_MAX_ANNOTATIONS,
  annotationColorCssVar,
  arrowHeadPolygon,
  arrowShaftEnd,
  clampPointToRect,
  isUsableAnnotation,
  normalizeBoxEndpoints,
  type LassoAnnotation,
  type LassoAnnotationColorId,
  type LassoAnnotationTool
} from '@shared/lasso-annotations'
import { SKILL_RECORD_COUNTDOWN_START, SKILL_RECORD_COUNTDOWN_STEP_MS } from '@shared/skill-record'
import { parseLassoVoiceCommand } from '@shared/lasso-voice-commands'
import { float32ToPcm16At16k, pcm16ToBase64 } from '@shared/voice'
import { ipcErrorMessage } from '@shared/voice-gate'
import { renderAnnotatedSelectionPng } from '../lasso-canvas'
import { startVoiceCapture, type VoiceCapture } from '../voice-capture'
import { Icon } from './Icon'

// Screen Lasso overlay (#lasso) — fullscreen frozen-display window & region selector with a
// floating action bar + inline annotation tools + searchable Micro-Soul card deck. Uses Beacon design tokens exclusively.

const VEIL_BG = 'color-mix(in srgb, var(--c-base) 52%, transparent)'
const BAR_EST_W = 640
const BAR_EST_H = 92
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

const barWrapStyle = (left: number, top: number): CSSProperties => ({
  position: 'fixed',
  left,
  top,
  zIndex: 30,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 6,
  cursor: 'default'
})

const barStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  padding: '5px 7px',
  borderRadius: 'var(--r-round)',
  background: 'var(--c-raise)',
  border: '1px solid var(--c-line-bright)',
  boxShadow: '0 8px 28px color-mix(in srgb, var(--c-base) 72%, transparent)',
  cursor: 'default'
}

const contextPillStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 7,
  padding: '4px 8px 4px 10px',
  borderRadius: 'var(--r-round)',
  background: 'var(--c-raise)',
  border: '1px solid var(--sang)',
  boxShadow: '0 6px 20px color-mix(in srgb, var(--c-base) 68%, transparent)',
  color: 'var(--c-text)',
  fontSize: 11.5,
  maxWidth: 620
}

const errorPillStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '5px 9px 5px 12px',
  borderRadius: 'var(--r-round)',
  background: 'var(--c-raise)',
  border: '1px solid var(--c-err)',
  boxShadow: '0 6px 20px color-mix(in srgb, var(--c-base) 72%, transparent)',
  color: 'var(--c-err)',
  fontSize: 11.5,
  maxWidth: 620
}

const dividerStyle: CSSProperties = {
  width: 1,
  height: 18,
  background: 'var(--c-line)',
  margin: '0 1px',
  flexShrink: 0
}

const recordDotStyle: CSSProperties = {
  width: 7,
  height: 7,
  borderRadius: 'var(--r-round)',
  background: 'var(--sang)',
  flexShrink: 0,
  display: 'inline-block'
}

const chipBtn = (primary: boolean, disabled: boolean): CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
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

const annotBarStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  padding: '4px 7px',
  borderRadius: 'var(--r-round)',
  background: 'var(--c-raise)',
  border: '1px solid var(--c-line)',
  boxShadow: '0 6px 20px color-mix(in srgb, var(--c-base) 65%, transparent)',
  cursor: 'default'
}

const annotToolBtn = (active: boolean, disabled: boolean): CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 26,
  height: 26,
  padding: 0,
  borderRadius: 'var(--r-round)',
  border: `1px solid ${active ? 'var(--sang)' : 'transparent'}`,
  background: active ? 'var(--sang)' : 'transparent',
  color: disabled ? 'var(--c-text-faint)' : active ? 'var(--on-sang)' : 'var(--c-text-dim)',
  cursor: disabled ? 'not-allowed' : 'pointer'
})

const swatchBtn = (cssVar: string, active: boolean, disabled: boolean): CSSProperties => ({
  width: 16,
  height: 16,
  padding: 0,
  borderRadius: 'var(--r-round)',
  border: active ? '2px solid var(--c-text)' : '1px solid var(--c-line-bright)',
  background: `var(${cssVar})`,
  cursor: disabled ? 'not-allowed' : 'pointer',
  boxSizing: 'border-box'
})

const ANNOT_TOOLS: readonly { id: LassoAnnotationTool; label: string; title: string }[] = [
  { id: 'select', label: 'Select', title: 'Move or resize selection box' },
  { id: 'arrow', label: 'Arrow', title: 'Draw an arrow' },
  { id: 'rect', label: 'Rectangle', title: 'Draw a rectangle' },
  { id: 'ellipse', label: 'Circle', title: 'Draw a circle / oval' },
  { id: 'line', label: 'Line', title: 'Draw a straight line' },
  { id: 'pen', label: 'Pen', title: 'Freehand draw' },
  { id: 'blur', label: 'Blur', title: 'Pixelate / redact sensitive area' },
  { id: 'text', label: 'Text', title: 'Click inside box to add text label' }
]

function AnnotToolGlyph({ tool }: { tool: LassoAnnotationTool }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {tool === 'select' ? (
        <path d="M5 3l14 9-6.5 1.5L9.5 20 5 3z" />
      ) : tool === 'arrow' ? (
        <>
          <line x1="5" y1="19" x2="19" y2="5" />
          <polyline points="10 5 19 5 19 14" />
        </>
      ) : tool === 'rect' ? (
        <rect x="4" y="5" width="16" height="14" rx="2" />
      ) : tool === 'ellipse' ? (
        <ellipse cx="12" cy="12" rx="8" ry="6.5" />
      ) : tool === 'line' ? (
        <line x1="5" y1="19" x2="19" y2="5" />
      ) : tool === 'pen' ? (
        <path d="M4 18c2-4 5-10 8-10s2 6 5 6 3-3 3-4" />
      ) : tool === 'blur' ? (
        <>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <line x1="12" y1="4" x2="12" y2="20" />
          <line x1="4" y1="12" x2="20" y2="12" />
        </>
      ) : (
        <>
          <line x1="5" y1="6" x2="19" y2="6" />
          <line x1="12" y1="6" x2="12" y2="19" />
          <line x1="9" y1="19" x2="15" y2="19" />
        </>
      )}
    </svg>
  )
}

function renderAnnotationSvg(a: LassoAnnotation) {
  const stroke = `var(${annotationColorCssVar(a.color)})`
  if (a.kind === 'blur') {
    return null
  }
  if (a.kind === 'rect') {
    const box = normalizeBoxEndpoints(a.x1, a.y1, a.x2, a.y2)
    return <rect key={a.id} x={box.x} y={box.y} width={box.width} height={box.height} fill="none" stroke={stroke} strokeWidth={a.strokeWidth} />
  }
  if (a.kind === 'ellipse') {
    const box = normalizeBoxEndpoints(a.x1, a.y1, a.x2, a.y2)
    return (
      <ellipse
        key={a.id}
        cx={box.x + box.width / 2}
        cy={box.y + box.height / 2}
        rx={box.width / 2}
        ry={box.height / 2}
        fill="none"
        stroke={stroke}
        strokeWidth={a.strokeWidth}
      />
    )
  }
  if (a.kind === 'line') {
    return <line key={a.id} x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} stroke={stroke} strokeWidth={a.strokeWidth} strokeLinecap="round" />
  }
  if (a.kind === 'arrow') {
    const shaftEnd = arrowShaftEnd(a.x1, a.y1, a.x2, a.y2, a.strokeWidth)
    const [p0, p1, p2] = arrowHeadPolygon(a.x1, a.y1, a.x2, a.y2, a.strokeWidth)
    return (
      <g key={a.id}>
        <line x1={a.x1} y1={a.y1} x2={shaftEnd.x} y2={shaftEnd.y} stroke={stroke} strokeWidth={a.strokeWidth} strokeLinecap="round" />
        <polygon points={`${p0.x},${p0.y} ${p1.x},${p1.y} ${p2.x},${p2.y}`} fill={stroke} />
      </g>
    )
  }
  if (a.kind === 'pen') {
    const pts = a.points.map((p) => `${p.x},${p.y}`).join(' ')
    return <polyline key={a.id} points={pts} fill="none" stroke={stroke} strokeWidth={a.strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
  }
  if (a.kind !== 'text') return null
  return (
    <text
      key={a.id}
      x={a.x}
      y={a.y}
      dominantBaseline="hanging"
      fill={stroke}
      stroke="var(--c-base)"
      strokeWidth={3.5}
      paintOrder="stroke"
      fontSize={a.fontSize}
      fontWeight={700}
      fontFamily="-apple-system, BlinkMacSystemFont, Inter, sans-serif"
    >
      {a.text}
    </text>
  )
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
  const [askMode, setAskMode] = useState<'none' | 'note' | 'act'>('none')
  const [askText, setAskText] = useState('')
  const [voiceContext, setVoiceContext] = useState('')
  const [voiceState, setVoiceState] = useState<'idle' | 'recording' | 'processing'>('idle')
  const [moreOpen, setMoreOpen] = useState(false)
  const [deckQuery, setDeckQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [annotTool, setAnnotTool] = useState<LassoAnnotationTool>('select')
  const [annotColor, setAnnotColor] = useState<LassoAnnotationColorId>('sang')
  const [annotations, setAnnotations] = useState<LassoAnnotation[]>([])
  const [draftAnnotation, setDraftAnnotation] = useState<LassoAnnotation | null>(null)
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string } | null>(null)
  const backdropImgRef = useRef<HTMLImageElement>(null)
  const askInputRef = useRef<HTMLInputElement>(null)
  const textDraftInputRef = useRef<HTMLInputElement>(null)
  const deckSearchRef = useRef<HTMLInputElement>(null)
  const voiceCaptureRef = useRef<VoiceCapture | null>(null)
  const voiceCheckingRef = useRef(false)

  const stopVoiceCaptureSilently = useCallback((): void => {
    const cap = voiceCaptureRef.current
    voiceCaptureRef.current = null
    if (cap) {
      void cap.stop().catch(() => undefined)
    }
    setVoiceState('idle')
  }, [])

  useEffect(() => {
    return () => {
      const cap = voiceCaptureRef.current
      voiceCaptureRef.current = null
      if (cap) void cap.stop().catch(() => undefined)
    }
  }, [])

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
    if (textDraft) {
      setTimeout(() => textDraftInputRef.current?.focus(), 0)
    }
  }, [textDraft])

  const buildEffectiveAnnotations = useCallback((): LassoAnnotation[] => {
    const trimmed = textDraft?.value.trim() ?? ''
    if (!textDraft || !trimmed) return annotations
    return [
      ...annotations,
      {
        id: `txt-${Date.now()}`,
        kind: 'text',
        color: annotColor,
        fontSize: LASSO_DEFAULT_FONT_SIZE,
        x: textDraft.x,
        y: textDraft.y,
        text: trimmed
      }
    ]
  }, [annotations, textDraft, annotColor])

  const commitTextDraft = useCallback(
    (explicitValue?: string): void => {
      if (!textDraft) return
      const trimmed = (explicitValue !== undefined ? explicitValue : textDraft.value).trim()
      if (trimmed && annotations.length < LASSO_MAX_ANNOTATIONS) {
        setAnnotations((prev) => [
          ...prev,
          {
            id: `txt-${Date.now()}-${prev.length}`,
            kind: 'text',
            color: annotColor,
            fontSize: LASSO_DEFAULT_FONT_SIZE,
            x: textDraft.x,
            y: textDraft.y,
            text: trimmed
          }
        ])
      }
      setTextDraft(null)
    },
    [textDraft, annotations.length, annotColor]
  )

  const buildAnnotatedPng = useCallback(
    (box: LassoRect): string | undefined => {
      const effective = buildEffectiveAnnotations()
      if (effective.length === 0) return undefined
      const img = backdropImgRef.current
      if (!img) return undefined
      return renderAnnotatedSelectionPng(img, box, window.innerWidth, window.innerHeight, effective) ?? undefined
    },
    [buildEffectiveAnnotations]
  )

  useEffect(() => {
    if (moreOpen) {
      setDeckQuery('')
      setTimeout(() => deckSearchRef.current?.focus(), 0)
    }
  }, [moreOpen])

  const cancel = useCallback((): void => {
    stopVoiceCaptureSilently()
    window.beacon?.lasso.cancel()
  }, [stopVoiceCaptureSilently])

  const toggleVoiceContext = useCallback(async (): Promise<void> => {
    const b = window.beacon
    if (!b || busy) return
    if (voiceState === 'recording') {
      const cap = voiceCaptureRef.current
      voiceCaptureRef.current = null
      if (!cap) {
        setVoiceState('idle')
        return
      }
      setVoiceState('processing')
      setError('')
      try {
        const { samples, contextRate } = await cap.stop()
        const b64 = pcm16ToBase64(float32ToPcm16At16k(samples, contextRate))
        const res = await b.voice.dictate(b64)
        const outcome = parseDictationOutcome(res)
        if (outcome.kind !== 'text') {
          setError(outcome.notice)
        } else {
          setVoiceContext((prev) => appendDictation(prev, outcome.text))
          setError('')
        }
      } catch (err) {
        setError(ipcErrorMessage(err, 'Voice transcription failed'))
      } finally {
        setVoiceState('idle')
      }
      return
    }
    if (voiceState !== 'idle' || voiceCheckingRef.current) return
    voiceCheckingRef.current = true
    setError('')
    setMoreOpen(false)
    try {
      try {
        await b.voice.preflight()
      } catch (err) {
        // Voice STT not configured or offline: open the inline note input so the user can type context smoothly.
        setAskText(voiceContext)
        setAskMode('note')
        setError(ipcErrorMessage(err, 'Voice dictation unavailable — type context instead'))
        return
      }
      try {
        voiceCaptureRef.current = await startVoiceCapture()
        setVoiceState('recording')
      } catch {
        setAskText(voiceContext)
        setAskMode('note')
        setError('Microphone unavailable — type context or check macOS Mic permission')
        setVoiceState('idle')
      }
    } finally {
      voiceCheckingRef.current = false
    }
  }, [busy, voiceState, voiceContext])

  const commitCopy = useCallback(
    async (targetRect?: LassoRect, windowLabel?: string): Promise<void> => {
      const box = targetRect ?? rect
      if (!frame || !box || !isUsableSelection(box) || busy) return
      stopVoiceCaptureSilently()
      const annotatedPngBase64 = targetRect ? undefined : buildAnnotatedPng(box)
      setTextDraft(null)
      setBusy(true)
      setError('')
      const res = await window.beacon?.lasso.commit({
        frameId: frame.frameId,
        rect: box,
        action: 'copy',
        windowLabel: windowLabel ?? selectedWindowLabel,
        annotatedPngBase64
      })
      if (res && !res.ok) {
        setError(res.error)
        setBusy(false)
      }
    },
    [frame, rect, selectedWindowLabel, busy, stopVoiceCaptureSilently, buildAnnotatedPng]
  )

  const commitSave = useCallback(async (): Promise<void> => {
    if (!frame || !rect || !isUsableSelection(rect) || busy) return
    stopVoiceCaptureSilently()
    const annotatedPngBase64 = buildAnnotatedPng(rect)
    setTextDraft(null)
    setBusy(true)
    setMoreOpen(false)
    setError('')
    const res = await window.beacon?.lasso.commit({
      frameId: frame.frameId,
      rect,
      action: 'save',
      annotatedPngBase64
    })
    if (res && !res.ok) {
      setError(res.error)
      setBusy(false)
    }
  }, [frame, rect, busy, stopVoiceCaptureSilently, buildAnnotatedPng])

  const commitRecord = useCallback(
    async (targetRect?: LassoRect): Promise<void> => {
      const box = targetRect ?? rect
      if (!frame || !box || !isUsableSelection(box) || busy) return
      stopVoiceCaptureSilently()
      setBusy(true)
      setMoreOpen(false)
      setError('')
      const res = await window.beacon?.lasso.commit({ frameId: frame.frameId, rect: box, action: 'record' })
      if (res && !res.ok) {
        setError(res.error)
        setBusy(false)
      }
    },
    [frame, rect, busy, stopVoiceCaptureSilently]
  )

  const beginRecordCountdown = useCallback(
    (targetRect?: LassoRect): void => {
      const box = targetRect ?? rect
      if (!frame || !box || !isUsableSelection(box) || busy || countdown) return
      stopVoiceCaptureSilently()
      setMoreOpen(false)
      setAskMode('none')
      setError('')
      setRect(box)
      setCountdown({ count: SKILL_RECORD_COUNTDOWN_START, rect: box })
    },
    [frame, rect, busy, countdown, stopVoiceCaptureSilently]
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
      stopVoiceCaptureSilently()
      const annotatedPngBase64 = opts?.targetRect ? undefined : buildAnnotatedPng(box)
      setTextDraft(null)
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
        delivery: opts?.mode === 'act' ? 'quick-capture' : opts?.delivery,
        annotatedPngBase64
      })
      if (res && !res.ok) {
        setError(res.error)
        setBusy(false)
      }
    },
    [frame, rect, busy, stopVoiceCaptureSilently, buildAnnotatedPng]
  )

  const runPreset = useCallback(
    (preset: LassoPreset): void => {
      if (!frame) return
      const extra = voiceContext.trim()
      if (preset.kind === 'ask') {
        // 1-click Ask: sends immediately with spoken/typed context, or defaults to "What is this?"
        const askPrompt = compileAskPrompt(extra)
        void commitHandoff(askPrompt, true, preset.label, { delivery: 'quick-capture' })
        return
      }
      const compiled = compilePresetPrompt(preset, extra)
      const delivery = resolveCardDelivery(preset, frame.prefs)
      void commitHandoff(compiled, preset.autoSend, preset.label, { delivery })
    },
    [frame, voiceContext, commitHandoff]
  )

  const voiceIntent = useMemo(
    () => parseLassoVoiceCommand(voiceContext, frame?.prefs.presets ?? []),
    [voiceContext, frame]
  )

  const sendVoiceContext = useCallback((): void => {
    if (!frame || !voiceIntent) return
    if (voiceIntent.kind === 'copy') {
      void commitCopy()
      return
    }
    if (voiceIntent.kind === 'record') {
      beginRecordCountdown()
      return
    }
    if (voiceIntent.kind === 'cancel') {
      cancel()
      return
    }
    if (voiceIntent.kind === 'act') {
      void commitHandoff(voiceIntent.goal, false, 'Act', { mode: 'act', delivery: 'quick-capture' })
      return
    }
    if (voiceIntent.kind === 'preset') {
      const preset = frame.prefs.presets.find((p) => p.id === voiceIntent.presetId)
      if (preset) {
        const compiled = compilePresetPrompt(preset, voiceIntent.note)
        const delivery = resolveCardDelivery(preset, frame.prefs)
        void commitHandoff(compiled, preset.autoSend, preset.label, { delivery })
        return
      }
    }
    const extra = voiceIntent.kind === 'ask' ? voiceIntent.note : voiceContext.trim()
    if (!extra) return
    void commitHandoff(compileAskPrompt(extra), true, 'Ask', { delivery: 'quick-capture-copy' })
  }, [frame, voiceIntent, voiceContext, commitCopy, beginRecordCountdown, cancel, commitHandoff])

  // Global keyboard shortcuts inside the overlay: Esc cancels, ⌘Z undoes annotation, Enter sends voice note (or copies PNG), ⌘C copies, Arrow keys nudge box.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (textDraft) {
        if (e.key === 'Escape') {
          e.preventDefault()
          setTextDraft(null)
        }
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        if (voiceState === 'recording') {
          stopVoiceCaptureSilently()
          return
        }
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
        if (annotTool !== 'select') {
          setAnnotTool('select')
          return
        }
        cancel()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && askMode === 'none' && !moreOpen) {
        if (annotations.length > 0) {
          e.preventDefault()
          setAnnotations((prev) => prev.slice(0, -1))
        }
      } else if (e.key === 'Enter' && askMode === 'none' && !moreOpen && isUsableSelection(rect)) {
        if (voiceState === 'recording') {
          e.preventDefault()
          void toggleVoiceContext()
          return
        }
        if (voiceState === 'idle') {
          e.preventDefault()
          if (voiceContext.trim().length > 0) {
            sendVoiceContext()
          } else {
            void commitCopy()
          }
        }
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
  }, [textDraft, annotTool, annotations.length, voiceState, voiceContext, stopVoiceCaptureSilently, toggleVoiceContext, sendVoiceContext, countdown, askMode, moreOpen, rect, hoveredWindow, cancel, commitCopy])

  const onCutoutPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || busy || !rect || !isUsableSelection(rect)) return
    if ((e.target as HTMLElement).closest('[data-lasso-text-draft="true"]')) return
    if (annotTool === 'select') {
      startAdjust('move', e)
      return
    }
    e.stopPropagation()
    setMoreOpen(false)
    setError('')
    const pt = clampPointToRect(e.clientX, e.clientY, rect)
    if (annotTool === 'text') {
      if (textDraft) commitTextDraft()
      setTextDraft({ x: Math.min(pt.x, Math.max(0, rect.width - 90)), y: Math.min(pt.y, Math.max(0, rect.height - 28)), value: '' })
      return
    }
    if (textDraft) commitTextDraft()
    if (annotations.length >= LASSO_MAX_ANNOTATIONS) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const id = `ann-${Date.now()}-${annotations.length}`
    if (annotTool === 'pen') {
      setDraftAnnotation({
        id,
        kind: 'pen',
        color: annotColor,
        strokeWidth: LASSO_DEFAULT_STROKE_WIDTH,
        points: [pt]
      })
    } else {
      setDraftAnnotation({
        id,
        kind: annotTool,
        color: annotColor,
        strokeWidth: LASSO_DEFAULT_STROKE_WIDTH,
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y
      })
    }
  }

  const onCutoutPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (adjusting) {
      onAdjustMove(e)
      return
    }
    if (!draftAnnotation || !rect) return
    e.stopPropagation()
    const pt = clampPointToRect(e.clientX, e.clientY, rect)
    setDraftAnnotation((cur) => {
      if (!cur) return null
      if (cur.kind === 'pen') {
        const last = cur.points[cur.points.length - 1]
        if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 2) return cur
        return { ...cur, points: [...cur.points, pt] }
      }
      if (cur.kind === 'text') return cur
      return { ...cur, x2: pt.x, y2: pt.y }
    })
  }

  const onCutoutPointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (adjusting) {
      onAdjustUp(e)
      return
    }
    if (!draftAnnotation) return
    e.stopPropagation()
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (isUsableAnnotation(draftAnnotation)) {
      setAnnotations((prev) => [...prev, draftAnnotation])
    }
    setDraftAnnotation(null)
  }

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
    setAnnotations([])
    setDraftAnnotation(null)
    setTextDraft(null)
    setAnnotTool('select')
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
        setVoiceContext(q)
        setAskMode('none')
        setAskText('')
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
      {frame ? <img ref={backdropImgRef} src={frame.dataUrl} alt="" style={backdropStyle} draggable={false} /> : null}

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
              cursor: adjusting
                ? cursorForHandle(adjusting.handle)
                : hasSelection && !dragging
                  ? annotTool === 'select'
                    ? 'move'
                    : annotTool === 'text'
                      ? 'text'
                      : 'crosshair'
                  : 'crosshair'
            }}
            data-lasso-handle={hasSelection && !dragging ? 'true' : undefined}
            onPointerDown={hasSelection && !dragging ? onCutoutPointerDown : undefined}
            onPointerMove={hasSelection && !dragging ? onCutoutPointerMove : undefined}
            onPointerUp={hasSelection && !dragging ? onCutoutPointerUp : undefined}
          >
            {/* Live Blur/Redact previews clipped inside the selection box */}
            {hasSelection && !dragging
              ? [...annotations, ...(draftAnnotation ? [draftAnnotation] : [])].map((b) => {
                  if (b.kind !== 'blur') return null
                  const box = normalizeBoxEndpoints(b.x1, b.y1, b.x2, b.y2)
                  return (
                    <div
                      key={b.id}
                      style={{
                        position: 'absolute',
                        left: box.x,
                        top: box.y,
                        width: box.width,
                        height: box.height,
                        backdropFilter: 'blur(9px)',
                        WebkitBackdropFilter: 'blur(9px)',
                        background: 'color-mix(in srgb, var(--c-base) 26%, transparent)',
                        border: '1px dashed var(--c-line-bright)',
                        pointerEvents: 'none',
                        boxSizing: 'border-box'
                      }}
                    />
                  )
                })
              : null}

            {/* Live SVG annotations layer (arrows, rects, circles, lines, freehand, text) */}
            {hasSelection && !dragging && (annotations.length > 0 || draftAnnotation) ? (
              <svg
                width={cutout.width}
                height={cutout.height}
                viewBox={`0 0 ${cutout.width} ${cutout.height}`}
                style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 12 }}
                data-testid="lasso-annotations-svg"
              >
                {annotations.map(renderAnnotationSvg)}
                {draftAnnotation ? renderAnnotationSvg(draftAnnotation) : null}
              </svg>
            ) : null}

            {/* Inline live text input when stamping a Text annotation */}
            {hasSelection && !dragging && textDraft ? (
              <input
                ref={textDraftInputRef}
                data-lasso-text-draft="true"
                type="text"
                value={textDraft.value}
                onChange={(e) => setTextDraft((cur) => (cur ? { ...cur, value: e.target.value } : null))}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    commitTextDraft(e.currentTarget.value)
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setTextDraft(null)
                  }
                }}
                onBlur={(e) => commitTextDraft(e.currentTarget.value)}
                placeholder="Type label…"
                aria-label="Annotation text label"
                style={{
                  position: 'absolute',
                  left: textDraft.x,
                  top: textDraft.y,
                  zIndex: 22,
                  minWidth: 110,
                  maxWidth: Math.max(110, cutout.width - textDraft.x - 6),
                  padding: '2px 6px',
                  borderRadius: 'var(--r-1)',
                  border: `1px solid var(${annotationColorCssVar(annotColor)})`,
                  background: 'color-mix(in srgb, var(--c-base) 82%, transparent)',
                  color: `var(${annotationColorCssVar(annotColor)})`,
                  fontSize: LASSO_DEFAULT_FONT_SIZE,
                  fontWeight: 700,
                  fontFamily: '-apple-system, BlinkMacSystemFont, Inter, sans-serif',
                  outline: 'none'
                }}
              />
            ) : null}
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

      {/* Window hover pill: shows hovered app/window + 1-click Copy Window button.
          Non-interactive except for the Copy button so dragging a box near the top-left of a window is never blocked. */}
      {showingWindowHover && hoveredWindow ? (
        <div style={{ ...windowBadgeStyle(winBadgeTop, winBadgeLeft), pointerEvents: 'none' }}>
          <span style={{ fontWeight: 600, color: 'var(--c-text)' }}>{hoveredWindow.app}</span>
          <span style={{ color: 'var(--c-text-dim)' }}>
            {frame?.mode === 'record'
              ? 'Click to record · or drag a box'
              : frame?.mode === 'act'
                ? 'Click to target · or drag a box'
                : 'Click to select · ⌘-Click to copy · or drag'}
          </span>
          {frame?.mode === 'default' ? (
            <span data-lasso-winpill="true" style={{ pointerEvents: 'auto', display: 'inline-flex' }}>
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
            </span>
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
        <div data-lasso-bar="true" style={barWrapStyle(barPos.left, barPos.top)}>
          {error ? (
            <div style={errorPillStyle} role="alert" data-testid="lasso-error-pill">
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 }} title={error}>
                {error}
              </span>
              {error.includes('Settings → Screen Lasso') ? (
                <button
                  style={chipBtn(true, busy)}
                  disabled={busy}
                  onClick={() => window.beacon?.lasso.openSettings()}
                >
                  Open Settings
                </button>
              ) : null}
              <button
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--c-text-dim)',
                  cursor: busy ? 'not-allowed' : 'pointer',
                  padding: '0 4px',
                  fontSize: 13,
                  lineHeight: 1
                }}
                disabled={busy}
                onClick={() => setError('')}
                aria-label="Dismiss error"
              >
                ×
              </button>
            </div>
          ) : null}
          {voiceContext.trim() && askMode === 'none' ? (
            <div style={contextPillStyle} data-testid="lasso-voice-context-pill" role="status">
              <Icon name="mic" size={11} />
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  flex: 1,
                  minWidth: 0
                }}
                title={voiceContext}
              >
                {voiceContext}
              </span>
              <button
                style={chipBtn(true, busy)}
                disabled={busy}
                onClick={sendVoiceContext}
                title={
                  voiceIntent && voiceIntent.kind !== 'ask'
                    ? `Matched "${voiceIntent.label}" locally (Enter) — or click any card below to override`
                    : 'Send screenshot + spoken instruction now (Enter) — streams reply and auto-copies to clipboard'
                }
                data-testid="lasso-voice-send-btn"
              >
                {voiceIntent && voiceIntent.kind !== 'ask' ? `${voiceIntent.label} ↵` : 'Send ↵'}
              </button>
              <button
                style={chipBtn(false, busy)}
                disabled={busy}
                onClick={() => {
                  setAskText(voiceContext)
                  setAskMode('note')
                }}
                title="Edit spoken context"
              >
                Edit
              </button>
              <button
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--c-text-dim)',
                  cursor: busy ? 'not-allowed' : 'pointer',
                  padding: '0 4px',
                  fontSize: 13,
                  lineHeight: 1
                }}
                disabled={busy}
                onClick={() => setVoiceContext('')}
                aria-label="Clear voice context"
                title="Clear context"
              >
                ×
              </button>
            </div>
          ) : null}
          <div style={barStyle} role="toolbar" aria-label="Screen selection actions">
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
                    : 'Add context for Ask / Reply / Extract… (Enter to attach)'
                }
                aria-label={askMode === 'act' ? 'Goal for computer use' : 'Context note for this capture'}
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
                    setVoiceContext(q)
                    setAskMode('none')
                    setAskText('')
                  }
                }}
              >
                {askMode === 'act' ? 'Review & Act' : 'Attach'}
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
              {/* 1. Copy (default primary action when no voice note is attached, far left) */}
              <button
                style={chipBtn(voiceContext.trim().length === 0, busy)}
                disabled={busy}
                onClick={() => void commitCopy()}
                title={voiceContext.trim().length > 0 ? 'Copy cropped PNG image (⌘C)' : 'Copy cropped PNG (Enter or ⌘C)'}
                data-testid="lasso-copy-btn"
              >
                <Icon name="copy" size={12} />
                <span>Copy</span>
              </button>

              {/* 2. Record (second from left, with red recording dot) */}
              <button
                style={chipBtn(false, busy)}
                disabled={busy}
                onClick={() => beginRecordCountdown()}
                title="Record this screen region as a reusable skill (3-2-1 countdown)"
                data-testid="lasso-record-btn"
              >
                <span style={recordDotStyle} aria-hidden="true" />
                <span>Record</span>
              </button>

              <span style={dividerStyle} aria-hidden="true" />

              {/* 3. Voice / Transcript Context mic button */}
              {(() => {
                const micDisabled = busy || voiceState === 'processing'
                const isRec = voiceState === 'recording'
                return (
                  <button
                    style={chipBtn(isRec, micDisabled)}
                    disabled={micDisabled}
                    onClick={() => void toggleVoiceContext()}
                    aria-label={
                      isRec
                        ? 'Stop speaking context'
                        : voiceState === 'processing'
                          ? 'Transcribing voice context'
                          : 'Speak voice instruction or context for this screenshot'
                    }
                    title={
                      isRec
                        ? 'Click or press Enter to stop & transcribe'
                        : voiceState === 'processing'
                          ? 'Transcribing…'
                          : 'Speak an instruction or context for this screenshot (then press Send ↵, Reply, Ask, or Act)'
                    }
                    data-testid="lasso-mic-btn"
                  >
                    <Icon name="mic" size={12} />
                    <span>{isRec ? 'Stop' : voiceState === 'processing' ? '…' : 'Voice'}</span>
                  </button>
                )
              })()}

              {/* 4. Pinned Micro-Soul / Ask cards */}
              {pinned.map((preset) => {
                const effDelivery = frame ? resolveCardDelivery(preset, frame.prefs) : 'quick-capture'
                const summary = summarizePreset(preset)
                const destLabel = formatLassoDestination(frame?.destination)
                const hasNote = voiceContext.trim().length > 0
                const tip =
                  preset.kind === 'ask'
                    ? hasNote
                      ? `Ask with your spoken context → ${destLabel}`
                      : `Ask "What is this?" immediately → ${destLabel}`
                    : `${summary}${hasNote ? ' + spoken context' : ''} (${deliveryHintLabel(effDelivery)} → ${destLabel})`
                return (
                  <button
                    key={preset.id}
                    style={chipBtn(false, busy)}
                    disabled={busy}
                    onClick={() => runPreset(preset)}
                    title={tip}
                  >
                    {preset.label}
                  </button>
                )
              })}

              {/* 5. Act (uses spoken context directly when present; always approval-gated) */}
              <button
                style={chipBtn(false, busy)}
                disabled={busy}
                onClick={() => {
                  setMoreOpen(false)
                  const extra = voiceContext.trim()
                  if (extra) {
                    void commitHandoff(extra, false, 'Act', { mode: 'act' })
                  } else {
                    setAskMode('act')
                  }
                }}
                title="Fill a form or take action on this box (always requires approval)"
              >
                Act
              </button>

              {/* 6. Deck overflow + Save PNG + Settings */}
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
                      <button
                        style={menuItemBtn(busy)}
                        disabled={busy}
                        role="menuitem"
                        onClick={() => {
                          setMoreOpen(false)
                          setAskText(voiceContext)
                          setAskMode('note')
                        }}
                      >
                        <span>{voiceContext.trim() ? 'Edit context note…' : 'Type context note…'}</span>
                      </button>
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
            (() => {
              const hostedBlocked = Boolean(lassoHostedBlockedReason(frame.destination, frame.prefs.allowHostedCaptures))
              const destText = formatLassoDestination(frame.destination)
              const badgeStyle: CSSProperties = {
                fontSize: 10.5,
                fontFamily: 'var(--font-mono)',
                padding: '2px 7px',
                borderRadius: 'var(--r-round)',
                border: 'none',
                background: hostedBlocked ? 'var(--c-amber-soft)' : 'var(--c-inset)',
                color: hostedBlocked ? 'var(--c-amber-text)' : 'var(--c-text-dim)',
                maxWidth: 210,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                cursor: hostedBlocked ? 'pointer' : 'default'
              }
              return hostedBlocked ? (
                <button
                  style={badgeStyle}
                  data-testid="lasso-destination-badge"
                  onClick={() => window.beacon?.lasso.openSettings()}
                  title={`Blocked: ${destText} is hosted and "Send screen captures to hosted models" is off. Click to open Settings → Screen Lasso.`}
                >
                  {destText}
                </button>
              ) : (
                <span
                  style={badgeStyle}
                  data-testid="lasso-destination-badge"
                  title={`Destination: ${destText}`}
                >
                  {destText}
                </span>
              )
            })()
          ) : null}
          </div>
          {askMode === 'none' ? (
            <div style={annotBarStyle} role="toolbar" aria-label="Screenshot annotation tools" data-testid="lasso-annot-bar">
              {ANNOT_TOOLS.map((t) => (
                <button
                  key={t.id}
                  style={annotToolBtn(annotTool === t.id, busy)}
                  disabled={busy}
                  onClick={() => {
                    if (textDraft) commitTextDraft()
                    setAnnotTool(t.id)
                  }}
                  aria-label={t.label}
                  aria-pressed={annotTool === t.id}
                  title={t.title}
                  data-testid={`lasso-annot-${t.id}`}
                >
                  <AnnotToolGlyph tool={t.id} />
                </button>
              ))}
              <span style={dividerStyle} aria-hidden="true" />
              {LASSO_ANNOTATION_COLORS.map((c) => (
                <button
                  key={c.id}
                  style={swatchBtn(c.cssVar, annotColor === c.id, busy)}
                  disabled={busy}
                  onClick={() => setAnnotColor(c.id)}
                  aria-label={c.label}
                  aria-pressed={annotColor === c.id}
                  title={c.label}
                  data-testid={`lasso-color-${c.id}`}
                />
              ))}
              <span style={dividerStyle} aria-hidden="true" />
              {(() => {
                const undoDisabled = busy || annotations.length === 0
                return (
                  <button
                    style={annotToolBtn(false, undoDisabled)}
                    disabled={undoDisabled}
                    onClick={() => setAnnotations((prev) => prev.slice(0, -1))}
                    aria-label="Undo last annotation"
                    title="Undo last annotation (⌘Z)"
                    data-testid="lasso-annot-undo"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="9 14 4 9 9 4" />
                      <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
                    </svg>
                  </button>
                )
              })()}
              {annotations.length > 0 ? (
                <button
                  style={chipBtn(false, busy)}
                  disabled={busy}
                  onClick={() => {
                    setTextDraft(null)
                    setAnnotations([])
                  }}
                  title="Clear all annotations"
                  data-testid="lasso-annot-clear"
                >
                  Clear ({annotations.length})
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
