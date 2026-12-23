import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { asList, isAuthError, type SkillDTO } from '@shared/daemon-api'
import { MODELS_CATALOG_PATH } from '@shared/model-auth'
import {
  BOTS_LIST_PATH,
  BOT_ARMILLA_GEOMETRIES,
  BOT_ARMILLA_PIGMENTS,
  BOT_CAPABILITIES_NONE,
  BOT_PROFILE_SUGGESTIONS,
  BOT_SOUL_BOUNDARY_CHIPS,
  BOT_STARTER_ARCHETYPES,
  DEFAULT_ROUTINE_MISSED_WINDOW_HOURS,
  DEFAULT_WATCH_COOLDOWN_SECONDS,
  BOT_TRIGGER_PLATFORMS,
  INTERNET_FACING_ALLOWED_PROFILES,
  MAX_BOT_WATCH_FOLDERS,
  MAX_WATCH_COOLDOWN_SECONDS,
  MIN_WATCH_COOLDOWN_SECONDS,
  botDetailPath,
  botDraftFromArchetype,
  buildBotPayload,
  emptyBotFormDraft,
  fmtApprovalModeBadge,
  fmtDeploymentBadge,
  fmtExposureBadge,
  fmtMemoryBadge,
  isLocalBotBackend,
  parseBotConfirmChallenge,
  parseBotErrorMessage,
  parseBotSummary,
  slugifyBotId,
  validateBotFormDraft,
  type BotApprovalMode,
  type BotArmillaGeometry,
  type BotArmillaPigment,
  type BotCapabilities,
  type BotConfirmChallengeDTO,
  type BotDeployment,
  type BotFormDraft,
  type BotFormRoutine,
  type BotFormWatchFolder,
  type BotFormTrigger,
  type BotMemoryMode,
  type BotRoutineMissedPolicy,
  type BotStarterArchetype,
  type BotSummaryDTO,
  type BotTone,
  type BotTriggerPlatform
} from '@shared/bots'
import type { ModelOption } from '@shared/composer-controls'
import {
  MCP_SERVERS_PATH,
  mcpToolRegistryName,
  parseMcpServers,
  splitMcpRegistryName,
  toolAllowed,
  toolUnattendedSafe,
  type McpServer
} from '@shared/connectors'
import { BotArmillaCanvas } from './BotArmillaCanvas'

// Owner-only Create / Edit declarative Bot manifest form (WP-X.48 Phase 3 + Atelier UX).
// Writes POST /api/bots or PUT /api/bots/{id}. On power-widening edits, Prometheus answers
// HTTP 409 with confirm_token + reasons; this form displays every reason verbatim and
// requires an explicit confirmation click bound to that exact pending payload.

const SPEND_PRESETS = ['2.00', '5.00', '10.00', '25.00'] as const

interface BackendChoice {
  key: string
  label: string
  backend: string
  plan: string
  model: string
  isLocal: boolean
  hint: string
}

const FALLBACK_API_CHOICES: readonly BackendChoice[] = [
  { key: 'anthropic', label: 'Anthropic', backend: 'anthropic', plan: 'api', model: '', isLocal: false, hint: 'API' },
  { key: 'openai', label: 'OpenAI', backend: 'openai', plan: 'api', model: '', isLocal: false, hint: 'API' },
  { key: 'glm', label: 'GLM', backend: 'glm', plan: 'api', model: '', isLocal: false, hint: 'API' },
  { key: 'qwen', label: 'Qwen', backend: 'qwen', plan: 'api', model: '', isLocal: false, hint: 'API' }
]

const cardStyle: CSSProperties = {
  background: 'var(--card-surface)',
  border: '1px solid var(--card-border)',
  boxShadow: 'var(--card-shadow)',
  borderRadius: 'var(--r-4)',
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 14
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

const labelStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 5,
  fontSize: 12,
  color: 'var(--c-text-dim)'
}

const monoStyle: CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: 12
}

function fieldStyle(disabled: boolean, mono = false): CSSProperties {
  return {
    padding: '7px 10px',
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

function selectStyle(disabled: boolean): CSSProperties {
  return {
    padding: '7px 10px',
    borderRadius: 'var(--r-2)',
    border: '1px solid var(--line)',
    background: disabled ? 'var(--paper)' : 'var(--node)',
    color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
    font: 'inherit',
    fontSize: 12,
    width: '100%',
    boxSizing: 'border-box',
    cursor: disabled ? 'not-allowed' : 'pointer'
  }
}

function btnStyle(disabled: boolean, variant: 'default' | 'primary' | 'danger' | 'warn' = 'default'): CSSProperties {
  if (disabled) {
    return {
      fontSize: 12,
      fontWeight: 500,
      padding: '7px 14px',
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
      padding: '7px 14px',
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
      fontWeight: 600,
      padding: '7px 14px',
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
      padding: '7px 16px',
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
    padding: '7px 13px',
    borderRadius: 'var(--r-2)',
    border: '1px solid var(--btn-sec-border)',
    background: 'var(--btn-sec-bg)',
    color: 'var(--c-text)',
    boxShadow: 'var(--btn-sec-shadow)',
    cursor: 'pointer',
    font: 'inherit'
  }
}

function pillBtnStyle(disabled: boolean, active: boolean, tone: 'accent' | 'ok' = 'accent'): CSSProperties {
  if (disabled) {
    return {
      fontSize: 11,
      fontWeight: 500,
      padding: '5px 10px',
      borderRadius: 'var(--r-round)',
      border: '1px solid var(--line2)',
      background: 'var(--paper)',
      color: 'var(--c-text-faint)',
      cursor: 'not-allowed',
      font: 'inherit',
      whiteSpace: 'nowrap'
    }
  }
  if (active) {
    const borderCol = tone === 'ok' ? 'var(--c-ok)' : 'var(--sang)'
    const bgCol = tone === 'ok' ? 'var(--c-ok-soft)' : 'var(--sang-soft)'
    const fgCol = tone === 'ok' ? 'var(--c-ok-text)' : 'var(--c-arc-text)'
    return {
      fontSize: 11,
      fontWeight: 600,
      padding: '5px 11px',
      borderRadius: 'var(--r-round)',
      border: `1px solid ${borderCol}`,
      background: bgCol,
      color: fgCol,
      cursor: 'pointer',
      font: 'inherit',
      whiteSpace: 'nowrap'
    }
  }
  return {
    fontSize: 11,
    fontWeight: 500,
    padding: '5px 11px',
    borderRadius: 'var(--r-round)',
    border: '1px solid var(--line)',
    background: 'var(--node)',
    color: 'var(--c-text-dim)',
    cursor: 'pointer',
    font: 'inherit',
    whiteSpace: 'nowrap'
  }
}

function archetypeCardStyle(disabled: boolean, active: boolean): CSSProperties {
  return {
    textAlign: 'left',
    padding: '10px 12px',
    borderRadius: 'var(--r-3)',
    border: `1px solid ${active ? 'var(--sang)' : 'var(--card-border)'}`,
    background: active ? 'var(--sang-soft)' : 'var(--card-surface)',
    boxShadow: active ? 'none' : 'var(--card-shadow)',
    color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
    cursor: disabled ? 'not-allowed' : 'pointer',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    font: 'inherit',
    minWidth: 0
  }
}

function postureToneColors(tone: BotTone): { border: string; bg: string; fg: string } {
  if (tone === 'err') return { border: 'var(--c-err)', bg: 'var(--c-err-soft)', fg: 'var(--c-err-text)' }
  if (tone === 'warn') return { border: 'var(--c-amber)', bg: 'var(--c-amber-soft)', fg: 'var(--c-amber-text)' }
  if (tone === 'ok') return { border: 'var(--c-ok)', bg: 'var(--c-ok-soft)', fg: 'var(--c-ok-text)' }
  return { border: 'var(--line)', bg: 'var(--chip-bg)', fg: 'var(--c-text-dim)' }
}

function PostureBadge({ label, tone }: { label: string; tone: BotTone }) {
  const c = postureToneColors(tone)
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        fontSize: 11,
        fontWeight: 500,
        padding: '2px 8px',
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

function buildBackendChoicesFromCatalog(raw: unknown): BackendChoice[] {
  const choices: BackendChoice[] = [
    {
      key: 'local',
      label: 'Local',
      backend: 'local',
      plan: 'local',
      model: '',
      isLocal: true,
      hint: 'Free'
    }
  ]
  const seen = new Set<string>(['local'])
  const models: ModelOption[] =
    raw && typeof raw === 'object' && Array.isArray((raw as { models?: unknown }).models)
      ? ((raw as { models: ModelOption[] }).models)
      : []

  let hasCloud = false
  for (const m of models) {
    if (!m || typeof m !== 'object') continue
    if (typeof m.backend === 'string' && m.backend.trim()) {
      const bk = m.backend.trim()
      const lower = bk.toLowerCase()
      if (!seen.has(lower)) {
        seen.add(lower)
        choices.push({
          key: `local:${lower}`,
          label: m.label || bk,
          backend: bk,
          plan: 'local',
          model: '',
          isLocal: true,
          hint: 'Free'
        })
      }
      continue
    }
    const prov = typeof m.provider === 'string' ? m.provider.trim().toLowerCase() : ''
    if (!prov || prov === 'local' || seen.has(prov)) continue
    // Interactive subscription plans are refused by Prometheus for unattended bots;
    // offer metered API backends for available providers.
    if (m.available === false) continue
    if (m.auth === 'subscription') continue
    seen.add(prov)
    hasCloud = true
    const cleanLabel = (m.label || prov).split(/[·(]/)[0].trim() || prov
    choices.push({
      key: `api:${prov}`,
      label: cleanLabel,
      backend: prov,
      plan: 'api',
      model: typeof m.model === 'string' ? m.model.trim() : '',
      isLocal: false,
      hint: 'API'
    })
  }

  if (!hasCloud) {
    for (const fb of FALLBACK_API_CHOICES) {
      if (!seen.has(fb.backend)) {
        seen.add(fb.backend)
        choices.push(fb)
      }
    }
  }
  return choices
}

interface PendingWideningConfirm {
  botId: string
  payload: Record<string, unknown>
  challenge: BotConfirmChallengeDTO
}

export function BotEditorForm({
  mode,
  initialDraft,
  initialArchetypeKey,
  availablePeerBots,
  botCapabilities = BOT_CAPABILITIES_NONE,
  onSaved,
  onCancel,
  onAuthError
}: {
  mode: 'create' | 'edit'
  initialDraft: BotFormDraft
  initialArchetypeKey?: string | null
  availablePeerBots?: readonly { id: string; name: string }[]
  botCapabilities?: BotCapabilities
  onSaved: (bot: BotSummaryDTO, notice: string) => void
  onCancel: () => void
  onAuthError: () => void
}) {
  const [draft, setDraft] = useState<BotFormDraft>(initialDraft)
  const [selectedArchetype, setSelectedArchetype] = useState<string | null>(initialArchetypeKey ?? null)
  const [slugTouched, setSlugTouched] = useState(mode === 'edit' || Boolean(initialDraft.id))
  const [editingSlug, setEditingSlug] = useState(false)
  const [pulseKey, setPulseKey] = useState(0)
  const [advancedOpen, setAdvancedOpen] = useState(
    mode === 'edit' &&
      (initialDraft.exposure === 'internet-facing' ||
        initialDraft.deployment === 'heavy' ||
        initialDraft.memory === 'read_main' ||
        initialDraft.approvalMode === 'ask' ||
        initialDraft.routines.length > 0 ||
        (botCapabilities.folderTriggers && initialDraft.watchFolders.length > 0) ||
        initialDraft.triggers.length > 0 ||
        initialDraft.delegatesTo.length > 0 ||
        Boolean(initialDraft.allowedToolsText.trim()))
  )
  const [customBackendOpen, setCustomBackendOpen] = useState(false)
  const [backendChoices, setBackendChoices] = useState<BackendChoice[]>(() => buildBackendChoicesFromCatalog(null))
  const [mcpServers, setMcpServers] = useState<McpServer[]>([])
  const [availableSkills, setAvailableSkills] = useState<SkillDTO[]>([])
  const [skillFilter, setSkillFilter] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pendingConfirm, setPendingConfirm] = useState<PendingWideningConfirm | null>(null)
  const mountedRef = useRef(true)
  const submitSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Best-effort catalog load so real local hosts and configured API backends appear as 1-click chips.
  useEffect(() => {
    let active = true
    window.beacon.daemon
      .get(MODELS_CATALOG_PATH)
      .then((raw) => {
        if (!active || !mountedRef.current) return
        setBackendChoices(buildBackendChoicesFromCatalog(raw))
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  // Best-effort MCP connectors load so bot-eligible connector tools appear as checkboxes.
  useEffect(() => {
    let active = true
    window.beacon.daemon
      .get(MCP_SERVERS_PATH)
      .then((raw) => {
        if (!active || !mountedRef.current) return
        setMcpServers(parseMcpServers(raw))
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  // Re-initialize form state ONLY when switching editor mode, target bot ID, or external starter
  // archetype — never when the parent re-renders with a freshly allocated initialDraft object.
  const initialDraftRef = useRef(initialDraft)
  initialDraftRef.current = initialDraft
  const initialIdentityKey = `${mode}:${initialDraft.id}:${initialArchetypeKey ?? ''}`
  const lastIdentityKeyRef = useRef(initialIdentityKey)

  useEffect(() => {
    if (lastIdentityKeyRef.current === initialIdentityKey) return
    lastIdentityKeyRef.current = initialIdentityKey
    const next = initialDraftRef.current
    setDraft(next)
    setSelectedArchetype(initialArchetypeKey ?? null)
    setSlugTouched(mode === 'edit' || Boolean(next.id))
    setEditingSlug(false)
    setSkillFilter('')
    setError(null)
    setPendingConfirm(null)
  }, [initialIdentityKey, initialArchetypeKey, mode])

  const patch = useCallback((delta: Partial<BotFormDraft>) => {
    setDraft((prev) => ({ ...prev, ...delta }))
    setError(null)
    setPendingConfirm(null)
  }, [])

  const onDisplayNameChange = useCallback(
    (nextName: string) => {
      setDraft((prev) => ({
        ...prev,
        name: nextName,
        ...(mode === 'create' && !slugTouched ? { id: slugifyBotId(nextName) } : {})
      }))
      setError(null)
      setPendingConfirm(null)
    },
    [mode, slugTouched]
  )

  const applyArchetype = useCallback((archetype: BotStarterArchetype) => {
    setDraft(botDraftFromArchetype(archetype))
    setSelectedArchetype(archetype.key)
    setSlugTouched(false)
    setEditingSlug(false)
    setSkillFilter('')
    setError(null)
    setPendingConfirm(null)
    setPulseKey((k) => k + 1)
  }, [])

  const startBlank = useCallback(() => {
    setDraft(emptyBotFormDraft())
    setSelectedArchetype(null)
    setSlugTouched(false)
    setEditingSlug(false)
    setSkillFilter('')
    setError(null)
    setPendingConfirm(null)
    setPulseKey((k) => k + 1)
  }, [])

  const onExposureChange = useCallback(
    (exposure: 'internal' | 'internet-facing') => {
      setDraft((prev) => {
        const next: BotFormDraft = { ...prev, exposure }
        if (exposure === 'internet-facing') {
          next.memory = 'isolated'
          next.approvalMode = 'fail'
          next.mcpTools = []
          next.browserEnabled = false
          next.browserPersistent = false
          next.watchFolders = []
          next.delegatesTo = []
          if (!(INTERNET_FACING_ALLOWED_PROFILES as readonly string[]).includes(next.profile.trim())) {
            next.profile = 'minimal'
          }
        } else if (!botCapabilities.folderTriggers && initialDraft.watchFolders.length > 0 && next.watchFolders.length === 0) {
          // Restore hidden watch_folders if the user toggled to internet-facing and back while
          // the folder-triggers editor is hidden, so existing triggers are never stripped silently.
          next.watchFolders = initialDraft.watchFolders
        }
        return next
      })
      setError(null)
      setPendingConfirm(null)
    },
    [botCapabilities.folderTriggers, initialDraft.watchFolders]
  )

  const selectBackendChoice = useCallback(
    (choice: BackendChoice) => {
      setDraft((prev) => ({
        ...prev,
        modelBackend: choice.backend,
        modelPlan: choice.plan,
        modelName: choice.model,
        // Ensure a valid positive USD budget when switching to a metered API backend;
        // local backends keep existing value (or 5.00 default) silently for manifest schema compatibility.
        spendDailyUsd: !choice.isLocal
          ? Number(prev.spendDailyUsd) > 0
            ? prev.spendDailyUsd
            : '5.00'
          : prev.spendDailyUsd.trim() || '5.00'
      }))
      setCustomBackendOpen(false)
      setError(null)
      setPendingConfirm(null)
    },
    []
  )

  const appendSoulChip = useCallback((snippet: string) => {
    setDraft((prev) => {
      const cur = prev.soulText.trim()
      if (cur.includes(snippet)) return prev
      return {
        ...prev,
        soulText: cur ? `${cur}\n${snippet}` : snippet
      }
    })
    setError(null)
    setPendingConfirm(null)
  }, [])

  const addRoutine = useCallback(() => {
    setDraft((prev) => ({
      ...prev,
      routines: [
        ...prev.routines,
        {
          id: `routine-${prev.routines.length + 1}`,
          schedule: '0 9 * * *',
          prompt: '',
          enabled: true,
          missedPolicy: botCapabilities.wakeCatchup ? 'run_once' : 'skip',
          missedWindowHours: String(DEFAULT_ROUTINE_MISSED_WINDOW_HOURS)
        }
      ]
    }))
    setError(null)
    setPendingConfirm(null)
  }, [botCapabilities.wakeCatchup])

  const updateRoutine = useCallback((index: number, delta: Partial<BotFormRoutine>) => {
    setDraft((prev) => ({
      ...prev,
      routines: prev.routines.map((r, i) => (i === index ? { ...r, ...delta } : r))
    }))
    setError(null)
    setPendingConfirm(null)
  }, [])

  const removeRoutine = useCallback((index: number) => {
    setDraft((prev) => ({
      ...prev,
      routines: prev.routines.filter((_, i) => i !== index)
    }))
    setError(null)
    setPendingConfirm(null)
  }, [])

  const addWatchFolder = useCallback(() => {
    setDraft((prev) => ({
      ...prev,
      watchFolders: [
        ...prev.watchFolders,
        {
          id: `watch-${prev.watchFolders.length + 1}`,
          path: '',
          glob: '*',
          prompt: '',
          cooldownSeconds: String(DEFAULT_WATCH_COOLDOWN_SECONDS),
          enabled: true
        }
      ]
    }))
    setError(null)
    setPendingConfirm(null)
  }, [])

  const updateWatchFolder = useCallback((index: number, delta: Partial<BotFormWatchFolder>) => {
    setDraft((prev) => ({
      ...prev,
      watchFolders: prev.watchFolders.map((w, i) => (i === index ? { ...w, ...delta } : w))
    }))
    setError(null)
    setPendingConfirm(null)
  }, [])

  const removeWatchFolder = useCallback((index: number) => {
    setDraft((prev) => ({
      ...prev,
      watchFolders: prev.watchFolders.filter((_, i) => i !== index)
    }))
    setError(null)
    setPendingConfirm(null)
  }, [])

  const addTrigger = useCallback((kind: 'webhook' | 'channel') => {
    setDraft((prev) => ({
      ...prev,
      triggers: [
        ...prev.triggers,
        {
          id: `${kind}-${prev.triggers.length + 1}`,
          kind,
          enabled: true,
          promptTemplate: '',
          rateLimitPerMinute: '10',
          secretEnv: '',
          signatureHeader: 'X-Prometheus-Signature-256',
          replayWindowSeconds: '300',
          requireTimestamp: false,
          allowedEventsText: '',
          platform: 'slack',
          channelId: '',
          senderAllowlistText: '',
          mentionOnly: true,
          prefix: ''
        }
      ]
    }))
    setError(null)
    setPendingConfirm(null)
  }, [])

  const updateTrigger = useCallback((index: number, delta: Partial<BotFormTrigger>) => {
    setDraft((prev) => ({
      ...prev,
      triggers: prev.triggers.map((t, i) => (i === index ? { ...t, ...delta } : t))
    }))
    setError(null)
    setPendingConfirm(null)
  }, [])

  const removeTrigger = useCallback((index: number) => {
    setDraft((prev) => ({
      ...prev,
      triggers: prev.triggers.filter((_, i) => i !== index)
    }))
    setError(null)
    setPendingConfirm(null)
  }, [])

  const toggleDelegateTarget = useCallback((targetBotId: string) => {
    setDraft((prev) => ({
      ...prev,
      delegatesTo: prev.delegatesTo.includes(targetBotId)
        ? prev.delegatesTo.filter((id) => id !== targetBotId)
        : [...prev.delegatesTo, targetBotId]
    }))
    setError(null)
    setPendingConfirm(null)
  }, [])

  const toggleBotMcpTool = useCallback((regName: string) => {
    setDraft((prev) => ({
      ...prev,
      mcpTools: prev.mcpTools.includes(regName)
        ? prev.mcpTools.filter((t) => t !== regName)
        : [...prev.mcpTools, regName]
    }))
    setError(null)
    setPendingConfirm(null)
  }, [])

  const setServerMcpTools = useCallback((regNames: string[], enable: boolean) => {
    setDraft((prev) => {
      const set = new Set(prev.mcpTools)
      for (const n of regNames) {
        if (enable) set.add(n)
        else set.delete(n)
      }
      return { ...prev, mcpTools: Array.from(set) }
    })
    setError(null)
    setPendingConfirm(null)
  }, [])

  useEffect(() => {
    let active = true
    void window.beacon.daemon
      .get('/api/skills')
      .then((raw) => {
        if (!active || !mountedRef.current) return
        setAvailableSkills(asList<SkillDTO>(raw))
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  const toggleSkill = useCallback((skillName: string) => {
    const targetLower = skillName.trim().toLowerCase()
    setDraft((prev) => {
      const exists = prev.skills.some((s) => s.trim().toLowerCase() === targetLower)
      return {
        ...prev,
        skills: exists
          ? prev.skills.filter((s) => s.trim().toLowerCase() !== targetLower)
          : [...prev.skills, skillName.trim()]
      }
    })
    setError(null)
    setPendingConfirm(null)
  }, [])

  const submit = useCallback(
    async (confirmChallenge?: PendingWideningConfirm) => {
      const targetId = mode === 'create' ? draft.id.trim().toLowerCase() : initialDraft.id
      if (confirmChallenge && confirmChallenge.botId !== targetId) {
        setPendingConfirm(null)
        return
      }

      const validationErr = validateBotFormDraft(draft, mode, {
        initialSoulText: mode === 'edit' ? initialDraft.soulText : undefined
      })
      if (validationErr) {
        setError(validationErr)
        if (
          validationErr.includes('profile') ||
          validationErr.includes('isolated') ||
          validationErr.includes('routine') ||
          validationErr.includes('Routine') ||
          validationErr.includes('folder trigger') ||
          validationErr.includes('Folder trigger') ||
          validationErr.includes('unattended approvals') ||
          validationErr.includes('Trigger') ||
          validationErr.includes('trigger') ||
          validationErr.includes('delegate') ||
          validationErr.includes('delegation')
        ) {
          setAdvancedOpen(true)
        }
        return
      }

      const payload = confirmChallenge
        ? {
            ...confirmChallenge.payload,
            confirm: true,
            ...(confirmChallenge.challenge.confirm_token
              ? { confirm_token: confirmChallenge.challenge.confirm_token }
              : {})
          }
        : buildBotPayload(draft, mode, {
            initialSoulText: mode === 'edit' ? initialDraft.soulText : undefined,
            initialApprovalMode: mode === 'edit' ? initialDraft.approvalMode : undefined,
            initialMcpTools: mode === 'edit' ? initialDraft.mcpTools : undefined,
            initialSkills: mode === 'edit' ? initialDraft.skills : undefined,
            initialBrowserEnabled: mode === 'edit' ? initialDraft.browserEnabled : undefined,
            initialWatchFoldersCount: mode === 'edit' ? initialDraft.watchFolders.length : undefined,
            initialDelegatesTo: mode === 'edit' ? initialDraft.delegatesTo : undefined,
            initialTriggersCount: mode === 'edit' ? initialDraft.triggers.length : undefined,
            wakeCatchupSupported: botCapabilities.wakeCatchup
          })

      const seq = ++submitSeqRef.current
      setSaving(true)
      setError(null)
      try {
        const path = mode === 'create' ? BOTS_LIST_PATH : botDetailPath(targetId)
        const method = mode === 'create' ? 'POST' : 'PUT'
        const raw = (await window.beacon.daemon.write(path, payload, method)) as { bot?: unknown } | null
        if (!mountedRef.current || seq !== submitSeqRef.current) return
        const saved = parseBotSummary(raw?.bot ?? raw)
        if (!saved) throw new Error('Unexpected bot save response')
        setPendingConfirm(null)
        onSaved(saved, mode === 'create' ? `Created bot ${saved.id}.` : `Saved changes to ${saved.id}.`)
      } catch (err) {
        if (!mountedRef.current || seq !== submitSeqRef.current) return
        if (isAuthError(err)) {
          onAuthError()
          return
        }
        const challenge = parseBotConfirmChallenge(err)
        if (challenge) {
          setPendingConfirm({ botId: targetId, payload, challenge })
          return
        }
        setPendingConfirm(null)
        setError(parseBotErrorMessage(err))
      } finally {
        if (mountedRef.current && seq === submitSeqRef.current) setSaving(false)
      }
    },
    [
      botCapabilities.wakeCatchup,
      draft,
      initialDraft.approvalMode,
      initialDraft.browserEnabled,
      initialDraft.delegatesTo,
      initialDraft.id,
      initialDraft.mcpTools,
      initialDraft.skills,
      initialDraft.soulText,
      initialDraft.triggers.length,
      initialDraft.watchFolders.length,
      mode,
      onAuthError,
      onSaved
    ]
  )

  const internetFacing = draft.exposure === 'internet-facing'
  const isLocal = isLocalBotBackend(draft.modelBackend, draft.modelPlan)
  const displayPigment: BotArmillaPigment = draft.armillaPigment ?? (internetFacing ? 'sanguine' : 'aureum')
  const displayGeometry: BotArmillaGeometry = draft.armillaGeometry ?? 'santucci'
  const activePigmentMeta = useMemo(
    () => BOT_ARMILLA_PIGMENTS.find((p) => p.id === displayPigment) ?? BOT_ARMILLA_PIGMENTS[0],
    [displayPigment]
  )
  const activeGeometryMeta = useMemo(
    () => BOT_ARMILLA_GEOMETRIES.find((g) => g.id === displayGeometry) ?? BOT_ARMILLA_GEOMETRIES[0],
    [displayGeometry]
  )

  const depBadge = fmtDeploymentBadge(draft.deployment)
  const expBadge = fmtExposureBadge(draft.exposure)
  const memBadge = fmtMemoryBadge(internetFacing ? 'isolated' : draft.memory, draft.memory === 'read_main', false)
  const apprBadge = fmtApprovalModeBadge(internetFacing ? 'fail' : draft.approvalMode)

  const matchesPreset = backendChoices.some(
    (c) => c.backend.toLowerCase() === draft.modelBackend.trim().toLowerCase()
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 820 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 600, color: 'var(--c-text)' }}>
            {mode === 'create' ? 'Create a bot' : `Edit ${initialDraft.name || initialDraft.id}`}
          </h3>
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)', marginTop: 2 }}>
            {mode === 'create'
              ? 'Give it an Armilla signature, a role, and a model — runs inside Prometheus with isolated memory.'
              : 'Validated by Prometheus and written atomically (0600) inside the bot folder.'}
          </div>
        </div>
        <button type="button" disabled={saving} style={btnStyle(saving)} onClick={onCancel}>
          Cancel
        </button>
      </div>

      {error && (
        <div
          role="alert"
          style={{
            padding: '10px 12px',
            borderRadius: 'var(--r-3)',
            border: '1px solid var(--c-err)',
            background: 'var(--c-err-soft)',
            color: 'var(--c-err-text)',
            fontSize: 12
          }}
        >
          {error}
        </div>
      )}

      {pendingConfirm && (
        <div
          role="alert"
          data-testid="bot-widening-confirm"
          style={{
            padding: 14,
            borderRadius: 'var(--r-3)',
            border: '1px solid var(--c-amber)',
            background: 'var(--c-amber-soft)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            fontSize: 12
          }}
        >
          <div style={{ fontWeight: 600, color: 'var(--c-amber-text)' }}>
            Confirm security-relevant changes for {pendingConfirm.botId}
          </div>
          <div style={{ color: 'var(--c-text)' }}>
            Prometheus flagged this edit as widening the bot&apos;s permissions or budget. Review each reason below before
            confirming:
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--c-text)' }}>
            {pendingConfirm.challenge.reasons.map((reason, idx) => (
              <li key={`${idx}-${reason}`}>{reason}</li>
            ))}
          </ul>
          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <button
              type="button"
              disabled={saving}
              style={btnStyle(saving, 'primary')}
              onClick={() => void submit(pendingConfirm)}
            >
              {saving ? 'Applying…' : 'Confirm & apply changes'}
            </button>
            <button
              type="button"
              disabled={saving}
              style={btnStyle(saving)}
              onClick={() => setPendingConfirm(null)}
            >
              Go back
            </button>
          </div>
        </div>
      )}

      {/* Row 1: One-click starter archetypes (create mode only) */}
      {mode === 'create' && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <h4 style={sectionTitleStyle}>Start from an archetype</h4>
            {selectedArchetype !== null && (
              <button
                type="button"
                disabled={saving}
                style={pillBtnStyle(saving, false)}
                onClick={startBlank}
              >
                + Start blank
              </button>
            )}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
            {BOT_STARTER_ARCHETYPES.map((arch) => {
              const active = selectedArchetype === arch.key
              const pig = BOT_ARMILLA_PIGMENTS.find((p) => p.id === arch.pigment)
              return (
                <button
                  key={arch.key}
                  type="button"
                  disabled={saving}
                  style={archetypeCardStyle(saving, active)}
                  onClick={() => applyArchetype(arch)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <span
                      aria-hidden="true"
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: '50%',
                        background: `var(${pig?.cssVar ?? '--armilla-pigment-aureum'})`,
                        flexShrink: 0
                      }}
                    />
                    <span style={{ fontSize: 12, fontWeight: 600 }}>{arch.title}</span>
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--c-text-dim)', lineHeight: 1.38 }}>
                    {arch.subtitle}
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {/* Row 2: Live Interactive Mini-Armilla Atelier & Identity */}
      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <h4 style={sectionTitleStyle}>Mini-Armilla &amp; identity</h4>
          <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
            {activePigmentMeta.label} · {activeGeometryMeta.label}
          </span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'center' }}>
          {/* Interactive moving 3D mini-armilla pedestal */}
          <div
            style={{
              width: 158,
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
              pigment={displayPigment}
              geometry={displayGeometry}
              size={134}
              interactive
              active={draft.enabled}
              internetFacing={internetFacing}
              pulseKey={pulseKey}
              ariaLabel={`${draft.name || 'New bot'} ${activePigmentMeta.label} ${activeGeometryMeta.label} mini-Armilla`}
            />
            <span style={{ ...monoStyle, fontSize: 10, color: 'var(--c-text-faint)', textAlign: 'center', whiteSpace: 'nowrap' }}>
              Drag · click core
            </span>
          </div>

          {/* Identity + Pigment swatches + Geometry selector */}
          <div style={{ flex: '1 1 280px', display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={labelStyle}>
                <span>Display name</span>
                <input
                  type="text"
                  value={draft.name}
                  disabled={saving}
                  placeholder="e.g. Inbox Triage"
                  style={fieldStyle(saving)}
                  onChange={(e) => onDisplayNameChange(e.target.value)}
                />
              </label>

              {/* Auto-generated / editable slug row */}
              {mode === 'create' && !editingSlug ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
                    id: {draft.id || 'auto-generated-slug'}
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      padding: 0,
                      font: 'inherit',
                      fontSize: 11,
                      color: saving ? 'var(--c-text-faint)' : 'var(--c-arc-text)',
                      cursor: saving ? 'not-allowed' : 'pointer'
                    }}
                    onClick={() => setEditingSlug(true)}
                  >
                    Edit slug
                  </button>
                </div>
              ) : (
                <label style={labelStyle}>
                  <span>Bot ID (slug{mode === 'edit' ? ' · immutable' : ''})</span>
                  <input
                    type="text"
                    value={draft.id}
                    disabled={mode === 'edit' || saving}
                    placeholder="e.g. inbox-triage"
                    style={fieldStyle(mode === 'edit' || saving, true)}
                    onChange={(e) => {
                      setSlugTouched(true)
                      patch({ id: e.target.value })
                    }}
                  />
                </label>
              )}
            </div>

            {/* 6 Codex Ring Pigments */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>Ring pigment</span>
                <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                  {activePigmentMeta.label} — {activePigmentMeta.note}
                </span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                {BOT_ARMILLA_PIGMENTS.map((p) => {
                  const selected = displayPigment === p.id
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={saving}
                      aria-label={`${p.label} pigment (${p.note})`}
                      aria-pressed={selected}
                      title={`${p.label} — ${p.note}`}
                      onClick={() => {
                        patch({ armillaPigment: p.id })
                        setPulseKey((k) => k + 1)
                      }}
                      style={{
                        width: 28,
                        height: 28,
                        padding: 3,
                        borderRadius: '50%',
                        border: selected ? '2px solid var(--c-text)' : '1px solid var(--line)',
                        background: 'var(--node)',
                        cursor: saving ? 'not-allowed' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: '100%',
                          height: '100%',
                          borderRadius: '50%',
                          background: `var(${p.cssVar})`
                        }}
                      />
                    </button>
                  )
                })}
              </div>
            </div>

            {/* 3 Ring Geometries */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>Ring geometry</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {BOT_ARMILLA_GEOMETRIES.map((g) => {
                  const selected = displayGeometry === g.id
                  return (
                    <button
                      key={g.id}
                      type="button"
                      disabled={saving}
                      aria-pressed={selected}
                      title={g.note}
                      style={pillBtnStyle(saving, selected)}
                      onClick={() => {
                        patch({ armillaGeometry: g.id })
                        setPulseKey((k) => k + 1)
                      }}
                    >
                      {g.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Row 3: Persona (SOUL.md) */}
      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <h4 style={sectionTitleStyle}>Persona (SOUL.md)</h4>
          <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>Role, tone, and boundaries</span>
        </div>
        <label style={labelStyle}>
          <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}>
            Instructions / soul text
          </span>
          <textarea
            rows={3}
            value={draft.soulText}
            disabled={saving}
            placeholder={
              mode === 'edit' && !initialDraft.soulText.trim()
                ? 'Leave blank to keep the existing SOUL.md file unchanged, or enter new persona instructions…'
                : "Describe this bot's mission, tone, and guardrails…"
            }
            style={{ ...fieldStyle(saving), resize: 'vertical', lineHeight: 1.5 }}
            onChange={(e) => patch({ soulText: e.target.value })}
          />
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 11, color: 'var(--c-text-faint)', marginRight: 2 }}>Add guardrail:</span>
          {BOT_SOUL_BOUNDARY_CHIPS.map((chip) => {
            const added = draft.soulText.includes(chip.snippet)
            return (
              <button
                key={chip.label}
                type="button"
                disabled={saving || added}
                style={pillBtnStyle(saving || added, added, 'ok')}
                onClick={() => appendSoulChip(chip.snippet)}
              >
                {added ? `✓ ${chip.label}` : `+ ${chip.label}`}
              </button>
            )
          })}
        </div>
      </section>

      {/* Row 4: Model & Budget (Local = Free; API backend = Daily USD Spend Cap) */}
      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h4 style={sectionTitleStyle}>Model &amp; budget</h4>
          <span
            style={{
              ...monoStyle,
              fontSize: 11,
              fontWeight: 600,
              padding: '2px 9px',
              borderRadius: 'var(--r-round)',
              border: `1px solid ${isLocal ? 'var(--c-ok)' : 'var(--c-amber)'}`,
              background: isLocal ? 'var(--c-ok-soft)' : 'var(--c-amber-soft)',
              color: isLocal ? 'var(--c-ok-text)' : 'var(--c-amber-text)'
            }}
          >
            {isLocal ? 'Local · Free' : `API · $${Number(draft.spendDailyUsd) > 0 ? Number(draft.spendDailyUsd).toFixed(2) : '0.00'} / day`}
          </span>
        </div>

        {/* 1-click Local & API backend chips */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {backendChoices.map((choice) => {
            const active =
              !customBackendOpen &&
              draft.modelBackend.trim().toLowerCase() === choice.backend.toLowerCase()
            return (
              <button
                key={choice.key}
                type="button"
                disabled={saving}
                aria-pressed={active}
                style={pillBtnStyle(saving, active, choice.isLocal ? 'ok' : 'accent')}
                onClick={() => selectBackendChoice(choice)}
              >
                {choice.label} · {choice.hint}
              </button>
            )
          })}
          <button
            type="button"
            disabled={saving}
            aria-pressed={customBackendOpen || !matchesPreset}
            style={pillBtnStyle(saving, customBackendOpen || !matchesPreset)}
            onClick={() => setCustomBackendOpen((v) => !v)}
          >
            Custom…
          </button>
        </div>

        {/* Honest cost panel: Free for local hardware; explicit USD daily budget for API backends */}
        {isLocal ? (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 'var(--r-2)',
              border: '1px solid var(--c-ok)',
              background: 'var(--c-ok-soft)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
              flexWrap: 'wrap'
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-ok-text)' }}>
                Free · runs on your hardware
              </span>
              <span style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>
                No API key or daily spend cap needed for local models. Switch to an API backend above to set a USD
                budget.
              </span>
            </div>
            <label style={{ ...labelStyle, width: 132, flexShrink: 0 }}>
              <span>Max turns / run</span>
              <input
                type="number"
                min="1"
                step="1"
                value={draft.maxTurnsPerRun}
                disabled={saving}
                style={fieldStyle(saving, true)}
                onChange={(e) => patch({ maxTurnsPerRun: e.target.value })}
              />
            </label>
          </div>
        ) : (
          <div
            style={{
              padding: '12px 12px',
              borderRadius: 'var(--r-2)',
              border: '1px solid var(--line)',
              background: 'var(--paper)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>
                Daily API spend cap (USD)
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {SPEND_PRESETS.map((preset) => {
                  const active = Number(draft.spendDailyUsd) === Number(preset)
                  return (
                    <button
                      key={preset}
                      type="button"
                      disabled={saving}
                      aria-pressed={active}
                      style={pillBtnStyle(saving, active)}
                      onClick={() => patch({ spendDailyUsd: preset })}
                    >
                      ${Number(preset)} / day
                    </button>
                  )
                })}
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 10 }}>
              <label style={labelStyle}>
                <span>Custom cap (USD / day)</span>
                <input
                  type="number"
                  min="0.25"
                  step="0.25"
                  value={draft.spendDailyUsd}
                  disabled={saving}
                  style={fieldStyle(saving, true)}
                  onChange={(e) => patch({ spendDailyUsd: e.target.value })}
                />
              </label>
              <label style={labelStyle}>
                <span>Model (optional)</span>
                <input
                  type="text"
                  value={draft.modelName}
                  disabled={saving}
                  placeholder="default for backend"
                  style={fieldStyle(saving, true)}
                  onChange={(e) => patch({ modelName: e.target.value })}
                />
              </label>
              <label style={labelStyle}>
                <span>Max turns / run</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={draft.maxTurnsPerRun}
                  disabled={saving}
                  style={fieldStyle(saving, true)}
                  onChange={(e) => patch({ maxTurnsPerRun: e.target.value })}
                />
              </label>
            </div>
          </div>
        )}

        {/* Custom / explicit backend + plan inputs when Custom is toggled or unrecognized backend */}
        {(customBackendOpen || !matchesPreset) && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            <label style={labelStyle}>
              <span>Backend</span>
              <input
                type="text"
                value={draft.modelBackend}
                disabled={saving}
                placeholder="local / anthropic / openai"
                style={fieldStyle(saving, true)}
                onChange={(e) => {
                  const nextBackend = e.target.value
                  const nextLocal = isLocalBotBackend(nextBackend, draft.modelPlan)
                  patch({
                    modelBackend: nextBackend,
                    modelPlan: nextLocal ? 'local' : draft.modelPlan === 'local' ? 'api' : draft.modelPlan
                  })
                }}
              />
            </label>
            <label style={labelStyle}>
              <span>Plan</span>
              <input
                type="text"
                value={draft.modelPlan}
                disabled={saving}
                placeholder="local / api"
                style={fieldStyle(saving, true)}
                onChange={(e) => patch({ modelPlan: e.target.value })}
              />
            </label>
            {isLocal && (
              <label style={labelStyle}>
                <span>Model (optional)</span>
                <input
                  type="text"
                  value={draft.modelName}
                  disabled={saving}
                  placeholder="default for backend"
                  style={fieldStyle(saving, true)}
                  onChange={(e) => patch({ modelName: e.target.value })}
                />
              </label>
            )}
          </div>
        )}

        <div style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
          Interactive-only plans are refused by Prometheus for bot manifests and scheduled routines.
        </div>
      </section>

      {/* Row 4.5: Connector tools (per-bot MCP scoping; internal bots only) */}
      {(mcpServers.length > 0 || draft.mcpTools.length > 0) && (
        <section style={cardStyle} data-testid="bot-connector-tools-section">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h4 style={sectionTitleStyle}>
              Connector tools {draft.mcpTools.length > 0 ? `(${draft.mcpTools.length} selected)` : ''}
            </h4>
            {draft.mcpTools.length > 0 && !internetFacing && (
              <button
                type="button"
                disabled={saving}
                style={btnStyle(saving)}
                onClick={() => patch({ mcpTools: [] })}
              >
                Clear selected
              </button>
            )}
          </div>
          {internetFacing ? (
            <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
              MCP connector tools are available to internal bots only. Internet-facing bots stay locked to the safe built-in allowlist.
            </div>
          ) : (() => {
            const liveKnown = new Set<string>()
            const activeServers = mcpServers.filter((s) => s.enabled)
            for (const s of activeServers) {
              for (const t of s.tools) {
                if (toolAllowed(s.allowedTools, t.name) && toolUnattendedSafe(s.unattendedSafeTools, t.name)) {
                  liveKnown.add(mcpToolRegistryName(s.name, t))
                }
              }
            }
            const orphanTools = draft.mcpTools.filter((t) => !liveKnown.has(t))
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: 11.5, color: 'var(--c-text-dim)', lineHeight: 1.45 }}>
                  Assign specific connector tools to this bot without widening its profile. Only tools marked for <strong>Bots</strong> in Config → Connectors can run here.
                </div>
                {activeServers.map((s) => {
                  const botSafeTools = s.tools.filter(
                    (t) => toolAllowed(s.allowedTools, t.name) && toolUnattendedSafe(s.unattendedSafeTools, t.name)
                  )
                  const serverRegNames = botSafeTools.map((t) => mcpToolRegistryName(s.name, t))
                  const allSelected =
                    serverRegNames.length > 0 && serverRegNames.every((n) => draft.mcpTools.includes(n))
                  return (
                    <div
                      key={s.id}
                      style={{
                        border: '1px solid var(--line2)',
                        borderRadius: 'var(--r-3)',
                        background: 'var(--paper)',
                        padding: '8px 10px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>{s.name}</span>
                        <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                          {botSafeTools.length} bot-ready tool{botSafeTools.length === 1 ? '' : 's'}
                        </span>
                        <span style={{ flex: 1 }} />
                        {serverRegNames.length > 1 && (
                          <button
                            type="button"
                            disabled={saving}
                            style={btnStyle(saving)}
                            onClick={() => setServerMcpTools(serverRegNames, !allSelected)}
                          >
                            {allSelected ? 'None' : 'Select all'}
                          </button>
                        )}
                      </div>
                      {botSafeTools.length === 0 ? (
                        <div style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                          {s.tools.length === 0
                            ? 'Connector has no tools loaded right now.'
                            : 'No tools enabled for bots yet — check "Bots" on this connector in Config → Connectors.'}
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {botSafeTools.map((t) => {
                            const reg = mcpToolRegistryName(s.name, t)
                            const checked = draft.mcpTools.includes(reg)
                            return (
                              <label
                                key={reg}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 5,
                                  fontSize: 11.5,
                                  padding: '3px 8px',
                                  borderRadius: 'var(--r-round)',
                                  border: `1px solid ${checked ? 'var(--sang)' : 'var(--line)'}`,
                                  background: checked ? 'var(--sang-soft)' : 'var(--node)',
                                  color: saving ? 'var(--c-text-faint)' : checked ? 'var(--c-arc-text)' : 'var(--c-text)',
                                  cursor: saving ? 'not-allowed' : 'pointer'
                                }}
                                title={t.description || reg}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={saving}
                                  onChange={() => toggleBotMcpTool(reg)}
                                  aria-label={`Assign ${s.name} tool ${t.name}`}
                                />
                                <span style={monoStyle}>{t.name}</span>
                                {t.readOnlyHint === true ? (
                                  <span style={{ fontSize: 9.5, color: 'var(--c-ok-text)', textTransform: 'uppercase' }}>read</span>
                                ) : t.readOnlyHint === false ? (
                                  <span style={{ fontSize: 9.5, color: 'var(--c-amber-text)', textTransform: 'uppercase' }}>write</span>
                                ) : null}
                              </label>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
                {orphanTools.length > 0 && (
                  <div
                    style={{
                      border: '1px solid var(--line2)',
                      borderRadius: 'var(--r-3)',
                      background: 'var(--paper)',
                      padding: '8px 10px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6
                    }}
                  >
                    <span style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>
                      Assigned tools from offline or un-flagged connectors (uncheck to remove):
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {orphanTools.map((reg) => {
                        const parts = splitMcpRegistryName(reg)
                        return (
                          <label
                            key={reg}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              fontSize: 11.5,
                              padding: '3px 8px',
                              borderRadius: 'var(--r-round)',
                              border: '1px solid var(--line)',
                              background: 'var(--node)',
                              color: saving ? 'var(--c-text-faint)' : 'var(--c-text-dim)',
                              cursor: saving ? 'not-allowed' : 'pointer'
                            }}
                          >
                            <input
                              type="checkbox"
                              checked
                              disabled={saving}
                              onChange={() => toggleBotMcpTool(reg)}
                            />
                            <span style={monoStyle}>{parts ? `${parts.server}/${parts.tool}` : reg}</span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )
          })()}
        </section>
      )}

      {/* Row 4.5: Assigned Skills (SkillForge -> Bots) */}
      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <h4 style={sectionTitleStyle}>Assigned skills</h4>
            <div style={{ fontSize: 11, color: 'var(--c-text-faint)', marginTop: 2 }}>
              Choose saved or recorded skills this bot can load. Bots can only see skills explicitly assigned here.
            </div>
          </div>
          {draft.skills.length > 0 && (
            <PostureBadge
              label={`${draft.skills.length} skill${draft.skills.length === 1 ? '' : 's'}`}
              tone="ok"
            />
          )}
        </div>

        {availableSkills.length > 6 && (
          <input
            type="text"
            value={skillFilter}
            disabled={saving}
            placeholder="Filter skills…"
            aria-label="Filter assignable skills"
            style={fieldStyle(saving)}
            onChange={(e) => setSkillFilter(e.target.value)}
          />
        )}

        {(() => {
          const installedLower = new Set(availableSkills.map((s) => s.name.trim().toLowerCase()))
          const missingAssigned = draft.skills.filter((s) => !installedLower.has(s.trim().toLowerCase()))
          const q = skillFilter.trim().toLowerCase()
          const filteredInstalled = availableSkills.filter((s) => {
            if (!q) return true
            return `${s.name} ${s.description ?? ''} ${s.source ?? ''}`.toLowerCase().includes(q)
          })
          if (filteredInstalled.length === 0 && missingAssigned.length === 0) {
            return (
              <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                {availableSkills.length === 0
                  ? 'No installed skills found yet. After saving, click "Teach this bot" to record a task or import a walkthrough video.'
                  : 'No skills match your filter.'}
              </div>
            )
          }
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
              {missingAssigned.map((sk) => (
                <label
                  key={`missing:${sk}`}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    padding: '6px 8px',
                    borderRadius: 'var(--r-2)',
                    border: '1px solid var(--line)',
                    background: 'var(--paper)',
                    cursor: saving ? 'not-allowed' : 'pointer',
                    fontSize: 12
                  }}
                >
                  <input
                    type="checkbox"
                    checked
                    disabled={saving}
                    onChange={() => toggleSkill(sk)}
                    style={{ marginTop: 2 }}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--c-text)' }}>
                      {sk} <span style={{ color: 'var(--c-warn-text)', fontSize: 11 }}>(not installed on disk)</span>
                    </div>
                  </div>
                </label>
              ))}
              {filteredInstalled.map((sk) => {
                const checked = draft.skills.some((s) => s.trim().toLowerCase() === sk.name.trim().toLowerCase())
                return (
                  <label
                    key={sk.name}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 8,
                      padding: '6px 8px',
                      borderRadius: 'var(--r-2)',
                      border: `1px solid ${checked ? 'var(--sang)' : 'var(--line)'}`,
                      background: 'var(--paper)',
                      cursor: saving ? 'not-allowed' : 'pointer',
                      fontSize: 12
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={saving}
                      onChange={() => toggleSkill(sk.name)}
                      style={{ marginTop: 2 }}
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>
                          {sk.name}
                        </span>
                        {sk.source && (
                          <span style={{ fontSize: 10, color: 'var(--c-text-faint)' }}>{sk.source}</span>
                        )}
                      </div>
                      {sk.description && (
                        <div style={{ fontSize: 11, color: 'var(--c-text-dim)', marginTop: 2 }}>{sk.description}</div>
                      )}
                    </div>
                  </label>
                )
              })}
            </div>
          )
        })()}
      </section>

      {/* Row 4.8: Persistent Browser Profile & Domain Fence (Phase 4) */}
      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <h4 style={sectionTitleStyle}>Browser automation &amp; persistent login</h4>
            <div style={{ fontSize: 11, color: 'var(--c-text-faint)', marginTop: 2 }}>
              Give this bot a domain-fenced Chromium browser with an isolated OS-floored login profile (internal bots only).
            </div>
          </div>
          {!internetFacing && draft.browserEnabled && (
            <PostureBadge
              label={draft.browserPersistent ? 'Persistent profile' : 'Ephemeral browser'}
              tone="ok"
            />
          )}
        </div>

        {internetFacing ? (
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
            Disabled for internet-facing bots. Switch exposure to Internal to enable domain-fenced browser profiles.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--c-text)', cursor: saving ? 'not-allowed' : 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.browserEnabled}
                disabled={saving}
                onChange={(e) => {
                  const enabled = e.target.checked
                  patch({
                    browserEnabled: enabled,
                    ...(enabled ? {} : { browserPersistent: false })
                  })
                }}
              />
              <span>Enable headless browser automation for this bot</span>
            </label>

            {draft.browserEnabled && (
              <>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--c-text)', cursor: saving ? 'not-allowed' : 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={draft.browserPersistent}
                    disabled={saving}
                    onChange={(e) => patch({ browserPersistent: e.target.checked })}
                  />
                  <span>Keep login cookies across runs (isolated OS-floored profile; sign in once as owner)</span>
                </label>

                <label style={labelStyle}>
                  <span>Allowed HTTPS domains (required, comma-separated)</span>
                  <input
                    type="text"
                    value={draft.browserDomainsText}
                    disabled={saving}
                    placeholder="github.com, *.linear.app, x.com"
                    style={fieldStyle(saving, true)}
                    onChange={(e) => patch({ browserDomainsText: e.target.value })}
                  />
                  <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                    Strict HTTPS-only fence — redirects outside these domains, plaintext HTTP, localhost, and private/LAN IPs are blocked.
                  </span>
                </label>
              </>
            )}
          </div>
        )}
      </section>

      {/* Row 5: Safety, Isolation & Advanced (always-visible plain-English summary + collapsible controls) */}
      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <h4 style={sectionTitleStyle}>Safety, isolation &amp; advanced</h4>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <PostureBadge label={depBadge.label} tone={depBadge.tone} />
              <PostureBadge label={expBadge.label} tone={expBadge.tone} />
              <PostureBadge label={memBadge.label} tone={memBadge.tone} />
              <PostureBadge label={apprBadge.label} tone={apprBadge.tone} />
              <PostureBadge label="Write main: Never" tone="ok" />
              {draft.routines.length > 0 && (
                <PostureBadge
                  label={`${draft.routines.length} routine${draft.routines.length === 1 ? '' : 's'}`}
                  tone="muted"
                />
              )}
              {botCapabilities.folderTriggers && draft.watchFolders.length > 0 && (
                <PostureBadge
                  label={`${draft.watchFolders.length} folder trigger${draft.watchFolders.length === 1 ? '' : 's'}`}
                  tone="muted"
                />
              )}
              {draft.triggers.length > 0 && (
                <PostureBadge
                  label={`${draft.triggers.length} trigger${draft.triggers.length === 1 ? '' : 's'}`}
                  tone="muted"
                />
              )}
              {draft.delegatesTo.length > 0 && (
                <PostureBadge
                  label={`Handoff → ${draft.delegatesTo.length}`}
                  tone="muted"
                />
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            style={btnStyle(saving)}
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            {advancedOpen ? 'Hide advanced ▴' : 'Customize ▾'}
          </button>
        </div>

        {advancedOpen && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 6, borderTop: '1px solid var(--line2)' }}>
            {/* Isolation & security posture */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
                <label style={labelStyle}>
                  <span>Deployment</span>
                  <select
                    value={draft.deployment}
                    disabled={saving}
                    style={selectStyle(saving)}
                    onChange={(e) =>
                      patch({ deployment: (e.target.value === 'heavy' ? 'heavy' : 'light') as BotDeployment })
                    }
                  >
                    <option value="light">Light · shared daemon</option>
                    <option value="heavy">Heavy · dedicated</option>
                  </select>
                </label>

                <label style={labelStyle}>
                  <span>Exposure</span>
                  <select
                    value={draft.exposure}
                    disabled={saving}
                    style={selectStyle(saving)}
                    onChange={(e) =>
                      onExposureChange(e.target.value === 'internet-facing' ? 'internet-facing' : 'internal')
                    }
                  >
                    <option value="internal">Internal</option>
                    <option value="internet-facing">Internet-facing</option>
                  </select>
                </label>

                <label style={labelStyle}>
                  <span>Memory access</span>
                  <select
                    value={internetFacing ? 'isolated' : draft.memory}
                    disabled={saving || internetFacing}
                    style={selectStyle(saving || internetFacing)}
                    onChange={(e) =>
                      patch({ memory: (e.target.value === 'read_main' ? 'read_main' : 'isolated') as BotMemoryMode })
                    }
                  >
                    <option value="isolated">Isolated (bot workspace only)</option>
                    <option value="read_main">Read main memory (read-only)</option>
                  </select>
                </label>

                <label style={labelStyle}>
                  <span>Unattended approvals</span>
                  <select
                    value={internetFacing ? 'fail' : draft.approvalMode}
                    disabled={saving || internetFacing}
                    style={selectStyle(saving || internetFacing)}
                    onChange={(e) =>
                      patch({ approvalMode: (e.target.value === 'ask' ? 'ask' : 'fail') as BotApprovalMode })
                    }
                  >
                    <option value="fail">Fail closed (deny ungranted actions)</option>
                    <option value="ask">Pause &amp; ask me (push approval card)</option>
                  </select>
                </label>

                <label style={labelStyle}>
                  <span>Profile</span>
                  <input
                    type="text"
                    list="bot-profile-options"
                    value={draft.profile}
                    disabled={saving}
                    style={fieldStyle(saving, true)}
                    onChange={(e) => patch({ profile: e.target.value })}
                  />
                  <datalist id="bot-profile-options">
                    {(internetFacing ? INTERNET_FACING_ALLOWED_PROFILES : BOT_PROFILE_SUGGESTIONS).map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                </label>
              </div>
              {internetFacing && (
                <div style={{ fontSize: 11, color: 'var(--c-amber-text)' }}>
                  Internet-facing bots always use isolated memory and a restricted profile (
                  {INTERNET_FACING_ALLOWED_PROFILES.join(', ')}).
                </div>
              )}
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--c-text)' }}>
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  disabled={saving}
                  onChange={(e) => patch({ enabled: e.target.checked })}
                />
                <span>Enabled (allows manual runs and scheduled routines)</span>
              </label>
            </div>

            {/* Roster Organization */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h5 style={sectionTitleStyle}>Roster organization</h5>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
                <label style={labelStyle}>
                  <span>Group (optional, display only)</span>
                  <input
                    type="text"
                    value={draft.group}
                    disabled={saving}
                    placeholder="e.g. Research"
                    style={fieldStyle(saving)}
                    onChange={(e) => patch({ group: e.target.value })}
                  />
                </label>
                <label style={labelStyle}>
                  <span>Tags (comma-separated, display only)</span>
                  <input
                    type="text"
                    value={draft.tagsText}
                    disabled={saving}
                    placeholder="e.g. digest, daily"
                    style={fieldStyle(saving)}
                    onChange={(e) => patch({ tagsText: e.target.value })}
                  />
                </label>
              </div>
              <div style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                Group and tags organize your roster visually only and have no security or permission effect.
              </div>
            </div>

            {/* Tools & Additive Extra-Critical Rules */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h5 style={sectionTitleStyle}>Tools &amp; additive extra-critical rules</h5>
              <label style={labelStyle}>
                <span>Allowed tools (comma-separated; leave blank for profile default)</span>
                <input
                  type="text"
                  value={draft.allowedToolsText}
                  disabled={saving}
                  placeholder="e.g. read_file, web_fetch"
                  style={fieldStyle(saving, true)}
                  onChange={(e) => patch({ allowedToolsText: e.target.value })}
                />
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                <label style={labelStyle}>
                  <span>Extra-critical tools</span>
                  <input
                    type="text"
                    value={draft.extraCriticalToolsText}
                    disabled={saving}
                    placeholder="e.g. web_post"
                    style={fieldStyle(saving, true)}
                    onChange={(e) => patch({ extraCriticalToolsText: e.target.value })}
                  />
                </label>
                <label style={labelStyle}>
                  <span>Extra-critical commands</span>
                  <input
                    type="text"
                    value={draft.extraCriticalCommandsText}
                    disabled={saving}
                    placeholder="e.g. curl, rm"
                    style={fieldStyle(saving, true)}
                    onChange={(e) => patch({ extraCriticalCommandsText: e.target.value })}
                  />
                </label>
                <label style={labelStyle}>
                  <span>Extra-critical paths</span>
                  <input
                    type="text"
                    value={draft.extraCriticalPathsText}
                    disabled={saving}
                    placeholder="e.g. /etc"
                    style={fieldStyle(saving, true)}
                    onChange={(e) => patch({ extraCriticalPathsText: e.target.value })}
                  />
                </label>
              </div>
            </div>

            {/* Scheduled Routines */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <h5 style={sectionTitleStyle}>Scheduled routines ({draft.routines.length})</h5>
                <button type="button" disabled={saving} style={btnStyle(saving)} onClick={addRoutine}>
                  + Add routine
                </button>
              </div>
              {draft.routines.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                  No routines configured. Routines are scheduled by Prometheus under this bot&apos;s guard and caps.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {draft.routines.map((r, idx) => (
                    <div
                      key={idx}
                      style={{
                        padding: 10,
                        borderRadius: 'var(--r-2)',
                        background: 'var(--paper)',
                        border: '1px solid var(--line)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8
                      }}
                    >
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto auto', gap: 8, alignItems: 'end' }}>
                        <label style={labelStyle}>
                          <span>Routine ID</span>
                          <input
                            type="text"
                            value={r.id}
                            disabled={saving}
                            style={fieldStyle(saving, true)}
                            onChange={(e) => updateRoutine(idx, { id: e.target.value })}
                          />
                        </label>
                        <label style={labelStyle}>
                          <span>Cron schedule</span>
                          <input
                            type="text"
                            value={r.schedule}
                            disabled={saving}
                            placeholder="0 9 * * *"
                            style={fieldStyle(saving, true)}
                            onChange={(e) => updateRoutine(idx, { schedule: e.target.value })}
                          />
                        </label>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, paddingBottom: 6 }}>
                          <input
                            type="checkbox"
                            checked={r.enabled}
                            disabled={saving}
                            onChange={(e) => updateRoutine(idx, { enabled: e.target.checked })}
                          />
                          <span>Enabled</span>
                        </label>
                        <button
                          type="button"
                          disabled={saving}
                          style={btnStyle(saving, 'danger')}
                          onClick={() => removeRoutine(idx)}
                        >
                          Remove
                        </button>
                      </div>
                      {botCapabilities.wakeCatchup && (
                        <div
                          data-testid="bot-routine-wake-catchup-controls"
                          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8, alignItems: 'end' }}
                        >
                          <label style={labelStyle}>
                            <span>If computer was asleep</span>
                            <select
                              value={r.missedPolicy ?? 'run_once'}
                              disabled={saving}
                              style={selectStyle(saving)}
                              onChange={(e) =>
                                updateRoutine(idx, {
                                  missedPolicy: (e.target.value === 'run_once' ? 'run_once' : 'skip') as BotRoutineMissedPolicy,
                                  missedWindowHours:
                                    r.missedWindowHours?.trim() || String(DEFAULT_ROUTINE_MISSED_WINDOW_HOURS)
                                })
                              }
                            >
                              <option value="run_once">Run once on wake (default)</option>
                              <option value="skip">Skip missed runs</option>
                            </select>
                          </label>
                          {(r.missedPolicy ?? 'run_once') === 'run_once' && (
                            <label style={labelStyle}>
                              <span>Catch-up window (1–72 hrs)</span>
                              <input
                                type="number"
                                min="1"
                                max="72"
                                step="1"
                                value={r.missedWindowHours ?? String(DEFAULT_ROUTINE_MISSED_WINDOW_HOURS)}
                                disabled={saving}
                                style={fieldStyle(saving, true)}
                                onChange={(e) => updateRoutine(idx, { missedWindowHours: e.target.value })}
                              />
                            </label>
                          )}
                        </div>
                      )}
                      <label style={labelStyle}>
                        <span>Prompt</span>
                        <textarea
                          rows={2}
                          value={r.prompt}
                          disabled={saving}
                          placeholder="What should this routine do when triggered?"
                          style={{ ...fieldStyle(saving), resize: 'vertical' }}
                          onChange={(e) => updateRoutine(idx, { prompt: e.target.value })}
                        />
                      </label>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Local Folder / File-Drop Triggers */}
            {botCapabilities.folderTriggers && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="bot-watch-folders-editor">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <h5 style={sectionTitleStyle}>Local folder triggers ({draft.watchFolders.length})</h5>
                  {!internetFacing && (
                    <button
                      type="button"
                      disabled={saving || draft.watchFolders.length >= MAX_BOT_WATCH_FOLDERS}
                      style={btnStyle(saving || draft.watchFolders.length >= MAX_BOT_WATCH_FOLDERS)}
                      onClick={addWatchFolder}
                    >
                      + Add folder trigger
                    </button>
                  )}
                </div>
                {internetFacing ? (
                  <div style={{ fontSize: 12, color: 'var(--c-amber-text)' }}>
                    Local folder triggers are disabled for internet-facing bots (internal bots only).
                  </div>
                ) : draft.watchFolders.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                    No local folder triggers configured. Watch a local drop folder (e.g. <span style={monoStyle}>~/Downloads/receipts</span>) to wake this bot automatically when new files land.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ fontSize: 11, color: 'var(--c-amber-text)' }}>
                      Dropped filenames and contents are untrusted input — Prometheus isolates metadata in a nonce-tagged block and refuses symlinks, system paths, and shared data folders.
                    </div>
                    {draft.watchFolders.map((w, idx) => (
                      <div
                        key={idx}
                        style={{
                          padding: 10,
                          borderRadius: 'var(--r-2)',
                          background: 'var(--paper)',
                          border: '1px solid var(--line)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8
                        }}
                      >
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto auto', gap: 8, alignItems: 'end' }}>
                          <label style={labelStyle}>
                            <span>Trigger ID</span>
                            <input
                              type="text"
                              value={w.id}
                              disabled={saving}
                              style={fieldStyle(saving, true)}
                              onChange={(e) => updateWatchFolder(idx, { id: e.target.value })}
                            />
                          </label>
                          <label style={labelStyle}>
                            <span>Filename glob</span>
                            <input
                              type="text"
                              value={w.glob}
                              disabled={saving}
                              placeholder="*.pdf"
                              style={fieldStyle(saving, true)}
                              onChange={(e) => updateWatchFolder(idx, { glob: e.target.value })}
                            />
                          </label>
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, paddingBottom: 6 }}>
                            <input
                              type="checkbox"
                              checked={w.enabled}
                              disabled={saving}
                              onChange={(e) => updateWatchFolder(idx, { enabled: e.target.checked })}
                            />
                            <span>Enabled</span>
                          </label>
                          <button
                            type="button"
                            disabled={saving}
                            style={btnStyle(saving, 'danger')}
                            onClick={() => removeWatchFolder(idx)}
                          >
                            Remove
                          </button>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, alignItems: 'end' }}>
                          <label style={labelStyle}>
                            <span>Folder path (absolute or ~/...)</span>
                            <input
                              type="text"
                              value={w.path}
                              disabled={saving}
                              placeholder="~/Downloads/invoices"
                              style={fieldStyle(saving, true)}
                              onChange={(e) => updateWatchFolder(idx, { path: e.target.value })}
                            />
                          </label>
                          <label style={labelStyle}>
                            <span>Cooldown ({MIN_WATCH_COOLDOWN_SECONDS}–{MAX_WATCH_COOLDOWN_SECONDS} sec)</span>
                            <input
                              type="number"
                              min={MIN_WATCH_COOLDOWN_SECONDS}
                              max={MAX_WATCH_COOLDOWN_SECONDS}
                              step="1"
                              value={w.cooldownSeconds}
                              disabled={saving}
                              style={fieldStyle(saving, true)}
                              onChange={(e) => updateWatchFolder(idx, { cooldownSeconds: e.target.value })}
                            />
                          </label>
                        </div>
                        <label style={labelStyle}>
                          <span>Prompt</span>
                          <textarea
                            rows={2}
                            value={w.prompt}
                            disabled={saving}
                            placeholder="What should this bot do when matching files appear?"
                            style={{ ...fieldStyle(saving), resize: 'vertical' }}
                            onChange={(e) => updateWatchFolder(idx, { prompt: e.target.value })}
                          />
                        </label>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Phase 5: Event Triggers (Signed Webhooks & Channel Routing) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="bot-triggers-editor">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h5 style={sectionTitleStyle}>Event triggers ({draft.triggers.length})</h5>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    disabled={saving}
                    style={btnStyle(saving)}
                    onClick={() => addTrigger('webhook')}
                  >
                    + Webhook trigger
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    style={btnStyle(saving)}
                    onClick={() => addTrigger('channel')}
                  >
                    + Channel trigger
                  </button>
                </div>
              </div>
              {draft.triggers.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
                  No event triggers configured. Wake this bot from HMAC-SHA256 signed webhooks or Slack/Telegram/Discord
                  channels — all triggered runs execute unattended under untrusted-event framing.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {draft.triggers.map((t, idx) => (
                    <div
                      key={idx}
                      style={{
                        padding: 10,
                        borderRadius: 'var(--r-2)',
                        background: 'var(--paper)',
                        border: '1px solid var(--line)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8
                      }}
                    >
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto auto', gap: 8, alignItems: 'end' }}>
                        <label style={labelStyle}>
                          <span>Trigger ID ({t.kind})</span>
                          <input
                            type="text"
                            value={t.id}
                            disabled={saving}
                            style={fieldStyle(saving, true)}
                            onChange={(e) => updateTrigger(idx, { id: e.target.value })}
                          />
                        </label>
                        <label style={labelStyle}>
                          <span>Max / min</span>
                          <input
                            type="number"
                            min={1}
                            max={60}
                            value={t.rateLimitPerMinute}
                            disabled={saving}
                            style={{ ...fieldStyle(saving, true), width: 72 }}
                            onChange={(e) => updateTrigger(idx, { rateLimitPerMinute: e.target.value })}
                          />
                        </label>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, paddingBottom: 6 }}>
                          <input
                            type="checkbox"
                            checked={t.enabled}
                            disabled={saving}
                            onChange={(e) => updateTrigger(idx, { enabled: e.target.checked })}
                          />
                          <span>Enabled</span>
                        </label>
                        <button
                          type="button"
                          disabled={saving}
                          style={btnStyle(saving, 'danger')}
                          onClick={() => removeTrigger(idx)}
                        >
                          Remove
                        </button>
                      </div>

                      {t.kind === 'webhook' ? (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
                          <label style={labelStyle}>
                            <span>Signing secret env var (never raw secret)</span>
                            <input
                              type="text"
                              value={t.secretEnv}
                              disabled={saving}
                              placeholder="GITHUB_WEBHOOK_SECRET"
                              style={fieldStyle(saving, true)}
                              onChange={(e) => updateTrigger(idx, { secretEnv: e.target.value })}
                            />
                          </label>
                          <label style={labelStyle}>
                            <span>Signature header</span>
                            <input
                              type="text"
                              value={t.signatureHeader}
                              disabled={saving}
                              placeholder="X-Prometheus-Signature-256"
                              style={fieldStyle(saving, true)}
                              onChange={(e) => updateTrigger(idx, { signatureHeader: e.target.value })}
                            />
                          </label>
                          <label style={labelStyle}>
                            <span>Allowed events (comma-separated, optional)</span>
                            <input
                              type="text"
                              value={t.allowedEventsText}
                              disabled={saving}
                              placeholder="issues.opened, pull_request.opened"
                              style={fieldStyle(saving, true)}
                              onChange={(e) => updateTrigger(idx, { allowedEventsText: e.target.value })}
                            />
                          </label>
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, alignSelf: 'end', paddingBottom: 6 }}>
                            <input
                              type="checkbox"
                              checked={t.requireTimestamp}
                              disabled={saving}
                              onChange={(e) => updateTrigger(idx, { requireTimestamp: e.target.checked })}
                            />
                            <span>Require timestamp header</span>
                          </label>
                        </div>
                      ) : (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
                          <label style={labelStyle}>
                            <span>Platform</span>
                            <select
                              value={t.platform}
                              disabled={saving}
                              style={selectStyle(saving)}
                              onChange={(e) => updateTrigger(idx, { platform: e.target.value as BotTriggerPlatform })}
                            >
                              {BOT_TRIGGER_PLATFORMS.map((p) => (
                                <option key={p} value={p}>
                                  {p}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label style={labelStyle}>
                            <span>Channel / chat ID</span>
                            <input
                              type="text"
                              value={t.channelId}
                              disabled={saving}
                              placeholder="C01234567"
                              style={fieldStyle(saving, true)}
                              onChange={(e) => updateTrigger(idx, { channelId: e.target.value })}
                            />
                          </label>
                          <label style={labelStyle}>
                            <span>Prefix (optional)</span>
                            <input
                              type="text"
                              value={t.prefix}
                              disabled={saving}
                              placeholder="!triage"
                              style={fieldStyle(saving, true)}
                              onChange={(e) => updateTrigger(idx, { prefix: e.target.value })}
                            />
                          </label>
                          <label style={labelStyle}>
                            <span>Allowed senders (optional CSV)</span>
                            <input
                              type="text"
                              value={t.senderAllowlistText}
                              disabled={saving}
                              placeholder="U111, U222"
                              style={fieldStyle(saving, true)}
                              onChange={(e) => updateTrigger(idx, { senderAllowlistText: e.target.value })}
                            />
                          </label>
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, alignSelf: 'end', paddingBottom: 6 }}>
                            <input
                              type="checkbox"
                              checked={t.mentionOnly}
                              disabled={saving}
                              onChange={(e) => updateTrigger(idx, { mentionOnly: e.target.checked })}
                            />
                            <span>Mention / prefix only</span>
                          </label>
                        </div>
                      )}

                      <label style={labelStyle}>
                        <span>Prompt instructions</span>
                        <textarea
                          rows={2}
                          value={t.promptTemplate}
                          disabled={saving}
                          placeholder="What should this bot do when this event fires?"
                          style={{ ...fieldStyle(saving), resize: 'vertical' }}
                          onChange={(e) => updateTrigger(idx, { promptTemplate: e.target.value })}
                        />
                      </label>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Phase 5: Scoped Opt-in Bot Handoffs (delegates_to) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="bot-delegation-editor">
              <h5 style={sectionTitleStyle}>Scoped bot-to-bot handoffs ({draft.delegatesTo.length})</h5>
              {internetFacing ? (
                <div style={{ fontSize: 12, color: 'var(--c-amber-text)' }}>
                  Internet-facing bots cannot delegate tasks to other bots.
                </div>
              ) : (
                <>
                  <div style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>
                    Allow this bot to hand off subtasks to selected peer bots via <span style={monoStyle}>delegate_to_bot</span>.
                    Targets run strictly unattended under their own workspace, tools, and spend cap (cycles blocked, max depth 3).
                  </div>
                  {(() => {
                    const selfSlug = (mode === 'edit' ? initialDraft.id : draft.id).trim().toLowerCase()
                    const peers = (availablePeerBots ?? []).filter((b) => b.id !== selfSlug)
                    if (peers.length === 0) {
                      return (
                        <div style={{ fontSize: 12, color: 'var(--c-text-faint)' }}>
                          No other bots in your roster yet. Create another bot first to enable handoffs.
                        </div>
                      )
                    }
                    return (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {peers.map((peer) => {
                          const checked = draft.delegatesTo.includes(peer.id)
                          return (
                            <label
                              key={peer.id}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                                padding: '5px 9px',
                                borderRadius: 'var(--r-2)',
                                border: checked ? '1px solid var(--accent)' : '1px solid var(--line)',
                                background: checked ? 'var(--c-accent-soft)' : 'var(--paper)',
                                fontSize: 12,
                                cursor: saving ? 'not-allowed' : 'pointer'
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={saving}
                                onChange={() => toggleDelegateTarget(peer.id)}
                              />
                              <span>{peer.name}</span>
                              <span style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
                                {peer.id}
                              </span>
                            </label>
                          )
                        })}
                      </div>
                    )
                  })()}
                </>
              )}
            </div>
          </div>
        )}
      </section>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
          Power-widening edits require a second confirmation step after Prometheus reviews the diff.
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" disabled={saving} style={btnStyle(saving)} onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            style={btnStyle(saving, 'primary')}
            onClick={() => void submit()}
          >
            {saving ? 'Saving…' : mode === 'create' ? 'Create bot' : 'Save changes'}
          </button>
        </div>
      </div>
    </div>
  )
}
