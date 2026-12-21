import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { asList, httpStatusFromError, isAuthError, type SkillDTO, type SkillDraftDTO } from '@shared/daemon-api'
import type { SessionSummary } from '@shared/ipc'
import { formatRecordElapsed, idleSkillRecordState, type SkillRecordState } from '@shared/skill-record'
import {
  BOTS_LIST_PATH,
  BOTS_RELOAD_PATH,
  BOT_ARMILLA_PIGMENTS,
  BOT_STARTER_ARCHETYPES,
  UNGROUPED_FILTER,
  botBudgetTone,
  botBrowserSessionPath,
  botBrowserSignInPath,
  botDetailPath,
  botDisablePath,
  botDraftFromArchetype,
  botEnablePath,
  botFileReadPath,
  botFilesPath,
  botFormDraftFromSummary,
  botGrantRunModePath,
  botGrantsPath,
  botGroupsList,
  botModelSummaryLabel,
  botRunPath,
  botSessionId,
  botSpendPct,
  botTagsList,
  botThreadKindAndLabel,
  botThreadsForBot,
  botTriggersPath,
  effectiveBotGeometry,
  effectiveBotPigment,
  emptyBotFormDraft,
  extraCriticalCount,
  filterBots,
  fmtApprovalModeBadge,
  fmtDeploymentBadge,
  fmtExposureBadge,
  fmtFileSize,
  fmtGrantRunModeBadge,
  fmtMemoryBadge,
  fmtUsd,
  fmtUsdPrecise,
  groupBotsByGroup,
  isBotsRouteMissing,
  isLocalBot,
  isValidBotSkillName,
  mergeBotSkill,
  parseBotBrowserSessionStatus,
  parseBotConfirmChallenge,
  parseBotDetail,
  parseBotErrorMessage,
  parseBotGrantRunModeResult,
  parseBotRunResult,
  parseBotSessionId,
  parseBotTriggersStatus,
  parseBotVisualsFromTags,
  parseBotWorkspaceFileRead,
  parseBotWorkspaceFiles,
  parseBotsRoster,
  type BotBrowserSessionStatusDTO,
  type BotConfirmChallengeDTO,
  type BotDeleteResultDTO,
  type BotDetailDTO,
  type BotTriggersStatusDTO,
  type BotGrantDTO,
  type BotRevokeGrantsResultDTO,
  type BotRunResultDTO,
  type BotStarterArchetype,
  type BotSummaryDTO,
  type BotTone,
  type BotWorkspaceFileReadDTO,
  type BotWorkspaceFilesDTO,
  type BotsRosterDTO
} from '@shared/bots'
import { splitMcpRegistryName } from '@shared/connectors'
import { useBotCapabilities } from '../bot-capabilities-store'
import { BotArmillaCanvas } from './BotArmillaCanvas'
import { BotEditorForm } from './BotEditorForm'
import { ChatShell } from './ChatShell'
import { ErrorBoundary } from './ErrorBoundary'
import { Icon } from './Icon'
import { NotAuthorized } from './NotAuthorized'

// Activity › Bots: owner-only declarative Bots management, organization, runner & grants UI (WP-X.48 Phase 3).
// Calls strictly owner-only /api/bots* routes. Never mounts for scoped devices (gated by OWNER_ONLY_VIEWS in MainView).

const pageStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  background: 'var(--paper)',
  color: 'var(--c-text)'
}

const headerStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  padding: '14px 20px',
  borderBottom: '1px solid var(--line)',
  flexShrink: 0
}

const bodyStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: 'flex',
  overflow: 'hidden'
}

const listColStyle: CSSProperties = {
  width: 344,
  minWidth: 280,
  maxWidth: '42%',
  borderRight: '1px solid var(--line)',
  background: 'var(--sidebar)',
  overflowY: 'auto',
  padding: 14,
  display: 'flex',
  flexDirection: 'column',
  gap: 10
}

const detailColStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  overflowY: 'auto',
  padding: '18px 22px',
  display: 'flex',
  flexDirection: 'column',
  gap: 16
}

const cardStyle: CSSProperties = {
  background: 'var(--card-surface)',
  border: '1px solid var(--card-border)',
  boxShadow: 'var(--card-shadow)',
  borderRadius: 'var(--r-4)',
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 10
}

const sectionTitleStyle: CSSProperties = {
  fontSize: 10,
  fontWeight: 600,
  letterSpacing: 'var(--track-caps)',
  textTransform: 'uppercase',
  color: 'var(--ink3)',
  fontFamily: 'var(--font-mono)',
  margin: 0
}

const monoStyle: CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: 12
}

function btnStyle(disabled: boolean, variant: 'default' | 'primary' | 'danger' | 'warn' = 'default'): CSSProperties {
  if (disabled) {
    return {
      fontSize: 12,
      fontWeight: 500,
      padding: '6px 12px',
      borderRadius: 'var(--r-2)',
      border: '1px solid var(--line2)',
      background: 'var(--paper)',
      color: 'var(--c-text-faint)',
      cursor: 'not-allowed',
      font: 'inherit'
    }
  }
  if (variant === 'danger') {
    return {
      fontSize: 12,
      fontWeight: 500,
      padding: '6px 12px',
      borderRadius: 'var(--r-2)',
      border: '1px solid var(--c-err)',
      background: 'var(--c-err-soft)',
      color: 'var(--c-err-text)',
      cursor: 'pointer',
      font: 'inherit'
    }
  }
  if (variant === 'warn') {
    return {
      fontSize: 12,
      fontWeight: 500,
      padding: '6px 12px',
      borderRadius: 'var(--r-2)',
      border: '1px solid var(--c-amber)',
      background: 'var(--c-amber-soft)',
      color: 'var(--c-amber-text)',
      cursor: 'pointer',
      font: 'inherit'
    }
  }
  if (variant === 'primary') {
    return {
      fontSize: 12,
      fontWeight: 600,
      padding: '6px 14px',
      borderRadius: 'var(--r-2)',
      border: '1px solid var(--btn-pri-border)',
      background: 'var(--btn-pri-bg)',
      color: 'var(--on-sang)',
      boxShadow: 'var(--btn-pri-shadow)',
      cursor: 'pointer',
      font: 'inherit'
    }
  }
  return {
    fontSize: 12,
    fontWeight: 500,
    padding: '6px 12px',
    borderRadius: 'var(--r-2)',
    border: '1px solid var(--btn-sec-border)',
    background: 'var(--btn-sec-bg)',
    color: 'var(--c-text)',
    boxShadow: 'var(--btn-sec-shadow)',
    cursor: 'pointer',
    font: 'inherit'
  }
}

function chipBtnStyle(active: boolean): CSSProperties {
  return {
    fontSize: 11,
    fontWeight: active ? 600 : 500,
    padding: '3px 9px',
    borderRadius: 'var(--r-round)',
    border: `1px solid ${active ? 'var(--sang)' : 'var(--line)'}`,
    background: active ? 'var(--sang-soft)' : 'var(--node)',
    color: active ? 'var(--c-arc-text)' : 'var(--c-text-dim)',
    cursor: 'pointer',
    font: 'inherit',
    whiteSpace: 'nowrap'
  }
}

function inputStyle(disabled: boolean, mono = false): CSSProperties {
  return {
    padding: '6px 9px',
    borderRadius: 'var(--r-2)',
    border: '1px solid var(--line)',
    background: disabled ? 'var(--paper)' : 'var(--node)',
    color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
    fontFamily: mono ? 'var(--font-mono)' : 'inherit',
    fontSize: 12,
    width: '100%',
    boxSizing: 'border-box',
    cursor: disabled ? 'not-allowed' : 'text'
  }
}

function toneColors(tone: BotTone): { border: string; bg: string; fg: string } {
  if (tone === 'err') return { border: 'var(--c-err)', bg: 'var(--c-err-soft)', fg: 'var(--c-err-text)' }
  if (tone === 'warn') return { border: 'var(--c-amber)', bg: 'var(--c-amber-soft)', fg: 'var(--c-amber-text)' }
  if (tone === 'ok') return { border: 'var(--c-ok)', bg: 'var(--c-ok-soft)', fg: 'var(--c-ok-text)' }
  return { border: 'var(--line)', bg: 'var(--chip-bg)', fg: 'var(--c-text-dim)' }
}

function Badge({ label, tone }: { label: string; tone: BotTone }) {
  const c = toneColors(tone)
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        fontSize: 11,
        fontWeight: 500,
        padding: '2px 7px',
        borderRadius: 'var(--r-round)',
        border: `1px solid ${c.border}`,
        background: c.bg,
        color: c.fg,
        whiteSpace: 'nowrap'
      }}
    >
      {label}
    </span>
  )
}

function SpendBar({ spent, cap }: { spent: number; cap: number }) {
  const pct = botSpendPct(spent, cap)
  const tone = botBudgetTone(spent, cap)
  const fillColor =
    tone === 'err' ? 'var(--c-err)' : tone === 'warn' ? 'var(--c-amber)' : 'var(--c-ok)'
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--c-text-dim)' }}>
        <span>Daily API spend</span>
        <span style={monoStyle}>
          {fmtUsd(spent)} / {fmtUsd(cap)} ({pct}%)
        </span>
      </div>
      <div
        role="img"
        aria-label={`Daily spend ${pct} percent`}
        style={{
          height: 6,
          borderRadius: 'var(--r-round)',
          background: 'var(--paper)',
          border: '1px solid var(--line)',
          overflow: 'hidden'
        }}
      >
        <div
          style={{
            height: '100%',
            width: `${pct}%`,
            background: fillColor,
            borderRadius: 'var(--r-round)'
          }}
        />
      </div>
    </div>
  )
}

function LocalFreeStrip({ compact = false }: { compact?: boolean }) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 8,
        padding: compact ? '4px 8px' : '8px 12px',
        borderRadius: 'var(--r-2)',
        border: '1px solid var(--c-ok)',
        background: 'var(--c-ok-soft)',
        fontSize: compact ? 11 : 12
      }}
    >
      <span style={{ fontWeight: 600, color: 'var(--c-ok-text)' }}>Local · Free</span>
      <span style={{ color: 'var(--c-text-dim)', fontSize: 11 }}>
        {compact ? 'Runs on your hardware' : 'Runs locally on your hardware — $0 API spend'}
      </span>
    </div>
  )
}

function BotRowCard({
  bot,
  selected,
  hasUnread = false,
  onSelect
}: {
  bot: BotSummaryDTO
  selected: boolean
  hasUnread?: boolean
  onSelect: () => void
}) {
  const dep = fmtDeploymentBadge(bot.deployment)
  const exp = fmtExposureBadge(bot.exposure)
  const mem = fmtMemoryBadge(bot.memory, bot.can_read_main_memory, bot.can_write_main_memory)
  const visuals = parseBotVisualsFromTags(bot.tags)
  const local = isLocalBot(bot)
  return (
    <button
      type="button"
      onClick={onSelect}
      style={{
        textAlign: 'left',
        width: '100%',
        padding: 12,
        borderRadius: 'var(--r-3)',
        border: `1px solid ${selected ? 'var(--sang)' : 'var(--card-border)'}`,
        background: selected ? 'var(--node)' : 'var(--card-surface)',
        boxShadow: selected ? 'var(--rail-active-shadow)' : 'var(--card-shadow)',
        color: 'var(--c-text)',
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        font: 'inherit'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <BotArmillaCanvas
          pigment={effectiveBotPigment(bot)}
          geometry={effectiveBotGeometry(bot)}
          size={44}
          active={bot.enabled && !bot.paused}
          internetFacing={bot.exposure === 'internet-facing'}
          ariaLabel={`${bot.name} mini-Armilla`}
        />
        <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <span
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: 'var(--c-text)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
            >
              {bot.name}
            </span>
            {hasUnread && (
              <span
                aria-label="Unread bot replies"
                title="Unread messages"
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: 'var(--sang)',
                  flexShrink: 0
                }}
              />
            )}
          </div>
          <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
            {bot.id} · {bot.model.backend || 'local'}
          </span>
        </div>
      </div>
      {(bot.group || visuals.userTags.length > 0) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {bot.group && <Badge label={bot.group} tone="muted" />}
          {visuals.userTags.map((t) => (
            <Badge key={t} label={`#${t}`} tone="muted" />
          ))}
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        <Badge label={dep.label} tone={dep.tone} />
        <Badge label={exp.label} tone={exp.tone} />
        <Badge label={mem.label} tone={mem.tone} />
        {bot.approval_mode === 'ask' && <Badge label="Pause & ask" tone="ok" />}
        {bot.pending_approvals_count > 0 && (
          <Badge label={`Waiting for approval (${bot.pending_approvals_count})`} tone="warn" />
        )}
        {!bot.enabled && <Badge label="Disabled" tone="muted" />}
        {bot.paused && <Badge label="Paused" tone="warn" />}
      </div>
      {local ? (
        <LocalFreeStrip compact />
      ) : (
        <SpendBar spent={bot.spent_today_usd} cap={bot.limits.spend_daily_usd} />
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--c-text-faint)' }}>
        <span>{bot.routines.length} routine{bot.routines.length === 1 ? '' : 's'}</span>
        <span>{bot.grants_count} scoped grant{bot.grants_count === 1 ? '' : 's'}</span>
      </div>
    </button>
  )
}

interface PendingEnableConfirm {
  botId: string
  challenge: BotConfirmChallengeDTO
}

interface PendingPurgeConfirm {
  botId: string
  challenge: BotConfirmChallengeDTO
}

interface PendingGrantPromoteConfirm {
  botId: string
  grant: BotGrantDTO
  challenge: BotConfirmChallengeDTO
}

interface PendingSkillAttachConfirm {
  botId: string
  skillName: string
  nextSkills: string[]
  challenge: BotConfirmChallengeDTO
}

export function BotsPanel({
  onOpenSession,
  initialSelectedId,
  sessions = [],
  unread = {},
  popped,
  onFocusPopped,
  onReturnPopped,
  onVisibleSessionChange,
  daemonLastSeen,
  voiceNotice,
  dictateState,
  onDictateToggle,
  dictated,
  onDictationConsumed
}: {
  onOpenSession?: (sessionId: string) => void
  initialSelectedId?: string | null
  sessions?: readonly SessionSummary[]
  unread?: Readonly<Record<string, boolean>>
  popped?: ReadonlySet<string>
  onFocusPopped?: (sessionId: string) => void
  onReturnPopped?: (sessionId: string) => void
  onVisibleSessionChange?: (sessionId: string | null) => void
  daemonLastSeen?: () => number
  voiceNotice?: string
  dictateState?: 'idle' | 'recording' | 'processing'
  onDictateToggle?: () => void
  dictated?: { text: string; n: number } | null
  onDictationConsumed?: () => void
} = {}) {
  const botCapabilities = useBotCapabilities()
  const botCapabilitiesRef = useRef(botCapabilities)
  botCapabilitiesRef.current = botCapabilities
  const [roster, setRoster] = useState<BotsRosterDTO | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloading, setReloading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [authError, setAuthError] = useState(false)
  const [unsupported, setUnsupported] = useState(false)

  // Roster organization filters (display-only)
  const [searchQuery, setSearchQuery] = useState('')
  const [groupFilter, setGroupFilter] = useState<string | null>(null)
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [groupByGroup, setGroupByGroup] = useState(true)

  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null)
  const selectedIdRef = useRef<string | null>(initialSelectedId ?? null)
  const rosterReqRef = useRef(0)
  const detailReqRef = useRef(0)
  const [detail, setDetail] = useState<BotDetailDTO | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  // Editor state ('create' | 'edit' | null)
  const [editorMode, setEditorMode] = useState<'create' | 'edit' | null>(null)
  const [createArchetype, setCreateArchetype] = useState<BotStarterArchetype | null>(null)

  // Chat-first right-pane tab ('chat' default | 'config' for Soul, Routines, Grants, etc.)
  const [detailTab, setDetailTab] = useState<'chat' | 'config'>('chat')
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null)

  // Action feedback & confirmation gates (all strictly bound to targetBotId)
  const [notice, setNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const [togglingBotId, setTogglingBotId] = useState<string | null>(null)
  const [pendingEnable, setPendingEnable] = useState<PendingEnableConfirm | null>(null)

  const [deleteOpenBotId, setDeleteOpenBotId] = useState<string | null>(null)
  const [deletingBotId, setDeletingBotId] = useState<string | null>(null)
  const [pendingPurge, setPendingPurge] = useState<PendingPurgeConfirm | null>(null)

  const [confirmRevokeBotId, setConfirmRevokeBotId] = useState<string | null>(null)
  const [revokingBotId, setRevokingBotId] = useState<string | null>(null)

  const [grantBusyKey, setGrantBusyKey] = useState<string | null>(null)
  const [pendingGrantPromote, setPendingGrantPromote] = useState<PendingGrantPromoteConfirm | null>(null)
  const [triggersStatus, setTriggersStatus] = useState<BotTriggersStatusDTO | null>(null)

  // SkillForge -> Bots: Teach this bot inline drawer state (scoped per botId)
  const [teachOpenBotId, setTeachOpenBotId] = useState<string | null>(null)
  const [recState, setRecState] = useState<SkillRecordState>(idleSkillRecordState)
  const [recNowMs, setRecNowMs] = useState(() => Date.now())
  const [teachUrlInput, setTeachUrlInput] = useState('')
  const [teachDrafts, setTeachDrafts] = useState<SkillDraftDTO[]>([])
  const [teachSkillsCatalog, setTeachSkillsCatalog] = useState<SkillDTO[]>([])
  const [teachBusyByBot, setTeachBusyByBot] = useState<Record<string, string>>({})
  const [pendingSkillAttach, setPendingSkillAttach] = useState<PendingSkillAttachConfirm | null>(null)

  // Phase 4: Per-bot persistent browser session status & actions (strictly scoped per botId)
  const [browserStatus, setBrowserStatus] = useState<BotBrowserSessionStatusDTO | null>(null)
  const [browserBusyByBot, setBrowserBusyByBot] = useState<Record<string, string>>({})
  const [confirmClearBrowserBotId, setConfirmClearBrowserBotId] = useState<string | null>(null)

  // Run now state (active runs tracked per botId so switching bots never cross-locks or bleeds inputs)
  const [runPrompt, setRunPrompt] = useState('')
  const [runAttended, setRunAttended] = useState(false)
  const [runMaxTurns, setRunMaxTurns] = useState('')
  const [runningByBot, setRunningByBot] = useState<Record<string, string>>({})
  const [runResult, setRunResult] = useState<BotRunResultDTO | null>(null)

  // Bot Workspace Files & Deliverables explorer (strictly scoped to selectedIdRef + monotonic req refs)
  const filesReqRef = useRef(0)
  const previewReqRef = useRef(0)
  const filesPathRef = useRef('')
  const [filesPath, setFilesPath] = useState('')
  const [filesData, setFilesData] = useState<BotWorkspaceFilesDTO | null>(null)
  const [filesLoading, setFilesLoading] = useState(false)
  const [filesError, setFilesError] = useState<string | null>(null)
  const [filesUnsupported, setFilesUnsupported] = useState(false)
  const [previewFile, setPreviewFile] = useState<BotWorkspaceFileReadDTO | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)

  selectedIdRef.current = selectedId
  filesPathRef.current = filesPath

  useEffect(() => {
    if (!initialSelectedId) return
    setSelectedId(initialSelectedId)
    selectedIdRef.current = initialSelectedId
  }, [initialSelectedId])

  const clearBotTransientState = useCallback(() => {
    setConfirmRevokeBotId(null)
    setPendingEnable(null)
    setDeleteOpenBotId(null)
    setPendingPurge(null)
    setPendingGrantPromote(null)
    setTeachOpenBotId(null)
    setPendingSkillAttach(null)
    setTeachUrlInput('')
    setConfirmClearBrowserBotId(null)
    setBrowserStatus(null)
    setTriggersStatus(null)
    setActionError(null)
    setRunPrompt('')
    setRunAttended(false)
    setRunMaxTurns('')
    setRunResult(null)
    filesReqRef.current++
    previewReqRef.current++
    filesPathRef.current = ''
    setFilesPath('')
    setFilesData(null)
    setFilesLoading(false)
    setFilesError(null)
    setFilesUnsupported(false)
    setPreviewFile(null)
    setPreviewLoading(false)
    setPreviewError(null)
    setSelectedThreadId(null)
  }, [])

  const loadDetail = useCallback(async (botId: string) => {
    const reqId = ++detailReqRef.current
    setDetailLoading(true)
    setDetailError(null)
    setConfirmRevokeBotId(null)
    try {
      const raw = await window.beacon.daemon.get(botDetailPath(botId))
      if (reqId !== detailReqRef.current || selectedIdRef.current !== botId) return
      const parsed = parseBotDetail(raw)
      if (!parsed || parsed.bot.id !== botId) throw new Error('Unexpected bot detail response')
      setDetail(parsed)
      if (parsed.bot.triggers.length > 0) {
        window.beacon.daemon
          .get(botTriggersPath(botId))
          .then((tRaw) => {
            if (reqId !== detailReqRef.current || selectedIdRef.current !== botId) return
            const tParsed = parseBotTriggersStatus(tRaw)
            if (tParsed && tParsed.bot_id === botId) setTriggersStatus(tParsed)
          })
          .catch(() => {
            if (reqId !== detailReqRef.current || selectedIdRef.current !== botId) return
            setTriggersStatus(null)
          })
      } else {
        setTriggersStatus(null)
      }
    } catch (err) {
      if (reqId !== detailReqRef.current || selectedIdRef.current !== botId) return
      if (isAuthError(err)) {
        setAuthError(true)
        return
      }
      setDetailError(parseBotErrorMessage(err))
      setDetail(null)
    } finally {
      if (reqId === detailReqRef.current) setDetailLoading(false)
    }
  }, [])

  const loadRoster = useCallback(async (mode: 'get' | 'reload' = 'get', selectBotId?: string) => {
    const reqId = ++rosterReqRef.current
    if (mode === 'reload') setReloading(true)
    else setLoading(true)
    setError(null)
    setAuthError(false)
    setUnsupported(false)
    try {
      const raw =
        mode === 'reload'
          ? await window.beacon.daemon.write(BOTS_RELOAD_PATH, undefined, 'POST')
          : await window.beacon.daemon.get(BOTS_LIST_PATH)
      if (reqId !== rosterReqRef.current) return
      const parsed = parseBotsRoster(raw)
      setRoster(parsed)
      const preferred = selectBotId !== undefined ? selectBotId : selectedIdRef.current
      const next =
        preferred && parsed.bots.some((b) => b.id === preferred)
          ? preferred
          : (parsed.bots[0]?.id ?? null)
      const stayedSame = next !== null && next === selectedIdRef.current
      selectedIdRef.current = next
      setSelectedId(next)
      if (mode === 'reload' && stayedSame && next) {
        void loadDetail(next)
      }
    } catch (err) {
      if (reqId !== rosterReqRef.current) return
      if (isAuthError(err)) {
        setAuthError(true)
      } else if (isBotsRouteMissing(httpStatusFromError(err))) {
        setUnsupported(true)
      } else {
        setError(parseBotErrorMessage(err))
      }
    } finally {
      if (reqId === rosterReqRef.current) {
        setLoading(false)
        setReloading(false)
      }
    }
  }, [loadDetail])

  useEffect(() => {
    void loadRoster('get')
  }, [loadRoster])

  const loadBrowserStatus = useCallback(async (botId: string) => {
    try {
      const raw = await window.beacon.daemon.get(botBrowserSessionPath(botId))
      if (selectedIdRef.current !== botId) return
      setBrowserStatus(parseBotBrowserSessionStatus(raw))
    } catch {
      if (selectedIdRef.current === botId) setBrowserStatus(null)
    }
  }, [])

  useEffect(() => {
    if (!detail || !detail.bot.browser.enabled) {
      setBrowserStatus(null)
      return
    }
    void loadBrowserStatus(detail.bot.id)
  }, [detail, loadBrowserStatus])

  const loadBotFiles = useCallback(async (botId: string, relPath = '') => {
    if (!botCapabilitiesRef.current.files) return
    const reqId = ++filesReqRef.current
    previewReqRef.current++
    setFilesLoading(true)
    setFilesError(null)
    setFilesUnsupported(false)
    setPreviewFile(null)
    setPreviewError(null)
    setPreviewLoading(false)
    try {
      const raw = await window.beacon.daemon.get(botFilesPath(botId, relPath))
      if (!botCapabilitiesRef.current.files || reqId !== filesReqRef.current || selectedIdRef.current !== botId) return
      const parsed = parseBotWorkspaceFiles(raw)
      if (!parsed) throw new Error('Unexpected workspace files response')
      previewReqRef.current++
      setPreviewFile(null)
      setPreviewError(null)
      setPreviewLoading(false)
      filesPathRef.current = parsed.path
      setFilesPath(parsed.path)
      setFilesData(parsed)
    } catch (err) {
      if (!botCapabilitiesRef.current.files || reqId !== filesReqRef.current || selectedIdRef.current !== botId) return
      if (isAuthError(err)) {
        setAuthError(true)
        return
      }
      const status = httpStatusFromError(err)
      const msg = parseBotErrorMessage(err)
      const msgLower = msg.toLowerCase()
      if (
        isBotsRouteMissing(status) &&
        !msgLower.includes('workspace') &&
        !msgLower.includes('path not found') &&
        !msgLower.includes('directory not found') &&
        !msgLower.includes('unknown bot')
      ) {
        setFilesUnsupported(true)
        setFilesData(null)
      } else {
        setFilesError(msg)
        setFilesData(null)
      }
    } finally {
      if (botCapabilitiesRef.current.files && reqId === filesReqRef.current && selectedIdRef.current === botId) {
        setFilesLoading(false)
      }
    }
  }, [])

  const loadBotFilePreview = useCallback(async (botId: string, relPath: string) => {
    if (!botCapabilitiesRef.current.files) return
    const reqId = ++previewReqRef.current
    setPreviewLoading(true)
    setPreviewError(null)
    setPreviewFile(null)
    try {
      const raw = await window.beacon.daemon.get(botFileReadPath(botId, relPath))
      if (!botCapabilitiesRef.current.files || reqId !== previewReqRef.current || selectedIdRef.current !== botId) return
      const parsed = parseBotWorkspaceFileRead(raw)
      if (!parsed) throw new Error('Unexpected file preview response')
      setPreviewFile(parsed)
    } catch (err) {
      if (!botCapabilitiesRef.current.files || reqId !== previewReqRef.current || selectedIdRef.current !== botId) return
      if (isAuthError(err)) {
        setAuthError(true)
        return
      }
      setPreviewError(parseBotErrorMessage(err))
    } finally {
      if (botCapabilitiesRef.current.files && reqId === previewReqRef.current && selectedIdRef.current === botId) {
        setPreviewLoading(false)
      }
    }
  }, [])

  const activeFilesBotId =
    botCapabilities.files && editorMode === null && detail && detail.bot.id === selectedId ? detail.bot.id : null
  useEffect(() => {
    if (!activeFilesBotId) {
      if (!botCapabilities.files) {
        filesReqRef.current++
        previewReqRef.current++
        filesPathRef.current = ''
        setFilesPath('')
        setFilesData(null)
        setFilesLoading(false)
        setFilesError(null)
        setFilesUnsupported(false)
        setPreviewFile(null)
        setPreviewLoading(false)
        setPreviewError(null)
      }
      return
    }
    void loadBotFiles(activeFilesBotId, '')
  }, [activeFilesBotId, botCapabilities.files, loadBotFiles])

  const startBrowserSignIn = useCallback(
    async (targetBotId: string) => {
      if (!targetBotId || targetBotId !== selectedIdRef.current) return
      setBrowserBusyByBot((prev) => ({ ...prev, [targetBotId]: 'sign-in' }))
      setActionError(null)
      setNotice(null)
      try {
        const res = (await window.beacon.daemon.write(
          botBrowserSignInPath(targetBotId),
          {},
          'POST'
        )) as { note?: string; url?: string } | null
        if (selectedIdRef.current !== targetBotId) return
        setNotice(
          res?.note ||
            `Opened sign-in browser for ${targetBotId}. Complete login and close the window when done.`
        )
        await loadBrowserStatus(targetBotId)
      } catch (err) {
        if (selectedIdRef.current !== targetBotId) return
        if (isAuthError(err)) {
          setAuthError(true)
          return
        }
        setActionError(parseBotErrorMessage(err))
      } finally {
        setBrowserBusyByBot((prev) => {
          if (prev[targetBotId] !== 'sign-in') return prev
          const next = { ...prev }
          delete next[targetBotId]
          return next
        })
      }
    },
    [loadBrowserStatus]
  )

  const clearBrowserSession = useCallback(
    async (targetBotId: string) => {
      if (!targetBotId || targetBotId !== selectedIdRef.current) return
      setBrowserBusyByBot((prev) => ({ ...prev, [targetBotId]: 'clear' }))
      setActionError(null)
      setNotice(null)
      try {
        await window.beacon.daemon.write(botBrowserSessionPath(targetBotId), undefined, 'DELETE')
        if (selectedIdRef.current !== targetBotId) return
        setConfirmClearBrowserBotId(null)
        setNotice(`Cleared browser profile and cookies for ${targetBotId}.`)
        await loadBrowserStatus(targetBotId)
      } catch (err) {
        if (selectedIdRef.current !== targetBotId) return
        if (isAuthError(err)) {
          setAuthError(true)
          return
        }
        setActionError(parseBotErrorMessage(err))
      } finally {
        setBrowserBusyByBot((prev) => {
          if (prev[targetBotId] !== 'clear') return prev
          const next = { ...prev }
          delete next[targetBotId]
          return next
        })
      }
    },
    [loadBrowserStatus]
  )

  useEffect(() => {
    const b = window.beacon
    if (!b?.skillRecord) return
    void b.skillRecord.state().then(setRecState).catch(() => undefined)
    return b.skillRecord.onChanged(setRecState)
  }, [])

  useEffect(() => {
    if (recState.status !== 'recording') return
    const id = setInterval(() => setRecNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [recState.status])

  const loadTeachCatalog = useCallback(() => {
    const b = window.beacon
    if (!b) return
    void b.daemon
      .get('/api/learning/skill-drafts')
      .then((d) => {
        const list = (d as { drafts?: SkillDraftDTO[] } | null)?.drafts
        setTeachDrafts(Array.isArray(list) ? list : [])
      })
      .catch(() => undefined)
    void b.daemon
      .get('/api/skills')
      .then((d) => setTeachSkillsCatalog(asList<SkillDTO>(d)))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!teachOpenBotId) return
    loadTeachCatalog()
    const id = setInterval(loadTeachCatalog, 5000)
    return () => clearInterval(id)
  }, [teachOpenBotId, loadTeachCatalog])

  const updateBotSkills = useCallback(
    async (
      targetBotId: string,
      nextSkills: string[],
      labelSkill: string,
      opts?: { action: 'attach' | 'remove'; confirmed?: PendingSkillAttachConfirm }
    ) => {
      if (!targetBotId || targetBotId !== selectedIdRef.current) return
      const actionKind = opts?.action ?? 'attach'
      if (actionKind === 'attach') {
        const cleanLabel = labelSkill.trim()
        if (
          !isValidBotSkillName(cleanLabel) ||
          !nextSkills.some((s) => s.trim().toLowerCase() === cleanLabel.toLowerCase())
        ) {
          setActionError(
            `Cannot attach skill "${labelSkill}": bot skill names may only use letters, digits, '.', '_', '-', or spaces.`
          )
          return
        }
      }
      const busyKey = `${actionKind}:${labelSkill}`
      setTeachBusyByBot((prev) => ({ ...prev, [targetBotId]: busyKey }))
      setActionError(null)
      setNotice(null)
      try {
        const payload: Record<string, unknown> = {
          skills: nextSkills,
          ...(opts?.confirmed
            ? {
                confirm: true,
                ...(opts.confirmed.challenge.confirm_token
                  ? { confirm_token: opts.confirmed.challenge.confirm_token }
                  : {})
              }
            : {})
        }
        await window.beacon.daemon.write(botDetailPath(targetBotId), payload, 'PUT')
        if (selectedIdRef.current !== targetBotId) return
        setPendingSkillAttach(null)
        setNotice(
          actionKind === 'remove'
            ? `Removed skill "${labelSkill}" from ${targetBotId}.`
            : `Attached skill "${labelSkill}" to ${targetBotId}.`
        )
        await Promise.all([loadDetail(targetBotId), loadRoster('get')])
      } catch (err) {
        if (selectedIdRef.current !== targetBotId) return
        if (isAuthError(err)) {
          setAuthError(true)
          return
        }
        const challenge = parseBotConfirmChallenge(err)
        if (challenge) {
          setPendingSkillAttach({
            botId: targetBotId,
            skillName: labelSkill,
            nextSkills,
            challenge
          })
          return
        }
        setActionError(parseBotErrorMessage(err))
      } finally {
        setTeachBusyByBot((prev) => {
          if (prev[targetBotId] !== busyKey) return prev
          const next = { ...prev }
          delete next[targetBotId]
          return next
        })
      }
    },
    [loadDetail, loadRoster]
  )

  const acceptDraftAndAttach = useCallback(
    async (targetBotId: string, draft: SkillDraftDTO, currentSkills: readonly string[]) => {
      if (!targetBotId || targetBotId !== selectedIdRef.current) return
      const busyKey = `accept:${draft.draft_id}`
      setTeachBusyByBot((prev) => ({ ...prev, [targetBotId]: busyKey }))
      setActionError(null)
      setNotice(null)
      try {
        const res = (await window.beacon.daemon.write(
          `/api/learning/skill-drafts/${encodeURIComponent(draft.draft_id)}/accept`,
          undefined,
          'POST'
        )) as { skill_name?: string } | null
        if (selectedIdRef.current !== targetBotId) return
        const installedName = (res?.skill_name || draft.name || draft.draft_id || '').trim()
        loadTeachCatalog()
        if (!installedName) {
          setNotice('Accepted skill draft.')
          return
        }
        if (!isValidBotSkillName(installedName)) {
          setActionError(
            `Accepted skill "${installedName}", but its name contains characters not allowed in bot manifests — rename the skill to attach it.`
          )
          return
        }
        const nextSkills = mergeBotSkill(currentSkills, installedName)
        await updateBotSkills(targetBotId, nextSkills, installedName, { action: 'attach' })
      } catch (err) {
        if (selectedIdRef.current !== targetBotId) return
        if (isAuthError(err)) {
          setAuthError(true)
          return
        }
        setActionError(parseBotErrorMessage(err))
      } finally {
        setTeachBusyByBot((prev) => {
          if (prev[targetBotId] !== busyKey) return prev
          const next = { ...prev }
          delete next[targetBotId]
          return next
        })
      }
    },
    [loadTeachCatalog, updateBotSkills]
  )

  useEffect(() => {
    clearBotTransientState()
    if (!selectedId) {
      detailReqRef.current++
      setDetail(null)
      setDetailError(null)
      setDetailLoading(false)
      return
    }
    void loadDetail(selectedId)
  }, [selectedId, loadDetail, clearBotTransientState])

  const disableBot = useCallback(
    async (targetBotId: string) => {
      if (!targetBotId || targetBotId !== selectedIdRef.current) return
      setTogglingBotId(targetBotId)
      setActionError(null)
      setNotice(null)
      setPendingEnable((cur) => (cur?.botId === targetBotId ? null : cur))
      try {
        const res = (await window.beacon.daemon.write(
          botDisablePath(targetBotId),
          undefined,
          'POST'
        )) as { cancelled_runs?: number } | null
        const cancelled = typeof res?.cancelled_runs === 'number' ? res.cancelled_runs : 0
        if (selectedIdRef.current === targetBotId) {
          setNotice(
            cancelled > 0
              ? `Disabled ${targetBotId} and cancelled ${cancelled} active run${cancelled === 1 ? '' : 's'}.`
              : `Disabled ${targetBotId}.`
          )
          await Promise.all([loadDetail(targetBotId), loadRoster('get')])
        } else {
          await loadRoster('get')
        }
      } catch (err) {
        if (selectedIdRef.current !== targetBotId) return
        if (isAuthError(err)) {
          setAuthError(true)
          return
        }
        setActionError(parseBotErrorMessage(err))
      } finally {
        setTogglingBotId((cur) => (cur === targetBotId ? null : cur))
      }
    },
    [loadDetail, loadRoster]
  )

  const enableBot = useCallback(
    async (targetBotId: string, confirmed?: PendingEnableConfirm) => {
      if (!targetBotId || targetBotId !== selectedIdRef.current) return
      if (confirmed && confirmed.botId !== targetBotId) return
      setTogglingBotId(targetBotId)
      setActionError(null)
      setNotice(null)
      const body = confirmed
        ? {
            confirm: true,
            ...(confirmed.challenge.confirm_token ? { confirm_token: confirmed.challenge.confirm_token } : {})
          }
        : undefined
      try {
        await window.beacon.daemon.write(botEnablePath(targetBotId), body, 'POST')
        setPendingEnable((cur) => (cur?.botId === targetBotId ? null : cur))
        if (selectedIdRef.current === targetBotId) {
          setNotice(`Enabled ${targetBotId}.`)
          await Promise.all([loadDetail(targetBotId), loadRoster('get')])
        } else {
          await loadRoster('get')
        }
      } catch (err) {
        if (selectedIdRef.current !== targetBotId) return
        if (isAuthError(err)) {
          setAuthError(true)
          return
        }
        const challenge = parseBotConfirmChallenge(err)
        if (challenge) {
          setPendingEnable({ botId: targetBotId, challenge })
          return
        }
        setPendingEnable((cur) => (cur?.botId === targetBotId ? null : cur))
        setActionError(parseBotErrorMessage(err))
      } finally {
        setTogglingBotId((cur) => (cur === targetBotId ? null : cur))
      }
    },
    [loadDetail, loadRoster]
  )

  const deleteBot = useCallback(
    async (targetBotId: string, opts: { purge: boolean; confirmed?: PendingPurgeConfirm }) => {
      if (!targetBotId || targetBotId !== selectedIdRef.current) return
      if (opts.confirmed && opts.confirmed.botId !== targetBotId) return
      setDeletingBotId(targetBotId)
      setActionError(null)
      setNotice(null)
      const body = opts.confirmed
        ? {
            purge: true,
            confirm: true,
            ...(opts.confirmed.challenge.confirm_token
              ? { confirm_token: opts.confirmed.challenge.confirm_token }
              : {})
          }
        : { purge: opts.purge }
      try {
        const res = (await window.beacon.daemon.write(
          botDetailPath(targetBotId),
          body,
          'DELETE'
        )) as BotDeleteResultDTO | null
        setDeleteOpenBotId((cur) => (cur === targetBotId ? null : cur))
        setPendingPurge((cur) => (cur?.botId === targetBotId ? null : cur))
        if (selectedIdRef.current === targetBotId) {
          setEditorMode(null)
          const revoked = typeof res?.revoked_count === 'number' ? res.revoked_count : 0
          const purged = res?.purged === true
          setNotice(
            purged
              ? `Deleted ${targetBotId}, purged workspace/memory folder, and revoked ${revoked} grant${revoked === 1 ? '' : 's'}.`
              : `Deleted ${targetBotId} manifest (data folder preserved) and revoked ${revoked} grant${revoked === 1 ? '' : 's'}.`
          )
        }
        await loadRoster('get')
      } catch (err) {
        if (selectedIdRef.current !== targetBotId) return
        if (isAuthError(err)) {
          setAuthError(true)
          return
        }
        const challenge = opts.purge ? parseBotConfirmChallenge(err) : null
        if (challenge) {
          setPendingPurge({ botId: targetBotId, challenge })
          return
        }
        setPendingPurge((cur) => (cur?.botId === targetBotId ? null : cur))
        setActionError(parseBotErrorMessage(err))
      } finally {
        setDeletingBotId((cur) => (cur === targetBotId ? null : cur))
      }
    },
    [loadRoster]
  )

  const runBotNow = useCallback(
    async (targetBotId: string, opts: { routineId?: string }) => {
      if (!targetBotId || targetBotId !== selectedIdRef.current) return
      const key = opts.routineId ? `routine:${opts.routineId}` : 'prompt'
      let body: Record<string, unknown>
      if (opts.routineId) {
        body = { routine_id: opts.routineId }
      } else {
        const promptClean = runPrompt.trim()
        if (!promptClean) {
          setActionError('Enter a prompt to run.')
          return
        }
        body = { prompt: promptClean, attended: runAttended }
        if (runMaxTurns.trim()) {
          const parsedTurns = Number(runMaxTurns.trim())
          if (!Number.isInteger(parsedTurns) || parsedTurns < 1) {
            setActionError('Max turns override must be a positive integer.')
            return
          }
          body.max_turns = parsedTurns
        }
      }
      setRunningByBot((prev) => ({ ...prev, [targetBotId]: key }))
      setActionError(null)
      setNotice(null)
      try {
        const raw = await window.beacon.daemon.write(botRunPath(targetBotId), body, 'POST')
        if (selectedIdRef.current === targetBotId) {
          const parsed = parseBotRunResult(raw)
          if (!parsed) throw new Error('Unexpected bot run response')
          setRunResult(parsed)
          setNotice(
            opts.routineId
              ? `Routine ${opts.routineId} finished (${parsed.status}).`
              : `Run finished (${parsed.status}) · ${fmtUsdPrecise(parsed.cost_usd)}.`
          )
          await Promise.all([
            loadDetail(targetBotId),
            loadRoster('get'),
            ...(botCapabilitiesRef.current.files ? [loadBotFiles(targetBotId, filesPathRef.current)] : [])
          ])
        } else {
          await loadRoster('get')
        }
      } catch (err) {
        if (selectedIdRef.current !== targetBotId) return
        if (isAuthError(err)) {
          setAuthError(true)
          return
        }
        setActionError(parseBotErrorMessage(err))
      } finally {
        setRunningByBot((prev) => {
          if (prev[targetBotId] !== key) return prev
          const next = { ...prev }
          delete next[targetBotId]
          return next
        })
      }
    },
    [loadBotFiles, loadDetail, loadRoster, runAttended, runMaxTurns, runPrompt]
  )

  const revokeBotGrants = useCallback(
    async (targetBotId: string) => {
      if (!targetBotId || targetBotId !== selectedIdRef.current || confirmRevokeBotId !== targetBotId) return
      setRevokingBotId(targetBotId)
      setNotice(null)
      setActionError(null)
      try {
        const res = (await window.beacon.daemon.write(
          botGrantsPath(targetBotId),
          undefined,
          'DELETE'
        )) as BotRevokeGrantsResultDTO
        const count = typeof res?.revoked_count === 'number' ? res.revoked_count : 0
        setConfirmRevokeBotId((cur) => (cur === targetBotId ? null : cur))
        setPendingGrantPromote((cur) => (cur?.botId === targetBotId ? null : cur))
        if (selectedIdRef.current === targetBotId) {
          setNotice(
            count === 0
              ? `No remembered grants were active for ${targetBotId}.`
              : `Revoked ${count} scoped grant${count === 1 ? '' : 's'} for ${targetBotId}.`
          )
          await Promise.all([loadDetail(targetBotId), loadRoster('get')])
        } else {
          await loadRoster('get')
        }
      } catch (err) {
        if (selectedIdRef.current !== targetBotId) return
        if (isAuthError(err)) {
          setAuthError(true)
          return
        }
        setActionError(parseBotErrorMessage(err))
      } finally {
        setRevokingBotId((cur) => (cur === targetBotId ? null : cur))
      }
    },
    [confirmRevokeBotId, loadDetail, loadRoster]
  )

  const setGrantRunMode = useCallback(
    async (
      targetBotId: string,
      grant: BotGrantDTO,
      runMode: 'attended' | 'unattended',
      confirmed?: PendingGrantPromoteConfirm
    ) => {
      if (!targetBotId || targetBotId !== selectedIdRef.current) return
      if (confirmed && (confirmed.botId !== targetBotId || confirmed.grant.id !== grant.id)) return
      const busyKey = `${targetBotId}:${grant.id}`
      setGrantBusyKey(busyKey)
      setActionError(null)
      setNotice(null)
      const body =
        runMode === 'unattended' && confirmed
          ? {
              run_mode: 'unattended',
              confirm: true,
              ...(confirmed.challenge.confirm_token
                ? { confirm_token: confirmed.challenge.confirm_token }
                : {})
            }
          : { run_mode: runMode }
      try {
        const raw = await window.beacon.daemon.write(
          botGrantRunModePath(targetBotId, grant.id),
          body,
          'PUT'
        )
        const parsed = parseBotGrantRunModeResult(raw)
        setPendingGrantPromote((cur) => (cur?.botId === targetBotId ? null : cur))
        if (selectedIdRef.current === targetBotId) {
          const updatedMode = parsed?.grant?.run_mode ?? runMode
          setNotice(
            updatedMode === 'unattended'
              ? `Grant ${grant.id} now applies to scheduled & unattended runs for ${targetBotId}.`
              : `Grant ${grant.id} restricted to attended chat only for ${targetBotId}.`
          )
          await loadDetail(targetBotId)
        }
      } catch (err) {
        if (selectedIdRef.current !== targetBotId) return
        if (isAuthError(err)) {
          setAuthError(true)
          return
        }
        const challenge = runMode === 'unattended' ? parseBotConfirmChallenge(err) : null
        if (challenge) {
          setPendingGrantPromote({ botId: targetBotId, grant, challenge })
          return
        }
        setPendingGrantPromote((cur) => (cur?.botId === targetBotId ? null : cur))
        setActionError(parseBotErrorMessage(err))
      } finally {
        setGrantBusyKey((cur) => (cur === busyKey ? null : cur))
      }
    },
    [loadDetail]
  )

  const counts = useMemo(() => {
    const bots = roster?.bots ?? []
    const light = bots.filter((b) => b.deployment === 'light').length
    const heavy = bots.filter((b) => b.deployment === 'heavy').length
    return { total: bots.length, light, heavy }
  }, [roster])

  const allGroups = useMemo(() => botGroupsList(roster?.bots ?? []), [roster])
  const allTags = useMemo(() => botTagsList(roster?.bots ?? []), [roster])
  const hasUngrouped = useMemo(() => (roster?.bots ?? []).some((b) => !b.group), [roster])

  const filteredBots = useMemo(
    () => filterBots(roster?.bots ?? [], { query: searchQuery, group: groupFilter, tag: tagFilter }),
    [roster, searchQuery, groupFilter, tagFilter]
  )

  const groupedBots = useMemo(() => groupBotsByGroup(filteredBots), [filteredBots])

  const selectBot = useCallback(
    (botId: string) => {
      setEditorMode(null)
      if (botId === selectedId) return
      selectedIdRef.current = botId
      setNotice(null)
      setDetail(null)
      setDetailError(null)
      clearBotTransientState()
      setSelectedId(botId)
    },
    [clearBotTransientState, selectedId]
  )

  const createInitialDraft = useMemo(
    () => (createArchetype ? botDraftFromArchetype(createArchetype) : emptyBotFormDraft()),
    [createArchetype]
  )
  const editInitialDraft = useMemo(
    () => (detail ? botFormDraftFromSummary(detail.bot) : null),
    [detail]
  )

  const errorEntries = Object.entries(roster?.errors ?? {})
  const showEmptyNoBots = Boolean(roster && roster.bots.length === 0 && editorMode !== 'create')
  const selectedBotSummary = useMemo(
    () => (selectedId ? (roster?.bots.find((b) => b.id === selectedId) ?? null) : null),
    [roster, selectedId]
  )
  const activeBot = (detail && detail.bot.id === selectedId ? detail.bot : null) ?? selectedBotSummary
  const detailBotId = detail && detail.bot.id === selectedId ? detail.bot.id : null
  const isPaused = Boolean(
    roster ? roster.paused || activeBot?.paused : detail?.paused || detail?.bot.paused
  )
  const isDeletingSelected = activeBot !== null && deletingBotId === activeBot.id
  const isTogglingSelected = activeBot !== null && togglingBotId === activeBot.id
  const isRevokingSelected = detailBotId !== null && revokingBotId === detailBotId
  const activeRunKey = detailBotId !== null ? (runningByBot[detailBotId] ?? null) : null

  const unreadByBot = useMemo(() => {
    const map: Record<string, boolean> = {}
    for (const [sid, flag] of Object.entries(unread)) {
      if (!flag) continue
      const parsed = parseBotSessionId(sid)
      if (parsed) map[parsed.botId] = true
    }
    return map
  }, [unread])

  const activeThreadId = useMemo(() => {
    if (!activeBot) return null
    if (selectedThreadId) {
      const parsed = parseBotSessionId(selectedThreadId)
      if (parsed && parsed.botId === activeBot.id) return selectedThreadId
    }
    return botSessionId(activeBot.id, 'main')
  }, [activeBot, selectedThreadId])

  const botThreads = useMemo(() => {
    if (!activeBot) return []
    const base = botThreadsForBot(activeBot.id, sessions)
    if (activeThreadId && !base.some((t) => t.sessionId === activeThreadId)) {
      const parsed = parseBotSessionId(activeThreadId)
      if (parsed && parsed.botId === activeBot.id) {
        const { kind, label } = botThreadKindAndLabel(parsed.suffix)
        return [
          base[0],
          {
            sessionId: activeThreadId,
            suffix: parsed.suffix,
            kind,
            label,
            messageCount: 0
          },
          ...base.slice(1)
        ]
      }
    }
    return base
  }, [activeBot, sessions, activeThreadId])

  const activeThread = useMemo(
    () => botThreads.find((t) => t.sessionId === activeThreadId) ?? botThreads[0] ?? null,
    [botThreads, activeThreadId]
  )

  const activeThreadPopped = Boolean(activeThreadId && popped?.has(activeThreadId))
  const visibleBotSessionId =
    !authError &&
    !unsupported &&
    !error &&
    !showEmptyNoBots &&
    !editorMode &&
    activeBot &&
    detailTab === 'chat' &&
    activeThreadId &&
    !activeThreadPopped
      ? activeThreadId
      : null

  useEffect(() => {
    onVisibleSessionChange?.(visibleBotSessionId)
  }, [onVisibleSessionChange, visibleBotSessionId])

  useEffect(() => {
    return () => onVisibleSessionChange?.(null)
  }, [onVisibleSessionChange])

  const chatDisabledReason = useMemo(() => {
    if (!activeBot) return null
    if (isDeletingSelected) return `Deleting ${activeBot.name}…`
    if (isTogglingSelected) return activeBot.enabled ? `Disabling ${activeBot.name}…` : `Enabling ${activeBot.name}…`
    if (isPaused) return 'Pause Everything is active — resume Prometheus to chat with this bot.'
    if (!activeBot.enabled) return `${activeBot.name} is disabled — click Enable above to chat.`
    return null
  }, [activeBot, isDeletingSelected, isTogglingSelected, isPaused])

  const embeddedBotContext = useMemo(() => {
    if (!activeBot || !activeThreadId) return undefined
    const modelLabel = botModelSummaryLabel(activeBot)
    const memText = activeBot.can_read_main_memory ? 'Read-only main memory' : 'Isolated memory'
    const costText = isLocalBot(activeBot) ? 'Local · Free' : `Daily cap ${fmtUsd(activeBot.limits.spend_daily_usd)}`
    return {
      botName: activeBot.name,
      modelLabel,
      profile: activeBot.profile,
      subtitle: `${memText} · ${costText} · Runs with ${activeBot.name}'s Soul and workspace.`,
      disabledReason: chatDisabledReason,
      avatarText: activeBot.name.trim().slice(0, 1).toUpperCase() || 'B',
      threadLabel: activeThread?.label ?? 'Main chat',
      onOpenInChats: onOpenSession ? () => onOpenSession(activeThreadId) : undefined
    }
  }, [activeBot, activeThreadId, activeThread, chatDisabledReason, onOpenSession])

  if (authError) return <NotAuthorized what="bots" />

  return (
    <div style={pageStyle}>
      <header style={headerStyle}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Bots</h2>
            {roster && (
              <span style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                {counts.total} configured · {counts.light} light · {counts.heavy} heavy
              </span>
            )}
          </div>
          {roster?.bots_dir && (
            <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
              {roster.bots_dir}
            </span>
          )}
          {botCapabilities.runSummaries &&
            (() => {
              const s = roster?.runs_summary
              const q = roster?.local_queue
              const showRuns = Boolean(s && s.total > 0)
              const showQueue = Boolean(q && (q.background_active > 0 || q.background_waiting > 0))
              if (!showRuns && !showQueue) return null
              return (
                <div
                  data-testid="bots-operational-telemetry"
                  style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4, alignItems: 'center' }}
                >
                  {showRuns && s && (() => {
                    const issueCount = s.failed + s.timed_out + s.budget_exceeded
                    return (
                      <Badge
                        label={
                          `Last 24h: ${s.total} run${s.total === 1 ? '' : 's'}` +
                          (s.failed > 0 ? ` · ${s.failed} failed` : '') +
                          (s.timed_out > 0 ? ` · ${s.timed_out} timed out` : '') +
                          (s.budget_exceeded > 0 ? ` · ${s.budget_exceeded} cap hit` : '') +
                          (botCapabilities.wakeCatchup && s.catch_up > 0 ? ` · ${s.catch_up} catch-up` : '') +
                          (s.cost_usd > 0 ? ` · ${fmtUsdPrecise(s.cost_usd)}` : '')
                        }
                        tone={issueCount > 0 ? 'warn' : 'muted'}
                      />
                    )
                  })()}
                  {showQueue && q && (
                    <Badge
                      label={
                        `Local queue: ${q.background_active}/${q.max_concurrent_bg} running` +
                        (q.background_waiting > 0 ? ` · ${q.background_waiting} queued` : '') +
                        (q.interactive_active > 0 ? ' · yielding to chat' : '')
                      }
                      tone={q.interactive_active > 0 ? 'warn' : 'ok'}
                    />
                  )}
                </div>
              )
            })()}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {!unsupported && (
            <button
              type="button"
              disabled={loading || reloading || Boolean(error)}
              style={btnStyle(loading || reloading || Boolean(error), 'primary')}
              onClick={() => {
                setNotice(null)
                clearBotTransientState()
                setCreateArchetype(null)
                setEditorMode('create')
              }}
            >
              + New bot
            </button>
          )}
          <button
            type="button"
            disabled={loading || reloading}
            style={btnStyle(loading || reloading)}
            onClick={() => void loadRoster('reload')}
          >
            {reloading ? 'Reloading…' : 'Reload manifests'}
          </button>
        </div>
      </header>

      {roster?.paused && (
        <div
          style={{
            padding: '10px 20px',
            background: 'var(--c-amber-soft)',
            borderBottom: '1px solid var(--c-amber)',
            color: 'var(--c-amber-text)',
            fontSize: 12,
            fontWeight: 500
          }}
        >
          Pause Everything is active — all bot turns and scheduled routines are frozen until resumed.
        </div>
      )}

      {errorEntries.length > 0 && (
        <div
          style={{
            padding: '10px 20px',
            background: 'var(--c-err-soft)',
            borderBottom: '1px solid var(--c-err)',
            color: 'var(--c-err-text)',
            fontSize: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 4
          }}
        >
          <strong>
            {errorEntries.length} bot manifest{errorEntries.length === 1 ? '' : 's'} refused validation
          </strong>
          {errorEntries.map(([path, msg]) => (
            <div key={path} style={{ ...monoStyle, fontSize: 11 }}>
              {path}: {msg}
            </div>
          ))}
        </div>
      )}

      {unsupported ? (
        <div style={{ padding: 28, maxWidth: 520, color: 'var(--c-text-dim)', fontSize: 13, lineHeight: 1.55 }}>
          <div style={{ fontWeight: 600, color: 'var(--c-text)', marginBottom: 6 }}>
            Bots roster is not available on this Prometheus yet
          </div>
          This Prometheus does not expose the <code style={monoStyle}>/api/bots</code> routes yet. Update
          Prometheus to create, organize, run, and inspect declarative bot packages and scoped grants here.
        </div>
      ) : error ? (
        <div style={{ padding: 24, color: 'var(--c-err)', fontSize: 13 }}>
          Could not load bots roster: {error}
        </div>
      ) : loading && !roster ? (
        <div style={{ padding: 24, color: 'var(--c-text-dim)', fontSize: 13 }}>Loading bots roster…</div>
      ) : showEmptyNoBots ? (
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '28px 24px',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'flex-start'
          }}
        >
          <div
            style={{
              ...cardStyle,
              maxWidth: 760,
              width: '100%',
              padding: 24,
              gap: 20
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 22 }}>
              <div
                style={{
                  width: 136,
                  padding: '10px 10px 8px',
                  borderRadius: 'var(--r-3)',
                  border: '1px solid var(--line2)',
                  background: 'var(--paper)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 4,
                  flexShrink: 0
                }}
              >
                <BotArmillaCanvas
                  pigment="aureum"
                  geometry="santucci"
                  size={112}
                  interactive
                  ariaLabel="Interactive preview of a Codex bot mini-Armilla"
                />
                <span style={{ ...monoStyle, fontSize: 10, color: 'var(--c-text-faint)' }}>
                  Drag · click core
                </span>
              </div>

              <div style={{ flex: '1 1 280px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ ...sectionTitleStyle }}>Autonomous bots · Codex satellites</div>
                <h3 style={{ margin: 0, fontSize: 20, fontWeight: 600, color: 'var(--c-text)' }}>
                  Spin up your first bot
                </h3>
                <div style={{ fontSize: 13, color: 'var(--c-text-dim)', lineHeight: 1.55 }}>
                  Each bot runs with its own persona, isolated memory, and orbiting mini-Armilla on Mission Control.
                  Local models run free on your hardware; API backends carry explicit daily USD caps.
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                  <button
                    type="button"
                    style={btnStyle(false, 'primary')}
                    onClick={() => {
                      setCreateArchetype(null)
                      setEditorMode('create')
                    }}
                  >
                    + Create a custom bot
                  </button>
                  <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)', alignSelf: 'center' }}>
                    {roster?.bots_dir || '~/.prometheus/bots'}
                  </span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 14, borderTop: '1px solid var(--line2)' }}>
              <div style={sectionTitleStyle}>Or launch from a starter archetype</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
                {BOT_STARTER_ARCHETYPES.map((arch) => {
                  const pig = BOT_ARMILLA_PIGMENTS.find((p) => p.id === arch.pigment)
                  return (
                    <button
                      key={arch.key}
                      type="button"
                      onClick={() => {
                        setCreateArchetype(arch)
                        setEditorMode('create')
                      }}
                      style={{
                        textAlign: 'left',
                        padding: 12,
                        borderRadius: 'var(--r-3)',
                        border: '1px solid var(--card-border)',
                        background: 'var(--paper)',
                        color: 'var(--c-text)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        font: 'inherit'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          aria-hidden="true"
                          style={{
                            width: 10,
                            height: 10,
                            borderRadius: '50%',
                            background: `var(${pig?.cssVar ?? '--armilla-pigment-aureum'})`,
                            flexShrink: 0
                          }}
                        />
                        <span style={{ fontSize: 13, fontWeight: 600 }}>{arch.title}</span>
                      </div>
                      <span style={{ fontSize: 11, color: 'var(--c-text-dim)', lineHeight: 1.45 }}>
                        {arch.subtitle}
                      </span>
                      <span style={{ ...monoStyle, fontSize: 10, color: 'var(--c-ok-text)' }}>
                        Local · Free →
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div style={bodyStyle}>
          <aside style={listColStyle} aria-label="Bots roster">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <input
                type="search"
                value={searchQuery}
                placeholder="Filter bots by name, id, group, tag…"
                aria-label="Filter bots"
                style={inputStyle(false)}
                onChange={(e) => setSearchQuery(e.target.value)}
              />

              {allGroups.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                  <button
                    type="button"
                    style={chipBtnStyle(groupFilter === null)}
                    onClick={() => setGroupFilter(null)}
                  >
                    All groups
                  </button>
                  {allGroups.map((g) => (
                    <button
                      key={g}
                      type="button"
                      style={chipBtnStyle(groupFilter === g)}
                      onClick={() => setGroupFilter(groupFilter === g ? null : g)}
                    >
                      {g}
                    </button>
                  ))}
                  {hasUngrouped && (
                    <button
                      type="button"
                      style={chipBtnStyle(groupFilter === UNGROUPED_FILTER)}
                      onClick={() =>
                        setGroupFilter(groupFilter === UNGROUPED_FILTER ? null : UNGROUPED_FILTER)
                      }
                    >
                      Ungrouped
                    </button>
                  )}
                </div>
              )}

              {allTags.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                  {allTags.map((t) => (
                    <button
                      key={t}
                      type="button"
                      style={chipBtnStyle(tagFilter === t)}
                      onClick={() => setTagFilter(tagFilter === t ? null : t)}
                    >
                      #{t}
                    </button>
                  ))}
                </div>
              )}

              {allGroups.length > 0 && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--c-text-faint)' }}>
                  <input
                    type="checkbox"
                    checked={groupByGroup}
                    onChange={(e) => setGroupByGroup(e.target.checked)}
                  />
                  <span>Group list by group name</span>
                </label>
              )}
            </div>

            {filteredBots.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--c-text-dim)', padding: '8px 2px' }}>
                {(roster?.bots.length ?? 0) === 0
                  ? 'No bots configured yet.'
                  : 'No bots match the current filter.'}
              </div>
            ) : groupByGroup && allGroups.length > 0 ? (
              groupedBots.map((section) => (
                <div key={section.group ?? UNGROUPED_FILTER} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ ...sectionTitleStyle, paddingTop: 4 }}>
                    {section.label} ({section.bots.length})
                  </div>
                  {section.bots.map((bot) => (
                    <BotRowCard
                      key={bot.id}
                      bot={bot}
                      selected={editorMode !== 'create' && bot.id === selectedId}
                      hasUnread={Boolean(unreadByBot[bot.id])}
                      onSelect={() => selectBot(bot.id)}
                    />
                  ))}
                </div>
              ))
            ) : (
              filteredBots.map((bot) => (
                <BotRowCard
                  key={bot.id}
                  bot={bot}
                  selected={editorMode !== 'create' && bot.id === selectedId}
                  hasUnread={Boolean(unreadByBot[bot.id])}
                  onSelect={() => selectBot(bot.id)}
                />
              ))
            )}
          </aside>

          <main
            style={
              !editorMode && activeBot
                ? {
                    flex: 1,
                    minWidth: 0,
                    minHeight: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden'
                  }
                : detailColStyle
            }
          >
            {editorMode === 'create' ? (
              <BotEditorForm
                key={`create:${createArchetype?.key ?? 'blank'}`}
                mode="create"
                initialDraft={createInitialDraft}
                initialArchetypeKey={createArchetype?.key ?? null}
                availablePeerBots={roster?.bots.map((b) => ({ id: b.id, name: b.name })) ?? []}
                botCapabilities={botCapabilities}
                onAuthError={() => setAuthError(true)}
                onCancel={() => {
                  setCreateArchetype(null)
                  setEditorMode(null)
                }}
                onSaved={(saved, msg) => {
                  setCreateArchetype(null)
                  setEditorMode(null)
                  clearBotTransientState()
                  setNotice(msg)
                  selectedIdRef.current = saved.id
                  setSelectedId(saved.id)
                  void loadRoster('get', saved.id)
                }}
              />
            ) : editorMode === 'edit' && detail && editInitialDraft && detail.bot.id === selectedId ? (
              <BotEditorForm
                key={`edit:${detail.bot.id}`}
                mode="edit"
                initialDraft={editInitialDraft}
                availablePeerBots={roster?.bots.map((b) => ({ id: b.id, name: b.name })) ?? []}
                botCapabilities={botCapabilities}
                onAuthError={() => setAuthError(true)}
                onCancel={() => setEditorMode(null)}
                onSaved={(saved, msg) => {
                  setEditorMode(null)
                  clearBotTransientState()
                  setNotice(msg)
                  if (selectedIdRef.current === saved.id) {
                    void Promise.all([loadRoster('get'), loadDetail(saved.id)])
                  } else {
                    void loadRoster('get')
                  }
                }}
              />
            ) : !activeBot ? (
              detailLoading ? (
                <div style={{ color: 'var(--c-text-dim)', fontSize: 13 }}>Loading bot details…</div>
              ) : detailError ? (
                <div style={{ color: 'var(--c-err)', fontSize: 13 }}>{detailError}</div>
              ) : (
                <div style={{ color: 'var(--c-text-dim)', fontSize: 13 }}>
                  Select a bot to chat, run, or configure it.
                </div>
              )
            ) : (
              <>
                <div
                  data-testid="bot-detail-header"
                  style={{
                    flexShrink: 0,
                    padding: '12px 18px',
                    borderBottom: '1px solid var(--line)',
                    background: 'var(--card-surface)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                      <div
                        style={{
                          width: 48,
                          height: 48,
                          borderRadius: 'var(--r-3)',
                          border: '1px solid var(--line2)',
                          background: 'var(--paper)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0
                        }}
                      >
                        <BotArmillaCanvas
                          pigment={effectiveBotPigment(activeBot)}
                          geometry={effectiveBotGeometry(activeBot)}
                          size={44}
                          active={activeBot.enabled && !isPaused}
                          internetFacing={activeBot.exposure === 'internet-facing'}
                          ariaLabel={`${activeBot.name} mini-Armilla`}
                        />
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{activeBot.name}</h3>
                          <Badge {...fmtExposureBadge(activeBot.exposure)} />
                          {isLocalBot(activeBot) ? (
                            <Badge label="Local · Free" tone="ok" />
                          ) : (
                            <Badge
                              label={`${fmtUsd(activeBot.spent_today_usd)} / ${fmtUsd(activeBot.limits.spend_daily_usd)}`}
                              tone={botBudgetTone(activeBot.spent_today_usd, activeBot.limits.spend_daily_usd)}
                            />
                          )}
                          {activeBot.pending_approvals_count > 0 && (
                            <Badge
                              label={`Waiting for approval (${activeBot.pending_approvals_count})`}
                              tone="warn"
                            />
                          )}
                          {!activeBot.enabled && <Badge label="Disabled" tone="muted" />}
                          {activeBot.paused && <Badge label="Paused" tone="warn" />}
                        </div>
                        <div style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
                          {activeBot.id} · {botModelSummaryLabel(activeBot)} · profile: {activeBot.profile}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div
                        role="tablist"
                        aria-label="Bot workspace view"
                        style={{
                          display: 'inline-flex',
                          padding: 2,
                          borderRadius: 'var(--r-2)',
                          border: '1px solid var(--line)',
                          background: 'var(--paper)',
                          gap: 2
                        }}
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={detailTab === 'chat'}
                          data-testid="bot-tab-chat"
                          onClick={() => setDetailTab('chat')}
                          style={{
                            fontSize: 12,
                            fontWeight: detailTab === 'chat' ? 600 : 500,
                            padding: '5px 12px',
                            borderRadius: 'calc(var(--r-2) - 2px)',
                            border: 'none',
                            background: detailTab === 'chat' ? 'var(--btn-pri-bg)' : 'transparent',
                            color: detailTab === 'chat' ? 'var(--on-sang)' : 'var(--c-text-dim)',
                            cursor: 'pointer',
                            font: 'inherit'
                          }}
                        >
                          Chat
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={detailTab === 'config'}
                          data-testid="bot-tab-config"
                          onClick={() => setDetailTab('config')}
                          style={{
                            fontSize: 12,
                            fontWeight: detailTab === 'config' ? 600 : 500,
                            padding: '5px 12px',
                            borderRadius: 'calc(var(--r-2) - 2px)',
                            border: 'none',
                            background: detailTab === 'config' ? 'var(--node)' : 'transparent',
                            color: detailTab === 'config' ? 'var(--c-text)' : 'var(--c-text-dim)',
                            cursor: 'pointer',
                            font: 'inherit'
                          }}
                        >
                          Config &amp; Overview
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={!detail || detail.bot.id !== activeBot.id}
                        style={btnStyle(!detail || detail.bot.id !== activeBot.id)}
                        onClick={() => {
                          setPendingSkillAttach(null)
                          setActionError(null)
                          const opening = teachOpenBotId !== activeBot.id
                          if (opening) setDetailTab('config')
                          setTeachOpenBotId(opening ? activeBot.id : null)
                        }}
                      >
                        {teachOpenBotId === activeBot.id ? 'Close teach' : 'Teach'}
                      </button>
                      <button
                        type="button"
                        disabled={!detail || detail.bot.id !== activeBot.id}
                        style={btnStyle(!detail || detail.bot.id !== activeBot.id)}
                        onClick={() => {
                          clearBotTransientState()
                          setNotice(null)
                          setEditorMode('edit')
                        }}
                      >
                        Edit
                      </button>
                      {activeBot.enabled ? (
                        <button
                          type="button"
                          disabled={togglingBotId === activeBot.id}
                          style={btnStyle(togglingBotId === activeBot.id)}
                          onClick={() => void disableBot(activeBot.id)}
                        >
                          {togglingBotId === activeBot.id ? 'Disabling…' : 'Disable'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={togglingBotId === activeBot.id}
                          style={btnStyle(togglingBotId === activeBot.id, 'warn')}
                          onClick={() => void enableBot(activeBot.id)}
                        >
                          {togglingBotId === activeBot.id ? 'Checking…' : 'Enable'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isDeletingSelected}
                        style={btnStyle(isDeletingSelected, 'danger')}
                        onClick={() => {
                          setPendingPurge(null)
                          setDeleteOpenBotId(activeBot.id)
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  {detailTab === 'chat' && botThreads.length > 1 && (
                    <div
                      data-testid="bot-threads-bar"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        flexWrap: 'wrap',
                        paddingTop: 6,
                        borderTop: '1px solid var(--line2)'
                      }}
                    >
                      <span style={{ ...sectionTitleStyle, marginRight: 2 }}>Threads</span>
                      {botThreads.map((t) => {
                        const isCur = t.sessionId === activeThreadId
                        const hasThreadUnread = Boolean(unread[t.sessionId]) && !isCur
                        return (
                          <button
                            key={t.sessionId}
                            type="button"
                            style={{
                              ...chipBtnStyle(isCur),
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5
                            }}
                            onClick={() => setSelectedThreadId(t.sessionId)}
                            title={t.sessionId}
                          >
                            <span>{t.label}</span>
                            {t.messageCount > 0 && (
                              <span
                                style={{
                                  color: 'var(--c-text-faint)',
                                  fontFamily: 'var(--font-mono)',
                                  fontSize: 10
                                }}
                              >
                                {t.messageCount}
                              </span>
                            )}
                            {hasThreadUnread && (
                              <span
                                aria-label="Unread thread"
                                style={{
                                  width: 6,
                                  height: 6,
                                  borderRadius: '50%',
                                  background: 'var(--sang)'
                                }}
                              />
                            )}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {(notice ||
                  actionError ||
                  (pendingEnable && pendingEnable.botId === activeBot.id) ||
                  deleteOpenBotId === activeBot.id) && (
                  <div
                    style={{
                      flexShrink: 0,
                      padding: '10px 18px 0',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10
                    }}
                  >
                    {notice && (
                      <div
                        role="status"
                        style={{
                          padding: '8px 12px',
                          borderRadius: 8,
                          border: '1px solid var(--c-ok)',
                          background: 'var(--c-ok-soft)',
                          color: 'var(--c-ok-text)',
                          fontSize: 12
                        }}
                      >
                        {notice}
                      </div>
                    )}

                    {actionError && (
                      <div
                        role="alert"
                        style={{
                          padding: '8px 12px',
                          borderRadius: 8,
                          border: '1px solid var(--c-err)',
                          background: 'var(--c-err-soft)',
                          color: 'var(--c-err-text)',
                          fontSize: 12
                        }}
                      >
                        {actionError}
                      </div>
                    )}

                    {pendingEnable && pendingEnable.botId === activeBot.id && (
                      <div
                        role="alert"
                        data-testid="bot-enable-confirm"
                        style={{
                          padding: 12,
                          borderRadius: 8,
                          border: '1px solid var(--c-amber)',
                          background: 'var(--c-amber-soft)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                          fontSize: 12
                        }}
                      >
                        <div style={{ fontWeight: 600, color: 'var(--c-amber)' }}>
                          Confirm enabling {activeBot.id}
                        </div>
                        <ul style={{ margin: 0, paddingLeft: 18 }}>
                          {pendingEnable.challenge.reasons.map((r, idx) => (
                            <li key={`${idx}-${r}`}>{r}</li>
                          ))}
                        </ul>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            disabled={togglingBotId === activeBot.id}
                            style={btnStyle(togglingBotId === activeBot.id, 'warn')}
                            onClick={() => void enableBot(activeBot.id, pendingEnable)}
                          >
                            {togglingBotId === activeBot.id ? 'Enabling…' : 'Confirm enable'}
                          </button>
                          <button
                            type="button"
                            disabled={togglingBotId === activeBot.id}
                            style={btnStyle(togglingBotId === activeBot.id)}
                            onClick={() => setPendingEnable(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {deleteOpenBotId === activeBot.id && (
                      <div
                        role="alert"
                        data-testid="bot-delete-confirm"
                        style={{
                          padding: 12,
                          borderRadius: 8,
                          border: '1px solid var(--c-err)',
                          background: 'var(--c-err-soft)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                          fontSize: 12
                        }}
                      >
                        <div style={{ fontWeight: 600, color: 'var(--c-err)' }}>
                          Delete bot {activeBot.id}
                        </div>
                        <div style={{ color: 'var(--c-text)' }}>
                          Deleting revokes strictly this bot&apos;s grants and cancels any active runs. Your
                          bot&apos;s data folder is preserved unless you choose permanent purge.
                        </div>
                        {pendingPurge && pendingPurge.botId === activeBot.id ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--c-err)' }}>
                              {pendingPurge.challenge.reasons.map((r, idx) => (
                                <li key={`${idx}-${r}`}>{r}</li>
                              ))}
                            </ul>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                disabled={isDeletingSelected}
                                style={btnStyle(isDeletingSelected, 'danger')}
                                onClick={() =>
                                  void deleteBot(activeBot.id, { purge: true, confirmed: pendingPurge })
                                }
                              >
                                {isDeletingSelected ? 'Purging…' : 'Confirm permanent purge'}
                              </button>
                              <button
                                type="button"
                                disabled={isDeletingSelected}
                                style={btnStyle(isDeletingSelected)}
                                onClick={() => setPendingPurge(null)}
                              >
                                Back
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              disabled={isDeletingSelected}
                              style={btnStyle(isDeletingSelected, 'danger')}
                              onClick={() => void deleteBot(activeBot.id, { purge: false })}
                            >
                              {isDeletingSelected ? 'Deleting…' : 'Delete manifest (keep data)'}
                            </button>
                            <button
                              type="button"
                              disabled={isDeletingSelected}
                              style={btnStyle(isDeletingSelected, 'danger')}
                              onClick={() => void deleteBot(activeBot.id, { purge: true })}
                            >
                              Delete &amp; purge data…
                            </button>
                            <button
                              type="button"
                              disabled={isDeletingSelected}
                              style={btnStyle(isDeletingSelected)}
                              onClick={() => {
                                setDeleteOpenBotId(null)
                                setPendingPurge(null)
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {detailTab === 'chat' && activeThreadId ? (
                  <div
                    data-testid="bot-embedded-chat"
                    style={{
                      flex: 1,
                      minHeight: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      overflow: 'hidden'
                    }}
                  >
                    {activeThreadPopped ? (
                      <div className="popped-placeholder" role="status">
                        <div className="popped-placeholder-body">
                          <Icon name="popout" size={18} />
                          <p className="popped-placeholder-title">This bot conversation is open in its own window.</p>
                          <p className="popped-placeholder-note">
                            One place at a time: it moves back here when that window closes.
                          </p>
                          <div className="popped-placeholder-actions">
                            {onFocusPopped && (
                              <button
                                type="button"
                                className="popped-placeholder-btn is-primary"
                                onClick={() => onFocusPopped(activeThreadId)}
                              >
                                Bring its window to the front
                              </button>
                            )}
                            {onReturnPopped && (
                              <button
                                type="button"
                                className="popped-placeholder-btn"
                                onClick={() => onReturnPopped(activeThreadId)}
                              >
                                Return it here
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <ErrorBoundary
                        key={activeThreadId}
                        label={`${activeBot.name}'s conversation`}
                        hint="Switch to another bot or open Config & Overview."
                      >
                        <ChatShell
                          key={activeThreadId}
                          sessionId={activeThreadId}
                          embeddedBot={embeddedBotContext}
                          sessionTitle={`${activeBot.name} — ${activeThread?.label ?? 'Main chat'}`}
                          daemonLastSeen={daemonLastSeen}
                          voiceNotice={voiceNotice}
                          dictateState={dictateState}
                          onDictateToggle={onDictateToggle}
                          dictated={dictated}
                          onDictationConsumed={onDictationConsumed}
                        />
                      </ErrorBoundary>
                    )}
                  </div>
                ) : (
                  <div
                    data-testid="bot-config-overview"
                    style={{
                      flex: 1,
                      minHeight: 0,
                      overflowY: 'auto',
                      padding: '16px 22px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 16
                    }}
                  >
                    {detailLoading && (!detail || detail.bot.id !== selectedId) ? (
                      <div style={{ color: 'var(--c-text-dim)', fontSize: 13 }}>Loading bot details…</div>
                    ) : detailError ? (
                      <div style={{ color: 'var(--c-err)', fontSize: 13 }}>{detailError}</div>
                    ) : !detail || detail.bot.id !== selectedId ? (
                      <div style={{ color: 'var(--c-text-dim)', fontSize: 13 }}>Loading bot details…</div>
                    ) : (
                      <>
                        <section style={cardStyle}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
                              <div
                                style={{
                                  width: 92,
                                  height: 92,
                                  borderRadius: 'var(--r-3)',
                                  border: '1px solid var(--line2)',
                                  background: 'var(--paper)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  flexShrink: 0
                                }}
                              >
                                <BotArmillaCanvas
                                  pigment={effectiveBotPigment(detail.bot)}
                                  geometry={effectiveBotGeometry(detail.bot)}
                                  size={82}
                                  interactive
                                  active={detail.bot.enabled && !isPaused}
                                  internetFacing={detail.bot.exposure === 'internet-facing'}
                                  ariaLabel={`${detail.bot.name} interactive mini-Armilla`}
                                />
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{detail.bot.name}</h3>
                                <div style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
                                  id: {detail.bot.id} · profile: {detail.bot.profile}
                                </div>
                                {(detail.bot.pending_approvals_count > 0 || detail.bot.approval_mode === 'ask') && (
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 2 }}>
                                    {detail.bot.pending_approvals_count > 0 && (
                                      <Badge
                                        label={`Waiting for approval (${detail.bot.pending_approvals_count})`}
                                        tone="warn"
                                      />
                                    )}
                                    {detail.bot.approval_mode === 'ask' && (
                                      <Badge
                                        label={fmtApprovalModeBadge(detail.bot.approval_mode).label}
                                        tone={fmtApprovalModeBadge(detail.bot.approval_mode).tone}
                                      />
                                    )}
                                  </div>
                                )}
                                {(() => {
                                  const userTags = parseBotVisualsFromTags(detail.bot.tags).userTags
                                  return (detail.bot.group || userTags.length > 0) && (
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 2 }}>
                                      {detail.bot.group && <Badge label={`Group: ${detail.bot.group}`} tone="muted" />}
                                      {userTags.map((t) => (
                                        <Badge key={t} label={`#${t}`} tone="muted" />
                                      ))}
                                    </div>
                                  )
                                })()}
                              </div>
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              <button
                                type="button"
                                style={btnStyle(false, 'primary')}
                                onClick={() => setDetailTab('chat')}
                              >
                                Chat with bot
                              </button>
                              {onOpenSession && (
                                <button
                                  type="button"
                                  disabled={isPaused || !detail.bot.enabled}
                                  style={btnStyle(isPaused || !detail.bot.enabled)}
                                  title={
                                    isPaused
                                      ? 'Resume Prometheus before chatting with this bot'
                                      : !detail.bot.enabled
                                        ? 'Enable this bot to open its chat'
                                        : `Open ${botSessionId(detail.bot.id)} in Chats view`
                                  }
                                  onClick={() => onOpenSession(botSessionId(detail.bot.id))}
                                >
                                  Open in Chats
                                </button>
                              )}
                            </div>
                          </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <Badge {...fmtDeploymentBadge(detail.bot.deployment)} />
                    <Badge {...fmtExposureBadge(detail.bot.exposure)} />
                    <Badge
                      {...fmtMemoryBadge(
                        detail.bot.memory,
                        detail.bot.can_read_main_memory,
                        detail.bot.can_write_main_memory
                      )}
                    />
                    {!detail.bot.enabled && <Badge label="Disabled" tone="muted" />}
                    {detail.bot.paused && <Badge label="Paused" tone="warn" />}
                  </div>

                  {isLocalBot(detail.bot) ? (
                    <LocalFreeStrip />
                  ) : (
                    <SpendBar spent={detail.bot.spent_today_usd} cap={detail.bot.limits.spend_daily_usd} />
                  )}

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                      gap: 10,
                      fontSize: 12
                    }}
                  >
                    <div>
                      <div style={{ color: 'var(--c-text-faint)', fontSize: 11 }}>Model / plan</div>
                      <div style={monoStyle}>
                        {detail.bot.model.backend || '—'} · {detail.bot.model.plan || '—'}
                        {detail.bot.model.model ? ` · ${detail.bot.model.model}` : ''}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--c-text-faint)', fontSize: 11 }}>
                        {isLocalBot(detail.bot) ? 'Cost' : 'Remaining today'}
                      </div>
                      <div style={{ ...monoStyle, color: isLocalBot(detail.bot) ? 'var(--c-ok-text)' : undefined }}>
                        {isLocalBot(detail.bot) ? 'Free (local)' : fmtUsd(detail.bot.remaining_usd)}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--c-text-faint)', fontSize: 11 }}>Turn cap / run</div>
                      <div style={monoStyle}>{detail.bot.limits.max_turns_per_run}</div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--c-text-faint)', fontSize: 11 }}>Main memory access</div>
                      <div>
                        {detail.bot.can_read_main_memory ? 'Read-only (internal)' : 'Blocked (isolated)'} · Write:{' '}
                        <strong style={detail.bot.can_write_main_memory ? { color: 'var(--c-err)' } : undefined}>
                          {detail.bot.can_write_main_memory ? 'Allowed' : 'Never'}
                        </strong>
                      </div>
                    </div>
                  </div>
                  {detail.bot.workspace && (
                    <div style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                      Workspace: <span style={monoStyle}>{detail.bot.workspace}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                        Assigned skills ({detail.bot.skills.length})
                      </span>
                    </div>
                    {detail.bot.skills.length > 0 ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {detail.bot.skills.map((sk) => (
                          <span
                            key={sk}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              padding: '3px 8px',
                              borderRadius: 999,
                              fontSize: 11,
                              fontFamily: 'var(--font-mono)',
                              border: '1px solid var(--line)',
                              background: 'var(--c-raise)',
                              color: 'var(--c-text)'
                            }}
                          >
                            {sk}
                            <button
                              type="button"
                              aria-label={`Remove skill ${sk}`}
                              disabled={Boolean(teachBusyByBot[detail.bot.id])}
                              style={{
                                border: 'none',
                                background: 'transparent',
                                padding: 0,
                                cursor: teachBusyByBot[detail.bot.id] ? 'not-allowed' : 'pointer',
                                color: teachBusyByBot[detail.bot.id] ? 'var(--c-text-faint)' : 'var(--c-text-dim)',
                                fontSize: 12,
                                lineHeight: 1
                              }}
                              onClick={() =>
                                void updateBotSkills(
                                  detail.bot.id,
                                  detail.bot.skills.filter((x) => x !== sk),
                                  sk,
                                  { action: 'remove' }
                                )
                              }
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                        No skills assigned yet — click <strong>Teach this bot</strong> to record a task or attach an existing skill.
                      </div>
                    )}
                  </div>

                  {teachOpenBotId === detail.bot.id && (
                    <div
                      data-testid="bot-teach-drawer"
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        border: '1px solid var(--line)',
                        background: 'var(--paper)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>
                            Teach {detail.bot.name} a skill
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>
                            Record a screen demonstration, import a walkthrough video, or attach an installed skill.
                          </div>
                        </div>
                        {recState.status === 'recording' && (
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <button
                              type="button"
                              style={btnStyle(false, 'primary')}
                              onClick={() => void window.beacon?.skillRecord?.stop()}
                            >
                              Stop &amp; Create ({formatRecordElapsed(recState.startedAt ?? recNowMs, recNowMs)})
                            </button>
                            <button
                              type="button"
                              style={btnStyle(false)}
                              onClick={() => void window.beacon?.skillRecord?.cancel()}
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>

                      {recState.status !== 'recording' && (() => {
                        const recBusy = recState.status === 'submitting'
                        const urlDisabled = recBusy || !teachUrlInput.trim()
                        return (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              disabled={recBusy}
                              style={btnStyle(recBusy, 'primary')}
                              onClick={() => void window.beacon?.lasso?.start({ mode: 'record' })}
                            >
                              Draw box &amp; record
                            </button>
                            <button
                              type="button"
                              disabled={recBusy}
                              style={btnStyle(recBusy)}
                              onClick={() => void window.beacon?.skillRecord?.pickVideo()}
                            >
                              Import video…
                            </button>
                            <input
                              type="url"
                              disabled={recBusy}
                              value={teachUrlInput}
                              placeholder="Or paste walkthrough video URL…"
                              aria-label="Walkthrough video URL for bot skill"
                              style={{
                                flex: 1,
                                minWidth: 180,
                                padding: '5px 9px',
                                fontSize: 12,
                                borderRadius: 6,
                                border: '1px solid var(--line)',
                                background: 'var(--c-raise)',
                                color: recBusy ? 'var(--c-text-faint)' : 'var(--c-text)',
                                font: 'inherit'
                              }}
                              onChange={(e) => setTeachUrlInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && teachUrlInput.trim()) {
                                  const targetBotId = detail.bot.id
                                  void window.beacon?.skillRecord
                                    ?.ingestUrl(teachUrlInput.trim())
                                    .then((r) => {
                                      if (r?.ok && selectedIdRef.current === targetBotId) setTeachUrlInput('')
                                    })
                                    .catch(() => undefined)
                                }
                              }}
                            />
                            <button
                              type="button"
                              disabled={urlDisabled}
                              style={btnStyle(urlDisabled)}
                              onClick={() => {
                                const targetBotId = detail.bot.id
                                void window.beacon?.skillRecord
                                  ?.ingestUrl(teachUrlInput.trim())
                                  .then((r) => {
                                    if (r?.ok && selectedIdRef.current === targetBotId) setTeachUrlInput('')
                                  })
                                  .catch(() => undefined)
                              }}
                            >
                              Ingest URL
                            </button>
                          </div>
                        )
                      })()}

                      {recState.detail && (
                        <div
                          role="status"
                          style={{
                            fontSize: 12,
                            color:
                              recState.status === 'error'
                                ? 'var(--c-err-text)'
                                : recState.status === 'queued'
                                  ? 'var(--c-ok-text)'
                                  : 'var(--c-text-dim)'
                          }}
                        >
                          {recState.detail}
                        </div>
                      )}

                      {pendingSkillAttach && pendingSkillAttach.botId === detail.bot.id && (() => {
                        const botTeachBusy = Boolean(teachBusyByBot[detail.bot.id])
                        return (
                        <div
                          role="alert"
                          style={{
                            padding: 10,
                            borderRadius: 6,
                            border: '1px solid var(--c-amber)',
                            background: 'var(--c-amber-soft)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                            fontSize: 12
                          }}
                        >
                          <div style={{ fontWeight: 600, color: 'var(--c-amber-text)' }}>
                            Confirm attaching skill &ldquo;{pendingSkillAttach.skillName}&rdquo; to {detail.bot.id}
                          </div>
                          {pendingSkillAttach.challenge.reasons.length > 0 && (
                            <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--c-text)' }}>
                              {pendingSkillAttach.challenge.reasons.map((r, idx) => (
                                <li key={`${idx}-${r}`}>{r}</li>
                              ))}
                            </ul>
                          )}
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              disabled={botTeachBusy}
                              style={btnStyle(botTeachBusy, 'warn')}
                              onClick={() =>
                                void updateBotSkills(
                                  pendingSkillAttach.botId,
                                  pendingSkillAttach.nextSkills,
                                  pendingSkillAttach.skillName,
                                  { action: 'attach', confirmed: pendingSkillAttach }
                                )
                              }
                            >
                              Confirm attach
                            </button>
                            <button
                              type="button"
                              disabled={botTeachBusy}
                              style={btnStyle(botTeachBusy)}
                              onClick={() => setPendingSkillAttach(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                        )
                      })()}

                      {teachDrafts.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-text-dim)' }}>
                            Pending recorded skill drafts ({teachDrafts.length})
                          </div>
                          {teachDrafts.map((d) => {
                            const draftBusy = Boolean(teachBusyByBot[detail.bot.id])
                            return (
                              <div
                                key={d.draft_id}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 8,
                                  padding: '6px 8px',
                                  borderRadius: 6,
                                  border: '1px solid var(--line)',
                                  background: 'var(--c-raise)'
                                }}
                              >
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>
                                    {d.title ?? d.name ?? d.draft_id}
                                  </div>
                                  {d.description && (
                                    <div style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>{d.description}</div>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  disabled={draftBusy}
                                  style={btnStyle(draftBusy, 'primary')}
                                  onClick={() => void acceptDraftAndAttach(detail.bot.id, d, detail.bot.skills)}
                                >
                                  Accept &amp; attach
                                </button>
                              </div>
                            )
                          })}
                        </div>
                      )}

                      {(() => {
                        const assignedLower = new Set(detail.bot.skills.map((s) => s.trim().toLowerCase()))
                        const unassigned = teachSkillsCatalog.filter(
                          (s) =>
                            isValidBotSkillName(s.name) &&
                            !assignedLower.has(s.name.trim().toLowerCase())
                        )
                        if (unassigned.length === 0) return null
                        return (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-text-dim)' }}>
                              Quick-attach an installed skill
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              {unassigned.slice(0, 12).map((sk) => {
                                const busy = Boolean(teachBusyByBot[detail.bot.id])
                                return (
                                  <button
                                    key={sk.name}
                                    type="button"
                                    disabled={busy}
                                    style={btnStyle(busy)}
                                    title={sk.description || `Attach ${sk.name} to ${detail.bot.name}`}
                                    onClick={() =>
                                      void updateBotSkills(
                                        detail.bot.id,
                                        mergeBotSkill(detail.bot.skills, sk.name),
                                        sk.name,
                                        { action: 'attach' }
                                      )
                                    }
                                  >
                                    + {sk.name}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        )
                      })()}
                    </div>
                  )}
                  {detail.bot.browser.enabled && (
                    <div
                      data-testid="bot-browser-session"
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        border: '1px solid var(--line)',
                        background: 'var(--paper)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>
                            Browser profile
                          </span>
                          <Badge
                            label={
                              !detail.bot.browser.persistent
                                ? 'Ephemeral session'
                                : browserStatus?.sign_in_active
                                  ? 'Sign-in window open'
                                  : browserStatus?.has_session_data
                                    ? 'Logged-in profile ready'
                                    : 'Not signed in yet'
                            }
                            tone={
                              !detail.bot.browser.persistent
                                ? 'muted'
                                : browserStatus?.sign_in_active
                                  ? 'warn'
                                  : browserStatus?.has_session_data
                                    ? 'ok'
                                    : 'muted'
                            }
                          />
                        </div>
                        {detail.bot.browser.persistent && (() => {
                          const botBrowserBusy = Boolean(browserBusyByBot[detail.bot.id])
                          const signInDisabled =
                            botBrowserBusy ||
                            browserStatus?.sign_in_active === true ||
                            browserStatus?.playwright_available === false
                          return (
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                disabled={signInDisabled}
                                style={btnStyle(signInDisabled, 'primary')}
                                title={
                                  browserStatus?.playwright_available === false
                                    ? 'Install Playwright on the Prometheus host to enable browser sign-in'
                                    : 'Open a headed Chromium window on the Prometheus host to sign in manually'
                                }
                                onClick={() => void startBrowserSignIn(detail.bot.id)}
                              >
                                {browserBusyByBot[detail.bot.id] === 'sign-in'
                                  ? 'Opening…'
                                  : browserStatus?.sign_in_active
                                    ? 'Sign-in open'
                                    : 'Sign in as owner…'}
                              </button>
                              {confirmClearBrowserBotId === detail.bot.id ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={botBrowserBusy}
                                    style={btnStyle(botBrowserBusy, 'danger')}
                                    onClick={() => void clearBrowserSession(detail.bot.id)}
                                  >
                                    {browserBusyByBot[detail.bot.id] === 'clear' ? 'Clearing…' : 'Confirm clear cookies'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={botBrowserBusy}
                                    style={btnStyle(botBrowserBusy)}
                                    onClick={() => setConfirmClearBrowserBotId(null)}
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={botBrowserBusy}
                                  style={btnStyle(botBrowserBusy)}
                                  onClick={() => setConfirmClearBrowserBotId(detail.bot.id)}
                                >
                                  Clear session
                                </button>
                              )}
                            </div>
                          )
                        })()}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                        <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>Allowed HTTPS domains:</span>
                        {detail.bot.browser.allowed_domains.map((dom) => (
                          <Badge key={dom} label={dom} tone="muted" />
                        ))}
                      </div>
                      {browserStatus?.playwright_available === false && (
                        <div style={{ fontSize: 11, color: 'var(--c-amber-text)' }}>
                          Playwright is not installed on this Prometheus host yet (install with{' '}
                          <span style={monoStyle}>pip install playwright &amp;&amp; playwright install chromium</span>).
                        </div>
                      )}
                    </div>
                  )}
                  {(detail.bot.triggers.length > 0 || detail.bot.delegates_to.length > 0) && (
                    <div
                      data-testid="bot-triggers-and-delegation"
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        border: '1px solid var(--line)',
                        background: 'var(--paper)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8
                      }}
                    >
                      {detail.bot.delegates_to.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                          <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-text)' }}>
                            Can hand off to:
                          </span>
                          {detail.bot.delegates_to.map((peerId) => (
                            <Badge key={peerId} label={peerId} tone="ok" />
                          ))}
                        </div>
                      )}
                      {detail.bot.triggers.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--c-text)' }}>
                            Event triggers ({detail.bot.triggers.length})
                          </div>
                          {(triggersStatus?.bot_id === detail.bot.id
                            ? triggersStatus.triggers
                            : detail.bot.triggers
                          ).map((tr) => (
                            <div
                              key={tr.id}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 8,
                                flexWrap: 'wrap',
                                fontSize: 11,
                                color: 'var(--c-text-dim)'
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <Badge label={tr.kind} tone="muted" />
                                <span style={{ ...monoStyle, color: 'var(--c-text)' }}>{tr.id}</span>
                                {!tr.enabled && <Badge label="disabled" tone="muted" />}
                                {tr.kind === 'webhook' ? (
                                  <span style={monoStyle}>
                                    POST {tr.webhook_path ?? `/api/bots/${detail.bot.id}/triggers/${tr.id}`}
                                  </span>
                                ) : (
                                  <span style={monoStyle}>
                                    {tr.platform}:{tr.channel_id}
                                    {tr.prefix ? ` (${tr.prefix})` : ''}
                                  </span>
                                )}
                              </div>
                              {tr.kind === 'webhook' && tr.secret_env && (
                                <Badge
                                  label={
                                    tr.secret_configured === true
                                      ? `${tr.secret_env} ready`
                                      : tr.secret_configured === false
                                        ? `Set ${tr.secret_env}`
                                        : tr.secret_env
                                  }
                                  tone={
                                    tr.secret_configured === true
                                      ? 'ok'
                                      : tr.secret_configured === false
                                        ? 'warn'
                                        : 'muted'
                                  }
                                />
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {detail.bot.soul_text && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                        Soul ({detail.bot.soul || 'SOUL.md'})
                      </div>
                      <pre
                        style={{
                          margin: 0,
                          padding: '8px 10px',
                          borderRadius: 6,
                          background: 'var(--c-raise)',
                          border: '1px solid var(--line)',
                          fontFamily: 'var(--font-mono)',
                          fontSize: 11,
                          lineHeight: 1.5,
                          whiteSpace: 'pre-wrap',
                          maxHeight: 120,
                          overflowY: 'auto'
                        }}
                      >
                        {detail.bot.soul_text}
                      </pre>
                    </div>
                  )}
                </section>

                <section style={cardStyle}>
                  <h4 style={sectionTitleStyle}>Run now</h4>
                  <textarea
                    rows={2}
                    value={runPrompt}
                    disabled={activeRunKey !== null || isPaused || !detail.bot.enabled}
                    placeholder={
                      isPaused
                        ? 'Prometheus is paused — resume to run bots.'
                        : !detail.bot.enabled
                          ? 'Enable this bot to run a turn.'
                          : `Send a one-off prompt to ${detail.bot.name}…`
                    }
                    style={{
                      ...inputStyle(activeRunKey !== null || isPaused || !detail.bot.enabled),
                      resize: 'vertical'
                    }}
                    onChange={(e) => setRunPrompt(e.target.value)}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-text-dim)' }}>
                        <input
                          type="checkbox"
                          checked={runAttended}
                          disabled={activeRunKey !== null || isPaused || !detail.bot.enabled}
                          onChange={(e) => setRunAttended(e.target.checked)}
                        />
                        <span>Attended (route approvals to NEEDS YOU)</span>
                      </label>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-text-dim)' }}>
                        <span>Max turns</span>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={runMaxTurns}
                          placeholder={String(detail.bot.limits.max_turns_per_run)}
                          disabled={activeRunKey !== null || isPaused || !detail.bot.enabled}
                          style={{ ...inputStyle(activeRunKey !== null || isPaused || !detail.bot.enabled, true), width: 72 }}
                          onChange={(e) => setRunMaxTurns(e.target.value)}
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      disabled={activeRunKey !== null || isPaused || !detail.bot.enabled || !runPrompt.trim()}
                      style={btnStyle(
                        activeRunKey !== null || isPaused || !detail.bot.enabled || !runPrompt.trim(),
                        'primary'
                      )}
                      onClick={() => void runBotNow(detail.bot.id, {})}
                    >
                      {activeRunKey === 'prompt' ? 'Running…' : 'Run prompt'}
                    </button>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                    {runAttended
                      ? 'Attended mode waits for your approval in NEEDS YOU if a gated tool runs.'
                      : 'Unattended mode fails closed on unapproved tools and honors only grants explicitly promoted to scheduled & unattended.'}
                  </div>
                  {runResult && runResult.bot_id === detail.bot.id && (
                    <div
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        background: 'var(--c-raise)',
                        border: '1px solid var(--line)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        fontSize: 12
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
                          {runResult.routine_id ? `routine ${runResult.routine_id} · ` : ''}
                          status: {runResult.status} · {fmtUsdPrecise(runResult.cost_usd)} ·{' '}
                          {runResult.input_tokens} in / {runResult.output_tokens} out
                        </span>
                        {runResult.session_id && (
                          <button
                            type="button"
                            style={btnStyle(false)}
                            onClick={() => {
                              const parsed = parseBotSessionId(runResult.session_id)
                              if (parsed && parsed.botId === detail.bot.id) {
                                setSelectedThreadId(runResult.session_id)
                                setDetailTab('chat')
                              } else {
                                onOpenSession?.(runResult.session_id)
                              }
                            }}
                          >
                            Open in bot chat
                          </button>
                        )}
                      </div>
                      <pre
                        style={{
                          margin: 0,
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          fontFamily: 'inherit',
                          fontSize: 12,
                          lineHeight: 1.5,
                          maxHeight: 200,
                          overflowY: 'auto'
                        }}
                      >
                        {runResult.reply || '(empty reply)'}
                      </pre>
                    </div>
                  )}
                </section>

                <section style={cardStyle}>
                  <h4 style={sectionTitleStyle}>Routines ({detail.bot.routines.length})</h4>
                  {detail.bot.routines.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>No scheduled routines declared.</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {detail.bot.routines.map((r) => {
                        const busy = activeRunKey !== null
                        const canRun = !busy && !isPaused && detail.bot.enabled
                        return (
                          <div
                            key={r.id}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 10,
                              padding: '8px 10px',
                              borderRadius: 6,
                              background: 'var(--c-raise)',
                              border: '1px solid var(--line)',
                              fontSize: 12
                            }}
                          >
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                              <div>
                                <span style={{ fontWeight: 500 }}>{r.id}</span>{' '}
                                <span style={{ ...monoStyle, color: 'var(--c-text-faint)' }}>{r.schedule}</span>
                              </div>
                              {r.prompt && (
                                <span style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>{r.prompt}</span>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, flexWrap: 'wrap' }}>
                              {botCapabilities.wakeCatchup && r.missed_policy === 'run_once' && (
                                <Badge label={`Wake catch-up (${r.missed_window_hours}h)`} tone="ok" />
                              )}
                              <Badge
                                label={isPaused ? 'Paused' : r.enabled ? 'Enabled' : 'Disabled'}
                                tone={isPaused ? 'warn' : r.enabled ? 'ok' : 'muted'}
                              />
                              <button
                                type="button"
                                disabled={!canRun}
                                style={btnStyle(!canRun)}
                                onClick={() => void runBotNow(detail.bot.id, { routineId: r.id })}
                              >
                                {activeRunKey === `routine:${r.id}` ? 'Running…' : 'Run now'}
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </section>

                {botCapabilities.folderTriggers && (
                  <section style={cardStyle} data-testid="bot-watch-folders-card">
                    <h4 style={sectionTitleStyle}>
                      Local folder triggers ({detail.bot.watch_folders.length})
                    </h4>
                    {detail.bot.exposure === 'internet-facing' ? (
                      <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                        Local folder triggers are disabled for internet-facing bots.
                      </div>
                    ) : detail.bot.watch_folders.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                        No local folder triggers configured. Edit this bot to watch a local drop folder.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {detail.bot.watch_folders.map((w) => (
                          <div
                            key={w.id}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 10,
                              padding: '8px 10px',
                              borderRadius: 6,
                              background: 'var(--c-raise)',
                              border: '1px solid var(--line)',
                              fontSize: 12,
                              flexWrap: 'wrap'
                            }}
                          >
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                              <div>
                                <span style={{ fontWeight: 500 }}>{w.id}</span>{' '}
                                <span style={{ ...monoStyle, color: 'var(--c-text-faint)' }}>
                                  {w.path} ({w.glob})
                                </span>
                              </div>
                              {w.prompt && (
                                <span style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>{w.prompt}</span>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                              <Badge label={`${w.cooldown_seconds}s cooldown`} tone="muted" />
                              <Badge
                                label={isPaused ? 'Paused' : w.enabled ? 'Watching' : 'Disabled'}
                                tone={isPaused ? 'warn' : w.enabled ? 'ok' : 'muted'}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {botCapabilities.files && (
                  <section style={cardStyle} data-testid="bot-workspace-files-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <h4 style={sectionTitleStyle}>Workspace files</h4>
                        <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
                          /{filesPath}
                        </span>
                        {filesData?.truncated && <Badge label="Truncated" tone="warn" />}
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {filesPath && (
                          <button
                            type="button"
                            disabled={filesLoading}
                            style={btnStyle(filesLoading)}
                            onClick={() => {
                              const parent = filesPath.includes('/')
                                ? filesPath.slice(0, filesPath.lastIndexOf('/'))
                                : ''
                              void loadBotFiles(detail.bot.id, parent)
                            }}
                          >
                            Up
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={filesLoading}
                          style={btnStyle(filesLoading)}
                          onClick={() => void loadBotFiles(detail.bot.id, filesPath)}
                        >
                          {filesLoading ? 'Loading…' : 'Refresh'}
                        </button>
                      </div>
                    </div>
                    {filesUnsupported ? (
                      <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                        Workspace file preview requires a newer Prometheus daemon.
                      </div>
                    ) : filesError ? (
                      <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>{filesError}</div>
                    ) : filesLoading && !filesData ? (
                      <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>Loading workspace files…</div>
                    ) : !filesData || filesData.entries.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                        No files in this folder yet. Deliverables written by this bot appear here.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {filesData.entries.map((entry) => {
                          const rel = filesPath ? `${filesPath}/${entry.name}` : entry.name
                          const isSelectedFile = previewFile?.path === rel
                          return (
                            <button
                              key={`${entry.type}:${entry.name}`}
                              type="button"
                              disabled={filesLoading}
                              onClick={() => {
                                if (entry.type === 'dir') {
                                  void loadBotFiles(detail.bot.id, rel)
                                } else {
                                  void loadBotFilePreview(detail.bot.id, rel)
                                }
                              }}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 10,
                                padding: '6px 10px',
                                borderRadius: 6,
                                border: `1px solid ${isSelectedFile ? 'var(--sang)' : 'var(--line)'}`,
                                background: isSelectedFile ? 'var(--node)' : 'var(--c-raise)',
                                color: filesLoading ? 'var(--c-text-faint)' : 'var(--c-text)',
                                cursor: filesLoading ? 'not-allowed' : 'pointer',
                                textAlign: 'left',
                                font: 'inherit',
                                fontSize: 12
                              }}
                            >
                              <span style={{ ...monoStyle, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {entry.type === 'dir' ? `${entry.name}/` : entry.name}
                              </span>
                              <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)', flexShrink: 0 }}>
                                {entry.type === 'dir' ? 'dir' : fmtFileSize(entry.size)}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                    {(previewLoading || previewError || previewFile) && (
                      <div
                        data-testid="bot-workspace-file-preview"
                        style={{
                          padding: 10,
                          borderRadius: 8,
                          border: '1px solid var(--line)',
                          background: 'var(--paper)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                            <span style={{ ...monoStyle, fontSize: 11, fontWeight: 600 }}>
                              {previewFile?.path || 'Preview'}
                            </span>
                            {previewFile && (
                              <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
                                {fmtFileSize(previewFile.size)}
                              </span>
                            )}
                            {previewFile?.truncated && <Badge label="Truncated preview" tone="warn" />}
                          </div>
                          <button
                            type="button"
                            style={btnStyle(false)}
                            onClick={() => {
                              previewReqRef.current++
                              setPreviewFile(null)
                              setPreviewError(null)
                              setPreviewLoading(false)
                            }}
                          >
                            Close
                          </button>
                        </div>
                        {previewLoading ? (
                          <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>Loading preview…</div>
                        ) : previewError ? (
                          <div style={{ fontSize: 12, color: 'var(--c-err-text)' }}>{previewError}</div>
                        ) : previewFile?.binary ? (
                          <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                            Binary file ({fmtFileSize(previewFile.size)}) — inline text preview is not available.
                          </div>
                        ) : (
                          <pre
                            style={{
                              margin: 0,
                              padding: '8px 10px',
                              borderRadius: 6,
                              background: 'var(--c-raise)',
                              border: '1px solid var(--line)',
                              fontFamily: 'var(--font-mono)',
                              fontSize: 11,
                              lineHeight: 1.5,
                              whiteSpace: 'pre-wrap',
                              wordBreak: 'break-word',
                              maxHeight: 260,
                              overflowY: 'auto'
                            }}
                          >
                            {previewFile?.content || '(empty file)'}
                          </pre>
                        )}
                      </div>
                    )}
                  </section>
                )}

                {botCapabilities.runSummaries && detail.recent_runs.length > 0 && (
                  <section style={cardStyle} data-testid="bot-recent-runs-card">
                    <h4 style={sectionTitleStyle}>Recent runs ({detail.recent_runs.length})</h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {detail.recent_runs.slice(0, 12).map((run, idx) => {
                        const statusTone: BotTone =
                          run.status === 'completed' || run.status === 'ok'
                            ? 'ok'
                            : run.status === 'paused' || run.status === 'cancelled'
                              ? 'warn'
                              : 'err'
                        const costUsd = typeof run.cost_usd === 'number' && Number.isFinite(run.cost_usd) ? run.cost_usd : 0
                        const tsSec = run.finished_at > 0 ? run.finished_at : run.started_at
                        const tsLabel =
                          tsSec > 0 ? new Date(tsSec * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
                        return (
                          <div
                            key={`${run.run_id || idx}-${run.started_at}`}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 10,
                              padding: '7px 10px',
                              borderRadius: 6,
                              background: 'var(--c-raise)',
                              border: '1px solid var(--line)',
                              fontSize: 12,
                              flexWrap: 'wrap'
                            }}
                          >
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <Badge label={run.status} tone={statusTone} />
                                <span style={{ fontWeight: 500 }}>
                                  {run.routine_id || 'Manual run'}
                                </span>
                                {botCapabilities.wakeCatchup && run.catch_up && <Badge label="Wake catch-up" tone="ok" />}
                              </div>
                              {run.error && (
                                <span style={{ fontSize: 11, color: 'var(--c-err-text)' }}>
                                  {run.error}
                                </span>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                              <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-dim)' }}>
                                {costUsd > 0 ? fmtUsdPrecise(costUsd) : '$0.00'}
                              </span>
                              {tsLabel && (
                                <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
                                  {tsLabel}
                                </span>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </section>
                )}

                <section style={cardStyle}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <h4 style={sectionTitleStyle}>Scoped grants ({detail.grants.length})</h4>
                    {confirmRevokeBotId !== detail.bot.id ? (
                      <button
                        type="button"
                        disabled={isRevokingSelected || detail.grants.length === 0 || detail.bot.id !== selectedId}
                        style={btnStyle(isRevokingSelected || detail.grants.length === 0 || detail.bot.id !== selectedId, 'danger')}
                        onClick={() => setConfirmRevokeBotId(detail.bot.id)}
                      >
                        Revoke bot grants
                      </button>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 12, color: 'var(--c-err)' }}>
                          Revoke all {detail.grants.length} grant{detail.grants.length === 1 ? '' : 's'} for{' '}
                          <strong>{detail.bot.id}</strong>?
                        </span>
                        <button
                          type="button"
                          disabled={isRevokingSelected || detail.bot.id !== selectedId}
                          style={btnStyle(isRevokingSelected || detail.bot.id !== selectedId, 'danger')}
                          onClick={() => void revokeBotGrants(detail.bot.id)}
                        >
                          {isRevokingSelected ? 'Revoking…' : 'Confirm revoke'}
                        </button>
                        <button
                          type="button"
                          disabled={isRevokingSelected}
                          style={btnStyle(isRevokingSelected)}
                          onClick={() => setConfirmRevokeBotId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                    Grants shown here are scoped strictly to this bot (owner grants and other bots&apos; grants are
                    never shared or affected). Grants approved during attended chat apply to attended chat only;
                    scheduled and unattended runs honor only grants explicitly promoted below.
                  </div>
                  {pendingGrantPromote && pendingGrantPromote.botId === detail.bot.id && (
                    <div
                      role="alert"
                      data-testid="bot-grant-unattended-confirm"
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        border: '1px solid var(--c-amber)',
                        background: 'var(--c-amber-soft)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                        fontSize: 12
                      }}
                    >
                      <div style={{ fontWeight: 600, color: 'var(--c-amber)' }}>
                        Confirm allowing grant {pendingGrantPromote.grant.id} in scheduled &amp; unattended runs
                      </div>
                      <ul style={{ margin: 0, paddingLeft: 18 }}>
                        {pendingGrantPromote.challenge.reasons.map((r, idx) => (
                          <li key={`${idx}-${r}`}>{r}</li>
                        ))}
                      </ul>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          disabled={grantBusyKey === `${detail.bot.id}:${pendingGrantPromote.grant.id}`}
                          style={btnStyle(grantBusyKey === `${detail.bot.id}:${pendingGrantPromote.grant.id}`, 'warn')}
                          onClick={() =>
                            void setGrantRunMode(
                              detail.bot.id,
                              pendingGrantPromote.grant,
                              'unattended',
                              pendingGrantPromote
                            )
                          }
                        >
                          {grantBusyKey === `${detail.bot.id}:${pendingGrantPromote.grant.id}`
                            ? 'Confirming…'
                            : 'Confirm unattended grant'}
                        </button>
                        <button
                          type="button"
                          disabled={grantBusyKey === `${detail.bot.id}:${pendingGrantPromote.grant.id}`}
                          style={btnStyle(grantBusyKey === `${detail.bot.id}:${pendingGrantPromote.grant.id}`)}
                          onClick={() => setPendingGrantPromote(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                  {detail.grants.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                      No remembered grants scoped to this bot.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {detail.grants.map((g) => {
                        const rowGrantKey = `${detail.bot.id}:${g.id}`
                        const modeBadge = fmtGrantRunModeBadge(
                          g.applies_to_unattended ? 'unattended' : 'attended'
                        )
                        const isThisGrantBusy = grantBusyKey === rowGrantKey
                        const busy = isThisGrantBusy || isRevokingSelected
                        return (
                          <div
                            key={g.id}
                            style={{
                              padding: '8px 10px',
                              borderRadius: 6,
                              background: 'var(--c-raise)',
                              border: '1px solid var(--line)',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 10,
                              flexWrap: 'wrap',
                              fontSize: 12
                            }}
                          >
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                              <span>{g.describes}</span>
                              <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
                                {g.kind} · {g.scope} · id {g.id}
                              </span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <Badge label={g.tool ?? g.kind} tone="muted" />
                              <Badge label={modeBadge.label} tone={modeBadge.tone} />
                              {g.applies_to_unattended ? (
                                <button
                                  type="button"
                                  disabled={busy || detail.bot.id !== selectedId}
                                  style={btnStyle(busy || detail.bot.id !== selectedId)}
                                  onClick={() => void setGrantRunMode(detail.bot.id, g, 'attended')}
                                >
                                  {isThisGrantBusy ? 'Updating…' : 'Restrict to attended'}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy || detail.bot.id !== selectedId}
                                  style={btnStyle(busy || detail.bot.id !== selectedId, 'warn')}
                                  onClick={() => void setGrantRunMode(detail.bot.id, g, 'unattended')}
                                >
                                  {isThisGrantBusy ? 'Checking…' : 'Allow in scheduled runs'}
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </section>

                {detail.bot.mcp_tools.length > 0 && (
                  <section style={cardStyle}>
                    <h4 style={sectionTitleStyle}>
                      Connector tools ({detail.bot.mcp_tools.length})
                    </h4>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {detail.bot.mcp_tools.map((reg) => {
                        const parts = splitMcpRegistryName(reg)
                        return (
                          <span
                            key={reg}
                            style={{
                              ...monoStyle,
                              fontSize: 11,
                              padding: '2px 8px',
                              borderRadius: 'var(--r-round)',
                              border: '1px solid var(--line)',
                              background: 'var(--chip-bg)',
                              color: 'var(--c-text)'
                            }}
                            title={reg}
                          >
                            {parts ? `${parts.server} / ${parts.tool}` : reg}
                          </span>
                        )
                      })}
                    </div>
                  </section>
                )}

                <section style={cardStyle}>
                  <h4 style={sectionTitleStyle}>
                    Additive extra-critical rules ({extraCriticalCount(detail.bot.extra_critical)})
                  </h4>
                  {extraCriticalCount(detail.bot.extra_critical) === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                      Inherits Prometheus base critical rules with no additional bot-specific rules.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                      {detail.bot.extra_critical.tools.length > 0 && (
                        <div>
                          <span style={{ color: 'var(--c-text-faint)' }}>Tools: </span>
                          <span style={monoStyle}>{detail.bot.extra_critical.tools.join(', ')}</span>
                        </div>
                      )}
                      {detail.bot.extra_critical.commands.length > 0 && (
                        <div>
                          <span style={{ color: 'var(--c-text-faint)' }}>Commands: </span>
                          <span style={monoStyle}>{detail.bot.extra_critical.commands.join(', ')}</span>
                        </div>
                      )}
                      {detail.bot.extra_critical.paths.length > 0 && (
                        <div>
                          <span style={{ color: 'var(--c-text-faint)' }}>Paths: </span>
                          <span style={monoStyle}>{detail.bot.extra_critical.paths.join(', ')}</span>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {detail.recent_spend.length > 0 && (
                  <section style={cardStyle}>
                    <h4 style={sectionTitleStyle}>Recent spend ({detail.recent_spend.length})</h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {detail.recent_spend.slice(0, 10).map((entry, idx) => (
                        <div
                          key={`${entry.run_id || idx}-${entry.ts}`}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 10,
                            padding: '5px 8px',
                            borderRadius: 6,
                            background: 'var(--c-raise)',
                            fontSize: 11
                          }}
                        >
                          <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-dim)' }}>
                            {entry.utc_day} · {entry.provider || '—'}/{entry.plan || '—'}
                            {entry.model ? ` · ${entry.model}` : ''}
                          </span>
                          <span style={{ ...monoStyle, fontSize: 11 }}>
                            {fmtUsdPrecise(entry.usd)} ({entry.input_tokens} in / {entry.output_tokens} out)
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </main>
        </div>
      )}
    </div>
  )
}
