import { approveTooSoon, refusalWords, type ApprovalSurface } from '@shared/approval-critical'
import { HOME_TARGET, type FileOffer } from '@shared/os-entry'
import { OfferedFilesDialog } from './OfferedFilesDialog'
import { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect, type CSSProperties } from 'react'
import type { ApprovalDecision, ApprovalRequest, SessionSummary } from '@shared/ipc'
import {
  VOICE_SESSION_ID,
  float32ToPcm16At16k,
  parseVoiceOutcome,
  pcm16ToBase64,
  type VoiceOutcome
} from '@shared/voice'
import { startVoiceCapture, type VoiceCapture } from '../voice-capture'
import { startHandsFreeCapture, type HandsFreeCapture } from '../hands-free-capture'
import { VoiceOverlay } from './VoiceOverlay'
import { ToastStack } from './ToastStack'
import { dismissToast, pushToast, replyToastMessage, type Toast } from '@shared/toasts'
import { chunkLevel } from '@shared/voice-overlay'
import { handsFreeLabel, handsFreeReduce, initialHandsFree, speechEndToPcm16Base64, type HandsFreeEvent, type HandsFreeState } from '@shared/hands-free'
import { initialPlayback, outcomeFromDone, partialSpeechNotice, playbackIdle, playbackReduce, playbackStart, type PlaybackState, type VoiceStreamEvent } from '@shared/voice-stream'
import { wavBase64ToBlobUrl } from '@shared/voice'
import { VOICE_CHECKING_NOTICE, ipcErrorMessage } from '@shared/voice-gate'
import {
  DEVICE_VOICE_LATE_NOTICE,
  DEVICE_VOICE_NOTICE,
  DEVICE_VOICE_WAIT_MS,
  PTT_MIN_MS,
  VOICE_DEVICE_FALLBACK_KEY,
  VOICE_HANDS_FREE_KEY,
  VOICE_PTT_KEY,
  parseDeviceFallback,
  parseHandsFree,
  parsePttKey,
  pttKeyLabel,
  pttOpenDelayMs,
  pttReduce,
  pressModifiers,
  shouldUseDeviceVoice,
  type PttPhase
} from '@shared/voice-prefs'
import { speakable, speechText } from '@shared/speech-text'
import { needsPinMigration, pinBody, pinFailureNotice } from '@shared/session-pins'
import {
  dictationLanded,
  parseDictationOutcome,
  DICTATION_MOVED_NOTICE,
  type DictationOutcome
} from '@shared/dictation'
import type { GatewayEvent } from '@shared/gateway-events'
import { applyApprovalFrame, isCardOnly, isRowCardOnly } from '@shared/approval-push'
import { useApprovalCriticalAdvertised } from '../approval-critical-store'
import { BEACON_GATEWAY } from '@shared/session-sources'
import { SearchOverlay } from './SearchOverlay'
import type { SearchSummaryHit } from '@shared/search'
import { plainSnippet } from '@shared/search'
import { ArtifactsPanel } from './ArtifactsPanel'
import { WikiPanel } from './WikiPanel'
import { Sidebar } from './Sidebar'
import { ChatShell } from './ChatShell'
import { openMakeOwner } from './OwnerOnlyNote'
import { ExecApprovalCard } from './ExecApprovalCard'
import { HomeApprovalCard } from './HomeApprovalCard'
import { HomeResultCard } from './HomeResultCard'
import { HomeAnsweredCard } from './HomeAnsweredCard'
import { useHomeExtensions, refreshHomeCapability } from '../home-capability-store'
import { showHomeCard } from '@shared/home-capability'
import { coerceResolved, droppedHomeApprovals, type Resolution } from '@shared/home-answered'
import { cannotApproveLine, endedLine, notResolvedLine } from '@shared/approval-refusal'
import { NavRail } from './NavRail'
import { StubPanel } from './StubPanel'
import { ToolCallFeed } from './ToolCallFeed'
import { ActivityFeed } from './ActivityFeed'
import { StatusPanel } from './StatusPanel'
import { GymPanel } from './GymPanel'
import { BotsPanel } from './BotsPanel'
import { SessionsPanel } from './SessionsPanel'
import { ConfigPanel } from './ConfigPanel'
import { FilesPanel } from './FilesPanel'
import { CheckpointsPanel } from './CheckpointsPanel'
import { DocumentsPanel } from './DocumentsPanel'
import { CodingPanel } from './CodingPanel'
import { LoopManagerPanel } from './LoopManagerPanel'
import { HandoffsPanel } from './HandoffsPanel'
import { BlackboardPanel } from './BlackboardPanel'
import { IntegrationsPanel } from './IntegrationsPanel'
import { EmbedWorkspaceSurface } from './EmbedWorkspaceView'
import { usePromotedEmbeds } from '../integrations-embed-store'
import { BoardPanel } from './BoardPanel'
import { SkillsPanel } from './SkillsPanel'
import { GatewayStoreProvider } from '../gateway-store'
import { ComputerEmergencyStop } from './ComputerEmergencyStop'
import { PreviewProvider, usePreview } from '../preview-store'
import { PreviewPane } from './PreviewPane'
import { ComposeRelay } from '../browser/ComposeRelay'
import { BrowserHostRelay } from '../browser/BrowserHostRelay'
import { PaneLinkRelay } from '../browser/PaneLinkRelay'
import type { ComposerInsert } from '@shared/browser-pane'
import { starters } from '@shared/saved-prompts'
import { useSavedPrompts } from '../saved-prompts-store'
import { SavedPromptsDialog } from './SavedPromptsDialog'
import { asList, type FileEntry, type FileListDTO } from '@shared/daemon-api'
import { SidePanel } from './SidePanel'
import {
  DEFAULT_PANEL_STATE,
  PANEL_OPEN_KEY,
  PANEL_PANE_KEY,
  PANEL_PANES,
  canDock,
  paneInfo,
  panelWidthKey,
  panesSharingWidth,
  paneForChord,
  widthGroupRepresentatives,
  parsePanelState,
  parsePanelWidth,
  showSessions,
  fitSessionListWidth,
  PANEL_DIVIDER_WIDTH,
  RAIL_WIDTH,
  SESSION_LIST_WIDTH,
  SESSION_LIST_WIDTH_SETTING_KEY,
  togglePane as togglePaneState,
  rememberSessionDock,
  recallSessionDock,
  type PanelPane,
  type PanelState,
  type SessionDockMap
} from '@shared/side-panel'
import { Icon } from './Icon'
import { PaneDropZones, type PaneDropZone } from './PaneDropZones'
import { PaneDivider } from './PaneDivider'
import { SubNav } from './SubNav'
import { CodingSurface } from './CodingSurface'
import { CommandPalette, type PaletteCommand } from './CommandPalette'
import { ShortcutSheet } from './ShortcutSheet'
import { MissionHome } from './MissionHome'
import { ChatHome, type HomeStart } from './ChatHome'
import type { PendingFile } from '../attachments-io'
import { noteView } from '../view-trail-store'
import { initialViewHistory, pushViewHistory, stepViewBack, stepViewForward, type ViewHistory } from '@shared/view-history'
import { FONT_PRESET_META } from '@shared/typography'
import { setFontPreset } from '../theme/apply-theme'
import { DEFAULT_VIEW, NAV_VIEWS, groupForView, usesPillRow as usesPillRowIn, viewLabel, type ViewId } from '@shared/views'
import { configTabVisible, homeLabel, navTreeFor, viewInMode, viewVisible } from '@shared/ui-mode'
import { setUiMode, useUiMode } from '../ui-mode-store'
import { TodayHome } from './TodayHome'
import { ErrorBoundary } from './ErrorBoundary'
import { HOME, LAST_SESSION_KEY, beginFromHome, resolveLaunchTarget, type ChatTarget } from '@shared/chat-home'
import { keptToRender, nextKept } from '@shared/kept-panes'
import { TitleRefreshTimers } from '@shared/title-refresh'
import { readSessionSettings, readSettingsChunked, sessionSettingsBatch } from '@shared/settings-batch'
import {
  closePane,
  evenWidths,
  focusPane,
  paneWeights,
  withWidths,
  focusedTarget,
  maxPanesFor,
  openBeside,
  panesMinWidth,
  parseLayout,
  removeSession,
  serializeLayout,
  showIn,
  single,
  visibleSessions,
  SESSION_DRAG_TYPE,
  SPLIT_LAYOUT_KEY,
  type PaneLayout
} from '@shared/split-panes'
import { resolveSessionMode, type ChatMode } from '@shared/composer-controls'
import { isDisclosureOpen, toggleDisclosure, type DisclosureState } from '@shared/approval-disclosure'
import { dropDraftMemory, forgetDraft } from '@shared/drafts'
import { forgetStaged, packStaged, unpackStaged } from '../staged-files-store'
import { trace } from '../ui-trace-client'
import { isOwnerOnlyView } from '@shared/device-role'
import { OwnerOnlyNote, useDeviceRole } from './OwnerOnlyNote'

/** True when a keydown originated in an editable element — global shortcuts must not fire there. */
function inEditable(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
}

/** The connected app: session sidebar + chat — or the Home/landing when no conversation is open.
 *  Mounted only once setup is complete. */
/** The view on screen, kept across a remount (a switch to another Prometheus, a saved connection): switching from the list in the
 *  Chats sidebar leaves you in Chats. A launch, or a reload, opens on DEFAULT_VIEW as before. */
let keptView: ViewId | null = null

/** The badge a put-away approval leaves behind: one line at the top centre, small enough to leave the app usable, and amber so it is not missed. */
const approvalBadge: CSSProperties = { alignSelf: 'center', fontSize: 12, padding: '4px 12px', borderRadius: 999, border: '1px solid var(--c-warn)', background: 'var(--c-raise)', color: 'var(--c-text)', cursor: 'pointer' }

/** How long a card stays up after Prometheus said its request had already ended, so the words saying how are seen. */
const ENDED_HOLD_MS = 6_000

export function MainView() {
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  // Owner of this Prometheus, or an approved device that may only chat (@shared/device-role).
  const role = useDeviceRole()
  // SPLIT PANES (@shared/split-panes): a row of panes, one focused. `active` is the FOCUSED pane's
  // session (null = Home), so everything that already meant "the open conversation" (Send to chat,
  // voice, dictation, the dock, a search jump, Home's first message) follows focus unchanged.
  // The RAW setter. Called only by setActive (every choice: it marks chosenSinceMount), adjustLayout
  // (a session leaving because main opened its own window: not a choice) and launch-restore.
  // scripts/launch-restore-smoke.mjs holds that line.
  const [layout, setActiveState] = useState<PaneLayout>(() => single(HOME))
  const active: ChatTarget = focusedTarget(layout)
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  /** How many panes fit now (computed with the widths, below); read by callbacks. */
  const maxPanesRef = useRef(1)
  /**
   * Has anything chosen what the chat surface shows since mount? Launch-restore FILLS an empty
   * choice; it never overrides one. The list paints before the restore's read of the last session
   * returns, so a row clicked (or New chat pressed) in that gap used to be replaced by the restored
   * session a moment later. Set by the ONE setter everything but the restore goes through — a click,
   * Home, a fork, a Home submit, a notification/deep-link switch, a forget's fallback — so a new
   * caller is covered without having to know this exists. Only the restore uses setActiveState.
   */
  const chosenSinceMount = useRef(false)
  /** "Show this" (a session already in a pane gets focus; anything else replaces the focused pane),
   *  or any other change to the panes (split, close, focus, drop). Every choice comes through here. */
  const setActive = useCallback((target: ChatTarget | ((l: PaneLayout) => PaneLayout)) => {
    chosenSinceMount.current = true
    setActiveState((l) => (typeof target === 'function' ? target(l) : showIn(l, target)))
  }, [])
  /** Not a choice: a session left the screen because main opened it in its own window (including a
   *  window restored at launch). Must not mark the choice, or it would cancel launch-restore. */
  const adjustLayout = useCallback((fn: (l: PaneLayout) => PaneLayout) => setActiveState(fn), [])
  // Per-session Agent|Chat mode memory (Composer-controls, Level 2): in-memory only, so a fresh
  // app launch resets every session to Agent (no cross-launch persistence, by decision).
  const [modeBySession, setModeBySession] = useState<Record<string, ChatMode>>({})
  /** The home screen's first turn, waiting for ChatShell to mount: the text, plus anything the
   *  home composer chose that only a real session can carry (a model, staged attachments). */
  const [pendingInitial, setPendingInitial] = useState<
    { id: string; text: string; files?: PendingFile[]; modelKey?: string | null } | null
  >(null)
  const [unread, setUnread] = useState<Record<string, boolean>>({})
  const [titles, setTitles] = useState<Record<string, string>>({})
  const [pinned, setPinned] = useState<Record<string, boolean>>({})
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([])
  /** Corner notices for things that happened OFF the surface you are looking at. See
   *  @shared/toasts for the rule about what does and does not earn one. */
  const [toasts, setToasts] = useState<Toast[]>([])
  const raiseToast = useCallback((t: Omit<Toast, 'id' | 'at'>) => {
    setToasts((prev) => pushToast(prev, { ...t, id: crypto.randomUUID(), at: Date.now() }))
  }, [])
  /** Sessions already announced, so one arrival raises one toast rather than one per poll. */
  const announced = useRef<Set<string>>(new Set())
  /** The poll runs outside render (like activeRef), so the toast's title comes from a ref. */
  const titlesRef = useRef<Record<string, string>>({})
  /** requestId → the daemon's rejection text for the last resolve attempt (''/absent = none). */
  const [approvalErrors, setApprovalErrors] = useState<Record<string, string>>({})
  /** requestId → the line a worker's request shows once this Beacon has been told it may not approve it (401 not_a_person). */
  const [cannotApprove, setCannotApprove] = useState<Record<string, string>>({})
  /** Home Assistant approvals that were approved and are waiting on, or showing, the server's re-read. */
  const [homeResults, setHomeResults] = useState<ApprovalRequest[]>([])
  /** Home cards that were answered somewhere else (a chat app, another computer): shown as "Answered on …" with no buttons. */
  const [homeAnswered, setHomeAnswered] = useState<{ approval: ApprovalRequest; resolution: Resolution | null; answeredOn: string | null }[]>([])
  // Does the Prometheus Beacon is on advertise Home? The Home card shows only then; any other approval is the generic card.
  const homeExts = useHomeExtensions()
  /** requestId → the line a request shows once Prometheus said it had nothing waiting to answer (a 200 with ok:false): the card is kept, with why, and Approve goes. */
  const [notWaiting, setNotWaiting] = useState<Record<string, string>>({})
  /** Cards whose request ended before the answer reached it (a 410), kept on screen until `until` so their line is read: the next poll
   *  or frame would otherwise take them down at once (Prometheus no longer lists an ended request). */
  const endedHold = useRef(new Map<string, { approval: ApprovalRequest; index: number; until: number }>())
  const withEndedHeld = useCallback((list: ApprovalRequest[]): ApprovalRequest[] => {
    const now = Date.now()
    let out = list
    for (const [id, h] of [...endedHold.current]) {
      if (h.until <= now) {
        endedHold.current.delete(id)
        continue
      }
      if (!out.some((a) => a.requestId === id)) out = [...out.slice(0, h.index), h.approval, ...out.slice(h.index)]
    }
    return out
  }, [])
  /** Requests put away to the badge. They are still pending, and still in `approvals`; only the card is hidden. A request that arrives later is not in it, so it is shown. */
  const [minimized, setMinimized] = useState<ReadonlySet<string>>(() => new Set())
  const minimizedRef = useRef(minimized)
  minimizedRef.current = minimized
  /** The approvals as last rendered, for resolveApproval (a stable callback) to read the request it is answering. */
  const approvalsRef = useRef<ApprovalRequest[]>([])
  approvalsRef.current = approvals
  /** The capability as last rendered, for resolveApproval (a stable callback) to read. */
  const homeExtsRef = useRef<readonly string[]>([])
  homeExtsRef.current = homeExts
  /** For each pending request, its place in the stack and when it came to be there (appeared, or
   *  moved because one above it left or arrived). See APPROVAL_SETTLE_MS: only a card that itself
   *  just appeared or moved is protected, so a change elsewhere in the stack costs nothing. */
  const approvalPlaces = useRef(new Map<string, { index: number; at: number }>())
  const approvalIds = approvals.map((a) => a.requestId).join('\n')
  /** What the short rows (Today, Mission, the desktop prompts) offer: a request Prometheus said nothing is waiting for is not one. */
  const rowApprovals = useMemo(() => approvals.filter((a) => !notWaiting[a.requestId]), [approvals, notWaiting])
  // A layout effect: recorded before the new stack is painted, so no click on what is now shown
  // can be judged against where things were.
  useLayoutEffect(() => {
    const now = Date.now()
    const ids = approvalIds ? approvalIds.split('\n') : []
    const places = approvalPlaces.current
    for (const id of [...places.keys()]) if (!ids.includes(id)) places.delete(id)
    ids.forEach((id, index) => {
      if (places.get(id)?.index !== index) places.set(id, { index, at: now })
    })
  }, [approvalIds])
  // A request that is answered or expires leaves the queue; its place in the put-away set goes with it.
  useEffect(() => {
    // Its refusal and "nothing is waiting" lines go with it: the same id listed again later is a new question.
    const live0 = new Set(approvals.map((a) => a.requestId))
    const keep = (m: Record<string, string>): Record<string, string> => {
      const ids = Object.keys(m)
      return ids.every((id) => live0.has(id)) ? m : Object.fromEntries(ids.filter((id) => live0.has(id)).map((id) => [id, m[id]]))
    }
    setCannotApprove(keep)
    setNotWaiting(keep)
    setMinimized((s) => {
      const live = new Set(approvals.map((a) => a.requestId))
      const kept = [...s].filter((id) => live.has(id))
      return kept.length === s.size ? s : new Set(kept)
    })
  }, [approvalIds])
  /** Bring every put-away request back. Its card has just appeared under the pointer, so the settle guard starts again for each. */
  const restoreApprovals = useCallback((): void => {
    const now = Date.now()
    for (const id of minimized) {
      const place = approvalPlaces.current.get(id)
      if (place) approvalPlaces.current.set(id, { ...place, at: now })
    }
    setMinimized(new Set())
  }, [minimized])
  // Which requests may be approved only from their full card (Prometheus marked them critical).
  const criticalAdvertised = useApprovalCriticalAdvertised()
  const approvalCardOnly = useCallback((id: string) => isCardOnly(id, approvals, criticalAdvertised), [approvals, criticalAdvertised])
  // The short surfaces also lead to the card when the daemon said it cut the arguments; the card itself is not told it is critical for that.
  const approvalRowCardOnly = useCallback((id: string) => isRowCardOnly(id, approvals, criticalAdvertised), [approvals, criticalAdvertised])
  // The approvals area (the stack of cards). `A`/`D` answer only the card focus is on.
  const approvalsArea = useRef<HTMLDivElement | null>(null)
  /** From a row that cannot answer a request itself: put focus on THAT request's card, in view. */
  const showApproval = useCallback((id: string) => {
    const focus = (): void => {
      for (const el of approvalsArea.current?.querySelectorAll<HTMLElement>('[data-approval-id]') ?? []) {
        if (el.dataset.approvalId !== id) continue
        el.scrollIntoView({ block: 'nearest' })
        el.focus()
      }
    }
    // A request that was put away comes back first: a row asking to see it must find its card. The settle guard starts again for it.
    const place = approvalPlaces.current.get(id)
    if (place && minimizedRef.current.has(id)) approvalPlaces.current.set(id, { ...place, at: Date.now() })
    setMinimized((m) => {
      if (!m.has(id)) return m
      const n = new Set(m)
      n.delete(id)
      return n
    })
    focus()
    requestAnimationFrame(focus)
  }, [])
  /** The approval ids STILL in the daemon's queue, as a set. The progress pane's desktop log joins
   *  a step's `approvalRequestId` against this to decide whether to render an approve/deny control
   *  inline — a step whose request has been answered keeps its row but has nothing left to act on.
   *  Derived here, where the push and poll paths both land, rather than re-derived in the pane:
   *  one source of "is this still actionable", so the two cannot disagree. */
  const pendingApprovalIds = useMemo(
    () => new Set(rowApprovals.map((a) => a.requestId)),
    [rowApprovals]
  )

  // ── Voice turns (feat/voice-turns) ─────────────────────────────────────────
  // The mic lives in the composer, but the turn targets VOICE_SESSION_ID —
  // a session that may not be the one being looked at. Starting a turn
  // switches there so the transcript+reply land somewhere visible. State is
  // owned HERE (not ChatShell) because a session switch remounts ChatShell
  // (key={active}) and would otherwise drop a turn mid-flight.
  /** Kept for the dictation guard and the Voice segment's interlock; nothing sets it to
   *  'recording' now that push-to-talk's button is gone. */
  const voiceState = 'idle' as const
  /** Every bridge outcome maps to ONE visible notice — a silent path is the
   * defect class (spec; the silence-is-ambiguous family). '' = nothing to show. */
  const [voiceNotice, setVoiceNotice] = useState('')
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null)
  // Streaming playback (oara-voice #12): segments arrive over IPC while the model is still writing;
  // a pure reducer decides what plays next, and ONE <audio> element plays the queue in order.
  const playbackRef = useRef<PlaybackState>(initialPlayback)
  /** Hands-free listens for the queue draining after `done` (→ back to listening). */
  const onPlaybackIdleRef = useRef<(() => void) | null>(null)
  /** Set by a barge-in: segments still arriving for the interrupted turn are dropped. */
  const discardSegmentsRef = useRef(false)
  const dispatchPlayback = useCallback((action: Parameters<typeof playbackReduce>[1]) => {
    const before = playbackRef.current
    const after = playbackReduce(before, action)
    playbackRef.current = after
    if (action.kind !== 'reset' && playbackIdle(after) && !playbackIdle(before)) onPlaybackIdleRef.current?.()
    const url = playbackStart(before, after)
    if (url) {
      if (voiceAudioRef.current) voiceAudioRef.current.pause()
      const el = new Audio(url)
      el.onended = () => dispatchPlayback({ kind: 'ended' })
      el.onerror = () => dispatchPlayback({ kind: 'ended' }) // an unplayable segment must not stall the queue
      voiceAudioRef.current = el
      void el.play().catch(() => dispatchPlayback({ kind: 'ended' }))
    }
  }, [])

  /** The Voice panel's Fallback (@shared/voice-prefs): read the reply with this computer's own voice when the voice
   *  box is down. A ref, because speakTurn reads it mid-turn; refreshed with the other voice choices below. */
  const deviceFallbackRef = useRef(false)

  /** One spoken turn over the stream route, phrases playing as they arrive (shared by PTT and
   *  hands-free). Resolves when the bridge's `done` (or the fallback's joined WAV) has been handled;
   *  returns whether any audio was queued — hands-free uses that to decide 'speaking' vs 'listening'. */
  const speakTurn = useCallback(
    async (b64: string): Promise<{ spoke: boolean }> => {
      const b = window.beacon
      if (!b) return { spoke: false }
      // Streaming: play each phrase as the bridge synthesizes it. The subscription lives for
      // this turn only; `done` (or the fallback's joined WAV) ends it.
      dispatchPlayback({ kind: 'reset' })
      discardSegmentsRef.current = false
      let fellBack = false
      let spoke = false
      let doneEv: Extract<VoiceStreamEvent, { type: 'done' }> | null = null
      /** Set by THIS turn's transcript; the chat listener below reads nothing before it. */
      let armed = false
      const unsub = b.voice.onStreamEvent((ev) => {
        if (ev.type === 'transcript') armed = true
        if (ev.type === 'segment') {
          if (discardSegmentsRef.current) return // barge-in: the interrupted reply's tail is dropped
          spoke = true
          dispatchPlayback({ kind: 'segment', seq: ev.seq, url: wavBase64ToBlobUrl(ev.audio_base64) })
        } else if (ev.type === 'done') {
          doneEv = ev
          dispatchPlayback({ kind: 'done' })
        } else if (ev.type === 'fallback') fellBack = true
      })
      // The reply's words, for the device's own voice: the last assistant message of the voice session, settled by
      // that session's `done` frame (an agent may write before and after a tool call; the last one is the answer).
      // Armed by THIS turn's transcript (main emits it just before it sends the words), so a late frame of an earlier
      // turn is never read out as this one's answer.
      let lastReply = ''
      let replySettled = false
      let replyMessageId: string | null = null
      let onSettled: (() => void) | null = null
      // The reply streams as deltas and ends with `done` (an `error` ends it too, with nothing to read).
      const unsubChat = b.chat.onStream((f) => {
        if (!armed || !('sessionId' in f) || f.sessionId !== VOICE_SESSION_ID || replySettled) return
        if (f.kind === 'delta') {
          // A new message (the answer after a tool call) starts the words over: only the last one is read.
          if (f.messageId !== replyMessageId) {
            replyMessageId = f.messageId
            lastReply = ''
          }
          lastReply += f.content
        }
        else if (f.kind === 'message' && f.role === 'assistant' && f.content.trim()) lastReply = f.content
        else if (f.kind === 'done' || f.kind === 'error') {
          replySettled = true
          onSettled?.()
        }
      })
      try {
        let res: Awaited<ReturnType<typeof b.voice.turnStream>>
        try {
          res = await b.voice.turnStream(b64)
        } finally {
          unsub()
        }
        if (fellBack || !doneEv) {
          // Older middleware (no stream route): the joined WAV came back in the response, as before.
          const outcome: VoiceOutcome = parseVoiceOutcome(res)
          setVoiceNotice(outcome.kind === 'spoken' ? '' : outcome.notice)
          // The overlay's transcript is the bridge's own, never a local guess: STT runs there,
          // after the utterance ends, so there is nothing to show until the turn comes back.
          setVoiceTranscript(outcome.kind === 'spoken' ? outcome.transcript : '')
          if (outcome.kind === 'spoken' && outcome.audioUrl && !discardSegmentsRef.current) {
            dispatchPlayback({ kind: 'segment', seq: 0, url: outcome.audioUrl })
            dispatchPlayback({ kind: 'done' })
            spoke = true
          }
        } else {
          const d = doneEv as Extract<VoiceStreamEvent, { type: 'done' }>
          const outcome: VoiceOutcome = outcomeFromDone(d)
          setVoiceTranscript(outcome.kind === 'spoken' ? outcome.transcript : '')
          // A partly spoken reply is SAID (the bridge's own words), never just an early stop.
          setVoiceNotice(outcome.kind === 'spoken' ? partialSpeechNotice(d) : outcome.notice)
          const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null
          if (shouldUseDeviceVoice({ fallbackOn: deviceFallbackRef.current, synthAvailable: !!synth, ttsUnavailable: d.tts_unavailable === true })) {
            // Wait (bounded) for the reply to settle, then say it with this computer's voice. Hands-free waits for the
            // utterance like it waits for the box's audio: the mic must not hear the computer reading the reply.
            if (!replySettled) {
              await new Promise<void>((resolve) => {
                const t = setTimeout(resolve, DEVICE_VOICE_WAIT_MS)
                onSettled = () => { clearTimeout(t); resolve() }
              })
            }
            if (synth && replySettled && speakable(lastReply) && !discardSegmentsRef.current) {
              const u = new SpeechSynthesisUtterance(speechText(lastReply))
              const finished = (): void => onPlaybackIdleRef.current?.()
              u.onend = finished
              u.onerror = finished
              synth.cancel()
              synth.speak(u)
              spoke = true
              setVoiceNotice(DEVICE_VOICE_NOTICE)
            } else if (!replySettled && !discardSegmentsRef.current) {
              setVoiceNotice(DEVICE_VOICE_LATE_NOTICE)
            }
          }
        }
        return { spoke }
      } finally {
        unsubChat()
      }
    },
    [dispatchPlayback]
  )

  // ── Hands-free mode (item 8): VAD-driven turns, barge-in, idle auto-off ─────────────────
  // The pure reducer (@shared/hands-free) owns the rules and returns EFFECTS; this shell performs
  // them: open/close the VAD via main, send the utterance as a streaming turn, stop playback.
  const handsFreeRef = useRef<HandsFreeState>(initialHandsFree())
  const [handsFreePhase, setHandsFreePhase] = useState<HandsFreeState['phase']>('off')
  const handsFreeCaptureRef = useRef<HandsFreeCapture | null>(null)
  const handsFreeUnsubRef = useRef<(() => void) | null>(null)
  /** Overlay state. The MACHINE was already here; none of this changes how a turn runs — it is
   *  what the overlay draws, which is the half that was missing. */
  const [handsFreeStartedAt, setHandsFreeStartedAt] = useState(0)
  const [micLevel, setMicLevel] = useState(0)
  const [voiceTranscript, setVoiceTranscript] = useState('')
  const [focusBotId, setFocusBotId] = useState<string | null>(null)
  const [activeBotSessionId, setActiveBotSessionId] = useState<string | null>(null)
  const activeBotSessionRef = useRef<string | null>(null)
  activeBotSessionRef.current = activeBotSessionId
  const onBotsVisibleSessionChange = useCallback((sid: string | null) => {
    const prev = activeBotSessionRef.current
    activeBotSessionRef.current = sid
    setActiveBotSessionId(sid)
    const b = window.beacon
    if (prev && prev !== sid && b) {
      const prevSession = sessionsRef.current.find((x) => x.id === prev)
      if (prevSession && typeof prevSession.watermark === 'number') {
        void b.settings.set(`viewed:${prev}`, String(prevSession.watermark)).catch(() => undefined)
      }
    }
    if (!sid) return
    setUnread((prevUnread) => (prevUnread[sid] ? { ...prevUnread, [sid]: false } : prevUnread))
    announced.current.delete(sid)
    if (!b) return
    const s = sessionsRef.current.find((x) => x.id === sid)
    if (s && typeof s.watermark === 'number') {
      void b.settings.set(`viewed:${sid}`, String(s.watermark)).catch(() => undefined)
    }
  }, [])
  /** `Hold to talk`: while held, a pause does NOT end the turn — the utterance is stashed and
   *  goes on release. This is the control for the case the VAD gets wrong: thinking mid-sentence. */
  const [holding, setHolding] = useState(false)
  const holdingRef = useRef(false)
  const heldUtteranceRef = useRef<string | null>(null)
  const [heldReady, setHeldReady] = useState(false)
  const pendingUtteranceRef = useRef<string | null>(null)

  const stopHandsFreeIo = useCallback(() => {
    setMicLevel(0) // the mic is gone; leaving the last level would freeze the bars mid-word
    handsFreeCaptureRef.current?.stop()
    handsFreeCaptureRef.current = null
    handsFreeUnsubRef.current?.()
    handsFreeUnsubRef.current = null
    void window.beacon?.vad.stop().catch(() => undefined)
  }, [])

  const dispatchHandsFree = useCallback(
    (ev: HandsFreeEvent) => {
      const { state, effects } = handsFreeReduce(handsFreeRef.current, ev)
      handsFreeRef.current = state
      setHandsFreePhase(state.phase)
      const label = handsFreeLabel(state)
      if (label || state.phase !== 'off') setVoiceNotice(label)
      for (const fx of effects) {
        if (fx.kind === 'stop_playback') {
          discardSegmentsRef.current = true
          voiceAudioRef.current?.pause()
          if ('speechSynthesis' in window) window.speechSynthesis.cancel() // the device's own voice, when it was reading
          dispatchPlayback({ kind: 'reset' })
          void window.beacon?.vad.reset().catch(() => undefined)
        } else if (fx.kind === 'skip_playback') {
          discardSegmentsRef.current = true
          voiceAudioRef.current?.pause()
          if ('speechSynthesis' in window) window.speechSynthesis.cancel()
          dispatchPlayback({ kind: 'reset' })
        } else if (fx.kind === 'close_vad' || fx.kind === 'auto_off') {
          if (fx.kind === 'close_vad') stopHandsFreeIo()
        } else if (fx.kind === 'send_turn') {
          const b64 = pendingUtteranceRef.current
          pendingUtteranceRef.current = null
          if (!b64) {
            dispatchHandsFree({ kind: 'turn_done', now: Date.now(), spoke: false })
            continue
          }
          if (active !== VOICE_SESSION_ID) void select(VOICE_SESSION_ID)
          void speakTurn(b64)
            .then(({ spoke }) => dispatchHandsFree({ kind: 'turn_done', now: Date.now(), spoke }))
            .catch((err) => dispatchHandsFree({ kind: 'error', now: Date.now(), message: ipcErrorMessage(err, 'voice turn failed') }))
        }
        // 'open_vad' is performed by onHandsFreeToggle (it needs the mic first).
      }
    },
    [active, dispatchPlayback, speakTurn, stopHandsFreeIo] // eslint-disable-line react-hooks/exhaustive-deps
  )

  useEffect(() => {
    onPlaybackIdleRef.current = () => {
      if (handsFreeRef.current.phase === 'speaking') dispatchHandsFree({ kind: 'playback_done', now: Date.now() })
    }
  }, [dispatchHandsFree])

  // The idle clock: only the reducer decides; this just ticks while the mode is on.
  useEffect(() => {
    if (handsFreePhase === 'off') return
    const t = setInterval(() => dispatchHandsFree({ kind: 'tick', now: Date.now() }), 5000)
    return () => clearInterval(t)
  }, [handsFreePhase, dispatchHandsFree])

  /** Send what `Hold to talk` has been holding. The same path a VAD-detected pause takes — the
   *  hold only changes WHEN the turn starts, never how it runs. */
  const flushHeldUtterance = useCallback(() => {
    const held = heldUtteranceRef.current
    heldUtteranceRef.current = null
    setHeldReady(false)
    if (!held) return
    pendingUtteranceRef.current = held
    dispatchHandsFree({ kind: 'speech_end', now: Date.now(), durationMs: 0 })
  }, [dispatchHandsFree])

  /** A pre-microphone check is in flight (Voice or dictation). One at a time: a second click while
   *  OAra Voice has not answered yet must not start a second check, or a second mic. */
  const voiceCheckingRef = useRef(false)

  const onHandsFreeToggle = useCallback(async () => {
    const b = window.beacon
    if (!b) return
    if (handsFreeRef.current.phase !== 'off') {
      dispatchHandsFree({ kind: 'stop' })
      return
    }
    if (voiceCheckingRef.current) return
    voiceCheckingRef.current = true
    /** The listener closed after it opened but before the mic did. The reducer ignores a close while
     *  the mode is off, so it is kept here and refuses the start below. */
    let closedEarly: string | null = null
    try {
      // THE INTEGRATION FIRST, THE MICROPHONE LAST (@shared/voice-gate). The bridge has to answer
      // and the VAD socket has to be OPEN before the mic is asked for, so a broken setup is named
      // without the OS microphone prompt ever appearing. Each refusal names itself.
      setVoiceNotice(VOICE_CHECKING_NOTICE)
      await b.voice.preflight()
      handsFreeUnsubRef.current = b.vad.onEvent((ev) => {
        if (ev.type === 'closed') {
          if (handsFreeRef.current.phase === 'off') closedEarly = ev.reason
          else dispatchHandsFree({ kind: 'vad_closed', now: Date.now(), reason: ev.reason })
        } else if (ev.type === 'event') {
          if (ev.event.type === 'speech_start') dispatchHandsFree({ kind: 'speech_start', now: Date.now() })
          else if (ev.event.type === 'speech_end') {
            const utterance = speechEndToPcm16Base64(ev.event.audioBase64)
            if (holdingRef.current) {
              // Held: keep it, say nothing to the reducer. The turn starts when the button lifts.
              heldUtteranceRef.current = utterance
              setHeldReady(true)
              return
            }
            pendingUtteranceRef.current = utterance
            dispatchHandsFree({ kind: 'speech_end', now: Date.now(), durationMs: ev.event.durationMs })
          }
        }
      })
      await b.vad.start() // resolves only once the socket is open
      setVoiceNotice('')
      // Only now the mic (a denied mic is named). The overlay's bars are drawn from the SAME chunks
      // the VAD is fed, so what you see moving is the audio that is actually being listened to —
      // not a decorative animation beside it.
      handsFreeCaptureRef.current = await startHandsFreeCapture((chunk) => {
        b.vad.audio(chunk)
        setMicLevel(chunkLevel(chunk))
      })
      if (closedEarly) throw new Error(`OAra Voice closed the connection while the microphone was opening — ${closedEarly}`)
      setHandsFreeStartedAt(Date.now())
      setVoiceTranscript('')
      dispatchHandsFree({ kind: 'start', now: Date.now() })
    } catch (err) {
      stopHandsFreeIo()
      dispatchHandsFree({ kind: 'error', now: Date.now(), message: ipcErrorMessage(err, 'Microphone unavailable — check permissions') })
    } finally {
      voiceCheckingRef.current = false
    }
  }, [dispatchHandsFree, stopHandsFreeIo])

  // A voice notice belongs to where it was raised. Changing session (or going Home) clears it, so an
  // old error never shows up in a new conversation. Not while hands-free is on: its line is the
  // mode's live state, re-set on every transition, and a voice turn itself switches session. The
  // reducer's copy is cleared too, or the next transition would put the old error back.
  useEffect(() => {
    if (handsFreeRef.current.phase !== 'off') return
    handsFreeRef.current = { ...handsFreeRef.current, notice: '' }
    setVoiceNotice('')
  }, [active])

  // PUSH-TO-TALK IS GONE, with its button (R4: the icon row is input methods, and it held two
  // audio glyphs). The capability is not lost — Voice mode's overlay has `Hold to talk`, which
  // records one utterance and sends it down the SAME /bridge/voice route via speakTurn. The one
  // difference is that it needs the VAD socket open, so if the VAD service is down there is no
  // longer a bridge-only fallback. Say so rather than discover it later.

  // ── Dictation (B6) ─────────────────────────────────────────────────────────
  // NOT a voice turn: this transcribes into the draft of the conversation you
  // are ALREADY looking at, switches nothing, and sends nothing. State lives
  // here for the same reason the turn's does — a session switch remounts
  // ChatShell (key={active}) and would drop a dictation mid-flight.
  const [dictateState, setDictateState] = useState<'idle' | 'recording' | 'processing'>('idle')
  const dictateCaptureRef = useRef<VoiceCapture | null>(null)
  /** The surface + session the dictation was STARTED in. A transcript belongs to that
   * draft, not to whatever is on screen when it comes back. */
  const dictateForRef = useRef<string | null>(null)
  const currentDictateTarget = (): string | null => {
    if (viewRef.current === 'chat') return activeRef.current ?? '__home__'
    if (viewRef.current === 'bots') return activeBotSessionRef.current ? `bots:${activeBotSessionRef.current}` : null
    return null
  }
  /** Handed to ChatShell/ChatHome to append. The counter makes each delivery distinct,
   * so dictating the same words twice inserts twice — a boolean would not. `target` pins
   * the surface + session so a transcript never crosses Chats ↔ Bots or Bot A → Bot B. */
  const [dictated, setDictated] = useState<{ text: string; n: number; target: string } | null>(null)
  const dictateSeqRef = useRef(0)

  const onDictateToggle = useCallback(async () => {
    const b = window.beacon
    if (!b) return
    if (dictateState === 'recording') {
      const cap = dictateCaptureRef.current
      dictateCaptureRef.current = null
      if (!cap) return
      setDictateState('processing')
      try {
        const { samples, contextRate } = await cap.stop()
        const b64 = pcm16ToBase64(float32ToPcm16At16k(samples, contextRate))
        const res = await b.voice.dictate(b64)
        const outcome: DictationOutcome = parseDictationOutcome(res)
        const nowTarget = currentDictateTarget()
        if (outcome.kind !== 'text') {
          setVoiceNotice(outcome.notice)
        } else if (!nowTarget || !dictationLanded(dictateForRef.current, nowTarget)) {
          // Refusing to insert is the correct behaviour, but it MUST be said —
          // a silently dropped transcript is indistinguishable from a mic that
          // never worked.
          setVoiceNotice(DICTATION_MOVED_NOTICE)
        } else {
          dictateSeqRef.current += 1
          setDictated({ text: outcome.text, n: dictateSeqRef.current, target: nowTarget })
          setVoiceNotice('')
        }
      } catch (err) {
        setVoiceNotice(ipcErrorMessage(err, 'dictation failed'))
      } finally {
        setDictateState('idle')
      }
      return
    }
    if (dictateState === 'idle') {
      if (voiceCheckingRef.current) return
      const startTarget = currentDictateTarget()
      if (!startTarget) return
      voiceCheckingRef.current = true
      try {
        // The integration first, the microphone last — the same rule as Voice (@shared/voice-gate).
        setVoiceNotice(VOICE_CHECKING_NOTICE)
        try {
          await b.voice.preflight()
        } catch (err) {
          setVoiceNotice(ipcErrorMessage(err, 'dictation unavailable'))
          return
        }
        setVoiceNotice('')
        try {
          dictateForRef.current = startTarget
          dictateCaptureRef.current = await startVoiceCapture()
          setDictateState('recording')
        } catch {
          setVoiceNotice('Microphone unavailable — check permissions')
          setDictateState('idle')
        }
      } finally {
        voiceCheckingRef.current = false
      }
      return
    }
  }, [dictateState]) // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * WHICH request has its grant options revealed — never a boolean, and NEVER
   * persisted. A new request has a different id, so it is closed by
   * construction; opening is the operator's consent act, and it does not carry
   * over. See shared/approval-disclosure.ts for why this must not become a
   * remembered preference (the persisted-collapse mechanism next door makes
   * that an easy and wrong change).
   */
  const [disclosedFor, setDisclosedFor] = useState<DisclosureState>(null)
  /**
   * Epoch ms of the last inbound frame from ANY session — the app-level "is the
   * gateway talking at all" fact. Read by ChatShell's quiet-timer to decide which
   * claim it is entitled to make. A ref, not state: it changes on every frame and
   * nothing renders from it directly.
   */
  const daemonLastSeen = useRef(0)
  // Everyday or full (@shared/ui-mode). The view ON SCREEN is the chosen one, or the home when
  // this mode has put the chosen one away (a remembered view, a card's link, the switch itself):
  // derived, so a hidden view is never drawn even for a frame.
  const uiMode = useUiMode()
  const [chosenView, setChosenView] = useState<ViewId>(() => keptView ?? DEFAULT_VIEW)
  const view = viewInMode(chosenView, uiMode)
  // What is REMEMBERED is the view that was shown, never a put-away one that was asked for: a
  // later "Show everything" then stays where the person is instead of jumping to it.
  const uiModeRef = useRef(uiMode)
  uiModeRef.current = uiMode
  const promotedEmbeds = usePromotedEmbeds()
  const [activeEmbedId, setActiveEmbedId] = useState<string | null>(null)
  const effectiveEmbedId = view === 'integrations' ? activeEmbedId : null
  const activeEmbed = effectiveEmbedId ? promotedEmbeds.find((w) => w.id === effectiveEmbedId) ?? null : null
  const setView = useCallback((v: ViewId) => {
    setActiveEmbedId(null)
    setChosenView(viewInMode(v, uiModeRef.current))
  }, [])
  const openEmbedWorkspace = useCallback((id: string) => {
    if (!viewVisible('integrations', uiModeRef.current)) return
    setActiveEmbedId(id)
    setChosenView('integrations')
  }, [])
  /** Whether a view has a pill row in THIS mode's navigation (everyday mode's groups are smaller). */
  const usesPillRow = (v: ViewId): boolean => usesPillRowIn(v, navTreeFor(uiMode))
  // Remember the last-visited Workspace tab within this session so switching back from Chat/Mission
  // returns there, while a fresh session lands on Workspace's default tab (Artifacts).
  const [lastWorkspaceView, setLastWorkspaceView] = useState<ViewId | null>(null)
  const inWorkspace = groupForView(view, navTreeFor(uiMode))?.id === 'grp:workspace'
  useEffect(() => {
    if (inWorkspace) setLastWorkspaceView(view)
  }, [inWorkspace, view])
  // Lightweight pill counts for Artifacts & Board while inside Workspace (owner-only, never blocks).
  const [workspaceCounts, setWorkspaceCounts] = useState<{ artifacts?: number; board?: number }>({})
  useEffect(() => {
    if (role !== 'owner') {
      setWorkspaceCounts({})
      return
    }
    if (!inWorkspace) return
    const b = window.beacon
    if (!b) return
    let live = true
    if (viewVisible('artifacts', uiMode)) {
      void b.artifacts
        .list()
        .then((rows) => {
          if (live && Array.isArray(rows)) setWorkspaceCounts((c) => ({ ...c, artifacts: rows.length }))
        })
        .catch(() => undefined)
    }
    if (viewVisible('board', uiMode)) {
      void b.daemon
        .get('/api/stories')
        .then((d) => {
          if (live) setWorkspaceCounts((c) => ({ ...c, board: asList(d).length }))
        })
        .catch(() => undefined)
    }
    return () => {
      live = false
    }
  }, [inWorkspace, view, role, uiMode])
  const subNavCounts: Partial<Record<ViewId, number>> = {
    sessions: sessions.length,
    ...(role === 'owner' && workspaceCounts.artifacts ? { artifacts: workspaceCounts.artifacts } : {}),
    ...(role === 'owner' && workspaceCounts.board ? { board: workspaceCounts.board } : {})
  }
  const shownView = useRef<ViewId | null>(null)
  useEffect(() => {
    keptView = view
    noteView(shownView.current, view) // what changed the view, for the line written when Settings opens (@shared/view-trail)
    shownView.current = view
  }, [view])
  // A view that reads only the owner's routes: the note on an approved device, nothing while main has not said which yet.
  const ownerGate: 'note' | 'wait' | null = isOwnerOnlyView(view) ? (role === 'limited' ? 'note' : role === undefined ? 'wait' : null) : null
  const viewRef = useRef(view)
  useEffect(() => {
    viewRef.current = view
  }, [view])
  /**
   * Is the oara integration configured? The voice controls exist only when it is (@shared/voice-gate):
   * OAra Voice is not public, so a fresh install has no Voice segment and no dictation button.
   * Starts false, so a fresh install never shows a control that then vanishes. Re-read on window
   * focus and on every view change, so an entry added to integrations.json or toggled in
   * Integrations takes effect without a restart. A failed read counts as not configured.
   */
  const [voiceConfigured, setVoiceConfigured] = useState(false)
  /** Hands-free's listener is the oara integration's VAD socket on BOTH routes (detecting speech
   *  stays device-side per the speech-route design), so the Voice segment additionally needs that
   *  entry when turns go through Prometheus. Dictation does not — it is STT only. */
  const [handsFreeReady, setHandsFreeReady] = useState(false)
  /** Voice panel → Listening: hands-free may be turned off for this Prometheus, and a push-to-talk key chosen. */
  const [handsFreeAllowed, setHandsFreeAllowed] = useState(true)
  const [pttKey, setPttKey] = useState('')
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let live = true
    const read = (): void => {
      void b.voice.configured().then(
        (yes) => live && setVoiceConfigured(yes === true),
        () => live && setVoiceConfigured(false)
      )
      void Promise.all([
        b.voice.route().catch(() => 'prometheus' as const),
        b.integrations.status().catch(() => []),
        b.voice.configured().catch(() => false)
      ]).then(([route, statuses, configured]) => {
        if (!live) return
        const oara = statuses.some((s) => s.entry.id === 'oara' && s.entry.enabled)
        // bridge: the oara entry IS the voice path. prometheus: turns need the daemon connection
        // (configured), hands-free needs the entry's listener on top.
        setHandsFreeReady(route === 'bridge' ? oara : oara && configured === true)
      })
      // The Voice panel's choices for this Prometheus (@shared/voice-prefs), re-read with the rest so a change there
      // takes effect when this window comes back to the front.
      void Promise.all([
        b.settings.get(VOICE_HANDS_FREE_KEY).catch(() => null),
        b.settings.get(VOICE_PTT_KEY).catch(() => null),
        b.settings.get(VOICE_DEVICE_FALLBACK_KEY).catch(() => null)
      ]).then(([hf, ptt, fb]) => {
        if (!live) return
        setHandsFreeAllowed(parseHandsFree(hf))
        setPttKey(parsePttKey(ptt))
        deviceFallbackRef.current = parseDeviceFallback(fb)
      })
    }
    read()
    window.addEventListener('focus', read)
    return () => {
      live = false
      window.removeEventListener('focus', read)
    }
  }, [view])
  const [paletteOpen, setPaletteOpen] = useState(false)
  /** ⌘⇧F overlay. The string is the seed query handed over from the palette's pinned row. */
  const [searchQuery, setSearchQuery] = useState<string | null>(null)
  // Mirrors for the global key handler (it subscribes once): is an overlay up to take Esc first?
  const paletteOpenRef = useRef(false)
  const searchOpenRef = useRef(false)
  const sheetOpenRef = useRef(false)
  paletteOpenRef.current = paletteOpen
  searchOpenRef.current = searchQuery !== null
  /**
   * The message a search hit asked for. Held HERE, not in ChatShell, because selecting the hit's
   * session remounts ChatShell — a target owned by the component being replaced would be lost in
   * the swap. The nonce makes a repeat jump to the same row fire again instead of no-op'ing.
   */
  const [jump, setJump] = useState<{ sessionId: string; messageId: string; nonce: number } | null>(null)
  // A jump is consumed once: the pane that lands it clears it. Passed through as the SAME object (not a
  // fresh literal per render), so a kept pane's jump effect cannot re-run on every MainView render.
  const onJumpHandled = useCallback(() => setJump(null), [])
  const [sheetOpen, setSheetOpen] = useState(false)
  sheetOpenRef.current = sheetOpen
  // The side panel (@shared/side-panel): the chat view's right-hand companion, hosting the
  // browser (a HUMAN viewer — @shared/browser-pane) or the terminal (a HUMAN surface —
  // @shared/terminal), one at a time. Collapsed by default; open/pane/width persist like the
  // rail groups. Opening it always lands on the chat view, because that is where it lives.
  const [panel, setPanel] = useState<PanelState>(DEFAULT_PANEL_STATE)
  const panelRef = useRef(panel)
  // Per-conversation dock continuity: switching away from a chat and back restores the dock pane
  // you had open for that conversation (in-memory, bounded to 64 sessions).
  const dockBySessionRef = useRef<SessionDockMap>({})
  const activeRefForDock = useRef<ChatTarget>(active)
  activeRefForDock.current = active
  const [outboxFailed, setOutboxFailed] = useState(0)
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let alive = true
    const poll = (): void => {
      void b.outbox
        .status()
        .then((s) => alive && setOutboxFailed(s.failed ?? 0))
        .catch(() => undefined)
    }
    poll()
    const iv = setInterval(poll, 15_000)
    const off = b.connection.onStatus(() => poll())
    return () => {
      alive = false
      clearInterval(iv)
      off()
    }
  }, [])
  // Desired width per pane (R3: 300 for the inspector, 392 for browser/terminal until dragged).
  // Browser and terminal share one persisted width; the inspector keeps its own.
  const [panelWidths, setPanelWidths] = useState<Partial<Record<PanelPane, number>>>({})
  // Whether the session list can stay up beside an open dock is a question about ROOM, so the
  // width has to be a rendered value, not a one-off read — a window resize changes the answer.
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === 'undefined' ? 0 : window.innerWidth))
  useEffect(() => {
    const onResize = (): void => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let alive = true
    // One read per width GROUP, derived from the registry: a new pane is hydrated without anyone
    // remembering to add a key here, which is the other half of the branch below.
    const reps = widthGroupRepresentatives()
    void Promise.all([
      b.settings.get(PANEL_OPEN_KEY),
      b.settings.get(PANEL_PANE_KEY),
      ...reps.map((r) => b.settings.get(panelWidthKey(r)))
    ])
      .then(([open, pane, ...widths]) => {
        if (!alive) return
        const s = parsePanelState(open, pane)
        panelRef.current = s
        setPanel(s)
        const next: Partial<Record<PanelPane, number>> = {}
        reps.forEach((rep, i) => {
          const w = parsePanelWidth(widths[i])
          if (w === null) return
          for (const id of panesSharingWidth(rep)) next[id] = w
        })
        setPanelWidths(next)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  const applyPanel = useCallback((next: PanelState) => {
    panelRef.current = next
    setPanel(next)
    if (viewRef.current === 'chat' && activeRefForDock.current) {
      dockBySessionRef.current = rememberSessionDock(dockBySessionRef.current, activeRefForDock.current, next)
    }
    const b = window.beacon
    if (b) {
      void b.settings.set(PANEL_OPEN_KEY, next.open ? '1' : '0').catch(() => undefined)
      void b.settings.set(PANEL_PANE_KEY, next.pane).catch(() => undefined)
    }
    // Opening the dock lands you on a surface it can sit beside. If you are already on one
    // (the thread, or a coding run) you stay put — being yanked to chat to get a shell is the
    // very adjacency defect R3 exists to kill.
    if (next.open && !canDock(viewRef.current)) setView('chat')
  }, [])
  // Restore per-conversation dock state when switching between chats.
  const prevActiveForDock = useRef<ChatTarget>(active)
  useEffect(() => {
    const prev = prevActiveForDock.current
    prevActiveForDock.current = active
    if (viewRef.current !== 'chat' || prev === active || !active) return
    const recalled = recallSessionDock(dockBySessionRef.current, active)
    if (!recalled) return
    if (recalled.open === panelRef.current.open && recalled.pane === panelRef.current.pane) return
    panelRef.current = recalled
    setPanel(recalled)
  }, [active])
  const [focusMode, setFocusMode] = useState(false)
  const focusModeRef = useRef(false)
  focusModeRef.current = focusMode
  const viewHistoryRef = useRef<ViewHistory>(initialViewHistory(keptView ?? DEFAULT_VIEW))
  const steppingHistoryRef = useRef(false)
  /** The dock is SHOWING only on a surface it can sit beside (the thread, or a coding run) and
   *  not suppressed by Focus mode: `open` persists across views and launch lands on Mission, so
   *  the dock group's pressed state and the palette's verbs derive from this, not from `open` alone. */
  const panelShowing = !focusMode && canDock(view) && panel.open
  // The session list's width is the user's (a divider on its right edge). DESIRED width persists;
  // what renders is that width fitted to the window and to the dock when one is showing, so the
  // conversation never drops under its minimum because the list was dragged wide.
  const [listWidth, setListWidth] = useState<number>(SESSION_LIST_WIDTH)
  useEffect(() => {
    let alive = true
    void window.beacon?.settings
      .get(SESSION_LIST_WIDTH_SETTING_KEY)
      .then((raw) => {
        const w = parsePanelWidth(raw)
        if (alive && w !== null) setListWidth(w)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  const onListWidth = useCallback((w: number) => {
    setListWidth(w)
    void window.beacon?.settings.set(SESSION_LIST_WIDTH_SETTING_KEY, String(Math.round(w))).catch(() => undefined)
  }, [])
  const dockFootprint = panelShowing ? (panelWidths[panel.pane] ?? paneInfo(panel.pane).defaultWidth) + PANEL_DIVIDER_WIDTH : 0
  // Split panes: the conversation area keeps EVERY pane's minimum, so the list and the dock fit around
  // all of them, not around one.
  const conversationMin = panesMinWidth(layout.panes.length)
  const listShown = fitSessionListWidth(listWidth, viewportWidth, dockFootprint, conversationMin)

  /** R3, derived not stored: the session list yields to the wide panes (browser, terminal) — but
   *  only when keeping it would actually squeeze the conversation. See showSessions. */
  const sessionsShowing =
    !focusMode &&
    showSessions(view, panel, {
      viewport: viewportWidth,
      dock: panelWidths[panel.pane] ?? paneInfo(panel.pane).defaultWidth,
      list: listShown,
      conversationMin
    })
  /** How many panes fit beside the list and the dock right now. A split past this is refused, and the
   *  caller offers the session its own window instead. */
  const paneRoom = viewportWidth - RAIL_WIDTH - (sessionsShowing ? listShown : 0) - dockFootprint
  const maxPanes = maxPanesFor(paneRoom)
  maxPanesRef.current = maxPanes
  const canOpenBeside = layout.panes.length < maxPanes && active !== null
  /** The dock group / composer / palette / ⌘1 ⌘2 ⌘3. On the chat view: the showing pane closes
   *  the dock, anything else opens on it. From ANY OTHER view (or Focus mode) the toggle only ever
   *  opens — a hidden dock must never "close" on the press that was meant to reveal it. */
  const togglePane = useCallback(
    (pane: PanelPane) => {
      if (focusModeRef.current) {
        setFocusMode(false)
        applyPanel({ open: true, pane })
        return
      }
      applyPanel(canDock(viewRef.current) ? togglePaneState(panelRef.current, pane) : { open: true, pane })
    },
    [applyPanel]
  )
  const toggleFocusMode = useCallback(() => {
    setFocusMode((f) => !f)
  }, [])
  const goViewBack = useCallback(() => {
    const res = stepViewBack(viewHistoryRef.current, (v) => viewVisible(v, uiMode) && v !== viewRef.current)
    if (!res || res.view === viewRef.current) return
    viewHistoryRef.current = res.history
    steppingHistoryRef.current = true
    setView(res.view)
  }, [uiMode])
  const goViewForward = useCallback(() => {
    const res = stepViewForward(viewHistoryRef.current, (v) => viewVisible(v, uiMode) && v !== viewRef.current)
    if (!res || res.view === viewRef.current) return
    viewHistoryRef.current = res.history
    steppingHistoryRef.current = true
    setView(res.view)
  }, [uiMode])
  useEffect(() => {
    if (steppingHistoryRef.current) {
      steppingHistoryRef.current = false
      return
    }
    viewHistoryRef.current = pushViewHistory(viewHistoryRef.current, view)
  }, [view])
  /** Show a pane (pop-in, reattach): never closes. */
  const showPane = useCallback(
    (pane: PanelPane) => {
      if (focusModeRef.current) setFocusMode(false)
      applyPanel({ open: true, pane })
    },
    [applyPanel]
  )
  const closePanel = useCallback(() => applyPanel({ ...panelRef.current, open: false }), [applyPanel])
  const onPanelWidth = useCallback((w: number) => {
    const pane = panelRef.current.pane
    // Which panes move is DECLARED on the registry, not guessed from the id here. The previous
    // `pane === 'inspector' ? … : …` swept every non-inspector pane into the browser+terminal
    // entry, so a fourth pane's divider would have resized those two and never itself — dead to
    // the eye, damaging underneath, and invisible to both the compiler and the suite.
    const moving = panesSharingWidth(pane)
    setPanelWidths((prev) => {
      const next = { ...prev }
      for (const id of moving) next[id] = w
      return next
    })
    void window.beacon?.settings.set(panelWidthKey(pane), String(w)).catch(() => undefined)
  }, [])
  const showBrowser = useCallback(() => showPane('browser'), [showPane])
  /** A clicked local link wants the browser pane. Only on a surface the dock sits beside (the thread,
   *  a coding run): from Wiki or Settings, showing the pane would yank the person to the chat view
   *  just to open a link, so the click is declined and the link opens in the system browser. */
  const showBrowserForLink = useCallback((): boolean => {
    if (!canDock(viewRef.current)) return false
    showPane('browser')
    return true
  }, [showPane])
  // Send to chat (Phase 2): the pane hands MainView a block; MainView shows the chat view and
  // delivers it to whichever composer is up (a session's, or Home's). The user sends it from
  // there — or not. Owned here because a session switch remounts the composer.
  const [composerInsert, setComposerInsert] = useState<ComposerInsert | null>(null)
  const insertSeq = useRef(0)
  const sendToChat = useCallback((text: string) => {
    setView('chat')
    setComposerInsert({ text, n: ++insertSeq.current })
  }, [])
  const onInsertConsumed = useCallback(() => setComposerInsert(null), [])
  // Files handed to Beacon from outside it (@shared/os-entry): the offer waiting for an answer, and,
  // after a yes, the files on their way into a message box. Owned here because the answer may
  // change which composer is up (a new conversation, or the open one).
  const [fileOffer, setFileOffer] = useState<FileOffer | null>(null)
  const [fileOfferNote, setFileOfferNote] = useState('')
  // Which conversation was open (and in this window) when each offer's screen came up. "Add to
  // this conversation" means that one for as long as the screen is up, whatever is opened since.
  const [offerFor, setOfferFor] = useState<{ offerId: string; session: string | null } | null>(null)
  useEffect(() => {
    if (!fileOfferNote) return
    const t = setTimeout(() => setFileOfferNote(''), 9000)
    return () => clearTimeout(t)
  }, [fileOfferNote])
  // `target` is the one message box they are for: a conversation's id, or HOME_TARGET for the
  // new-chat screen. Only that box takes them, and if it is not there to take them within a few
  // seconds they are dropped: confirmed files must never turn up later in some other conversation.
  const [fileInsert, setFileInsert] = useState<{ files: PendingFile[]; n: number; target: string } | null>(null)
  const onFileInsertConsumed = useCallback(() => setFileInsert(null), [])
  useEffect(() => {
    if (!fileInsert) return
    const t = setTimeout(
      () =>
        setFileInsert((cur) => {
          if (cur?.n !== fileInsert.n) return cur
          // Nobody took them (the conversation they were for is no longer on screen): say so.
          setFileOfferNote('Those files were not added: the conversation they were for is no longer open here. Hand them to Beacon again.')
          return null
        }),
      4000
    )
    return () => clearTimeout(t)
  }, [fileInsert])
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    // One may have arrived before this window existed (a cold start by "Open with").
    void b.osEntry
      .pending()
      .then((o) => o && setFileOffer(o))
      .catch(() => undefined)
    return b.osEntry.onOffer(setFileOffer)
  }, [])
  // Saved prompts (@shared/saved-prompts): the dialog is hosted here so both the Chat home and the
  // palette can open it. `draft` set → it opens on a new prompt holding that text.
  const savedPrompts = useSavedPrompts()
  const [promptsDialog, setPromptsDialog] = useState<{ draft?: string } | null>(null)
  /** A saved prompt into whichever composer is up, exactly as saved. */
  const insertSavedPrompt = useCallback((text: string) => {
    setView('chat')
    setComposerInsert({ text, n: ++insertSeq.current, exact: true })
  }, [])
  const [configTab, setConfigTab] = useState<string | null>(null) // palette deep-link (Slice 8)
  const activeRef = useRef(active)
  useEffect(() => {
    activeRef.current = active
  }, [active])

  // ── Session windows (@shared/session-windows) ───────────────────────────────
  // Sessions popped out into their own OS windows. ONE PLACE AT A TIME: a popped-out session is not
  // shown here (a placeholder stands in), its row's click brings its window forward, and it never
  // goes unread here while it is open somewhere you can read it.
  const [popped, setPopped] = useState<ReadonlySet<string>>(() => new Set())
  const poppedRef = useRef<ReadonlySet<string>>(popped)
  // A pop-out of the OPEN conversation, waiting for the chat view to unmount first (its unmount
  // writes the draft, which the new window then reads).
  const [popping, setPopping] = useState<string | null>(null)
  // Being deleted. Its own window closes first, and the conversation must not come up here because of that: it would ask for its
  // history again, and the answer would write it back. It counts as popped out until the list has let go of it.
  const deletingRef = useRef(new Set<string>())
  const doneDeleting = useCallback(async (id: string) => {
    deletingRef.current.delete(id)
    const open: string[] = (await window.beacon?.sessionWindows.list().catch(() => [])) ?? []
    if (open.includes(id) || !poppedRef.current.has(id)) return
    poppedRef.current = new Set([...poppedRef.current].filter((x) => x !== id))
    setPopped(poppedRef.current)
  }, [])
  useEffect(() => {
    const b = window.beacon
    if (!b?.sessionWindows) return
    const apply = (ids: string[]): void => {
      const prev = poppedRef.current
      const next = new Set([...ids, ...[...deletingRef.current].filter((id) => prev.has(id))])
      // A session coming BACK: you were reading it in its window, so it is not unread here, and
      // its last-viewed mark moves to where it is now (else the next refresh flags it).
      for (const id of prev) {
        if (next.has(id)) continue
        setUnread((u) => ({ ...u, [id]: false }))
        const sw = sessionsRef.current.find((x) => x.id === id)?.watermark ?? 0
        if (sw > 0) void b.settings.set(`viewed:${id}`, String(sw)).catch(() => undefined)
      }
      // A session LEAVING: this window's memory copy of its draft is stale from now on, and a split
      // pane showing it closes (one place at a time; a lone pane keeps the placeholder instead).
      for (const id of next) {
        if (prev.has(id)) continue
        dropDraftMemory(id)
        adjustLayout((l) => removeSession(l, id))
      }
      poppedRef.current = next
      setPopped(next)
      setPopping((p) => (p !== null && next.has(p) ? null : p))
    }
    void b.sessionWindows.list().then(apply).catch(() => undefined)
    return b.sessionWindows.onChanged(apply)
  }, [])
  // The draft's memory copy is dropped in ONE place, `apply` above, when a session joins the popped-out
  // set, however it got there (this window, a relaunch restore). Not here as well: a second and third
  // drop made each one untestable, since removing any of them changed nothing.
  const popOut = useCallback((id: string) => {
    if (!id) return
    const l = layoutRef.current
    if (l.panes.length > 1 && l.panes.includes(id)) {
      // In a split: close its pane NOW (that unmount writes the draft), then the effect below opens it.
      setActive((cur) => removeSession(cur, id))
      setPopping(id)
    } else if (id === activeRef.current) setPopping(id) // the lone pane: placeholder, then open
    // Not on screen: it may still be a kept pane holding a draft. Popping first unmounts it (that
    // writes the draft); the effect below opens the window after that commit, as for a pane.
    else setPopping(id)
  }, [])
  useEffect(() => {
    if (!popping) return
    // This runs after the commit that unmounted the chat, so its draft write is already sent; the
    // open below reaches main after it. Its unsent attachments go with the open: they are never written down.
    const files = packStaged(popping)
    const opened = window.beacon?.sessionWindows.open(popping, files).catch(() => false)
    void opened?.then((ok) => {
      if (ok) return
      unpackStaged(popping, Promise.resolve(files))
      setPopping(null) // refused: show the conversation here again rather than a dead placeholder
    })
  }, [popping])
  const returnHere = useCallback((id: string) => {
    void window.beacon?.sessionWindows.requestClose(id)
  }, [])
  const activePopped = active !== null && (popped.has(active) || popping === active)
  const offerId = fileOffer?.id ?? null
  useEffect(() => {
    // Noted once, when the offer's screen comes up. Not for a conversation in its own window:
    // there is no message box for it here.
    if (offerId === null) return
    setOfferFor((cur) => (cur?.offerId === offerId ? cur : { offerId, session: active !== null && !activePopped ? active : null }))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately frozen at the moment the offer appears
  }, [offerId])

  // ── Split panes: what is on screen ───────────────────────────────────────────
  const onScreen = visibleSessions(layout).filter((id) => !popped.has(id))
  const onScreenKey = onScreen.join('\n')
  const onScreenRef = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const now = new Set(onScreenKey ? onScreenKey.split('\n') : [])
    const b = window.beacon
    // A session leaving the screen (its pane closed or replaced): you were reading it, so it is not
    // unread and its last-viewed mark moves to where it is (the focused pane's select already did this).
    for (const id of onScreenRef.current) {
      if (now.has(id)) continue
      const sw = sessionsRef.current.find((x) => x.id === id)?.watermark ?? 0
      if (sw > 0) void b?.settings.set(`viewed:${id}`, String(sw)).catch(() => undefined)
    }
    onScreenRef.current = now
    // Notifications: every pane on screen is one you can see, not only the focused one.
    b?.session.setVisible([...now])
    setUnread((u) => {
      let changed = false
      const next = { ...u }
      for (const id of now) {
        if (!next[id]) continue
        next[id] = false
        changed = true
      }
      return changed ? next : u
    })
  }, [onScreenKey])

  // Remember the layout for the next launch. Not before launch-restore has run, or the empty first
  // render would overwrite what it is about to read.
  const layoutRestored = useRef(false)
  const layoutKey = serializeLayout(layout)
  useEffect(() => {
    if (!layoutRestored.current) return
    void window.beacon?.settings.set(SPLIT_LAYOUT_KEY, layoutKey).catch(() => undefined)
  }, [layoutKey])

  /** Open a session in a new pane beside pane `at` (default: the focused one). No room → its own window. */
  const openSessionBeside = useCallback(
    (id: string, side: 'left' | 'right' = 'right', at?: number) => {
      if (!id) return
      if (poppedRef.current.has(id)) {
        void window.beacon?.sessionWindows.open(id) // one place at a time: it is in its own window
        return
      }
      const r = openBeside(layoutRef.current, id, side, at ?? layoutRef.current.focus, maxPanesRef.current)
      if (r.outcome === 'full') {
        popOut(id)
        return
      }
      setActive(() => r.layout)
      setView('chat')
    },
    [popOut]
  )
  const closePaneAt = useCallback((index: number) => setActive((l) => closePane(l, index)), [setActive])
  // Divider drags are a choice like any other layout change, so they go through setActive too.
  const panesRef = useRef<HTMLDivElement | null>(null)
  const commitPaneWidths = useCallback((widths: number[]) => setActive((l) => withWidths(l, widths)), [setActive])
  const evenPaneWidths = useCallback(() => setActive((l) => evenWidths(l)), [setActive])
  const weights = paneWeights(layout)
  const focusPaneAt = useCallback(
    (index: number) => {
      if (layoutRef.current.focus !== index) setActive((l) => focusPane(l, index))
    },
    [setActive]
  )
  const onScreenSet = useMemo(() => new Set(onScreenKey ? onScreenKey.split('\n') : []), [onScreenKey])
  // Conversations kept mounted off screen (@shared/kept-panes): the few you left most recently stay
  // in the panes' keyed list, hidden, so switching back keeps their transcript, scroll, draft and
  // live stream instead of rebuilding them, and text streamed while away is still there. Updated
  // DURING render (React's derived-state pattern), not in an effect: an effect would commit one
  // frame without the session you just left, unmounting exactly what this exists to keep.
  const [keep, setKeep] = useState<{ panes: readonly ChatTarget[]; kept: string[] }>(() => ({ panes: layout.panes, kept: [] }))
  if (keep.panes !== layout.panes) setKeep({ panes: layout.panes, kept: nextKept(keep.kept, keep.panes, layout.panes) })
  const knownIds = useMemo(() => new Set(sessions.map((s) => s.id)), [sessions])
  const keptPanes = keptToRender(keep.kept, knownIds, popped, layout.panes, popping)

  // A sidebar session row being dragged: the panes show their drop zones. Read off the drag's own
  // payload type, so no other drag (a file, a link) lights them up.
  const [sessionDrag, setSessionDrag] = useState(false)
  useEffect(() => {
    const start = (e: DragEvent): void => {
      if (e.dataTransfer?.types.includes(SESSION_DRAG_TYPE)) setSessionDrag(true)
    }
    const end = (): void => setSessionDrag(false)
    document.addEventListener('dragstart', start)
    document.addEventListener('dragend', end)
    document.addEventListener('drop', end)
    return () => {
      document.removeEventListener('dragstart', start)
      document.removeEventListener('dragend', end)
      document.removeEventListener('drop', end)
    }
  }, [])
  /** A session dropped on pane `index`: beside it (left/right) or in it (center). */
  const onPaneDrop = useCallback(
    (index: number, zone: PaneDropZone, id: string) => {
      setSessionDrag(false)
      if (zone !== 'center') {
        openSessionBeside(id, zone, index)
        return
      }
      if (poppedRef.current.has(id)) {
        void window.beacon?.sessionWindows.open(id)
        return
      }
      setActive((l) => showIn(focusPane(l, index), id))
    },
    [openSessionBeside]
  )
  // Notifications skip the session you are looking at. A placeholder is not looking at it.
  useEffect(() => {
    if (view === 'bots') {
      window.beacon?.session.setActive(activeBotSessionId ?? '')
      return
    }
    if (activePopped) window.beacon?.session.setActive('')
    else window.beacon?.session.setActive(active ?? '')
  }, [view, activeBotSessionId, active, activePopped])

  useEffect(() => {
    if (handsFreeRef.current.phase !== 'off') return
    setVoiceNotice('')
  }, [activeBotSessionId])
  // Mirror the session list into a ref so the async forget() reads the current list after its
  // confirm dialog (the callback closes over refs only — no stale `sessions`/`active`).
  const sessionsRef = useRef(sessions)
  useEffect(() => {
    sessionsRef.current = sessions
  }, [sessions])

  const refreshSessions = useCallback(async (): Promise<SessionSummary[]> => {
    const b = window.beacon
    if (!b) return []
    const list = await b.sessions.list().catch(() => [] as SessionSummary[])
    setSessions(list)
    // ONE settings read for every row (@shared/settings-batch), not three IPC round trips per session.
    // A failed batch reads as "no local rows", as each per-key `.catch(() => null)` did.
    const settings = await readSettingsChunked(sessionSettingsBatch(list.map((s) => s.id)), (keys) => b.settings.getMany(keys)).catch(
      () => ({}) as Record<string, string>
    )
    const entries = await Promise.all(
      list.map(async (s) => {
        const { viewed: lv, title, pinnedLocal: local } = readSessionSettings(settings, s.id)
        // MIGRATION (B5, Prometheus 341): the daemon owns titles now (durable session_titles
        // table, a set title outranks auto-titling). A leftover LOCAL override is pushed up once
        // and cleared on success; until then it still paints, so nothing flickers. Idempotent —
        // a failed PUT (offline) simply retries on the next refresh.
        if (title) {
          const ok = await b.daemon
            .write(`/api/sessions/${encodeURIComponent(s.id)}/title`, { title }, 'PUT')
            .then(() => true)
            .catch(() => false)
          if (ok) await b.settings.set(`title:${s.id}`, '').catch(() => undefined)
        }
        // Pins are the daemon's now. A local `pinned:<id>` row is a leftover from when they were
        // not: push it up once, then clear it. Without this, switching the read to the daemon
        // silently unpins everything the user pinned before today.
        if (needsPinMigration(s.pinned, local)) {
          const ok = await b.daemon
            .write(`/api/sessions/${encodeURIComponent(s.id)}/pin`, pinBody(true), 'PUT')
            .then(() => true)
            .catch(() => false)
          if (ok) await b.settings.set(`pinned:${s.id}`, '').catch(() => undefined)
        }
        // UNREAD MEANS "MOVED SINCE YOU LAST READ IT" — not "you have never opened this".
        // `lv` is 0 for any session with no local watermark, so `watermark > 0 > lv` marked every
        // historical conversation unread forever: 134 of 182 rows carried a dot, which marks
        // nothing. A session you have never opened has nothing to have moved PAST, so it is not
        // unread; it is simply unvisited. Sessions that move while the app is running still mark
        // themselves from the gateway stream (see the onGateway handler), so a genuinely new
        // arrival is not lost by requiring a watermark here.
        const seenBefore = lv > 0
        const viewingInBots = viewRef.current === 'bots' && activeBotSessionRef.current === s.id
        if (viewingInBots && (s.watermark ?? 0) > lv) {
          void b.settings.set(`viewed:${s.id}`, String(s.watermark ?? 0)).catch(() => undefined)
        }
        return [s.id, !viewingInBots && seenBefore && (s.watermark ?? 0) > lv, title ?? '', s.pinned === true || local === '1'] as const
      })
    )
    setUnread((prev) => {
      const next = { ...prev }
      const botVisible = viewRef.current === 'bots' ? activeBotSessionRef.current : null
      for (const [id, u] of entries) {
        next[id] =
          id === activeRef.current || id === botVisible || poppedRef.current.has(id) || onScreenRef.current.has(id)
            ? false
            : next[id] || u
      }
      // A reply that landed in a conversation you are NOT looking at is the canonical
      // not-visible-on-this-surface event — "a background run finished while you were
      // elsewhere". One toast per session per arrival: `announced` is what stops the poll from
      // raising the same notice every few seconds, and it clears when you open the session.
      // The DISPLAY title from the list (main already resolved daemon title → first user message),
      // with a local rename on top. `titlesRef` alone was the bug: the migration pushed local
      // titles up to the daemon and emptied that map, so every toast fell through to the raw id.
      const served = new Map(list.map((s) => [s.id, s.title]))
      for (const [id, u] of entries) {
        if (!u || id === activeRef.current || id === botVisible || prev[id] || announced.current.has(id)) continue
        announced.current.add(id)
        raiseToast({ kind: 'ok', message: replyToastMessage(served.get(id), titlesRef.current[id], id), actionLabel: 'Dismiss' })
      }
      return next
    })
    // Local display-name overrides (Slice 6) — `title:<id>` settings; daemon ids stay canonical.
    const nextTitles = Object.fromEntries(entries.filter(([, , t]) => t).map(([id, , t]) => [id, t]))
    titlesRef.current = nextTitles
    setTitles(nextTitles)
    setPinned(Object.fromEntries(entries.filter(([, , , p]) => p).map(([id]) => [id, true])))
    return list
  }, [])

  /** Pin = a LOCAL flag in the settings table ('1'; empty clears), same shape as rename. */
  const togglePin = useCallback(async (id: string, pin: boolean) => {
    const b = window.beacon
    if (!b) return
    // Optimistic: the row moves under the cursor, then the daemon confirms or the click is undone.
    setPinned((prev) => ({ ...prev, [id]: pin }))
    try {
      await b.daemon.write(`/api/sessions/${encodeURIComponent(id)}/pin`, pinBody(pin), 'PUT')
      setPinned((prev) => {
        const next = { ...prev }
        if (pin) next[id] = true
        else delete next[id]
        return next
      })
    } catch (err) {
      // LOUD, and reverted. A pin that exists only on this screen is worse than one that failed:
      // the user believes the phone will agree, and it will not.
      setPinned((prev) => {
        const next = { ...prev }
        if (pin) delete next[id]
        else next[id] = true
        return next
      })
      setVoiceNotice(pinFailureNotice(pin, err instanceof Error ? err.message : undefined))
    }
  }, [])

  /** Rename = a LOCAL override in the settings table (the daemon has no rename API). Empty clears. */
  /** Rename writes THROUGH to the daemon (PUT /api/sessions/{id}/title — Prometheus 341/298):
   * durable, shared by every client, and it outranks auto-titling permanently; empty clears back
   * to auto. Optimistic local paint until the next refresh; a daemon failure falls back to the
   * old local-only override so the rename is never silently lost. */
  const rename = useCallback(
    async (id: string, title: string) => {
      const b = window.beacon
      if (!b) return
      const ok = await b.daemon
        .write(`/api/sessions/${encodeURIComponent(id)}/title`, { title }, 'PUT')
        .then(() => true)
        .catch(() => false)
      if (!ok) await b.settings.set(`title:${id}`, title).catch(() => undefined)
      setTitles((prev) => {
        const next = { ...prev }
        if (title) next[id] = title
        else delete next[id]
        return next
      })
      if (ok) void refreshSessions()
    },
    [refreshSessions]
  )

  /** Persist the last real session for launch-restore (renderer-only settings KV; no new IPC). */
  const persistLast = useCallback((id: string) => {
    void window.beacon?.settings.set(LAST_SESSION_KEY, id).catch(() => undefined)
  }, [])

  /** Tell main which session is focused (notification gating); '' = none (Home). */
  const syncActive = useCallback((target: ChatTarget) => {
    window.beacon?.session.setActive(target ?? '')
  }, [])

  /**
   * Mint a fresh session id (the daemon mints via POST /api/sessions). Returns it, or null.
   *
   * DECLARES ITS GATEWAY. This used to send no body, which took the daemon's
   * `desktop` default — the same default a probe script gets for the same reason,
   * making a human's chat indistinguishable from anything that merely used the
   * API. Saying `beacon` is what makes the Desktop chip mean "undeclared caller".
   */
  const createSession = useCallback(async (): Promise<string | null> => {
    const b = window.beacon
    if (!b) return null
    try {
      const res = (await b.daemon.write('/api/sessions', { gateway: BEACON_GATEWAY }, 'POST')) as {
        session_id?: string
      } | null
      const id = res?.session_id
      if (!id) return null
      await refreshSessions()
      return id
    } catch {
      return null // surfaced via the connection indicator on 401
    }
  }, [refreshSessions])

  /** Go to the Home/landing (no conversation open) — reached from the Sidebar "+", palette, Mission. */
  const goHome = useCallback(() => {
    setActive(HOME)
    syncActive(HOME)
    setView('chat')
  }, [syncActive])

  /** Submit-from-Home: mint a session, focus it, and stage the first message for ChatShell to send. */
  /**
   * A branch was created in ChatShell (B4): open it and send the edited text into it. This is
   * `beginFromHome`'s open+stage pair with a session id the DAEMON minted — no createSession,
   * because the fork already exists with its history copied.
   */
  const openForked = useCallback(
    (id: string, text: string) => {
      setActive(id)
      syncActive(id)
      persistLast(id)
      setView('chat')
      setPendingInitial({ id, text })
      void refreshSessions()
    },
    // Same identity-stability reasoning as `select` — see its note.
    [] // eslint-disable-line react-hooks/exhaustive-deps
  )

  /**
   * Start a conversation from the home screen, carrying what was chosen there.
   *
   * The home composer has no session to apply anything to, so it COLLECTS: mode, model, staged
   * files. This mints the session, records the mode against the new id (ChatShell reads it from
   * modeBySession on its first render, so the first turn goes out in the chosen mode), and hands
   * the model and files to ChatShell, which applies them to that first turn.
   */
  const startFromHome = useCallback(
    (start: HomeStart) => {
      void beginFromHome(start.text, {
        createSession,
        open: (id) => {
          setModeBySession((prev) => ({ ...prev, [id]: start.mode }))
          setActive(id)
          syncActive(id)
          persistLast(id)
          setView('chat')
        },
        stageInitial: (id, t) => setPendingInitial({ id, text: t, files: start.files, modelKey: start.modelKey })
      })
    },
    [createSession, syncActive, persistLast]
  )

  /** A message hit: show its session, then hand ChatShell the rowid to land on. */
  const jumpToHit = useCallback(
    (sessionId: string, messageId: string) => {
      setView('chat')
      void select(sessionId)
      setJump({ sessionId, messageId, nonce: Date.now() })
    },
    // select is identity-stable by construction (see its own note); listing it keeps the intent
    // visible without reintroducing the refetch loop that note describes.
    [] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const select = useCallback(
    async (id: string) => {
      // One place at a time: a popped-out session is shown in its own window, not here.
      if (poppedRef.current.has(id)) {
        void window.beacon?.sessionWindows.open(id)
        return
      }
      setActive(id)
      setUnread((prev) => ({ ...prev, [id]: false }))
      announced.current.delete(id)
      const b = window.beacon
      if (!b) return
      b.session.setActive(id)
      void b.settings.set(LAST_SESSION_KEY, id).catch(() => undefined) // remember for launch-restore
      // Read the ref, NOT `sessions`, so this callback stays identity-stable. A `[sessions]` dep
      // here closed an ~8/sec refetch loop: the launch-restore effect lists `select` in its deps,
      // so refreshSessions() → setSessions(new array) → new `sessions` → new `select` → that effect
      // re-runs → refreshSessions() … which also starved the chat stream (replies spun forever).
      // sessionsRef.current === sessions at call time, so behavior is unchanged. Keep deps `[]`.
      const s = sessionsRef.current.find((x) => x.id === id)
      await b.settings.set(`viewed:${id}`, String(s?.watermark ?? 0)).catch(() => undefined)
    },
    []
  )

  // ── Push-to-talk (Voice panel → Listening) ──────────────────────────────────────────────
  // Hold the chosen key while Beacon is in front: the mic opens, and releasing sends one spoken turn to the voice
  // session, the same turn hands-free sends. The rules of a press are @shared/voice-prefs pttReduce: auto-repeat is
  // ignored, another key while it is held is a chord (Right Option + a letter types a character) and throws the
  // recording away, and losing focus cancels, because the keyup then goes to another app.
  const pttPhaseRef = useRef<PttPhase>('idle')
  const pttCaptureRef = useRef<Promise<VoiceCapture | null> | null>(null)
  /** Stops a capture that is still waiting to open (the delay, the voice check, the mic prompt). */
  const pttAbortRef = useRef<(() => void) | null>(null)
  /** When the mic actually opened for this press (0 until it has): a release before that recorded nothing. */
  const pttOpenedRef = useRef(0)
  /** A push-to-talk turn is still being answered: the next press waits for it, like the Voice control does. */
  const pttTurnRef = useRef(false)
  const pttLiveRef = useRef({ voiceConfigured, dictateState, active, speakTurn, select })
  pttLiveRef.current = { voiceConfigured, dictateState, active, speakTurn, select }
  useEffect(() => {
    const b = window.beacon
    if (!b || !pttKey) return
    const label = pttKeyLabel(pttKey)
    const release = async (send: boolean): Promise<void> => {
      const pending = pttCaptureRef.current
      pttCaptureRef.current = null
      if (!pending) return
      // Timed from when the mic OPENED, not from the keydown (the open delay and the voice check come first): a release
      // before it opened, or soon after, recorded nothing worth sending.
      const opened = pttOpenedRef.current
      const tooShort = send && (opened === 0 || Date.now() - opened < PTT_MIN_MS)
      // Busy from the release on, not from when the turn starts: a press while the capture is still closing must not
      // open a second one (two turns would share one reply stream's events).
      if (send && !tooShort) pttTurnRef.current = true
      // Not sending (or a tap): whatever has not opened yet never does, and what has is closed unread.
      if (!send || tooShort) pttAbortRef.current?.()
      pttAbortRef.current = null
      const cap = await pending
      if (!send || tooShort) {
        cap?.cancel()
        setVoiceNotice(tooShort ? `Hold ${label} while you speak, then let go` : '')
        return
      }
      if (!cap) {
        pttTurnRef.current = false
        return
      }
      let samples: Float32Array
      let contextRate: number
      try {
        ;({ samples, contextRate } = await cap.stop())
      } catch (err) {
        pttTurnRef.current = false
        setVoiceNotice(ipcErrorMessage(err, 'the recording could not be read'))
        return
      }
      const live = pttLiveRef.current
      setVoiceNotice('')
      if (live.active !== VOICE_SESSION_ID) void live.select(VOICE_SESSION_ID)
      try {
        await live.speakTurn(pcm16ToBase64(float32ToPcm16At16k(samples, contextRate)))
      } catch (err) {
        setVoiceNotice(ipcErrorMessage(err, 'voice turn failed'))
      } finally {
        pttTurnRef.current = false
      }
    }
    const perform = (effect: ReturnType<typeof pttReduce>['effect']): void => {
      if (effect === 'start') {
        const live = pttLiveRef.current
        // Push-to-talk does not cut across another voice action, and needs the voice path like every voice control.
        if (!live.voiceConfigured || live.dictateState !== 'idle' || handsFreeRef.current.phase !== 'off' || pttCaptureRef.current || pttTurnRef.current) {
          pttPhaseRef.current = 'idle'
          if (!live.voiceConfigured) setVoiceNotice('Voice isn’t set up for this Prometheus, so push-to-talk has nothing to send to')
          else if (pttTurnRef.current) setVoiceNotice('The last spoken turn is still being answered')
          return
        }
        pttOpenedRef.current = 0
        let aborted = false
        pttAbortRef.current = () => { aborted = true }
        const delay = pttOpenDelayMs(pttKey)
        pttCaptureRef.current = (async () => {
          try {
            if (delay) await new Promise((r) => setTimeout(r, delay))
            if (aborted) return null
            setVoiceNotice(`Listening — let go of ${label} to send`)
            await b.voice.preflight() // the voice path first, the microphone last (@shared/voice-gate)
            if (aborted) return null
            const cap = await startVoiceCapture()
            pttOpenedRef.current = Date.now()
            if (aborted) {
              cap.cancel()
              return null
            }
            return cap
          } catch (err) {
            pttPhaseRef.current = 'idle'
            if (!aborted) setVoiceNotice(ipcErrorMessage(err, 'Microphone unavailable — check permissions'))
            return null
          }
        })()
      } else if (effect === 'send' || effect === 'cancel') {
        void release(effect === 'send')
      }
    }
    const onDown = (e: KeyboardEvent): void => {
      const { phase, effect } = pttReduce(pttPhaseRef.current, pttKey, { kind: 'down', code: e.code, repeat: e.repeat, mods: e.code === pttKey && pressModifiers(e) })
      pttPhaseRef.current = phase
      if (e.code === pttKey && pttKey.startsWith('F')) e.preventDefault() // a function key has no meaning in a field
      perform(effect)
    }
    const onUp = (e: KeyboardEvent): void => {
      const { phase, effect } = pttReduce(pttPhaseRef.current, pttKey, { kind: 'up', code: e.code })
      pttPhaseRef.current = phase
      perform(effect)
    }
    const onBlur = (): void => {
      const { phase, effect } = pttReduce(pttPhaseRef.current, pttKey, { kind: 'blur' })
      pttPhaseRef.current = phase
      perform(effect)
    }
    window.addEventListener('keydown', onDown, true)
    window.addEventListener('keyup', onUp, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onDown, true)
      window.removeEventListener('keyup', onUp, true)
      window.removeEventListener('blur', onBlur)
      // The key changed or the view went away mid-press: nothing half-recorded is sent.
      pttPhaseRef.current = 'idle'
      void release(false)
    }
  }, [pttKey])

  const forget = useCallback(
    async (id: string) => {
      const b = window.beacon
      if (!b) return
      const ok = window.confirm(
        `Forget "${id}"?\n\nThis removes the session from Beacon's sidebar for good. Durable history kept on the daemon is not deleted.`
      )
      if (!ok) return
      deletingRef.current.add(id)
      await b.session.forget(id).catch(() => undefined)
      // Drop the draft AND tombstone it. Order is load-bearing in both directions: after the
      // `session.forget` await, because main's deleteSessionSettings is what removes the durable
      // `draft:<id>` row; before setActive, because that is what unmounts ChatShell and runs the
      // unmount flush that would otherwise write the row straight back. See @shared/drafts.
      forgetDraft(id)
      forgetStaged(id)
      // In a split, its pane just closes. Otherwise, if the forgotten session was open, clear the chat
      // view by switching to another session (or the default): ChatShell is keyed by session, so this
      // remounts it empty.
      if (layoutRef.current.panes.length > 1 && layoutRef.current.panes.includes(id)) {
        setActive((l) => removeSession(l, id))
      } else if (activeRef.current === id) {
        const fallback = sessionsRef.current.find((x) => x.id !== id)?.id ?? HOME
        setActive(fallback)
        b.session.setActive(fallback ?? '')
        void b.settings.set(LAST_SESSION_KEY, fallback ?? '').catch(() => undefined)
      }
      setUnread((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      await refreshSessions()
      void doneDeleting(id)
    },
    [refreshSessions, doneDeleting]
  )

  useEffect(() => {
    const b = window.beacon
    if (!b) return
    // Launch-restore: reopen the last real session if it still exists, else show Home (first-run /
    // no-session / stale id). Renderer-only via the settings KV — no new IPC, no daemon change.
    // UNLESS something was chosen while it was awaiting (see chosenSinceMount): the list is on
    // screen and clickable for the whole of both awaits.
    void (async () => {
      const list = await refreshSessions()
      const last = await b.settings.get(LAST_SESSION_KEY).catch(() => null)
      const savedLayout = await b.settings.get(SPLIT_LAYOUT_KEY).catch(() => null)
      // From here the layout is saved as it changes (whether or not this restore applies it).
      layoutRestored.current = true
      if (chosenSinceMount.current) return
      // A saved split comes back as it was (minus sessions forgotten since); a single pane goes through
      // the existing last-session restore, unchanged.
      const known = new Set(list.map((s) => s.id))
      const split = parseLayout(savedLayout, (id) => known.has(id))
      if (split && split.panes.length > 1) {
        setActiveState(split)
        syncActive(focusedTarget(split))
      } else {
        const target = resolveLaunchTarget(last, list.map((s) => s.id))
        setActiveState(single(target))
        syncActive(target)
      }
    })()

    let pending: ReturnType<typeof setTimeout> | null = null
    const scheduleRefresh = (): void => {
      if (pending) return
      pending = setTimeout(() => {
        pending = null
        void refreshSessions()
      }, 1500)
    }
    // One more refresh ~12 s after each finished turn, per session (@shared/title-refresh): the title is
    // written daemon-side after `done`, and a single shared timer missed the second session's.
    const titleRefresh = new TitleRefreshTimers(
      { setTimeout: (cb, ms) => setTimeout(cb, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
      () => void refreshSessions()
    )

    const offStream = b.chat.onStream((f) => {
      // DAEMON LIVENESS, and it belongs HERE rather than in ChatShell. A frame
      // arriving for ANY session proves the gateway is alive — that is a fact
      // about the connection, not about the conversation on screen. ChatShell
      // reads this when its own quiet-timer fires, so a silent SESSION is never
      // reported as a silent DAEMON.
      //
      // This subscription already saw every frame regardless of session (it is
      // what drives unread for background sessions). The liveness fact was
      // available at this layer the whole time; the watchdog was just reading a
      // filtered copy one component down.
      daemonLastSeen.current = Date.now()
      const sid = 'sessionId' in f ? f.sessionId : undefined
      const viewingInBots = viewRef.current === 'bots' && sid !== undefined && activeBotSessionRef.current === sid
      if (sid && sid !== activeRef.current && !viewingInBots && !poppedRef.current.has(sid) && !onScreenRef.current.has(sid) && (f.kind === 'done' || f.kind === 'message' || f.kind === 'delta')) {
        // Idempotent: a delta arrives ~30 times a second per streaming session, and a fresh object
        // when the flag is already set re-renders MainView and the whole sidebar for nothing.
        // Returning `prev` lets React skip the commit; the dot is already on.
        setUnread((prev) => (prev[sid] ? prev : { ...prev, [sid]: true }))
      }
      // Re-read the session list only on frames that can change what a row shows (a new message, a
      // finished turn or command, a turn that died), never per delta: refreshSessions costs one
      // list fetch plus settings reads per row. Deltas still paint live in ChatShell, which has its
      // own subscription.
      if (f.kind === 'done' || f.kind === 'message' || f.kind === 'command_done' || f.kind === 'error') scheduleRefresh()
      if (f.kind === 'done') titleRefresh.arm(f.sessionId)
    })
    // SESSION_SWITCH means "take me to this conversation" — from a notification click or a
    // beacon://open deep link — and both can land while another view is up. select() alone
    // changes the session but leaves the VIEW where it was, so a cold start (Mission home)
    // looked like the link did nothing. Flip the view too.
    const offSwitch = b.session.onSwitch((id) => {
      setView('chat')
      void select(id)
    })
    // Terminal pop-in: the detached window closed via "Pop in" — show the pane here, where the
    // same shell re-attaches. (A window merely CLOSED does not steal the panel.)
    const offPlacement = b.terminal.onPlacement((p) => {
      if (p.cause === 'pop-in') showPane('terminal')
    })
    // Renderer-side jump bus (same pattern as beacon:open-settings): Mission's "needs you" card
    // dispatches this to land on a stalled session without prop-drilling select() through App.
    const onOpenSession = (e: Event): void => {
      const id = (e as CustomEvent<string>).detail
      if (typeof id === 'string' && id) void select(id)
    }
    window.addEventListener('beacon:open-session', onOpenSession)
    return () => {
      offStream()
      offSwitch()
      offPlacement()
      window.removeEventListener('beacon:open-session', onOpenSession)
      if (pending) clearTimeout(pending)
      titleRefresh.dispose()
    }
  }, [refreshSessions, select, syncActive, showPane])

  // Global approval overlay. Approvals carry no session id (they're app-level,
  // not per-session), so this lives here rather than in ChatShell. Two discovery
  // paths, ONE notification authority (main):
  //   1. PUSH — the daemon's `approval_pending`/`approval_resolved` WS frames
  //      apply to the list instantly (applyApprovalFrame). This is discovery.
  //   2. POLL — the 3s REST list, kept as the RECONCILER: it replaces the list
  //      wholesale, so a request resolved elsewhere (Telegram, another client,
  //      timeout) clears within one tick.
  //
  // THE POLL IS NOT REDUNDANT — do not remove it. A WS-only client that missed
  // a frame would show a ghost approval forever; poll is what reconciles state
  // the client missed while not listening. Push makes poll latency-free; poll
  // makes push safe. Keep both (spec beacon-approvals-push-spec.md).
  //
  // Notification moved to MAIN (notifyApproval): the frame path and the poll
  // path both feed main's single dedupe set via approvals:new / the frame
  // handler, so one request gets exactly one notification no matter which saw
  // it first. The in-window Notification that used to fire here is retired.
  const seenApprovals = useRef<Set<string>>(new Set())
  /** requestId → what its resolved frame said (home-answered). */
  const resolvedInfo = useRef<Map<string, { resolution: Resolution | null; answeredOn: string | null }>>(new Map())
  /** Requests THIS Beacon answered: their cards go quietly (or become a result), never "answered elsewhere". */
  const answeredByMe = useRef<Set<string>>(new Set())
  /** Requests already turned into an answered card (dismissed or not): a poll that was in flight can bring a card back for one poll, and its second leaving must not make a second card. */
  const answeredShown = useRef<Set<string>>(new Set())
  /** The list as last seen, to tell a Home card that left unanswered by us. Forgotten when the Prometheus changes, so a switch is not read as answers. */
  const priorApprovals = useRef<ApprovalRequest[] | null>(null)
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    // PUSH path: frames update the list immediately (upsert by requestId).
    const offGateway = b.events.onGateway((ev: GatewayEvent) => {
      if (ev.type !== 'approval_pending' && ev.type !== 'approval_resolved') return
      // What a resolved frame says about HOW and WHERE it was answered, kept for the card that is about to leave (home-answered).
      if (ev.type === 'approval_resolved') {
        const r = coerceResolved(ev.payload)
        if (r) resolvedInfo.current.set(r.requestId, r)
      }
      setApprovals((prev) => withEndedHeld(applyApprovalFrame(prev, { type: ev.type, payload: ev.payload })))
    })
    return () => {
      offGateway()
    }
  }, [])
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let alive = true
    const poll = (): void => {
      void b.approvals
        .list()
        .then((l) => {
          if (!alive) return
          setApprovals(withEndedHeld(l)) // wholesale replace — the reconciler clears ghosts (a card held to show how its request ended stays its few seconds)
          b.approvals.notifyCount(l.length)
          const fresh = l.filter((a) => !seenApprovals.current.has(a.requestId))
          for (const a of fresh) seenApprovals.current.add(a.requestId)
          if (fresh.length > 0) b.approvals.notifyNew(fresh) // main decides notification (dedupes with the frame path)
        })
        .catch(() => undefined)
    }
    poll()
    const id = setInterval(poll, 3000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])

  useEffect(() => {
    const prev = priorApprovals.current
    priorApprovals.current = approvals
    if (!prev) return
    const gone = droppedHomeApprovals(prev, approvals, answeredByMe.current, homeExtsRef.current).filter((g) => !answeredShown.current.has(g.requestId))
    if (gone.length === 0) return
    for (const g of gone) answeredShown.current.add(g.requestId)
    setHomeAnswered((cur) => [
      ...cur.filter((x) => !gone.some((g) => g.requestId === x.approval.requestId)),
      ...gone.map((g) => ({ approval: g, resolution: resolvedInfo.current.get(g.requestId)?.resolution ?? null, answeredOn: resolvedInfo.current.get(g.requestId)?.answeredOn ?? null }))
    ])
  }, [approvals])
  useEffect(() => {
    // Another Prometheus (or any change to the list of them) replaces the whole approvals list: that is not an answer.
    const b = window.beacon
    if (!b) return
    return b.instances.onChanged(() => {
      priorApprovals.current = null
    })
  }, [])
  // A Home approval that arrives for an extension not yet in the advertised Home list: ask again, in case it just appeared.
  useEffect(() => {
    if (approvals.some((a) => a.home && !showHomeCard(a, homeExts))) refreshHomeCapability()
  }, [approvals, homeExts])

  const resolveApproval = useCallback(async (requestId: string, decision: ApprovalDecision, from: ApprovalSurface) => {
    // BREADCRUMB 2 — what survived the prop hop from the card.
    trace({
      point: 'mainview:resolve-enter',
      requestId,
      scope: decision.kind === 'approve' ? decision.scope : undefined,
      detail: `decision.kind=${decision.kind}`
    })
    const b = window.beacon
    if (!b) return
    // This request's card only just appeared, or just moved (one above it was answered): what is
    // under the pointer may not be what was there when the click began. An approve this soon is
    // dropped. A request with no card in the stack has no place to have moved from; one whose
    // place is not recorded yet, or not where the record says, has just moved.
    const at = approvalsRef.current.findIndex((a) => a.requestId === requestId)
    const place = approvalPlaces.current.get(requestId)
    const since = at < 0 ? Infinity : place && place.index === at ? Date.now() - place.at : 0
    if (approveTooSoon(decision, since)) return
    setApprovalErrors((m) => (m[requestId] ? { ...m, [requestId]: '' } : m)) // clear a stale rejection
    answeredByMe.current.add(requestId)
    const approval = approvalsRef.current.find((a) => a.requestId === requestId)
    // Optimistic remove, except an approve of a worker's request: that one can be refused for who is asking (401 not_a_person),
    // and a card that left and came back with the next poll is the flicker that refusal used to cause. It waits for the answer.
    const waits = decision.kind === 'approve' && !!approval?.workerTaskId
    const remove = (): void => setApprovals((p) => p.filter((a) => a.requestId !== requestId))
    if (!waits) remove()
    try {
      // BREADCRUMB 3 — about to cross the process boundary. A row here with no
      // main:handler-enter means the invoke did not arrive.
      trace({
        point: 'mainview:pre-invoke',
        requestId,
        scope: decision.kind === 'approve' ? decision.scope : undefined
      })
      await b.approvals.resolve(requestId, decision, from)
      if (waits) remove()
      if (decision.kind === 'approve' && approval && showHomeCard(approval, homeExtsRef.current)) {
        const answered = approval
        setHomeResults((p) => [...p.filter((r) => r.requestId !== requestId), answered])
      }
    } catch (err) {
      answeredByMe.current.delete(requestId) // it was not answered after all: the card comes back
      // Not this Beacon's to approve: say so once, in place of Approve; the card stays, with Deny.
      const line = approval ? cannotApproveLine(approval, err) : null
      if (line) {
        setCannotApprove((m) => ({ ...m, [requestId]: line }))
        return
      }
      // The request ended before this answer reached it (410): say how, in words, in place of Approve. The card is put back so the words
      // are seen; the next poll no longer lists the request, and it goes.
      const ended = endedLine(err)
      if (ended) {
        // Held on screen a few seconds whatever the poll or a frame says, so the words are read before the card goes.
        if (approval) endedHold.current.set(requestId, { approval, index: Math.max(0, at), until: Date.now() + ENDED_HOLD_MS })
        if (!waits && approval) setApprovals((p) => (p.some((a) => a.requestId === requestId) ? p : [...p.slice(0, Math.max(0, at)), approval, ...p.slice(Math.max(0, at))]))
        setNotWaiting((m) => ({ ...m, [requestId]: ended }))
        return
      }
      // Prometheus took the call and found nothing to answer: say so on the card, once, in place of Approve. The card stays (and can be put away).
      const none = notResolvedLine(err)
      if (none) {
        // Not put back here: Prometheus has just said it is not waiting for this. A card that is still listed comes back with the next poll, carrying this line.
        setNotWaiting((m) => ({ ...m, [requestId]: none }))
        return
      }
      // SPRINT-CONSENT: a rejected resolve is SHOWN, never swallowed. Beacon holds no verb list —
      // the daemon's normalise_scope is the sole authority — so a 400 here is the only signal that
      // the two vocabularies have drifted. Silently discarding it (the previous `.catch(() =>
      // undefined)`) is what would let a scope Beacon offers but the daemon rejects look like a
      // successful approval. The request is still pending server-side, so the 3s poll restores the
      // card on its own; this only has to carry the reason back to it.
      // Refused and still pending: the card comes straight back, where it was, with why. Left to
      // the next poll it was gone for up to three seconds, which reads as "approved".
      if (!waits && approval) setApprovals((p) => (p.some((a) => a.requestId === requestId) ? p : [...p.slice(0, Math.max(0, at)), approval, ...p.slice(Math.max(0, at))]))
      setApprovalErrors((m) => ({ ...m, [requestId]: refusalWords(err) }))
    }
  }, [])

  // ── Slice 5: global keys — ⌘K palette, ? cheat sheet (never inside inputs) ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        // ⌘⇧F (frozen spec): global conversation search. ⌘F stays free for a future
        // find-in-conversation, which is why this is not the plainer chord.
        e.preventDefault()
        setPaletteOpen(false)
        setSheetOpen(false)
        setSearchQuery((q) => (q === null ? '' : null))
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSheetOpen(false)
        setPaletteOpen((o) => !o)
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === '\\' && !inEditable(e)) {
        e.preventDefault()
        toggleFocusMode()
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === '[' && !inEditable(e)) {
        e.preventDefault()
        goViewBack()
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === ']' && !inEditable(e)) {
        e.preventDefault()
        goViewForward()
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && paneForChord(e.key)) {
        // ⌘n toggles the nth pane in dock order. Derived from PANEL_PANES rather than a literal
        // /^[1-3]$/, which had to be remembered and would have left ⌘4 silently dead.
        // Each toggles; from any view but chat it opens (and brings the chat view up).
        e.preventDefault()
        togglePane(paneForChord(e.key) as PanelPane)
      } else if (e.key === 'Escape' && !inEditable(e) && !paletteOpenRef.current && !sheetOpenRef.current && !searchOpenRef.current) {
        if (handsFreeRef.current.phase !== 'off') {
          e.preventDefault()
          void onHandsFreeToggle()
        } else if (canDock(viewRef.current) && panelRef.current.open) {
          // R3: Esc closes the dock — when no overlay is up to take the key first, and never from
          // inside an input (the composer, the terminal's textarea, and the palette own their Esc).
          closePanel()
        }
      } else if (e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey && !inEditable(e)) {
        e.preventDefault()
        setPaletteOpen(false)
        setSheetOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePane, closePanel, toggleFocusMode, goViewBack, goViewForward, onHandsFreeToggle])

  // The context meters' way to the full breakdown. Status is put away in everyday mode: a meter is then a reading, not a link (a
  // click that left the conversation for Today would explain nothing).
  const openStatus = viewVisible('status', uiMode) ? () => setView('status') : undefined

  const paletteCommands: PaletteCommand[] = [
    // Only the views this mode shows; the home goes by its name in this mode (Today or Mission).
    ...NAV_VIEWS.filter((v) => viewVisible(v.id, uiMode)).map<PaletteCommand>((v) => ({
      id: `view:${v.id}`,
      label: `Go to ${v.id === 'mission' ? homeLabel(uiMode) : v.label}`,
      group: 'view',
      run: () => setView(v.id)
    })),
    // Connected, healthy extensions that advertise an embedded workspace — one keystroke away.
    ...(viewVisible('integrations', uiMode)
      ? promotedEmbeds.map<PaletteCommand>((w) => ({
          id: `embed:${w.id}`,
          label: `Open ${w.name}`,
          hint: w.viewTitle,
          group: 'view',
          run: () => openEmbedWorkspace(w.id)
        }))
      : []),
    // Slice 8: deep-links into the native surfaces (Config tabs) — Memory/Skills/Telemetry/… are
    // one keystroke away without growing the nav rail.
    ...['connectors', 'memory', 'skills', 'telemetry', 'sentinel', 'wiki', 'cron', 'profiles'].filter((tabId) => configTabVisible(tabId, uiMode)).map<PaletteCommand>((tabId) => ({
      id: `surface:${tabId}`,
      label: `Open ${tabId[0].toUpperCase()}${tabId.slice(1)}`,
      hint: 'config',
      group: 'view',
      run: () => {
        setConfigTab(tabId)
        setView('config')
      }
    })),
    ...sessions.map<PaletteCommand>((s) => ({
      id: `session:${s.id}`,
      label: `Open ${titles[s.id] ?? s.title ?? s.id}`,
      hint: s.gateway,
      group: 'session',
      run: () => {
        void select(s.id)
        setView('chat')
      }
    })),
    {
      id: 'action:focus-mode',
      label: focusMode ? 'Exit focus mode (show sidebar & dock)' : 'Enter focus mode (hide sidebar & dock)',
      hint: '⌘\\',
      group: 'action',
      run: toggleFocusMode
    },
    {
      id: 'action:new-chat',
      label: 'New chat',
      group: 'action',
      run: goHome
    },
    {
      id: 'action:prompts',
      label: 'Saved prompts…',
      group: 'action',
      run: () => setPromptsDialog({})
    },
    {
      id: 'action:reconnect',
      label: 'Reconnect to gateway',
      group: 'action',
      run: () => void window.beacon?.connection.reconnect()
    },
    {
      id: 'action:settings',
      label: 'Open Connection Settings',
      hint: '⌘,',
      group: 'action',
      run: () => window.dispatchEvent(new Event('beacon:open-settings'))
    },
    // R3: the dock's three panes, one verb each — the palette is where tools that earn no rail
    // slot stay reachable from any view.
    ...PANEL_PANES.map<PaletteCommand>((p) => ({
      id: `action:${p.id}`,
      label: panelShowing && panel.pane === p.id ? `Close the ${p.label.toLowerCase()} pane` : `Open the ${p.label.toLowerCase()} pane`,
      hint: p.shortcut,
      group: 'action',
      run: () => togglePane(p.id)
    })),
    {
      id: 'action:shortcuts',
      label: 'Show keyboard shortcuts',
      hint: '?',
      group: 'action',
      run: () => setSheetOpen(true)
    },
    // The Settings switch, from the keyboard: a view someone remembers and cannot find is one
    // palette entry away, in words that say what it will do. After the fixed actions, so the
    // list the palette opens on is unchanged.
    {
      id: 'action:ui-mode',
      label: uiMode === 'everyday' ? 'Show everything (Mission, Coding, Activity…)' : 'Show only the everyday views',
      group: 'action',
      run: () => setUiMode(uiMode === 'everyday' ? 'full' : 'everyday')
    },
    ...FONT_PRESET_META.map<PaletteCommand>((preset) => ({
      id: `action:font:${preset.id}`,
      label: `Font: ${preset.label} (${preset.pair})`,
      hint: 'appearance',
      group: 'action',
      run: () => void setFontPreset(preset.id)
    })),
    // Saved prompts and starters, AFTER the fixed actions: the palette shows five rows a group, so
    // rows put first would push Reconnect and Settings out of the list it opens on. Choosing one
    // opens the chat view with its text in the message box; it is never sent from here.
    ...starters(savedPrompts).map<PaletteCommand>((s) => ({
      id: `prompt:${s.id}`,
      label: `Use prompt: ${s.title}`,
      hint: s.name ? `/${s.name}` : undefined,
      group: 'action',
      run: () => insertSavedPrompt(s.text)
    }))
  ]

  // The voice controls exist only when voice is configured, or while one is running, so a
  // recording or a hands-free session can always be stopped from the control that started it.
  // An absent handler is what hides a control (AgentChatToggle, ChatHome and ChatShell all read it).
  // Hands-free additionally needs the oara entry's VAD listener (handsFreeReady above).
  const voiceOffered = (handsFreeReady && handsFreeAllowed) || handsFreePhase !== 'off'
  const dictationOffered = voiceConfigured || dictateState !== 'idle'

  return (
    <GatewayStoreProvider>
      <PreviewProvider>
      {approvals.length > 0 || homeResults.length > 0 || homeAnswered.length > 0 ? (
        <div
          style={{
            position: 'fixed',
            top: 12,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 50,
            width: 'min(560px, 90vw)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8
          }}
          ref={approvalsArea}
          data-approvals-area=""
        >
          {minimized.size > 0 ? (
            <button className="approval-badge" onClick={restoreApprovals} data-testid="approval-badge" aria-label={`${minimized.size} approval request${minimized.size === 1 ? '' : 's'} waiting. Show ${minimized.size === 1 ? 'it' : 'them'}.`} style={approvalBadge}>
              {minimized.size} request{minimized.size === 1 ? '' : 's'} waiting for you · Show
            </button>
          ) : null}
          {approvals.filter((a) => !minimized.has(a.requestId)).map((a) =>
            showHomeCard(a, homeExts) ? (
              <HomeApprovalCard
                key={a.requestId}
                approval={a}
                critical={approvalCardOnly(a.requestId)}
                error={approvalErrors[a.requestId] || null}
                cannotApprove={cannotApprove[a.requestId] ?? notWaiting[a.requestId] ?? null}
                disclosureOpen={isDisclosureOpen(disclosedFor, a.requestId)}
                onToggleDisclosure={() => setDisclosedFor((s) => toggleDisclosure(s, a.requestId))}
                onResolve={(d, from) => void resolveApproval(a.requestId, d, from)}
              />
            ) : (
              <ExecApprovalCard
                key={a.requestId}
                approval={a}
                critical={approvalCardOnly(a.requestId)}
                activeSessionId={view === 'chat' ? active : view === 'bots' ? activeBotSessionId : null}
                error={approvalErrors[a.requestId] || null}
                cannotApprove={cannotApprove[a.requestId] ?? notWaiting[a.requestId] ?? null}
                disclosureOpen={isDisclosureOpen(disclosedFor, a.requestId)}
                onToggleDisclosure={() => setDisclosedFor((s) => toggleDisclosure(s, a.requestId))}
                onResolve={(d, from) => void resolveApproval(a.requestId, d, from)}
                onMinimize={() => setMinimized((s) => new Set(s).add(a.requestId))}
                onMakeOwner={cannotApprove[a.requestId] ? openMakeOwner : undefined}
              />
            )
          )}
          {homeAnswered.map((x) => (
            <HomeAnsweredCard
              key={`answered:${x.approval.requestId}`}
              approval={x.approval}
              resolution={x.resolution}
              answeredOn={x.answeredOn}
              onDismiss={() => setHomeAnswered((p) => p.filter((y) => y.approval.requestId !== x.approval.requestId))}
            />
          ))}
          {homeResults.map((r) => (
            <HomeResultCard key={`result:${r.requestId}`} approval={r} onDismiss={() => setHomeResults((p) => p.filter((x) => x.requestId !== r.requestId))} />
          ))}
        </div>
      ) : null}
      <div className="shell">
        <NavRail
          view={view}
          onSelect={setView}
          lastInGroup={lastWorkspaceView ? { 'grp:workspace': lastWorkspaceView } : undefined}
        />
        <InspectorSync view={view} panel={panel} showPane={showPane} closePreviewWhenHidden />
        <div className="view-area">
          {view === 'chat' ? (
            <div className="layout">
              {/* R3: the session list collapses (rail-only) while the browser or terminal shows,
                  so the thread keeps its reading width; the inspector leaves it alone. */}
              {sessionsShowing ? (
                <Sidebar
                  sessions={sessions}
                  active={active ?? ''}
                  unread={unread}
                  titles={titles}
                  pinned={pinned}
                  onTogglePin={(id, pin) => void togglePin(id, pin)}
                  onSelect={(id) => void select(id)}
                  onForget={(id) => void forget(id)}
                  onRename={(id, t) => void rename(id, t)}
                  onNew={goHome}
                  onManage={() => setView('sessions')}
                  onOpenStatus={openStatus}
                  width={listShown}
                  onWidth={onListWidth}
                  popped={popped}
                  onPopOut={popOut}
                  onReturnHere={returnHere}
                  onScreen={onScreenSet}
                  onOpenBeside={(id) => openSessionBeside(id, 'right')}
                  canOpenBeside={canOpenBeside}
                  fitWidth={(w) => fitSessionListWidth(w, window.innerWidth, dockFootprint, conversationMin)}
                  pendingApprovals={rowApprovals}
                  onReviewApproval={showApproval}
                  outboxFailed={outboxFailed}
                  onReconnect={() => void window.beacon?.connection.reconnect()}
                />
              ) : null}
              {/* THE PANES (@shared/split-panes): one conversation per pane, left to right, one focused.
                  Every pane renders the SAME tree, keyed by its session, so moving focus between panes
                  never remounts a conversation (its scroll, its draft and its history stay put): focus
                  only decides which props a pane gets. The focused pane gets everything that means
                  "the open conversation": Send to chat, voice, dictation, the dock, a search jump.

                  Each pane has its own boundary, keyed by session. ChatShell renders the daemon's
                  frames, the surface most likely to meet a shape it does not expect; one bad message
                  costs that pane, never the window (the Sidebar, outside, is the way out). The single
                  `.panes` element is also what the dock measures its room from (SidePanel). */}
              <div ref={panesRef} className={`panes${sessionDrag ? ' is-dragging-session' : ''}`} data-pane-count={layout.panes.length}>
              {[
                ...layout.panes.map((target, i) => ({ target, i, kept: false })),
                ...keptPanes.map((target) => ({ target: target as ChatTarget, i: -1, kept: true }))
              ].flatMap(({ target, i, kept }) => {
                // ONE flat keyed list, visible panes then kept ones, so a session moving between the
                // two keeps its component (a nested array per pane would key by position instead).
                // A kept pane is hidden and inert, never focused, never a drop target.
                const focused = !kept && i === layout.focus
                const multi = !kept && layout.panes.length > 1
                return [
                  i > 0 ? (
                    <PaneDivider key={`divider:${layout.panes[i - 1] ?? 'home'}|${target ?? 'home'}`} index={i - 1} container={panesRef} onCommit={commitPaneWidths} onReset={evenPaneWidths} />
                  ) : null,
                  <section
                    key={target ?? 'home'}
                    style={multi ? { flexGrow: weights[i] } : undefined}
                    className={kept ? 'pane is-kept' : `pane${focused ? ' is-focused' : ''}${multi ? ' is-split' : ''}`}
                    data-pane-index={kept ? undefined : i}
                    data-session={target ?? ''}
                    inert={kept}
                    aria-hidden={kept || undefined}
                    onMouseDownCapture={kept ? undefined : () => focusPaneAt(i)}
                    onFocusCapture={kept ? undefined : () => focusPaneAt(i)}
                  >
              <ErrorBoundary
                key={target ?? 'home'}
                label={target === null ? 'the new-chat screen' : 'this conversation'}
                hint={
                  target === null
                    ? 'Pick a conversation from the list, or reload.'
                    : 'Your other conversations are unaffected — pick one from the list.'
                }
              >
              {target === null ? (
                <ChatHome
                  onSubmit={startFromHome}
                  insert={composerInsert}
                  onInsertConsumed={onInsertConsumed}
                  fileInsert={fileInsert}
                  onFileInsertConsumed={onFileInsertConsumed}
                  dockPane={panelShowing ? panel.pane : null}
                  onToggleDock={togglePane}
                  handsFreePhase={handsFreePhase}
                  onHandsFreeToggle={voiceOffered ? () => void onHandsFreeToggle() : undefined}
                  dictateState={dictateState}
                  onDictateToggle={dictationOffered ? onDictateToggle : undefined}
                  dictated={dictated?.target === '__home__' ? dictated : null}
                  onDictationConsumed={() => setDictated(null)}
                  voiceNotice={voiceNotice}
                  onManagePrompts={(draft) => setPromptsDialog({ draft })}
                  sessionCount={sessions.length}
                  onOpenConfigTab={(tab) => {
                    setConfigTab(tab)
                    setView('config')
                  }}
                />
              ) : focused && activePopped ? (
                <div className="popped-placeholder" role="status">
                  <div className="popped-placeholder-body">
                    <Icon name="popout" size={18} />
                    <p className="popped-placeholder-title">This conversation is open in its own window.</p>
                    <p className="popped-placeholder-note">One place at a time: it moves back here when that window closes.</p>
                    <div className="popped-placeholder-actions">
                      <button className="popped-placeholder-btn is-primary" onClick={() => void window.beacon?.sessionWindows.open(target)} disabled={popping === target}>
                        Bring its window to the front
                      </button>
                      <button className="popped-placeholder-btn" onClick={() => returnHere(target)} disabled={popping === target}>
                        Return it here
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <ChatShell
                  key={target}
                  sessionId={target}
                  shown={!kept}
                  onPopOut={() => popOut(target)}
                  onClosePane={multi ? () => closePaneAt(i) : undefined}
                  initialMessage={pendingInitial?.id === target ? pendingInitial.text : undefined}
                  initialFiles={pendingInitial?.id === target ? pendingInitial.files : undefined}
                  initialModelKey={pendingInitial?.id === target ? pendingInitial.modelKey : undefined}
                  onInitialSent={() => setPendingInitial(null)}
                  mode={resolveSessionMode(modeBySession, target)}
                  onModeChange={(m) => setModeBySession((prev) => ({ ...prev, [target]: m }))}
                  daemonLastSeen={() => daemonLastSeen.current}
                  voiceState={focused ? voiceState : undefined}
                  voiceNotice={focused ? voiceNotice : undefined}
                  dictateState={focused ? dictateState : undefined}
                  onDictateToggle={focused && dictationOffered ? onDictateToggle : undefined}
                  dictated={focused && dictated?.target === target ? dictated : null}
                  onDictationConsumed={() => setDictated(null)}
                  insert={focused ? composerInsert : null}
                  onInsertConsumed={onInsertConsumed}
                  fileInsert={focused ? fileInsert : null}
                  onFileInsertConsumed={onFileInsertConsumed}
                  handsFreePhase={focused ? handsFreePhase : undefined}
                  onHandsFreeToggle={focused && voiceOffered ? () => void onHandsFreeToggle() : undefined}
                  jumpTo={jump && jump.sessionId === target ? jump : null}
                  onJumpHandled={onJumpHandled}
                  sessionTitle={titles[target] ?? sessions.find((s) => s.id === target)?.title}
                  onForked={openForked}
                  dockPane={focused && panelShowing ? panel.pane : null}
                  onToggleDock={focused ? togglePane : undefined}
                  pinned={!!pinned[target]}
                  onTogglePin={() => void togglePin(target, !pinned[target])}
                  onRenameSession={(t) => void rename(target, t)}
                  onDeleteSession={() => void forget(target)}
                  onOpenStatus={openStatus}
                />
              )}
              </ErrorBoundary>
                    {sessionDrag && !kept ? (
                      <PaneDropZones
                        index={i}
                        canSplit={layout.panes.length < maxPanes && target !== null}
                        onDropSession={onPaneDrop}
                      />
                    ) : null}
                  </section>
                ]
              })}
              </div>
              {/* The DOCK is a panel too, and it renders daemon-shaped data (the run inspector, the
                  Progress pane). Keyed by pane so switching panes clears a fallback; pinned to the
                  pane's width so a broken pane does not squeeze the conversation. The dock buttons
                  in the thread header, outside this boundary, still close it. */}
              {panelShowing ? (
                <ErrorBoundary
                  key={panel.pane}
                  label={`the ${paneInfo(panel.pane).label} pane`}
                  hint="Close it from the dock buttons in the conversation header, or open another pane."
                  width={panelWidths[panel.pane] ?? paneInfo(panel.pane).defaultWidth}
                >
                <SidePanel
                  pane={panel.pane}
                  width={panelWidths[panel.pane] ?? paneInfo(panel.pane).defaultWidth}
                  onWidth={onPanelWidth}
                  onClose={closePanel}
                  onSendToChat={sendToChat}
                  onOpenSession={(id) => void select(id)}
                  onOpenView={setView}
                  sessionId={active}
                  view={view}
                  pendingApprovalIds={pendingApprovalIds}
                  conversationMin={conversationMin}
                />
                </ErrorBoundary>
              ) : null}
            </div>
          ) : (
            // R2: every other surface is its pill row (when it has a second level) over the view.
            <div className="surface">
              {usesPillRow(view) ? <SubNav view={view} onSelect={setView} counts={subNavCounts} embeddedWorkspaces={promotedEmbeds} activeEmbedId={effectiveEmbedId} onSelectEmbed={openEmbedWorkspace} /> : null}
              {/* SubNav is deliberately OUTSIDE this boundary: it is the way out of a broken view.
                  A boundary around the whole surface would take the pill row with it, leaving a
                  person staring at a dead panel with no route to any other one. */}
              {/* KEYED BY VIEW, and that is load-bearing rather than decorative. Without the key,
                  React reconciles the SAME boundary element across a view change, so its captured
                  error survives: switching away from a broken panel would keep showing that panel's
                  error surface forever, with a pill row right there that appears to do nothing.
                  Keying remounts the boundary per view, so navigating away clears it — which is the
                  whole reason SubNav sits outside. */}
              <ErrorBoundary
                key={view}
                label={`the ${view === 'mission' ? homeLabel(uiMode) : viewLabel(view)} view`}
                hint="The rest of Beacon still works — switch views from the rail."
              >
              {/* An approved device (not the owner): a view that reads only the owner's routes is the note instead, and never mounts,
                  so nothing is asked that Prometheus would refuse (the 0.4.5 sweep, S1–S9). Coding keeps its own surface. Until main has
                  said which (the page's first moments), such a view waits rather than asks. */}
              {ownerGate && view !== 'coding' && view !== 'loop-manager' && view !== 'handoffs' && view !== 'blackboard' ? (
            ownerGate === 'note' ? <OwnerOnlyNote area={view} /> : null
          ) : view === 'mission' && uiMode === 'everyday' ? (
            <TodayHome
              approvals={rowApprovals}
              approvalCardOnly={approvalRowCardOnly}
              onShowApproval={showApproval}
              onResolveApproval={(id, d) => void resolveApproval(id, d, 'row')}
              onNewChat={goHome}
              onOpenView={setView}
              onOpenSession={(id) => {
                void select(id)
                setView('chat')
              }}
              titles={Object.fromEntries(sessions.map((s) => [s.id, titles[s.id] ?? s.title ?? '']))}
            />
          ) : view === 'mission' ? (
            <MissionHome
              approvals={rowApprovals}
              approvalCardOnly={approvalRowCardOnly}
              onShowApproval={showApproval}
              onResolveApproval={(id, d) => void resolveApproval(id, d, 'row')}
              onNewChat={goHome}
              onOpenView={setView}
              onOpenSession={(id) => {
                void select(id)
                setView('chat')
              }}
              onOpenBot={(botId) => {
                setFocusBotId(botId)
                setView('bots')
              }}
              voicePhase={handsFreePhase}
              micLevel={micLevel}
              onVoiceToggle={() => void onHandsFreeToggle()}
            />
          ) : view === 'toolfeed' ? (
            <ToolCallFeed />
          ) : view === 'activity' ? (
            <ActivityFeed />
          ) : view === 'status' ? (
            <StatusPanel sessionId={active ?? ''} />
          ) : view === 'gym' ? (
            <GymPanel />
          ) : view === 'bots' ? (
            <BotsPanel
              initialSelectedId={focusBotId}
              sessions={sessions}
              unread={unread}
              popped={popped}
              onFocusPopped={(id) => void window.beacon?.sessionWindows.open(id)}
              onReturnPopped={returnHere}
              onVisibleSessionChange={onBotsVisibleSessionChange}
              daemonLastSeen={() => daemonLastSeen.current}
              voiceNotice={voiceNotice}
              dictateState={dictateState}
              onDictateToggle={dictationOffered ? onDictateToggle : undefined}
              dictated={activeBotSessionId && dictated?.target === `bots:${activeBotSessionId}` ? dictated : null}
              onDictationConsumed={() => setDictated(null)}
              onOpenSession={(id) => {
                void select(id)
                setView('chat')
              }}
            />
          ) : view === 'sessions' ? (
            <SessionsPanel
              sessions={sessions}
              active={active ?? ''}
              onOpen={(id) => {
                void select(id)
                setView('chat')
              }}
              onPurged={(id) => {
                // The daemon has already destroyed its rows; drop OUR copy too, or the cache would
                // keep serving a conversation that no longer exists anywhere else — the exact
                // "deleted but still readable" state a purge exists to prevent. Reuses the forget
                // path, which also clears the local title/viewed/pinned rows.
                deletingRef.current.add(id)
                const forgotten = window.beacon?.session.forget(id).catch(() => undefined)
                void forgotten?.then(async () => {
                  forgetStaged(id)
                  await refreshSessions() // not before: until then the list still has it
                  await doneDeleting(id)
                })
                if (layoutRef.current.panes.length > 1 && layoutRef.current.panes.includes(id)) {
                  setActive((l) => removeSession(l, id))
                } else if (activeRef.current === id) {
                  const fallback = sessionsRef.current.find((x) => x.id !== id)?.id ?? HOME
                  setActive(fallback)
                  window.beacon?.session.setActive(fallback ?? '')
                }
              }}
            />
          ) : view === 'board' ? (
            <BoardPanel sessions={sessions} active={active ?? ''} />
          ) : view === 'files' ? (
            <FilesPanel />
          ) : view === 'checkpoints' ? (
            <CheckpointsPanel sessions={sessions} active={active ?? ''} />
          ) : view === 'documents' ? (
            <DocumentsPanel />
          ) : view === 'coding' || view === 'loop-manager' || view === 'handoffs' || view === 'blackboard' ? (
            // The Coding surface draws its own second level as a left column and carries the
            // dock's Terminal/Browser beside the run (see CodingSurface).
            <div className="coding-with-dock">
              <CodingSurface view={view} onSelect={setView} dockPane={panelShowing ? panel.pane : null} onToggleDock={togglePane}>
                {ownerGate === 'note' ? (
                  <OwnerOnlyNote area={view} />
                ) : ownerGate === 'wait' ? null : view === 'coding' ? (
                  <CodingPanel />
                ) : view === 'loop-manager' ? (
                  <LoopManagerPanel />
                ) : view === 'handoffs' ? (
                  <HandoffsPanel />
                ) : (
                  <BlackboardPanel />
                )}
              </CodingSurface>
              {panelShowing ? (
                <SidePanel
                  pane={panel.pane}
                  width={panelWidths[panel.pane] ?? paneInfo(panel.pane).defaultWidth}
                  onWidth={onPanelWidth}
                  onClose={closePanel}
                  onSendToChat={sendToChat}
                  onOpenSession={(id) => void select(id)}
                  sessionId={null}
                  view={view}
                  pendingApprovalIds={pendingApprovalIds}
                  approvalCardOnly={approvalRowCardOnly}
                  onShowApproval={showApproval}
                  onResolveApproval={(id, d) => void resolveApproval(id, d, 'row')}
                />
              ) : null}
            </div>
          ) : view === 'skills' ? (
            <SkillsPanel />
          ) : view === 'artifacts' ? (
            <ArtifactsPanel
              onBuildArtifact={(prompt) => {
                setView('chat')
                sendToChat(prompt)
              }}
            />
          ) : view === 'wiki' ? (
            <WikiPanel />
          ) : view === 'integrations' && effectiveEmbedId ? (
            <ErrorBoundary
              key={`embed:${effectiveEmbedId}`}
              label={`the ${activeEmbed?.name ?? effectiveEmbedId} workspace`}
              hint="The rest of Beacon still works — switch views from the pill row or rail."
            >
              <EmbedWorkspaceSurface
                id={effectiveEmbedId}
                workspace={activeEmbed}
                onOpenIntegrations={() => setView('integrations')}
              />
            </ErrorBoundary>
          ) : view === 'integrations' ? (
            <IntegrationsPanel
              onOpenConnectors={() => {
                setConfigTab('connectors')
                setView('config')
              }}
              onOpenEmbed={openEmbedWorkspace}
            />
          ) : view === 'config' ? (
            <ConfigPanel key={configTab ?? 'default'} initialTab={configTab ?? undefined} />
          ) : (
            <StubPanel view={view} />
          )}
              </ErrorBoundary>
            </div>
          )}
        </div>
        {/* Off the chat view the preview is still its own pane beside the surface; on the chat view
            it is the dock's inspector (R3: one dock slot on the right of the thread). */}
        {view !== 'chat' ? (
          <PreviewPane
            onOpenSession={(id) => {
              setView('chat')
              void select(id)
            }}
            onSendToChat={(text) => {
              setView('chat')
              sendToChat(text)
            }}
          />
        ) : null}
        <ComposeRelay onInsert={sendToChat} />
        <BrowserHostRelay onReattached={showBrowser} />
        <PaneLinkRelay onShow={showBrowserForLink} />
      </div>
      {paletteOpen ? (
        <PaletteLayer
          commands={paletteCommands}
          onClose={() => setPaletteOpen(false)}
          onSearch={(q) => {
            setPaletteOpen(false)
            setSearchQuery(q)
          }}
        />
      ) : null}
      {searchQuery !== null ? (
        <SearchLayer initialQuery={searchQuery} onClose={() => setSearchQuery(null)} onJump={jumpToHit} />
      ) : null}
      {sheetOpen ? <ShortcutSheet onClose={() => setSheetOpen(false)} /> : null}
      {fileOfferNote ? (
        <div role="status" className="offer-note" data-testid="offer-note">
          {fileOfferNote}
        </div>
      ) : null}
      {fileOffer ? (
        <OfferedFilesDialog
          key={fileOffer.id}
          offer={fileOffer}
          // Not offered for a conversation that is in its own window: there is no message box for
          // it here to put the files in.
          conversation={offerFor && offerFor.offerId === fileOffer.id && offerFor.session !== null ? (titles[offerFor.session] ?? sessions.find((x) => x.id === offerFor.session)?.title ?? 'this conversation') : null}
          onAdd={(files, where, left) => {
            // Some of what was listed may not have been added after all: say which, where it will be seen.
            if (left) setFileOfferNote(left)
            // Into a message box, as attachments. Nothing is sent from here.
            // The conversation that was open when this screen came up, which is the one its button
            // names: not whichever is open by the time of the click.
            const here = where === 'this' && offerFor?.offerId === fileOffer.id ? offerFor.session : null
            if (here === null) goHome()
            else setView('chat')
            setFileInsert({ files, n: ++insertSeq.current, target: here ?? HOME_TARGET })
            // The message box does not take the keyboard for this (the new-chat screen would
            // otherwise focus itself): the files came from outside Beacon, and the next key the
            // person presses should not land beside them with Enter one key away.
            // (Not if the next offer's screen is already up: its "Don't add" keeps the keyboard.)
            setTimeout(() => {
              const el = document.activeElement
              if (el instanceof HTMLElement && !el.closest('[data-testid="offered-files"]')) el.blur()
            }, 80)
          }}
          // Only if this is still the offer on screen: main hands over the next one as soon as
          // this one is answered, and that one must not be cleared by this one closing.
          onFail={setFileOfferNote}
          onClose={() => setFileOffer((cur) => (cur?.id === fileOffer.id ? null : cur))}
        />
      ) : null}
      {promptsDialog ? <SavedPromptsDialog draft={promptsDialog.draft} onUse={insertSavedPrompt} onClose={() => setPromptsDialog(null)} /> : null}
      <ComputerEmergencyStop onNotify={raiseToast} />
      <ToastStack toasts={toasts} onDismiss={(id) => setToasts((prev) => dismissToast(prev, id))} />
      {/* Hands-free, made visible. The Voice segment always started the mic and the VAD; what it
          never did was SHOW you that, so pressing it looked like nothing happened. */}
      {handsFreePhase !== 'off' ? (
        <VoiceOverlay
          state={handsFreeRef.current}
          startedAt={handsFreeStartedAt}
          level={micLevel}
          transcript={voiceTranscript}
          agentName="Prometheus"
          holding={holding}
          onHoldChange={(held) => {
            holdingRef.current = held
            setHolding(held)
            if (!held) flushHeldUtterance()
          }}
          onSend={flushHeldUtterance}
          canSend={heldReady}
          onClose={() => dispatchHandsFree({ kind: 'stop' })}
        />
      ) : null}
      </PreviewProvider>
    </GatewayStoreProvider>
  )
}

/**
 * The palette plus its FILES group.
 *
 * A layer for the same structural reason SearchLayer is one: opening a file means `usePreview()`,
 * and MainView's body RENDERS PreviewProvider, so a hook called up there binds to the no-op
 * default and the pane silently never opens.
 *
 * The workspace listing is fetched WHEN THE PALETTE OPENS, not on mount: it is one shallow
 * `/api/files` call whose result is only ever looked at here, and paying for it on every launch
 * to populate a list nobody has asked for yet is the kind of cost that never shows up in a
 * screenshot. A daemon that cannot list simply contributes no FILES group — the palette is still
 * a palette without it, so there is nothing to report and nothing to degrade.
 */
function PaletteLayer({
  commands,
  onClose,
  onSearch
}: {
  commands: PaletteCommand[]
  onClose: () => void
  onSearch: (q: string) => void
}) {
  const preview = usePreview()
  const [files, setFiles] = useState<FileEntry[]>([])
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let alive = true
    void b.daemon
      .get('/api/files?path=')
      .then((d) => {
        if (!alive) return
        const list = (d as FileListDTO | null)?.entries
        setFiles(Array.isArray(list) ? list.filter((e) => e.type === 'file') : [])
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  const withFiles: PaletteCommand[] = [
    ...commands,
    ...files.map<PaletteCommand>((f) => ({
      id: `file:${f.name}`,
      label: f.name,
      // The SIZE, because it is the fact that decides whether you want to open it here or not.
      hint: typeof f.size === 'number' ? fmtBytes(f.size) : undefined,
      group: 'file',
      run: () => preview.open({ kind: 'file', path: f.name })
    }))
  ]
  return <CommandPalette commands={withFiles} onClose={onClose} onSearch={onSearch} />
}

/** `12.4k` / `980` — the palette's hint column is mono and narrow; a full byte count is noise. */
function fmtBytes(n: number): string {
  if (n < 1000) return `${n}`
  if (n < 1000 * 1000) return `${(n / 1000).toFixed(1)}k`
  return `${(n / 1000 / 1000).toFixed(1)}M`
}

/**
 * The search overlay plus its peek target. This exists as its own component for one structural
 * reason: MainView's body RENDERS PreviewProvider, so it sits above that context and usePreview()
 * there would silently bind to the no-op default — the pane would never open and nothing would
 * report why. A layer inside the tree consumes the real context.
 */
function SearchLayer({
  initialQuery,
  onClose,
  onJump
}: {
  initialQuery: string
  onClose: () => void
  onJump: (sessionId: string, messageId: string) => void
}) {
  const preview = usePreview()
  return (
    <SearchOverlay
      initialQuery={initialQuery}
      onClose={onClose}
      onJump={onJump}
      onPeek={(hit: SearchSummaryHit) =>
        preview.open({
          kind: 'summary',
          title: 'Compressed history',
          // summary_text is the whole summary; the snippet (markers stripped) is the fallback for
          // a daemon that sent only the excerpt.
          body: hit.summaryText || plainSnippet(hit.snippet),
          sessionId: hit.sessionId,
          anchorCount: hit.anchorMessageIds.length,
          depth: hit.depth
        })
      }
    />
  )
}

/**
 * R3: the preview store ↔ the dock's inspector pane. Same structural reason as SearchLayer — the
 * store's context is rendered by MainView's body, so a consumer has to sit inside the tree. A
 * target opened while the chat view is up (a tool-call chip, a file chip) brings the dock up on
 * the inspector; when the inspector stops showing (closed, or another pane took the slot) the
 * target is cleared, so reopening the inspector later starts from "nothing selected" rather than
 * a stale call from another conversation.
 */
function InspectorSync({
  view,
  panel,
  showPane,
  closePreviewWhenHidden
}: {
  view: ViewId
  panel: PanelState
  showPane: (p: PanelPane) => void
  closePreviewWhenHidden: boolean
}) {
  const { target, close } = usePreview()
  const viewRef = useRef(view)
  viewRef.current = view
  const lastTarget = useRef(target)
  useEffect(() => {
    if (target && target !== lastTarget.current && viewRef.current === 'chat') showPane('inspector')
    lastTarget.current = target
  }, [target, showPane])
  const inspectorShowing = view === 'chat' && panel.open && panel.pane === 'inspector'
  const wasShowing = useRef(inspectorShowing)
  useEffect(() => {
    if (closePreviewWhenHidden && wasShowing.current && !inspectorShowing && lastTarget.current) close()
    wasShowing.current = inspectorShowing
  }, [inspectorShowing, closePreviewWhenHidden, close])
  return null
}
