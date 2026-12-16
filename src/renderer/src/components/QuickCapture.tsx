import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { SessionSummary } from '@shared/ipc'
import {
  EMPTY_START_FORM,
  computerTaskStartBody,
  isNeedsApp,
  pickerRows,
  startFormError,
  type DoorRefusal,
  type StartForm
} from '@shared/computer-door'
import {
  buildActContextCaption,
  formatLassoDestination,
  type LassoDestination,
  type LassoHandoff,
  type LassoRect,
  type LassoReplyDelivery
} from '@shared/lasso'
import { screenAccessHint, screenshotFilename, type CaptureSourcesResult } from '@shared/capture'
import {
  CAPTURE_DEFAULT_TARGET,
  CAPTURE_NEW_TARGET,
  CAPTURE_TARGET_KEY,
  captureCanSend,
  captureTargets,
  escClosesBox,
  restoreAfterFailedSend,
  storedCaptureTarget
} from '@shared/quick-capture'
import { BEACON_GATEWAY, LASSO_GATEWAY } from '@shared/session-sources'
import { sendUploads, stagedScreenshot, stageFiles, UploadError, type PendingFile } from '../attachments-io'
import { Icon } from './Icon'

// Quick Capture (Makeover Slice 10, Track C #4) — the spotlight-style mini composer the
// ⌘⇧Space/Ctrl+Shift+Space global hotkey summons. Sends through the SAME chat:send path (cache +
// outbox + durable re-key), streams the reply inline, Esc hides, ⏎ sends, "Open in Beacon"
// focuses the main window on the session. Rendered when the window loads with #capture.
//
// It carries more than text (@shared/quick-capture): ⌘V of files or an image, files from a picker,
// and a screenshot, all staged as chips and sent on the main composer's upload path. The target
// can be a new conversation. Dropping a file from another app is not offered: clicking that app
// takes focus, and this window hides when it loses focus.


const shell: CSSProperties = {
  height: '100vh',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  padding: 14,
  background: 'var(--c-base)',
  border: '1px solid var(--c-line-bright)',
  borderRadius: 'var(--r-4)',
  overflow: 'hidden'
}
const inputRow: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10 }
const textArea: CSSProperties = {
  flex: 1,
  resize: 'none',
  background: 'var(--c-inset)',
  color: 'var(--c-text)',
  border: '1px solid var(--c-line)',
  borderRadius: 'var(--r-3)',
  padding: '9px 12px',
  font: 'inherit',
  outline: 'none'
}
const replyBox: CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflowY: 'auto',
  fontSize: 13,
  lineHeight: 1.5,
  color: 'var(--c-text)',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  background: 'var(--c-raise)',
  border: '1px solid var(--c-line)',
  borderRadius: 'var(--r-3)',
  padding: '9px 12px'
}
const footRow: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  fontSize: 11,
  color: 'var(--c-text-faint)'
}
const selectStyle: CSSProperties = {
  fontSize: 11,
  padding: '3px 7px',
  borderRadius: 'var(--r-2)',
  border: '1px solid var(--c-line)',
  background: 'var(--c-inset)',
  color: 'var(--c-text-dim)',
  font: 'inherit',
  maxWidth: 220
}
const linkBtn: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  fontSize: 11,
  padding: '3px 9px',
  borderRadius: 'var(--r-2)',
  border: '1px solid var(--c-line)',
  background: 'transparent',
  color: 'var(--c-arc)',
  cursor: 'pointer',
  font: 'inherit'
}

const toolBtn = (disabled = false): CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  fontSize: 11,
  padding: '3px 8px',
  borderRadius: 'var(--r-2)',
  border: '1px solid var(--c-line)',
  background: 'transparent',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text-dim)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  font: 'inherit'
})
const chip: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  maxWidth: 190,
  padding: '3px 7px',
  fontSize: 11,
  color: 'var(--c-text)',
  background: 'var(--c-inset)',
  border: '1px solid var(--c-line)',
  borderRadius: 'var(--r-2)'
}
const noteStyle: CSSProperties = { fontSize: 11, color: 'var(--c-warn-text)', lineHeight: 1.4 }
const pickerBox: CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflowY: 'auto',
  background: 'var(--c-raise)',
  border: '1px solid var(--c-line)',
  borderRadius: 'var(--r-3)',
  padding: 8
}
const sourceBtn = (disabled = false): CSSProperties => ({
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  padding: 5,
  border: '1px solid var(--c-line)',
  borderRadius: 'var(--r-2)',
  background: 'var(--c-inset)',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text-dim)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  font: 'inherit',
  fontSize: 11,
  textAlign: 'left',
  minWidth: 0
})

export function QuickCapture() {
  const [draft, setDraft] = useState('')
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [target, setTarget] = useState(CAPTURE_DEFAULT_TARGET)
  const [started, setStarted] = useState<string | null>(null)
  const [reply, setReply] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [sending, setSending] = useState(false)
  const [files, setFiles] = useState<PendingFile[]>([])
  const [note, setNote] = useState('')
  const [copiedReply, setCopiedReply] = useState(false)
  const [lassoDest, setLassoDest] = useState<LassoDestination | null>(null)
  // Phase 3 Box-to-Act (approval-gated Computer Use) state
  const [actMode, setActMode] = useState(false)
  const [actForm, setActForm] = useState<StartForm>(EMPTY_START_FORM)
  const [actRegion, setActRegion] = useState<LassoRect | undefined>(undefined)
  const [actSkill, setActSkill] = useState<string | undefined>(undefined)
  const [actApps, setActApps] = useState<string[]>([])
  const [actRefusal, setActRefusal] = useState<DoorRefusal | null>(null)
  const [actBusy, setActBusy] = useState(false)
  // The screenshot picker: null = closed; `sources` null = still listing.
  const [picker, setPicker] = useState<{ sources: CaptureSourcesResult | null; busy: boolean } | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const targetRef = useRef(target)
  const sendingRef = useRef(sending)
  const seenHandoffIds = useRef<Set<string>>(new Set())
  const replyTextRef = useRef('')
  const stagedFromLassoRef = useRef(false)
  const targetReadyPromiseRef = useRef<Promise<void>>(Promise.resolve())
  const activeAutoCopyRef = useRef<{ label: string; delivery: LassoReplyDelivery; notifyOnCopy: boolean } | null>(null)
  const doneWaitingMessageRef = useRef(false)
  useEffect(() => {
    targetRef.current = target
  }, [target])
  useEffect(() => {
    sendingRef.current = sending
  }, [sending])

  // Session choices + last-used target; refresh whenever the mini window regains focus.
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    const load = (): void => {
      void b.sessions.list().then(setSessions).catch(() => undefined)
      inputRef.current?.focus()
    }
    targetReadyPromiseRef.current = b.settings
      .get(CAPTURE_TARGET_KEY)
      .then((v) => {
        // Never overwrite target if a send already started on a resolved target.
        if (sendingRef.current) return
        const stored = storedCaptureTarget(v)
        targetRef.current = stored
        setTarget(stored)
      })
      .catch(() => undefined)
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [])

  // Ride the broadcast stream; render only the chosen session's reply.
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    const flushAutoCopy = (sessionId: string): void => {
      const pending = activeAutoCopyRef.current
      if (!pending || (pending.delivery !== 'silent-copy' && pending.delivery !== 'quick-capture-copy')) return
      const finalText = replyTextRef.current.trim()
      if (!finalText) return
      activeAutoCopyRef.current = null
      doneWaitingMessageRef.current = false
      void b.lasso
        .copyReply({
          text: finalText,
          label: pending.label,
          sessionId,
          notify: pending.notifyOnCopy
        })
        .then((res) => {
          if (res.ok) setCopiedReply(true)
        })
        .catch(() => undefined)
    }
    const off = b.chat.onStream((f) => {
      if (!('sessionId' in f) || f.sessionId !== targetRef.current) return
      if (f.kind === 'delta') {
        setStreaming(true)
        replyTextRef.current += f.content
        setReply((r) => r + f.content)
      } else if (f.kind === 'message' && f.role === 'assistant' && typeof f.content === 'string' && f.content.trim()) {
        // Non-streamed or final consolidated assistant message: capture text so auto-copy works
        // even when a provider/daemon sends chat_message instead of (or after) chat_delta frames.
        replyTextRef.current = f.content
        setReply(f.content)
        if (doneWaitingMessageRef.current) {
          flushAutoCopy(f.sessionId)
        }
      } else if (f.kind === 'message' && f.role === 'system' && typeof f.content === 'string' && f.content.trim()) {
        // Upload / turn refusals from Prometheus arrive as a system chat_message with no chat_done.
        setStreaming(false)
        doneWaitingMessageRef.current = false
        const msg = f.content.trim()
        setNote(msg)
        const pending = activeAutoCopyRef.current
        if (pending) {
          activeAutoCopyRef.current = null
          if (pending.delivery === 'silent-copy') {
            void b.lasso
              .copyReply({
                text: '',
                label: pending.label,
                sessionId: f.sessionId,
                notify: pending.notifyOnCopy,
                error: msg
              })
              .catch(() => undefined)
          }
        }
      } else if (f.kind === 'done') {
        setStreaming(false)
        if (replyTextRef.current.trim()) {
          flushAutoCopy(f.sessionId)
        } else if (activeAutoCopyRef.current) {
          doneWaitingMessageRef.current = true
        }
      } else if (f.kind === 'error') {
        // A turn that died says so here too; without this the caret blinks forever.
        setStreaming(false)
        doneWaitingMessageRef.current = false
        const errMsg = f.hint ? `${f.message} ${f.hint}` : f.message
        setNote(errMsg)
        const pending = activeAutoCopyRef.current
        if (pending) {
          activeAutoCopyRef.current = null
          if (pending.delivery === 'silent-copy') {
            void b.lasso
              .copyReply({
                text: '',
                label: pending.label,
                sessionId: f.sessionId,
                notify: pending.notifyOnCopy,
                error: errMsg
              })
              .catch(() => undefined)
          }
        }
      }
    })
    return off
  }, [])

  // The file picker's answer gives the hold back, whichever answer it is. Main also drops the
  // hold when this window is focused again, but a picker that never took focus would leave it
  // armed, and the box would then sit over the next app clicked for up to two minutes.
  useEffect(() => {
    const input = fileInputRef.current
    if (!input) return
    const release = (): void => window.beacon?.capture.hold(false)
    input.addEventListener('cancel', release)
    input.addEventListener('change', release)
    return () => {
      input.removeEventListener('cancel', release)
      input.removeEventListener('change', release)
    }
  }, [])

  const addFiles = async (list: FileList | File[]): Promise<void> => {
    const { ok, note: refused } = await stageFiles(list)
    setNote(refused)
    if (ok.length > 0) setFiles((prev) => [...prev, ...ok])
    inputRef.current?.focus()
  }

  const pickFiles = (): void => {
    // The picker takes focus, and this window hides when it loses focus: ask main to hold it up.
    // The hold is given back when the picker answers (the effect above), when focus returns, and
    // after two minutes whatever happens.
    window.beacon?.capture.hold(true)
    fileInputRef.current?.click()
  }

  const openPicker = (): void => {
    const b = window.beacon
    if (!b) return
    setNote('')
    setPicker({ sources: null, busy: false })
    void b.screenshot
      .sources()
      .then((sources) => setPicker((p) => (p ? { ...p, sources } : p)))
      .catch(() => {
        setPicker(null)
        setNote('Could not list what can be captured. Try again.')
      })
  }

  const shoot = (sourceId: string): void => {
    const b = window.beacon
    if (!b || picker?.busy) return
    setPicker((p) => (p ? { ...p, busy: true } : p))
    // Main hides this window for the shot and shows it again; the state here rides through.
    void b.capture
      .shot(sourceId)
      .then((r) => {
        if (!r.ok) {
          setNote(r.error)
          setPicker((p) => (p ? { ...p, busy: false } : p))
          return
        }
        setFiles((prev) => [...prev, stagedScreenshot(r.base64, r.mimeType, screenshotFilename(Date.now(), r.mimeType))])
        setNote('')
        setPicker(null)
        inputRef.current?.focus()
      })
      .catch(() => {
        setNote('The capture failed. Try again.')
        setPicker((p) => (p ? { ...p, busy: false } : p))
      })
  }

  const sendPayload = async (rawText: string, staged: PendingFile[], fromLasso = stagedFromLassoRef.current): Promise<void> => {
    if (!captureCanSend(rawText, staged.length, sendingRef.current)) return
    const b = window.beacon
    if (!b) return
    const text = rawText.trim()
    sendingRef.current = true
    setSending(true)
    setNote('')
    setCopiedReply(false)
    try {
      // Wait for initial stored target load before reading targetRef on cold-start auto-send.
      await targetReadyPromiseRef.current

      // Re-verify hosted-model guard right before uploading a Lasso-staged screenshot so
      // switching Prometheus profiles or disabling allowHostedCaptures cannot bypass the guard.
      if (staged.length > 0 && fromLasso) {
        const guard = await b.lasso.checkHostedGuard().catch(() => null)
        if (guard?.destination) setLassoDest(guard.destination)
        if (!guard || !guard.allowed) {
          const msg =
            guard?.error ??
            'Sending screen captures to hosted models is disabled. Enable it in Settings → Screen Lasso.'
          setNote(msg)
          const pending = activeAutoCopyRef.current
          if (pending?.delivery === 'silent-copy') {
            activeAutoCopyRef.current = null
            void b.lasso.copyReply({ text: '', label: pending.label, notify: pending.notifyOnCopy, error: msg }).catch(() => undefined)
          }
          return
        }
      }

      let sessionId = targetRef.current
      if (fromLasso || sessionId === CAPTURE_NEW_TARGET) {
        // Screen Lasso mints its own `lasso:<uuid>` session (LA badge + Lasso filter chip in the
        // sidebar) instead of piling into the undeclared `desktop:quick` bucket; regular Quick
        // Capture keeps `beacon:<uuid>` when starting a new conversation (@shared/session-sources).
        const gateway = fromLasso ? LASSO_GATEWAY : BEACON_GATEWAY
        const res = (await b.daemon.write('/api/sessions', { gateway }, 'POST').catch(() => null)) as { session_id?: string } | null
        if (!res?.session_id) {
          // Nothing was cleared: the text and the files are still here to send again.
          const msg = 'Could not start a new conversation. Open Beacon to see whether it is connected, then try again.'
          setNote(msg)
          const pending = activeAutoCopyRef.current
          if (pending?.delivery === 'silent-copy') {
            activeAutoCopyRef.current = null
            void b.lasso.copyReply({ text: '', label: pending.label, notify: pending.notifyOnCopy, error: msg }).catch(() => undefined)
          }
          return
        }
        sessionId = res.session_id
        targetRef.current = sessionId
        setStarted(sessionId)
        setTarget(sessionId)
      }
      replyTextRef.current = ''
      doneWaitingMessageRef.current = false
      setReply('')
      setStreaming(true)
      setDraft('')
      setFiles([])
      setPicker(null)
      stagedFromLassoRef.current = false
      if (!fromLasso) {
        setLassoDest(null)
        void b.settings.set(CAPTURE_TARGET_KEY, sessionId).catch(() => undefined)
      }
      try {
        if (staged.length > 0) await sendUploads((req) => b.chat.upload(req), sessionId, staged, text)
        else {
          // chat.send does not throw for "not connected" or a refused send: it says so in its answer.
          const res = await b.chat.send({ sessionId, message: text, clientMsgId: crypto.randomUUID() })
          if (res.status === 'not-connected') throw new Error('not connected')
          if (res.error) throw new Error(res.error)
        }
        if (fromLasso) setLassoDest(null)
      } catch (err) {
        // Put back what did NOT go: files already sent are not offered again (a retry would send
        // them twice), and whatever was typed or attached while this was going out is kept.
        const sent = err instanceof UploadError ? err.sent : 0
        setStreaming(false)
        setDraft((cur) => restoreAfterFailedSend(text, staged, sent, { draft: cur, files: [] }).draft)
        setFiles((cur) => restoreAfterFailedSend(text, staged, sent, { draft: '', files: cur }).files)
        if (fromLasso && sent < staged.length) stagedFromLassoRef.current = true
        const why = err instanceof Error ? err.message : String(err)
        const msg = sent > 0 ? `${sent} of ${staged.length} files went, then: ${why}. The rest are back in the box.` : `Not sent: ${why}`
        setNote(msg)
        const pending = activeAutoCopyRef.current
        if (pending?.delivery === 'silent-copy') {
          activeAutoCopyRef.current = null
          void b.lasso.copyReply({ text: '', label: pending.label, sessionId, notify: pending.notifyOnCopy, error: msg }).catch(() => undefined)
        }
      }
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const send = async (): Promise<void> => {
    await sendPayload(draft, files)
  }

  // Receive Screen Lasso handoffs (both live pushes and any queued handoff from cold-start).
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    const applyHandoff = (h: LassoHandoff | null): void => {
      if (!h || seenHandoffIds.current.has(h.id)) return
      seenHandoffIds.current.add(h.id)
      const shot = stagedScreenshot(h.base64, h.mimeType, h.filename)
      stagedFromLassoRef.current = true
      setPicker(null)
      setNote('')
      setCopiedReply(false)
      setActRefusal(null)
      setLassoDest(h.destination ?? null)
      if (h.mode === 'act') {
        setActMode(true)
        setActForm({ goal: h.prompt, text: '', app: '' })
        setActRegion(h.region)
        setActSkill(h.skillName)
        setFiles([shot])
        setReply('')
        setStreaming(false)
        void b.computer
          .listApps()
          .then((res) => {
            if (res.ok) setActApps(pickerRows(res.value?.apps ?? []))
            else setActRefusal(res.refusal)
          })
          .catch(() => undefined)
        return
      }
      setActMode(false)
      if (h.autoSend) {
        activeAutoCopyRef.current =
          h.delivery === 'silent-copy' || h.delivery === 'quick-capture-copy'
            ? { label: h.label, delivery: h.delivery, notifyOnCopy: h.notifyOnCopy !== false }
            : null
        setDraft(h.prompt)
        setFiles([shot])
        void sendPayload(h.prompt, [shot], true)
      } else {
        activeAutoCopyRef.current = null
        replyTextRef.current = ''
        setReply('')
        setStreaming(false)
        setDraft(h.prompt)
        setFiles([shot])
        inputRef.current?.focus()
      }
    }
    const off = b.capture.onHandoff(applyHandoff)
    // Wait for initial target session load before draining cold-start pending handoff.
    void targetReadyPromiseRef.current.then(() => b.capture.pendingHandoff()).then(applyHandoff).catch(() => undefined)
    return off
  }, [])

  const startActTask = async (): Promise<void> => {
    const b = window.beacon
    if (!b || actBusy) return
    const formErr = startFormError(actForm)
    if (formErr) {
      setNote(formErr)
      return
    }
    setActBusy(true)
    setNote('')
    setActRefusal(null)
    try {
      await targetReadyPromiseRef.current
      if (files.length > 0 && stagedFromLassoRef.current) {
        const guard = await b.lasso.checkHostedGuard().catch(() => null)
        if (guard?.destination) setLassoDest(guard.destination)
        if (!guard || !guard.allowed) {
          setNote(
            guard?.error ??
              'Sending screen captures to hosted models is disabled. Enable it in Settings → Screen Lasso.'
          )
          return
        }
      }
      let sessionId = targetRef.current
      const actFromLasso = stagedFromLassoRef.current || Boolean(actRegion)
      if (actFromLasso || sessionId === CAPTURE_NEW_TARGET) {
        const gateway = actFromLasso ? LASSO_GATEWAY : BEACON_GATEWAY
        const res = (await b.daemon.write('/api/sessions', { gateway }, 'POST').catch(() => null)) as {
          session_id?: string
        } | null
        if (!res?.session_id) {
          setNote('Could not start a new conversation. Open Beacon to verify your connection.')
          return
        }
        sessionId = res.session_id
        targetRef.current = sessionId
        setStarted(sessionId)
        setTarget(sessionId)
      }
      if (!actFromLasso) {
        void b.settings.set(CAPTURE_TARGET_KEY, sessionId).catch(() => undefined)
      }
      // Upload the cropped box screenshot as visual context before starting the gated computer-use task.
      if (files.length > 0) {
        const caption = buildActContextCaption(actRegion, actForm.goal, actSkill)
        await sendUploads((req) => b.chat.upload(req), sessionId, files, caption)
      }
      const res = await b.computer.startTask(computerTaskStartBody(actForm, sessionId))
      if (res.ok) {
        stagedFromLassoRef.current = false
        setLassoDest(null)
        setFiles([])
        setActMode(false)
        setActForm(EMPTY_START_FORM)
        // Hand focus to Beacon's main window on this session so ProgressPane + SecurityGate approval cards run live.
        b.capture.openMain(sessionId)
      } else if (isNeedsApp(res.refusal)) {
        setActApps(pickerRows(res.refusal.options))
        setActRefusal(res.refusal)
      } else {
        setActRefusal(res.refusal)
      }
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err))
    } finally {
      setActBusy(false)
    }
  }

  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter' && !e.shiftKey && e.target === inputRef.current) {
      // Not while an input method is composing, and only the first press of a held key.
      if (e.nativeEvent.isComposing) return
      e.preventDefault()
      if (!e.repeat) void send()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      // Esc backs out of the screenshot picker first, then closes the box.
      if (picker) return setPicker(null)
      // Closing destroys this window, and a send is a loop running in it: wait for it.
      if (!escClosesBox(sending)) return setNote('Still sending. Esc closes the box once it has gone.')
      // Destroys this window (a renderer window.close() never reaches main's cancelable 'close';
      // measured on Electron 33 — scripts/electron-close-semantics-probe.js). Right for a transient
      // box: the next toggle recreates it with a fresh, empty field.
      window.close()
    }
  }

  const hint = picker?.sources ? screenAccessHint(picker.sources.access) : ''
  const actFormErr = startFormError(actForm)
  return (
    <div style={shell} onKeyDown={onKey}>
      {lassoDest ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '4px 9px',
            borderRadius: 'var(--r-2)',
            background: lassoDest.isHosted ? 'var(--c-amber-soft)' : 'var(--c-inset)',
            border: '1px solid var(--c-line)',
            fontSize: 11,
            fontFamily: 'var(--font-mono)',
            color: lassoDest.isHosted ? 'var(--c-amber-text)' : 'var(--c-text-dim)'
          }}
          data-testid="quick-capture-lasso-destination"
        >
          <span>Destination: {formatLassoDestination(lassoDest)}</span>
        </div>
      ) : null}
      {actMode ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>
              Computer Use · approval-gated{actSkill ? ` · ${actSkill}` : ''}
            </span>
            <button
              style={toolBtn(actBusy)}
              disabled={actBusy}
              onClick={() => {
                setActMode(false)
                setDraft(actForm.goal)
              }}
            >
              Switch to Chat
            </button>
          </div>
          <input
            type="text"
            style={{ ...textArea, flex: 'none', padding: '7px 10px', fontSize: 12 }}
            value={actForm.goal}
            disabled={actBusy}
            onChange={(e) => setActForm((f) => ({ ...f, goal: e.target.value }))}
            placeholder="Goal (e.g. Fill out the highlighted form)"
            aria-label="Computer use goal"
          />
          <input
            type="text"
            style={{ ...textArea, flex: 'none', padding: '7px 10px', fontSize: 12 }}
            value={actForm.text}
            disabled={actBusy}
            onChange={(e) => setActForm((f) => ({ ...f, text: e.target.value }))}
            placeholder="Optional text to type (kept separate from goal)"
            aria-label="Text to type"
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <select
              style={{ ...selectStyle, flex: 1, maxWidth: 'none', padding: '6px 8px', fontSize: 12 }}
              value={actForm.app}
              disabled={actBusy}
              onChange={(e) => setActForm((f) => ({ ...f, app: e.target.value }))}
              aria-label="Target application"
            >
              <option value="">Use bound app (or ask)</option>
              {actApps.map((appName) => (
                <option key={appName} value={appName}>
                  {appName}
                </option>
              ))}
            </select>
            <button
              style={{
                padding: '6px 12px',
                borderRadius: 'var(--r-2)',
                border: `1px solid ${actBusy || actFormErr ? 'var(--c-line)' : 'var(--sang)'}`,
                background: actBusy || actFormErr ? 'var(--c-inset)' : 'var(--sang)',
                color: actBusy || actFormErr ? 'var(--c-text-faint)' : 'var(--on-sang)',
                cursor: actBusy || actFormErr ? 'not-allowed' : 'pointer',
                font: 'inherit',
                fontSize: 12,
                fontWeight: 600,
                whiteSpace: 'nowrap'
              }}
              disabled={actBusy || actFormErr !== null}
              onClick={() => void startActTask()}
            >
              {actBusy ? 'Starting…' : 'Run with approvals'}
            </button>
          </div>
          {actRefusal ? (
            <div style={{ fontSize: 11, color: 'var(--c-warn-text)', lineHeight: 1.45 }} role="status">
              <div>{actRefusal.message}</div>
              {actRefusal.describes ? <div style={{ color: 'var(--c-text-dim)' }}>{actRefusal.describes}</div> : null}
            </div>
          ) : (
            <div style={{ fontSize: 11, color: 'var(--c-text-dim)', lineHeight: 1.4 }}>
              Every click or keystroke will prompt for your approval in Beacon before anything runs.
            </div>
          )}
        </div>
      ) : (
        <div style={inputRow}>
          <span style={{ color: 'var(--c-arc)', display: 'inline-flex', flexShrink: 0 }} aria-hidden>
            <Icon name="zap" size={16} />
          </span>
          <textarea
            ref={inputRef}
            style={textArea}
            rows={2}
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={(e) => {
              const pasted = Array.from(e.clipboardData.files)
              if (pasted.length > 0) {
                e.preventDefault()
                void addFiles(pasted)
              }
            }}
            placeholder="Ask Prometheus…  (Enter to send · ⌘V adds a copied file or image · Esc to hide)"
            spellCheck={false}
            aria-label="Message"
          />
        </div>
      )}

      {files.length > 0 ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label="Attached">
          {files.map((f, i) => (
            <span style={chip} key={`${f.name}:${i}`} title={f.name}>
              {f.isImage ? <img src={f.dataUrl} alt="" style={{ maxHeight: 22, maxWidth: 36, borderRadius: 3, display: 'block' }} /> : <Icon name="paperclip" size={11} />}
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
              <button
                aria-label={`Remove ${f.name}`}
                onClick={() =>
                  setFiles((prev) => {
                    const next = prev.filter((_, j) => j !== i)
                    if (next.length === 0) {
                      stagedFromLassoRef.current = false
                      setLassoDest(null)
                    }
                    return next
                  })
                }
                style={{ background: 'transparent', border: 'none', color: 'var(--c-text-dim)', cursor: 'pointer', padding: 0, font: 'inherit', lineHeight: 1 }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}

      {/* Always mounted, so a screen reader hears the text arrive. */}
      <div style={note ? noteStyle : { display: 'none' }} role="status">
        {note}
      </div>

      {picker ? (
        <div style={pickerBox} role="group" aria-label="Capture a screenshot">
          {!picker.sources ? (
            <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>Listing screens…</div>
          ) : hint ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
              <div style={{ fontSize: 12, color: 'var(--c-text)' }}>{hint}</div>
              <button style={toolBtn()} onClick={() => window.beacon?.screenshot.openSettings()}>
                Open System Settings
              </button>
            </div>
          ) : picker.sources.sources.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>Nothing to capture was found.</div>
          ) : (
            <>
              <div style={{ fontSize: 11, color: 'var(--c-text-faint)', marginBottom: 6 }}>
                {picker.busy ? 'Capturing…' : 'Pick what to capture. This box steps out of the picture.'}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 6 }}>
                {picker.sources.sources.map((s) => (
                  <button key={s.id} style={sourceBtn(picker.busy)} disabled={picker.busy} onClick={() => shoot(s.id)} title={`Capture ${s.name}`}>
                    {s.thumbDataUrl ? <img src={s.thumbDataUrl} alt="" style={{ width: '100%', borderRadius: 3, display: 'block' }} /> : null}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      ) : reply || streaming ? (
        <div style={replyBox}>
          {reply}
          {streaming ? <span className="caret" /> : null}
        </div>
      ) : null}

      <div style={footRow}>
        <select style={selectStyle} value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Send to" title="Send to">
          {captureTargets(sessions, target, undefined, started).map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
        <button style={toolBtn()} onClick={pickFiles} title="Attach files" aria-label="Attach files">
          <Icon name="paperclip" size={12} />
        </button>
        <button
          style={toolBtn()}
          onClick={() => (picker ? setPicker(null) : openPicker())}
          title="Attach a screenshot"
          aria-label="Attach a screenshot"
          aria-pressed={picker !== null}
        >
          <Icon name="camera" size={12} />
        </button>
        <span style={{ flex: 1 }} />
        {reply.trim().length > 0 ? (
          <button
            style={linkBtn}
            onClick={() => {
              void navigator.clipboard.writeText(reply).then(() => {
                setCopiedReply(true)
                setTimeout(() => setCopiedReply(false), 1800)
              })
            }}
          >
            {copiedReply ? 'Copied' : 'Copy reply'}
          </button>
        ) : null}
        {target !== CAPTURE_NEW_TARGET ? (
          <button style={linkBtn} onClick={() => window.beacon?.capture.openMain(target)}>
            Open in Beacon <Icon name="chevron-right" size={11} />
          </button>
        ) : null}
      </div>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files) void addFiles(e.target.files)
          e.target.value = ''
        }}
      />
    </div>
  )
}
