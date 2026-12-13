import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import type { ConnectionStatus } from '@shared/ipc'
import type { ViewId } from '@shared/views'
import { categorize, eventRowTs } from '@shared/gateway-events'
import { nextFrameDelay } from '@shared/armilla-pace'
import {
  botSessionId,
  isLocalBot,
  parseBotVisualsFromTags,
  parseBotsRoster,
  type BotArmillaPigment,
  type BotSummaryDTO
} from '@shared/bots'
import {
  ARMILLA_FRAME_KEY,
  TAU,
  botOrbitalDNA,
  buildComplications,
  buildHourlyActivity,
  buildZeroPiiColophon,
  cameraScaleForFleet,
  cronIntervalSeconds,
  cronOrbitSpec,
  djb2,
  emptyArmillaSnapshot,
  longitudeOf,
  parseInstrumentFrame,
  type ArmillaBotSatellite,
  type ArmillaCronOrbit,
  type ArmillaPillarSigil,
  type ArmillaSessionNode,
  type ArmillaSnapshot,
  type ArmillaVoicePhase,
  type BotMetalToken,
  type BotOrbitalDNA,
  type InstrumentFrame
} from '@shared/armilla-model'
import { useUiMode } from '../ui-mode-store'

// Codex Armilla — Da Vinci / Santucci 3-tier metalpoint telemetry instrument.
//
// MOTION IS TELEMETRY — nothing moves unless something is true:
//   - Painter-sorted 3D draw list (z back-to-front) with perspective occlusion.
//   - Primary tier: champagne antique-gold double-rail graduated ecliptic + main meridian.
//   - Secondary tier: stationary 24h horizon calibration ring, armed cron cadence loops,
//     colures, inner tropics, and silver polar axis with turned sphere finials.
//   - Ghost tier: whisper-faint Vitruvian compass circles, broken cardinal crosshairs,
//     and subtle diagonal sighting chord (zero static text overlay inside the sphere).
//   - Click-core -> vermilion-carmine optical shockwave + warm inner-ring crimson wash +
//     instant STT voice session with a single acoustic ring driven by live mic RMS.
//   - Orbiting Baby Armillas bound strictly to live bots (0 live bots = 0 satellites):
//     400ms cubic-out unfold/fold lifecycle, hover pauses only that satellite & dims the
//     mother sphere ~20% with a dashed sighting chord, click pulses & opens the bot page.
//
// Colours resolve strictly from live Skin Codex CSS custom properties via getComputedStyle
// and are formatted with CSS Color 4 srgb syntax (zero hardcoded color literals; lint:tokens-safe).

const OBLIQUITY = 0.41
const BASE_YAW = 0.24
const BASE_PITCH = 0.28
const VB_W = 900
const VB_H = 840
const CXs = 450
const CYs = 415
const BASE_SCALE = 236
const RH = 1.06
const HOT_MS = 30 * 60 * 1000
const DREAM_WINDOW_MS = 45 * 1000
const UNFOLD_MS = 400
const VEL_IDLE = 0.16
const VEL_WORK = 1.15
const VEL_DREAM = 0.14
const VEL_LINKING = 0.08
const VEL_STT_MIN = 0.42

interface Vec3 {
  x: number
  y: number
  z: number
}

interface ProjPt {
  x: number
  y: number
  z: number
  s: number
}

type RGB = [number, number, number]

interface CodexPalette {
  paper: string
  geo: RGB
  geoStrong: RGB
  goldHi: RGB
  goldLo: RGB
  brassMid: RGB
  brassBack: RGB
  axis: RGB
  finial: RGB
  coreHot: RGB
  coreDeep: RGB
  sang: RGB
  sttHi: RGB
  sttRing: RGB
  dreamHi: RGB
  dreamLo: RGB
  frozenHi: RGB
  frozenLo: RGB
  lapis: RGB
  online: RGB
  ink: RGB
  ink3: RGB
  idle: RGB
  arc: RGB
  pigments: Record<BotArmillaPigment, RGB>
}

let colorProbeCtx: CanvasRenderingContext2D | null = null

function parseCssToRgb(cssColor: string, fallback: RGB): RGB {
  if (!cssColor) return fallback
  try {
    if (!colorProbeCtx && typeof document !== 'undefined') {
      const c = document.createElement('canvas')
      c.width = 1
      c.height = 1
      colorProbeCtx = c.getContext('2d', { willReadFrequently: true })
    }
    if (colorProbeCtx) {
      colorProbeCtx.clearRect(0, 0, 1, 1)
      colorProbeCtx.fillStyle = cssColor
      colorProbeCtx.fillRect(0, 0, 1, 1)
      const data = colorProbeCtx.getImageData(0, 0, 1, 1).data
      if (data[3] > 0) return [data[0], data[1], data[2]]
    }
  } catch {
    // headless fallback
  }
  const nums = cssColor.match(/\d+/g)
  if (nums && nums.length >= 3) {
    return [Number(nums[0]) & 255, Number(nums[1]) & 255, Number(nums[2]) & 255]
  }
  return fallback
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

function easeOutCubic(t: number): number {
  const k = clamp01(t)
  return 1 - Math.pow(1 - k, 3)
}

function mixRgb(c1: RGB, c2: RGB, t: number): RGB {
  const k = clamp01(t)
  return [
    Math.round(lerp(c1[0], c2[0], k)),
    Math.round(lerp(c1[1], c2[1], k)),
    Math.round(lerp(c1[2], c2[2], k))
  ]
}

// Formats an RGB triple + alpha using standard CSS Color 4 syntax (lint:tokens-safe).
function paint(c: RGB, alpha = 1): string {
  const r = (c[0] / 255).toFixed(4)
  const g = (c[1] / 255).toFixed(4)
  const b = (c[2] / 255).toFixed(4)
  const a = clamp01(alpha).toFixed(3)
  return `color(srgb ${r} ${g} ${b} / ${a})`
}

function readCodexPalette(): CodexPalette {
  const cs = getComputedStyle(document.documentElement)
  const raw = (name: string, fallbackVar: string): string => {
    const v = cs.getPropertyValue(name).trim()
    return v || cs.getPropertyValue(fallbackVar).trim()
  }
  const tok = (name: string, fallbackVar: string, fb: RGB): RGB => parseCssToRgb(raw(name, fallbackVar), fb)
  return {
    paper: raw('--paper', '--c-bg'),
    geo: tok('--geo', '--ink3', [138, 122, 78]),
    geoStrong: tok('--geo-strong', '--geo', [201, 182, 130]),
    goldHi: tok('--armilla-gold-hi', '--geo-strong', [226, 201, 151]),
    goldLo: tok('--armilla-gold-lo', '--geo', [84, 70, 52]),
    brassMid: tok('--armilla-brass-mid', '--geo', [184, 164, 127]),
    brassBack: tok('--armilla-brass-back', '--geo', [62, 56, 46]),
    axis: tok('--armilla-axis', '--ink2', [200, 211, 230]),
    finial: tok('--armilla-finial', '--ink', [230, 237, 248]),
    coreHot: tok('--armilla-core-hot', '--on-sang', [255, 224, 216]),
    coreDeep: tok('--armilla-core-deep', '--paper', [56, 12, 12]),
    sang: tok('--sang', '--c-arc', [184, 71, 58]),
    sttHi: tok('--armilla-stt-hi', '--sang', [255, 75, 58]),
    sttRing: tok('--armilla-stt-ring', '--sang', [255, 132, 108]),
    dreamHi: tok('--armilla-dream-hi', '--lapis', [168, 194, 244]),
    dreamLo: tok('--armilla-dream-lo', '--lapis', [56, 68, 104]),
    frozenHi: tok('--armilla-frozen-hi', '--idle', [126, 134, 148]),
    frozenLo: tok('--armilla-frozen-lo', '--idle', [48, 52, 62]),
    lapis: tok('--lapis', '--c-arc', [90, 155, 230]),
    online: tok('--online', '--c-ok', [90, 214, 222]),
    ink: tok('--ink', '--c-text', [236, 227, 204]),
    ink3: tok('--ink3', '--ink2', [179, 160, 117]),
    idle: tok('--idle', '--ink4', [154, 138, 94]),
    arc: tok('--c-arc', '--sang', [184, 71, 58]),
    pigments: {
      aureum: tok('--armilla-pigment-aureum', '--armilla-gold-hi', [226, 201, 151]),
      sanguine: tok('--armilla-pigment-sanguine', '--sang', [209, 91, 75]),
      viridis: tok('--armilla-pigment-viridis', '--online', [70, 169, 140]),
      caerula: tok('--armilla-pigment-caerula', '--lapis', [91, 155, 213]),
      amethyst: tok('--armilla-pigment-amethyst', '--lapis', [164, 127, 212]),
      argent: tok('--armilla-pigment-argent', '--armilla-axis', [200, 211, 230])
    }
  }
}

function metalRgb(token: BotMetalToken, pal: CodexPalette): RGB {
  switch (token) {
    case 'lapis':
      return pal.lapis
    case 'online':
      return pal.online
    case 'sang':
      return pal.sang
    case 'ink3':
      return pal.ink3
    default:
      return pal.goldHi
  }
}

function satelliteRgb(bot: ArmillaBotSatellite, dna: BotOrbitalDNA, pal: CodexPalette): RGB {
  if (bot.pigment && pal.pigments[bot.pigment]) {
    return pal.pigments[bot.pigment]
  }
  return metalRgb(dna.metalToken, pal)
}

function rotX(p: Vec3, a: number): Vec3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: p.x, y: p.y * c - p.z * s, z: p.y * s + p.z * c }
}

function rotY(p: Vec3, a: number): Vec3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: p.x * c + p.z * s, y: p.y, z: -p.x * s + p.z * c }
}

function rotZ(p: Vec3, a: number): Vec3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c, z: p.z }
}

function projPerspective(v: Vec3, cx: number, cy: number, scale: number): ProjPt {
  const fov = 5.2
  const s = fov / (fov - v.z * 0.65)
  return { x: cx + v.x * scale * s, y: cy - v.y * scale * s, z: v.z, s }
}

function hourU(h: number): number {
  return (h / 24) * TAU
}

function cronTs(raw: unknown): number {
  if (typeof raw === 'number') return raw > 1e12 ? raw : raw * 1000
  if (typeof raw === 'string') {
    const t = Date.parse(raw)
    return Number.isFinite(t) ? t : 0
  }
  return 0
}

function botSummaryToSatellite(b: BotSummaryDTO): ArmillaBotSatellite {
  const visuals = parseBotVisualsFromTags(b.tags)
  return {
    id: b.id,
    name: b.name || b.id,
    group: b.group,
    exposure: b.exposure,
    enabled: b.enabled,
    paused: b.paused,
    spendUsed: b.spent_today_usd,
    spendCap: b.limits.spend_daily_usd,
    tenureDays: 30,
    ...(visuals.pigment ? { pigment: visuals.pigment } : {}),
    ...(visuals.geometry ? { ringGeometry: visuals.geometry } : {}),
    isLocal: isLocalBot(b)
  }
}

function botStatusLabel(bot: ArmillaBotSatellite): string {
  if (!bot.enabled) return 'STOPPED'
  if (bot.paused) return 'PAUSED'
  if (bot.running) return 'BUSY'
  return 'ACTIVE'
}

interface HitTarget {
  kind: 'core' | 'bot' | 'cron' | 'session' | 'pillar' | 'handoff'
  id: string
  label: string
  sublabel: string
  x: number
  y: number
  r: number
}

interface BotAnimState {
  bot: ArmillaBotSatellite
  dna: BotOrbitalDNA
  phase: number
  scale: number
  targetScale: number
  lastSeenMs: number
}

type DrawPrimitive =
  | { z: number; kind: 'seg'; a: Vec3; b: Vec3; color: string; width: number; dash?: number[] }
  | { z: number; kind: 'dot'; p: Vec3; r: number; color: string; stroke?: string }
  | { z: number; kind: 'square'; p: Vec3; half: number; color: string; stroke: string; rot: number }
  | { z: number; kind: 'core'; p: Vec3 }
  | {
      z: number
      kind: 'baby'
      bot: ArmillaBotSatellite
      dna: BotOrbitalDNA
      cam: Vec3
      scaleAnim: number
      hovered: boolean
    }

export interface ArmillaProps {
  /** Number of pending approvals waiting on the owner. */
  pendingApprovals?: number
  /** Live hands-free voice phase from MainView. */
  voicePhase?: ArmillaVoicePhase
  /** Live microphone RMS (0..1) from MainView hands-free audio capture. */
  micLevel?: number
  /** Click the center core to toggle live Voice (or jump to Voice settings when unconfigured). */
  onVoiceToggle?: () => void
  /** Jump to approvals when NEEDS YOU beacon is clicked. */
  onOpenApprovals?: () => void
  /** Open a specific conversation or bot chat (`bot:<id>:main`). */
  onOpenSession?: (sessionId: string) => void
  /** Open the Bots view focused on a specific live bot. */
  onOpenBot?: (botId: string) => void
  /** Navigate to a specific Beacon view (`bots`, `loop-manager`, `blackboard`, `handoffs`, etc.). */
  onOpenView?: (v: ViewId) => void
}

const whisperStyle: CSSProperties = {
  minHeight: 18,
  fontFamily: 'var(--font-mono)',
  fontSize: 'var(--fs-0)',
  color: 'var(--ink3)',
  textAlign: 'center',
  letterSpacing: '0.04em'
}

export function Armilla({
  pendingApprovals = 0,
  voicePhase = 'off',
  micLevel = 0,
  onVoiceToggle,
  onOpenApprovals,
  onOpenSession,
  onOpenBot,
  onOpenView
}: ArmillaProps = {}) {
  const uiMode = useUiMode()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const snapshotRef = useRef<ArmillaSnapshot>(emptyArmillaSnapshot())
  const paletteRef = useRef<CodexPalette | null>(null)
  const hitTargetsRef = useRef<HitTarget[]>([])
  const hoveredRef = useRef<HitTarget | null>(null)
  const shockRef = useRef<{ redPulse: number; botPulseId: string | null; botPulseT: number }>({
    redPulse: 0,
    botPulseId: null,
    botPulseT: 0
  })
  const dragRef = useRef<{ active: boolean; sx: number; sy: number; syaw: number; spitch: number; dist: number }>({
    active: false,
    sx: 0,
    sy: 0,
    syaw: BASE_YAW,
    spitch: BASE_PITCH,
    dist: 0
  })
  const poseRef = useRef<{ yaw: number; pitch: number }>({ yaw: BASE_YAW, pitch: BASE_PITCH })
  const replayRef = useRef<{ active: boolean; t0: number; progress: number }>({
    active: false,
    t0: 0,
    progress: 1
  })
  const frameRef = useRef<InstrumentFrame>('santucci')
  const propsRef = useRef({
    pendingApprovals,
    voicePhase,
    micLevel,
    everydayMode: uiMode === 'everyday',
    onVoiceToggle,
    onOpenApprovals,
    onOpenSession,
    onOpenBot,
    onOpenView
  })
  propsRef.current = {
    pendingApprovals,
    voicePhase,
    micLevel,
    everydayMode: uiMode === 'everyday',
    onVoiceToggle,
    onOpenApprovals,
    onOpenSession,
    onOpenBot,
    onOpenView
  }

  const [frame, setFrame] = useState<InstrumentFrame>(() => {
    try {
      return parseInstrumentFrame(localStorage.getItem(ARMILLA_FRAME_KEY))
    } catch {
      return 'santucci'
    }
  })
  const [whisper, setWhisper] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [complicationsOpen, setComplicationsOpen] = useState(false)
  const [replaying, setReplaying] = useState(false)
  const [exportNotice, setExportNotice] = useState('')
  const [snapshotUi, setSnapshotUi] = useState<ArmillaSnapshot>(emptyArmillaSnapshot)
  const menuWrapRef = useRef<HTMLDivElement>(null)

  frameRef.current = frame
  snapshotRef.current.everydayMode = uiMode === 'everyday'
  snapshotRef.current.core.pendingApprovals = pendingApprovals
  snapshotRef.current.core.voicePhase = voicePhase
  snapshotRef.current.core.micRms = micLevel

  // Close the Observatory popover on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: PointerEvent): void => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setMenuOpen(false)
      }
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  // Fire optical shockwave whenever voicePhase transitions on/off
  const prevVoiceRef = useRef<ArmillaVoicePhase>(voicePhase)
  if (prevVoiceRef.current !== voicePhase) {
    prevVoiceRef.current = voicePhase
    shockRef.current.redPulse = 1
  }

  const selectFrame = useCallback((next: InstrumentFrame) => {
    frameRef.current = next
    setFrame(next)
    try {
      localStorage.setItem(ARMILLA_FRAME_KEY, next)
    } catch {
      // storage unavailable
    }
  }, [])

  const startReplay = useCallback(() => {
    replayRef.current = { active: true, t0: performance.now(), progress: 0 }
    setReplaying(true)
  }, [])

  const exportZeroPiiPlate = useCallback(() => {
    const srcCanvas = canvasRef.current
    if (!srcCanvas) return
    const W = 1200
    const H = 1240
    const out = document.createElement('canvas')
    out.width = W
    out.height = H
    const ctx = out.getContext('2d')
    if (!ctx) return
    const pal = paletteRef.current ?? readCodexPalette()
    ctx.fillStyle = pal.paper
    ctx.fillRect(0, 0, W, H)

    ctx.strokeStyle = paint(pal.goldHi, 0.24)
    ctx.lineWidth = 1.5
    ctx.strokeRect(28, 28, W - 56, H - 56)

    ctx.fillStyle = paint(pal.ink3, 0.92)
    ctx.font = '600 18px "IBM Plex Mono", ui-monospace, monospace'
    ctx.textAlign = 'center'
    ctx.fillText('OARA BEACON · CODEX ARMILLA', W / 2, 74)

    const padX = 90
    const drawW = W - padX * 2
    const drawH = drawW * (VB_H / VB_W)
    ctx.drawImage(srcCanvas, padX, 110, drawW, drawH)

    // Zero-PII colophon footer — strictly aggregate counts only
    const colophon = buildZeroPiiColophon(snapshotRef.current)
    ctx.fillStyle = paint(pal.ink3, 0.9)
    ctx.font = '500 15px "IBM Plex Mono", ui-monospace, monospace'
    ctx.fillText(colophon, W / 2, H - 54)

    const dataUrl = out.toDataURL('image/png')
    const link = document.createElement('a')
    link.download = 'armilla-observatory-plate.png'
    link.href = dataUrl
    link.click()
    setExportNotice('Zero-PII plate saved')
    setTimeout(() => setExportNotice(''), 2500)
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    paletteRef.current = readCodexPalette()
    const themeObs = new MutationObserver(() => {
      paletteRef.current = readCodexPalette()
      if (reduced) draw(performance.now())
    })
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-font'] })

    // ── sim state (refs only — zero React re-renders per frame) ──
    let skyAngle = 0.6
    let innerAngle = 0.9
    let vel = VEL_IDLE
    let heat = 0
    let frozenBlend = 0
    let dreamBlend = 0
    let sttBlend = 0
    let motherDim = 0
    let dreamActiveUntil = 0
    let link: ConnectionStatus['state'] = 'idle'
    let limited = false
    let ripples: { t0: number; kind: 'tool' | 'voice' }[] = []
    let comet: { t0: number; u0: number } | null = null
    let dialHours: number[] = []
    const botAnims = new Map<string, BotAnimState>()
    let lastT: number | null = null
    let raf = 0
    let pace: ReturnType<typeof setTimeout> | undefined
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches

    const bump = (x: number): void => {
      heat = Math.min(1, heat + x)
    }
    const ripple = (kind: 'tool' | 'voice' = 'tool'): void => {
      if (reduced || ripples.length > 6) return
      ripples.push({ t0: performance.now(), kind })
    }
    const hourOf = (ts: number): number => {
      const d = new Date(ts)
      return d.getHours() + d.getMinutes() / 60
    }

    const syncSnapshotUi = (): void => {
      setSnapshotUi({
        ...snapshotRef.current,
        core: { ...snapshotRef.current.core },
        handoffs: { ...snapshotRef.current.handoffs },
        growth: { ...snapshotRef.current.growth }
      })
      if (reduced) draw(performance.now())
    }

    const loadOwnerTelemetry = (): void => {
      const bb = window.beacon
      // Owner-only security boundary: scoped/limited devices NEVER request owner routes.
      if (!bb || limited) {
        snapshotRef.current.bots = []
        snapshotRef.current.crons = []
        snapshotRef.current.pillars = []
        snapshotRef.current.integrations = []
        snapshotRef.current.handoffs = { active: false, count: 0 }
        snapshotRef.current.growth.dreamCount = 0
        syncSnapshotUi()
        return
      }

      // 1. Crons (/api/cron)
      void bb.daemon
        .get('/api/cron')
        .then((d) => {
          const raw = Array.isArray(d) ? d : ((d as { jobs?: unknown[] } | null)?.jobs ?? [])
          const crons: ArmillaCronOrbit[] = (raw as { name?: string; id?: string; schedule?: string; next_run?: unknown; enabled?: boolean }[])
            .filter((j) => j.enabled !== false)
            .map((j, idx) => {
              const schedule = typeof j.schedule === 'string' ? j.schedule : ''
              const name = String(j.name ?? j.id ?? `loop-${idx + 1}`)
              return {
                id: String(j.id ?? name),
                name,
                schedule,
                intervalSec: cronIntervalSeconds(schedule),
                nextRunMs: cronTs(j.next_run)
              }
            })
          snapshotRef.current.crons = crons
          syncSnapshotUi()
        })
        .catch(() => {
          snapshotRef.current.crons = []
        })

      // 2. Declarative Bots (/api/bots — 404-safe on pre-0.10.0 daemons)
      void bb.daemon
        .get('/api/bots')
        .then((d) => {
          const roster = parseBotsRoster(d)
          snapshotRef.current.bots = roster.bots.map(botSummaryToSatellite)
          snapshotRef.current.paused = Boolean(roster.paused)
          syncSnapshotUi()
        })
        .catch(() => {
          snapshotRef.current.bots = []
        })

      // 3. OAra Blackboard Pillars (/api/blackboard/pillars — 403/404-safe)
      void bb.daemon
        .get('/api/blackboard/pillars')
        .then((d) => {
          const obj = (d && typeof d === 'object' ? d : {}) as {
            managed?: { running?: boolean; pillar_name?: string; paused?: boolean }
            pillars?: { id?: string; name?: string }[]
          }
          const pillars: ArmillaPillarSigil[] = []
          if (obj.managed?.running) {
            pillars.push({
              id: 'blackboard-managed',
              name: obj.managed.pillar_name || 'OAra Blackboard',
              healthy: !obj.managed.paused,
              running: true
            })
          } else if (Array.isArray(obj.pillars) && obj.pillars.length > 0) {
            obj.pillars.forEach((p, i) => {
              pillars.push({
                id: String(p.id ?? `pillar-${i}`),
                name: String(p.name ?? 'OAra Blackboard'),
                healthy: true,
                running: false
              })
            })
          }
          snapshotRef.current.pillars = pillars
          syncSnapshotUi()
        })
        .catch(() => {
          snapshotRef.current.pillars = []
        })

      // 4. Active Outside-Agent Handoffs (/api/handoffs — 404-safe)
      void bb.daemon
        .get('/api/handoffs')
        .then((d) => {
          const obj = (d && typeof d === 'object' ? d : {}) as { handoffs?: { status?: string }[] }
          const active = (obj.handoffs ?? []).filter((h) => h.status === 'running' || h.status === 'preview')
          snapshotRef.current.handoffs = { active: active.length > 0, count: active.length }
          syncSnapshotUi()
        })
        .catch(() => {
          snapshotRef.current.handoffs = { active: false, count: 0 }
        })

      // 5. MCP integrations (/api/mcp/servers) + Sentinel patina
      void bb.daemon
        .get('/api/mcp/servers')
        .then((d) => {
          const raw = Array.isArray(d) ? d : ((d as { servers?: unknown[] } | null)?.servers ?? [])
          snapshotRef.current.integrations = (raw as { name?: string; id?: string }[]).map((s, idx) => ({
            id: String(s.id ?? s.name ?? `mcp-${idx}`),
            name: String(s.name ?? s.id ?? `MCP ${idx + 1}`),
            kind: 'mcp'
          }))
          syncSnapshotUi()
        })
        .catch(() => undefined)

      void bb.daemon
        .get('/api/sentinel')
        .then((d) => {
          const obj = (d && typeof d === 'object' ? d : {}) as {
            dreams?: number
            dream_count?: number
            dreaming?: boolean
            status?: string
          }
          const dreams = Number(obj.dream_count ?? obj.dreams ?? 0)
          if (Number.isFinite(dreams) && dreams >= 0) {
            snapshotRef.current.growth.dreamCount = dreams
            syncSnapshotUi()
          }
          if (obj.dreaming || obj.status === 'dreaming') {
            dreamActiveUntil = performance.now() + DREAM_WINDOW_MS
          }
        })
        .catch(() => undefined)
    }

    const draw = (now: number): void => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const rect = canvas.getBoundingClientRect()
      const cssW = Math.max(260, rect.width || 420)
      const cssH = cssW * (VB_H / VB_W)
      const targetW = Math.round(cssW * dpr)
      const targetH = Math.round(cssH * dpr)
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.scale(canvas.width / VB_W, canvas.height / VB_H)

      const pal = paletteRef.current ?? readCodexPalette()
      const snap = snapshotRef.current
      const liveProps = propsRef.current
      const down = link === 'failed' || link === 'idle'
      const frozen = down || snap.paused
      const tSec = now / 1000

      // Growth replay progress (1.0 at rest; 0 -> 1 over 5s when user clicks Replay)
      let growthT = 1
      if (replayRef.current.active) {
        growthT = Math.min(1, (now - replayRef.current.t0) / 5000)
        replayRef.current.progress = growthT
        if (growthT >= 1) {
          replayRef.current.active = false
          setReplaying(false)
        }
      }

      // Only live bots (enabled & not paused) orbit as Baby Armillas (0 live bots = 0 satellites)
      const liveBots = !snap.limited && growthT > 0.45 ? snap.bots.filter((b) => b.enabled && !b.paused) : []
      const liveIds = new Set(liveBots.map((b) => b.id))
      liveBots.forEach((bot, idx) => {
        const dna = botOrbitalDNA(bot, idx, liveBots.length)
        const existing = botAnims.get(bot.id)
        if (existing) {
          existing.bot = bot
          existing.dna = dna
          existing.targetScale = 1
          existing.lastSeenMs = now
        } else {
          botAnims.set(bot.id, {
            bot,
            dna,
            phase: dna.phase0,
            scale: reduced ? 1 : 0,
            targetScale: 1,
            lastSeenMs: now
          })
        }
      })
      for (const [id, st] of botAnims.entries()) {
        if (!liveIds.has(id)) {
          st.targetScale = 0
          if (st.scale <= 0.01) botAnims.delete(id)
        }
      }

      const activeSatCount = botAnims.size
      const fMode = frameRef.current
      const frameScaleMul = fMode === 'keplerian' ? 0.94 : fMode === 'astrolabe' ? 1.03 : 1.0
      const fleetScale = cameraScaleForFleet(activeSatCount, Math.round(snap.crons.length * growthT))
      const scale = BASE_SCALE * fleetScale * frameScaleMul

      const camYaw = poseRef.current.yaw
      const camPitch = fMode === 'astrolabe' ? poseRef.current.pitch * 0.55 - 0.12 : poseRef.current.pitch
      const toCam = (p: Vec3): Vec3 => rotX(rotY(p, camYaw), camPitch)
      const proj = (v: Vec3): ProjPt => projPerspective(v, CXs, CYs, scale)

      // Dim the mother sphere ~20% while hovering an orbiting baby Armilla
      const motherAlphaMul = 1 - motherDim * 0.22

      // ── TIER 3 (Ghost): Whisper-faint Vitruvian Codex Geometric Backdrop (4-7% opacity) ──
      ctx.save()
      const draftBase = sttBlend > 0.15 ? mixRgb(pal.goldHi, pal.sttHi, sttBlend * 0.85) : pal.goldHi
      const draftAlpha = (sttBlend > 0.15 ? 0.055 + sttBlend * 0.065 : 0.055 * (1 - frozenBlend * 0.5)) * motherAlphaMul
      ctx.strokeStyle = paint(draftBase, draftAlpha)
      ctx.lineWidth = 1.0
      for (const rad of [scale * 1.02, scale * 1.44]) {
        ctx.beginPath()
        ctx.arc(CXs, CYs, rad, 0, TAU)
        ctx.stroke()
      }
      // Broken cardinal drafting crosshairs
      ctx.beginPath()
      ctx.moveTo(CXs - scale * 1.62, CYs)
      ctx.lineTo(CXs - scale * 1.12, CYs)
      ctx.moveTo(CXs + scale * 1.12, CYs)
      ctx.lineTo(CXs + scale * 1.62, CYs)
      ctx.moveTo(CXs, CYs - scale * 1.52)
      ctx.lineTo(CXs, CYs - scale * 1.12)
      ctx.moveTo(CXs, CYs + scale * 1.12)
      ctx.lineTo(CXs, CYs + scale * 1.52)
      ctx.stroke()
      // Subtle Vitruvian diagonal sighting chord
      ctx.setLineDash([3, 6])
      ctx.beginPath()
      ctx.moveTo(CXs - scale * 1.34, CYs - scale * 1.14)
      ctx.lineTo(CXs + scale * 1.34, CYs + scale * 1.14)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.restore()

      // Dynamic Da Vinci metalpoint palette driven by truthful daemon states
      let goldHi = mixRgb(pal.goldHi, pal.dreamHi, dreamBlend * 0.72)
      let goldLo = mixRgb(pal.goldLo, pal.dreamLo, dreamBlend * 0.72)
      goldHi = mixRgb(goldHi, pal.sttRing, sttBlend * 0.52)
      goldLo = mixRgb(goldLo, pal.sang, sttBlend * 0.35)
      goldHi = mixRgb(goldHi, pal.frozenHi, frozenBlend * 0.82)
      goldLo = mixRgb(goldLo, pal.frozenLo, frozenBlend * 0.82)

      let secHi = mixRgb(pal.brassMid, pal.dreamHi, dreamBlend * 0.6)
      let secLo = mixRgb(pal.brassBack, pal.dreamLo, dreamBlend * 0.6)
      secHi = mixRgb(secHi, pal.frozenHi, frozenBlend * 0.82)
      secLo = mixRgb(secLo, pal.frozenLo, frozenBlend * 0.82)

      const list: DrawPrimitive[] = []
      const hits: HitTarget[] = []

      const skyFn = (p: Vec3): Vec3 => rotZ(rotY(p, skyAngle), OBLIQUITY)
      const innerFn = (p: Vec3): Vec3 => rotZ(rotY(p, innerAngle), OBLIQUITY)

      const pushArc = (
        radius: number,
        steps: number,
        fn: (p: Vec3, th: number) => Vec3,
        tier: 'primary' | 'secondary' | 'inner' | 'ghost',
        wFront: number,
        wBack: number,
        customColor?: RGB,
        customAlphaFront?: number,
        customAlphaBack?: number
      ): void => {
        let prev: Vec3 | null = null
        for (let i = 0; i <= steps; i++) {
          const th = (i / steps) * TAU
          const p = toCam(fn({ x: Math.cos(th) * radius, y: 0, z: Math.sin(th) * radius }, th))
          if (prev) {
            const z = (prev.z + p.z) * 0.5
            const d = clamp01((z + 1.15) / 2.3)
            let colRgb: RGB
            let alpha: number
            if (customColor) {
              colRgb = customColor
              alpha = lerp(customAlphaBack ?? 0.14, customAlphaFront ?? 0.78, d)
            } else if (tier === 'primary') {
              colRgb = mixRgb(goldLo, goldHi, d)
              alpha = lerp(0.2, 0.92, d) * motherAlphaMul
            } else if (tier === 'inner') {
              // Nearest inner rings pick up extra warm crimson reflection during STT
              const innerHi = mixRgb(goldHi, pal.sttHi, sttBlend * 0.35)
              colRgb = mixRgb(goldLo, innerHi, d)
              alpha = lerp(0.18, 0.86, d) * motherAlphaMul
            } else if (tier === 'secondary') {
              colRgb = mixRgb(secLo, secHi, d)
              alpha = lerp(0.18, 0.74, d) * motherAlphaMul
            } else {
              colRgb = pal.axis
              alpha = lerp(customAlphaBack ?? 0.04, customAlphaFront ?? 0.14, d)
            }
            list.push({
              z,
              kind: 'seg',
              a: prev,
              b: p,
              color: paint(colRgb, alpha),
              width: lerp(wBack, wFront, d)
            })
          }
          prev = p
        }
      }

      // ── ZONE 4 (Back): MCP Compass Bezel (owner full mode only) ──
      if (!snap.limited && !liveProps.everydayMode && snap.integrations.length > 0 && growthT > 0.72) {
        const bezelR = RH + 0.13
        pushArc(bezelR, 64, (p) => p, 'ghost', 0.9, 0.5, pal.goldHi, 0.24 * motherAlphaMul, 0.08 * motherAlphaMul)
        const count = Math.min(24, snap.integrations.length)
        for (let i = 0; i < count; i++) {
          const u = (i / count) * TAU
          const a = toCam({ x: (bezelR - 0.025) * Math.cos(u), y: 0, z: (bezelR - 0.025) * Math.sin(u) })
          const b = toCam({ x: (bezelR + 0.03) * Math.cos(u), y: 0, z: (bezelR + 0.03) * Math.sin(u) })
          const mz = (a.z + b.z) * 0.5
          const d = clamp01((mz + 1.2) / 2.4)
          list.push({
            z: mz,
            kind: 'seg',
            a,
            b,
            color: paint(goldHi, lerp(0.16, 0.58, d) * motherAlphaMul),
            width: 1.15
          })
        }
      }

      // ── TIER 2 (Secondary): Stationary 24h Horizon Calibration Ring + 36 Degree Notches ──
      pushArc(RH, 72, (p) => p, 'secondary', 1.4, 0.55)
      for (let i = 0; i < 36; i++) {
        const a = (i / 36) * TAU
        const major = i % 3 === 0
        const p1 = toCam({
          x: Math.cos(a) * (major ? RH - 0.05 : RH - 0.025),
          y: 0,
          z: Math.sin(a) * (major ? RH - 0.05 : RH - 0.025)
        })
        const p2 = toCam({ x: Math.cos(a) * (RH + 0.022), y: 0, z: Math.sin(a) * (RH + 0.022) })
        const mz = (p1.z + p2.z) * 0.5
        const d = clamp01((mz + 1.1) / 2.2)
        list.push({
          z: mz,
          kind: 'seg',
          a: p1,
          b: p2,
          color: paint(goldHi, lerp(0.12, major ? 0.66 : 0.34, d) * motherAlphaMul),
          width: major ? 1.15 : 0.72
        })
      }

      // Circadian 24h Patina Arc (real local working hours etched onto the horizon dial)
      if (growthT > 0.2) {
        const activity = snap.growth.hourlyActivity
        for (let h = 0; h < 24; h++) {
          const weight = activity[h] ?? 0
          if (weight <= 0.06) continue
          const u0 = hourU(h)
          const u1 = hourU(h + 0.85)
          const p0 = toCam({ x: RH * Math.cos(u0), y: 0, z: RH * Math.sin(u0) })
          const p1 = toCam({ x: RH * Math.cos(u1), y: 0, z: RH * Math.sin(u1) })
          const mz = (p0.z + p1.z) * 0.5
          const d = clamp01((mz + 1.1) / 2.2)
          list.push({
            z: mz + 0.004,
            kind: 'seg',
            a: p0,
            b: p1,
            color: paint(goldHi, lerp(0.18, 0.76, d) * weight * motherAlphaMul),
            width: 1.4 + weight * 2.0
          })
        }
      }

      // 24h Signal Ticks & Current-Hour Pointer on Horizon Dial
      for (const h of dialHours) {
        const u = hourU(h)
        const p1 = toCam({ x: (RH - 0.022) * Math.cos(u), y: 0, z: (RH - 0.022) * Math.sin(u) })
        const p2 = toCam({ x: (RH + 0.028) * Math.cos(u), y: 0, z: (RH + 0.028) * Math.sin(u) })
        const mz = (p1.z + p2.z) * 0.5
        list.push({
          z: mz + 0.005,
          kind: 'seg',
          a: p1,
          b: p2,
          color: paint(pal.arc, (mz >= 0 ? 0.78 : 0.26) * motherAlphaMul),
          width: 1.5
        })
      }
      const curU = hourU(hourOf(Date.now()))
      const curA = toCam({ x: (RH - 0.06) * Math.cos(curU), y: 0, z: (RH - 0.06) * Math.sin(curU) })
      const curB = toCam({ x: (RH + 0.065) * Math.cos(curU), y: 0, z: (RH + 0.065) * Math.sin(curU) })
      list.push({
        z: (curA.z + curB.z) * 0.5 + 0.01,
        kind: 'seg',
        a: curA,
        b: curB,
        color: paint(pal.ink, (curA.z >= 0 ? 0.85 : 0.34) * motherAlphaMul),
        width: 1.8
      })

      // ── TIER 1 (Primary): Da Vinci Slender Double-Rail Graduated Ecliptic + Ticks ──
      const eclFn = (p: Vec3): Vec3 => skyFn(rotX(p, OBLIQUITY))
      pushArc(0.94, 68, (p) => eclFn({ x: p.x, y: 0.036, z: p.z }), 'primary', 1.65, 0.52)
      pushArc(0.94, 68, (p) => eclFn({ x: p.x, y: -0.036, z: p.z }), 'primary', 1.65, 0.52)
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * TAU
        const tA = toCam(eclFn({ x: Math.cos(a) * 0.94, y: 0.036, z: Math.sin(a) * 0.94 }))
        const tB = toCam(eclFn({ x: Math.cos(a) * 0.94, y: -0.036, z: Math.sin(a) * 0.94 }))
        const mz = (tA.z + tB.z) * 0.5
        const d = clamp01((mz + 1) / 2)
        if (d > 0.32) {
          list.push({
            z: mz,
            kind: 'seg',
            a: tA,
            b: tB,
            color: paint(goldHi, d * (i % 4 === 0 ? 0.76 : 0.34) * motherAlphaMul),
            width: i % 4 === 0 ? 1.15 : 0.65
          })
        }
      }

      // Main Meridian, Colure & Inner Tropics (3-tier depth)
      pushArc(0.96, 64, (p) => skyFn(rotX(p, Math.PI / 2)), 'primary', 1.45, 0.48)
      pushArc(0.94, 60, (p) => skyFn(rotZ(rotX(p, Math.PI / 2), Math.PI / 2)), 'secondary', 1.05, 0.38)
      pushArc(0.66, 52, (p) => innerFn(rotX(p, 0.35)), 'inner', 1.2, 0.4)
      pushArc(0.66, 52, (p) => innerFn(rotX(p, Math.PI / 2 + 0.25)), 'inner', 0.95, 0.34)

      // OAra Gym Inner Tourbillon Ring (when earned)
      if (snap.growth.gymTrained && growthT > 0.55) {
        pushArc(
          0.54,
          48,
          (p) => innerFn({ x: p.x, y: 0.08 * Math.sin(Math.atan2(p.z, p.x) * 2), z: p.z }),
          'inner',
          1.25,
          0.42,
          pal.lapis,
          0.76 * motherAlphaMul,
          0.2 * motherAlphaMul
        )
      }

      // Memory / Sentinel Dreams Equatorial Starfield Patina (real counts only)
      const starCount = Math.min(
        36,
        Math.round((Math.min(18, Math.floor(snap.growth.dreamCount / 5)) + Math.min(18, snap.sessions.length * 2)) * growthT)
      )
      if (starCount > 0 && growthT > 0.35) {
        for (let i = 0; i < starCount; i++) {
          const h = djb2(`star:${i}`)
          const u = ((h % 3600) / 3600) * TAU
          const lat = (((h >>> 12) % 100) / 100 - 0.5) * 0.46
          const rStar = 0.72 + (((h >>> 20) % 100) / 100) * 0.22
          const sp = toCam(
            skyFn({
              x: rStar * Math.cos(lat) * Math.cos(u),
              y: rStar * Math.sin(lat),
              z: rStar * Math.cos(lat) * Math.sin(u)
            })
          )
          list.push({
            z: sp.z,
            kind: 'dot',
            p: sp,
            r: 1.4 + (i % 2) * 0.5,
            color: paint(goldHi, (sp.z >= 0 ? 0.52 : 0.16) * (1 - frozenBlend * 0.5) * motherAlphaMul)
          })
        }
      }

      // Active Chat Session Nodes riding the Ecliptic
      for (const s of snap.sessions) {
        const lon = longitudeOf(s.id)
        const p = toCam(eclFn({ x: 0.94 * Math.cos(lon), y: 0, z: 0.94 * Math.sin(lon) }))
        const nodeRgb = s.hot ? pal.online : pal.goldHi
        list.push({
          z: p.z + 0.015,
          kind: 'dot',
          p,
          r: s.hot ? 4.4 : 3.2,
          color: paint(nodeRgb, (p.z >= 0 ? 0.94 : 0.35) * (1 - frozenBlend * 0.5) * motherAlphaMul)
        })
        if (p.z >= 0) {
          const pp = proj(p)
          hits.push({
            kind: 'session',
            id: s.id,
            label: s.title || s.id,
            sublabel: s.hot ? 'active session · click to open' : 'recent session · click to open',
            x: pp.x,
            y: pp.y,
            r: 13
          })
        }
      }

      // Continuous-Cadence Cron Diamonds riding their logarithmic orbits
      const visibleCrons = !snap.limited && growthT > 0.25 ? snap.crons : []
      for (const cron of visibleCrons) {
        const spec = cronOrbitSpec(cron.intervalSec)
        const rad = RH * (0.9 + (spec.radius - 1.16) * 0.45)
        const phase = (longitudeOf(cron.id) + (frozen ? 0 : tSec * spec.angularSpeed)) % TAU
        const p = toCam({ x: rad * Math.cos(phase), y: 0, z: rad * Math.sin(phase) })
        list.push({
          z: p.z + 0.018,
          kind: 'square',
          p,
          half: 4.3,
          rot: Math.PI / 4,
          color: paint(goldHi, (p.z >= 0 ? 0.92 : 0.34) * (1 - frozenBlend * 0.5) * motherAlphaMul),
          stroke: paint(pal.ink, (p.z >= 0 ? 0.85 : 0.3) * motherAlphaMul)
        })
        if (p.z >= 0) {
          const pp = proj(p)
          hits.push({
            kind: 'cron',
            id: cron.id,
            label: cron.name,
            sublabel: `${spec.cadenceLabel} · click for Routines`,
            x: pp.x,
            y: pp.y,
            r: 13
          })
        }
      }

      // Silver Polar Axis with Turned Sphere Finials
      const pN = toCam(skyFn({ x: 0, y: 1.18, z: 0 }))
      const pS = toCam(skyFn({ x: 0, y: -1.18, z: 0 }))
      const p0 = toCam({ x: 0, y: 0, z: 0 })
      const axisRgb = mixRgb(pal.axis, pal.sttRing, sttBlend * 0.38)
      const axisColor = paint(axisRgb, 0.72 * (1 - frozenBlend * 0.45) * motherAlphaMul)
      list.push({ z: (pN.z + p0.z) * 0.5, kind: 'seg', a: pN, b: p0, color: axisColor, width: 1.3 })
      list.push({ z: (pS.z + p0.z) * 0.5, kind: 'seg', a: pS, b: p0, color: axisColor, width: 1.3 })
      list.push({ z: pN.z + 0.012, kind: 'dot', p: pN, r: 2.6, color: paint(pal.finial, 0.92 * motherAlphaMul) })
      list.push({ z: pS.z + 0.012, kind: 'dot', p: pS, r: 2.6, color: paint(pal.finial, 0.92 * motherAlphaMul) })

      // Central Ruby Core (lower hit-test priority than orbiting satellites)
      list.push({ z: 0, kind: 'core', p: p0 })
      const coreProj = proj(p0)
      const voiceActive = liveProps.voicePhase !== 'off'
      hits.push({
        kind: 'core',
        id: 'core',
        label: liveProps.pendingApprovals > 0 ? `${liveProps.pendingApprovals} waiting on you` : 'Codex Core',
        sublabel:
          liveProps.pendingApprovals > 0
            ? 'click to review approval'
            : voiceActive
              ? 'STT listening · click or Esc to stop'
              : 'click → red pulse + STT',
        x: coreProj.x,
        y: coreProj.y,
        r: Math.max(28, scale * 0.34)
      })

      // ── ZONE 3: Orbiting Baby Armillas (Live Bots — 0 live bots = 0 satellites!) ──
      for (const anim of botAnims.values()) {
        const { bot, dna, phase, scale: rawScale } = anim
        const easedScale = easeOutCubic(rawScale)
        if (easedScale <= 0.01) continue

        const isHovered = hoveredRef.current?.kind === 'bot' && hoveredRef.current.id === bot.id
        const orbitR = Math.min(1.56, Math.max(1.28, dna.orbitRadius * 0.84))
        const orbitTransform = (p: Vec3): Vec3 => rotZ(rotX(p, dna.inclination), dna.ascendingNode * 0.25)

        // Faint Da Vinci epicycle orbit track
        pushArc(
          orbitR,
          56,
          orbitTransform,
          'ghost',
          isHovered ? 1.05 : 0.6,
          0.45,
          pal.axis,
          (isHovered ? 0.36 : 0.1) * easedScale,
          (isHovered ? 0.12 : 0.03) * easedScale
        )

        const centerWorld = orbitTransform({
          x: Math.cos(phase) * orbitR,
          y: 0,
          z: Math.sin(phase) * orbitR
        })
        const centerCam = toCam(centerWorld)
        const centerProj = proj(centerCam)
        const botRgb = satelliteRgb(bot, dna, pal)

        // Fine dashed Da Vinci sighting chord from Mother Core to hovered Baby Armilla
        if (isHovered) {
          list.push({
            z: centerCam.z * 0.5,
            kind: 'seg',
            a: p0,
            b: centerCam,
            color: paint(botRgb, 0.6),
            width: 1.15,
            dash: [4, 5]
          })
        }

        list.push({
          z: centerCam.z,
          kind: 'baby',
          bot,
          dna,
          cam: centerCam,
          scaleAnim: easedScale,
          hovered: isHovered
        })

        const spendText = bot.isLocal
          ? 'Local · Free'
          : bot.spendCap > 0
            ? `$${bot.spendUsed.toFixed(2)}/$${bot.spendCap.toFixed(2)}`
            : `$${bot.spendUsed.toFixed(2)}`
        hits.push({
          kind: 'bot',
          id: bot.id,
          label: bot.name,
          sublabel: `${botStatusLabel(bot)} · ${spendText} · click to open bot`,
          x: centerProj.x,
          y: centerProj.y,
          r: 26
        })
      }

      // ── ZONE 3 (Meridian): OAra Blackboard Pillar Sigil (owner full mode only) ──
      if (!snap.limited && !liveProps.everydayMode && snap.pillars.length > 0 && growthT > 0.65) {
        snap.pillars.slice(0, 3).forEach((pillar, idx) => {
          const ang = -0.52 + idx * 0.32
          const p = toCam({ x: 0, y: RH * Math.cos(ang), z: RH * Math.sin(ang) })
          const pRgb = pillar.running ? pal.online : pal.lapis
          list.push({
            z: p.z + 0.02,
            kind: 'square',
            p,
            half: 7.5,
            rot: Math.PI / 4,
            color: paint(pRgb, 0.24),
            stroke: paint(pRgb, 0.9)
          })
          const pp = proj(p)
          hits.push({
            kind: 'pillar',
            id: pillar.id,
            label: pillar.name,
            sublabel: pillar.running ? 'OAra Blackboard running · click to inspect' : 'OAra Blackboard connected',
            x: pp.x,
            y: pp.y,
            r: 16
          })
        })
      }

      // ── ZONE 4 (Rim): Active Outside-Agent Handoff Tether (owner full mode only) ──
      if (!snap.limited && !liveProps.everydayMode && snap.handoffs.active && growthT > 0.8) {
        const anchor = toCam({ x: RH * Math.cos(0.45), y: 0.08, z: RH * Math.sin(0.45) })
        const tip = toCam({ x: (RH + 0.34) * Math.cos(0.45), y: 0.22, z: (RH + 0.34) * Math.sin(0.45) })
        list.push({
          z: (anchor.z + tip.z) * 0.5,
          kind: 'seg',
          a: anchor,
          b: tip,
          color: paint(pal.lapis, 0.82),
          width: 1.5,
          dash: [5, 4]
        })
        list.push({ z: tip.z + 0.01, kind: 'dot', p: tip, r: 4.5, color: paint(pal.lapis, 0.92) })
        const pp = proj(tip)
        hits.push({
          kind: 'handoff',
          id: 'handoff',
          label: `${snap.handoffs.count} active handoff${snap.handoffs.count === 1 ? '' : 's'}`,
          sublabel: 'click to view Handoffs',
          x: pp.x,
          y: pp.y,
          r: 16
        })
      }

      // ── PAINTER DEPTH SORT BACK-TO-FRONT ──
      list.sort((a, b) => a.z - b.z)

      for (const it of list) {
        if (it.kind === 'seg') {
          const a = proj(it.a)
          const b = proj(it.b)
          ctx.save()
          if (it.dash) ctx.setLineDash(it.dash)
          ctx.strokeStyle = it.color
          ctx.lineWidth = it.width
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
          ctx.restore()
        } else if (it.kind === 'dot') {
          const p = proj(it.p)
          ctx.fillStyle = it.color
          ctx.beginPath()
          ctx.arc(p.x, p.y, it.r, 0, TAU)
          ctx.fill()
          if (it.stroke) {
            ctx.strokeStyle = it.stroke
            ctx.lineWidth = 1
            ctx.stroke()
          }
        } else if (it.kind === 'square') {
          const p = proj(it.p)
          ctx.save()
          ctx.translate(p.x, p.y)
          ctx.rotate(it.rot)
          ctx.fillStyle = it.color
          ctx.strokeStyle = it.stroke
          ctx.lineWidth = 1.15
          ctx.fillRect(-it.half, -it.half, it.half * 2, it.half * 2)
          ctx.strokeRect(-it.half, -it.half, it.half * 2, it.half * 2)
          ctx.restore()
        } else if (it.kind === 'core') {
          const p = proj(it.p)
          const isHoverCore = hoveredRef.current?.kind === 'core'
          const redPulse = shockRef.current.redPulse

          // Vermilion-carmine optical shockwave ring on click / STT toggle
          if (redPulse > 0.01) {
            const prog = 1 - redPulse
            ctx.strokeStyle = paint(pal.sttHi, redPulse * 0.9)
            ctx.lineWidth = 2.6 * redPulse + 0.7
            ctx.beginPath()
            ctx.arc(p.x, p.y, 12 + prog * scale * 1.12, 0, TAU)
            ctx.stroke()
          }

          // Tool-call & signal ripples
          ripples = ripples.filter((rp) => now - rp.t0 < 1500)
          for (const rp of ripples) {
            const k = (now - rp.t0) / 1500
            ctx.strokeStyle = paint(rp.kind === 'voice' ? pal.sttHi : pal.goldHi, (1 - k) * 0.65)
            ctx.lineWidth = 1.3
            ctx.beginPath()
            ctx.arc(p.x, p.y, 12 + k * scale * 0.82, 0, TAU)
            ctx.stroke()
          }

          // Single thin acoustic resonance ring driven directly by live microphone RMS
          if (sttBlend > 0.02) {
            const rms = clamp01(liveProps.micLevel)
            const ringR = 16 + rms * scale * 0.56 + sttBlend * 8
            ctx.strokeStyle = paint(pal.sttHi, (0.32 + rms * 0.58) * sttBlend)
            ctx.lineWidth = 1.35 + rms * 1.1
            ctx.beginPath()
            ctx.arc(p.x, p.y, ringR, 0, TAU)
            ctx.stroke()
          }

          // Core aura
          const coreCol = mixRgb(mixRgb(pal.sang, pal.dreamHi, dreamBlend * 0.8), pal.sttHi, sttBlend)
          const finalCol = mixRgb(coreCol, pal.frozenHi, frozenBlend * 0.85)
          const glowR = 24 + sttBlend * 26 + redPulse * 20 + heat * 14 + (isHoverCore ? 7 : 0)
          const g = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, glowR)
          g.addColorStop(0, paint(finalCol, (0.62 + sttBlend * 0.34) * (1 - frozenBlend * 0.7) * motherAlphaMul))
          g.addColorStop(1, paint(finalCol, 0))
          ctx.fillStyle = g
          ctx.beginPath()
          ctx.arc(p.x, p.y, glowR, 0, TAU)
          ctx.fill()

          // NEEDS YOU approval beacon ring
          if (liveProps.pendingApprovals > 0) {
            const pulse = 0.5 + 0.5 * Math.sin(tSec * 4.5)
            ctx.strokeStyle = paint(pal.lapis, 0.55 + pulse * 0.4)
            ctx.lineWidth = 2.0
            ctx.beginPath()
            ctx.arc(p.x, p.y, 15 + pulse * 5, 0, TAU)
            ctx.stroke()
          }

          // Backlit Ruby Glass Core Lens (no static text label inside the sphere!)
          const cr = 6.8 + sttBlend * 2.4 + (isHoverCore ? 1.0 : 0)
          const cg = ctx.createRadialGradient(p.x - cr * 0.3, p.y - cr * 0.3, 0.6, p.x, p.y, cr)
          cg.addColorStop(0, paint(pal.coreHot, 0.98 * motherAlphaMul))
          cg.addColorStop(0.42, paint(finalCol, 0.98 * motherAlphaMul))
          cg.addColorStop(1, paint(pal.coreDeep, 0.95 * motherAlphaMul))
          ctx.fillStyle = cg
          ctx.beginPath()
          ctx.arc(p.x, p.y, cr, 0, TAU)
          ctx.fill()
        } else if (it.kind === 'baby') {
          const p = proj(it.cam)
          const bot = it.bot
          const botRgb = satelliteRgb(bot, it.dna, pal)
          const outerRingRgb = bot.pigment ? mixRgb(goldHi, botRgb, 0.58) : goldHi
          const depthFactor = Math.max(0.58, Math.min(1.18, p.s))
          const br = (it.hovered ? 17.5 : 14) * depthFactor * it.scaleAnim
          const spinRate = bot.running ? 2.1 : 0.95
          const spin = tSec * spinRate * (1 - frozenBlend)

          ctx.save()
          ctx.translate(p.x, p.y)

          // Hover selection halo
          if (it.hovered) {
            ctx.strokeStyle = paint(botRgb, 0.7)
            ctx.lineWidth = 1.2
            ctx.setLineDash([3, 4])
            ctx.beginPath()
            ctx.arc(0, 0, br + 6, 0, TAU)
            ctx.stroke()
            ctx.setLineDash([])
          }

          // Click pulse ripple on this baby Armilla
          if (shockRef.current.botPulseId === bot.id && shockRef.current.botPulseT > 0.02) {
            const pt = shockRef.current.botPulseT
            ctx.strokeStyle = paint(botRgb, pt * 0.88)
            ctx.lineWidth = 1.8
            ctx.beginPath()
            ctx.arc(0, 0, br + (1 - pt) * 28, 0, TAU)
            ctx.stroke()
          }

          // Daily USD spend arc around mini rim (API bots only — local bots are free)
          if (!bot.isLocal && it.dna.spendRatio > 0.01) {
            const spendRgb = it.dna.spendRatio >= 0.9 ? pal.sang : pal.online
            ctx.strokeStyle = paint(spendRgb, it.hovered ? 0.95 : 0.72)
            ctx.lineWidth = 1.8
            ctx.beginPath()
            ctx.arc(0, 0, br + 3.5, -Math.PI / 2, -Math.PI / 2 + it.dna.spendRatio * TAU)
            ctx.stroke()
          }

          if (bot.ringGeometry === 'astrolabe') {
            // Astrolabe bezel + rotating sighting alidade
            ctx.strokeStyle = paint(botRgb, frozenBlend > 0.5 ? 0.35 : it.hovered ? 0.96 : 0.78)
            ctx.lineWidth = 1.35
            ctx.beginPath()
            ctx.arc(0, 0, br, 0, TAU)
            ctx.stroke()

            ctx.strokeStyle = paint(outerRingRgb, it.hovered ? 0.88 : 0.62)
            ctx.lineWidth = 1.0
            ctx.save()
            ctx.rotate(spin * 0.8)
            ctx.beginPath()
            ctx.ellipse(0, 0, br * 0.76, br * 0.52, 0, 0, TAU)
            ctx.stroke()
            ctx.strokeStyle = paint(pal.axis, 0.72)
            ctx.beginPath()
            ctx.moveTo(-br * 0.94, 0)
            ctx.lineTo(br * 0.94, 0)
            ctx.stroke()
            ctx.restore()
          } else {
            // Baby Armilla Ring 1 (Tilted outer ring)
            ctx.strokeStyle = paint(outerRingRgb, it.hovered ? 0.94 : 0.74)
            ctx.lineWidth = 1.25
            ctx.save()
            ctx.rotate(0.45 + Math.sin(spin * 0.5) * 0.15)
            ctx.beginPath()
            ctx.ellipse(0, 0, br, br * Math.max(0.28, Math.abs(Math.cos(spin))), 0, 0, TAU)
            ctx.stroke()
            ctx.restore()

            // Baby Armilla Ring 2 (Counter-rotating meridian ring)
            ctx.strokeStyle = paint(botRgb, frozenBlend > 0.5 ? 0.35 : it.hovered ? 0.96 : 0.72)
            ctx.lineWidth = 1.1
            ctx.save()
            ctx.rotate(-0.65)
            ctx.beginPath()
            ctx.ellipse(0, 0, br * 0.82, br * 0.82 * Math.max(0.24, Math.abs(Math.sin(spin * 1.3))), 0, 0, TAU)
            ctx.stroke()
            ctx.restore()

            // Keplerian third inner harmonic gimbal ring
            if (bot.ringGeometry === 'keplerian') {
              ctx.strokeStyle = paint(botRgb, frozenBlend > 0.5 ? 0.28 : it.hovered ? 0.9 : 0.6)
              ctx.lineWidth = 0.95
              ctx.save()
              ctx.rotate(1.15 - spin * 0.6)
              ctx.beginPath()
              ctx.ellipse(0, 0, br * 0.58, br * 0.58 * Math.max(0.26, Math.abs(Math.cos(spin * 1.7))), 0, 0, TAU)
              ctx.stroke()
              ctx.restore()
            }
          }

          // Micro Silver Polar Axis
          ctx.strokeStyle = paint(pal.axis, 0.55)
          ctx.lineWidth = 0.85
          ctx.beginPath()
          ctx.moveTo(-br * 0.42, -br * 0.95)
          ctx.lineTo(br * 0.42, br * 0.95)
          ctx.stroke()

          // Baby Core Glow + Pinpoint Jewel
          const coreRgb = frozenBlend > 0.5 ? pal.frozenHi : bot.exposure === 'internet-facing' && !bot.pigment ? pal.sang : botRgb
          const cg = ctx.createRadialGradient(0, 0, 0.5, 0, 0, br * 0.78)
          cg.addColorStop(0, paint(coreRgb, 0.9))
          cg.addColorStop(1, paint(coreRgb, 0))
          ctx.fillStyle = cg
          ctx.beginPath()
          ctx.arc(0, 0, br * 0.78, 0, TAU)
          ctx.fill()

          ctx.fillStyle = paint(frozenBlend > 0.5 ? pal.frozenHi : pal.finial, 0.96)
          ctx.beginPath()
          ctx.arc(0, 0, 2.7 * depthFactor * it.scaleAnim, 0, TAU)
          ctx.fill()

          // Crisp hover label underneath hovered satellite
          if (it.hovered) {
            ctx.fillStyle = paint(pal.ink, 0.94)
            ctx.font = '500 12px "IBM Plex Mono", ui-monospace, monospace'
            ctx.textAlign = 'center'
            ctx.fillText(`${bot.name} · ${botStatusLabel(bot)}`, 0, br + 20)
          }

          ctx.restore()
        }
      }

      // Signal comet lap on the horizon dial
      if (comet) {
        const k = (now - comet.t0) / 2400
        if (k >= 1) {
          comet = null
        } else {
          const u = comet.u0 + k * TAU
          for (let j = 0; j < 14; j++) {
            const uu = u - j * 0.035
            const p = proj(toCam({ x: RH * Math.cos(uu), y: 0, z: RH * Math.sin(uu) }))
            const r = Math.max(0.7, 4.5 - j * 0.3)
            ctx.fillStyle = paint(pal.arc, (p.z >= 0 ? 1 : 0.4) * (1 - j / 15))
            ctx.beginPath()
            ctx.arc(p.x, p.y, r, 0, TAU)
            ctx.fill()
          }
        }
      }

      // Pause Everything mechanical brass caliper lock
      if (snap.paused) {
        ctx.strokeStyle = paint(pal.sang, 0.86)
        ctx.lineWidth = 2.2
        for (const side of [-1, 1]) {
          const pA = proj(toCam({ x: side * (RH - 0.08), y: 0.14, z: 0 }))
          const pB = proj(toCam({ x: side * (RH + 0.09), y: 0, z: 0 }))
          const pC = proj(toCam({ x: side * (RH - 0.08), y: -0.14, z: 0 }))
          ctx.beginPath()
          ctx.moveTo(pA.x, pA.y)
          ctx.lineTo(pB.x, pB.y)
          ctx.lineTo(pC.x, pC.y)
          ctx.stroke()
        }
      }

      hitTargetsRef.current = hits
    }

    const stepPhysics = (now: number): boolean => {
      if (lastT == null) lastT = now
      const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000))
      lastT = now

      heat = Math.max(0, heat - dt / 6)
      const down = link === 'failed' || link === 'idle'
      const frozen = down || snapshotRef.current.paused
      const dreaming = !frozen && now < dreamActiveUntil
      const sttOn = !frozen && propsRef.current.voicePhase !== 'off'
      const hoveredBotId = hoveredRef.current?.kind === 'bot' ? hoveredRef.current.id : null

      frozenBlend = lerp(frozenBlend, frozen ? 1 : 0, Math.min(1, dt * 4))
      dreamBlend = lerp(dreamBlend, dreaming ? 1 : 0, Math.min(1, dt * 3.5))
      sttBlend = lerp(sttBlend, sttOn ? 1 : 0, Math.min(1, dt * 6))
      motherDim = lerp(motherDim, hoveredBotId ? 1 : 0, Math.min(1, dt * 7))

      shockRef.current.redPulse = Math.max(0, shockRef.current.redPulse - dt * 1.45)
      shockRef.current.botPulseT = Math.max(0, shockRef.current.botPulseT - dt * 1.6)

      let targetVel = frozen
        ? 0
        : link !== 'connected'
          ? VEL_LINKING
          : dreaming
            ? VEL_DREAM
            : VEL_IDLE + (VEL_WORK - VEL_IDLE) * heat
      if (sttOn) targetVel = Math.max(targetVel, VEL_STT_MIN)
      vel = lerp(vel, targetVel, Math.min(1, dt * 2.8))
      skyAngle += vel * dt
      innerAngle += vel * 1.55 * dt

      const scaleStep = dt / (UNFOLD_MS / 1000)
      let anyAnimatingScale = false
      for (const anim of botAnims.values()) {
        if (anim.scale !== anim.targetScale) {
          anyAnimatingScale = true
          if (anim.scale < anim.targetScale) anim.scale = Math.min(anim.targetScale, anim.scale + scaleStep)
          else anim.scale = Math.max(anim.targetScale, anim.scale - scaleStep)
        }
        if (!frozen && anim.bot.id !== hoveredBotId) {
          anim.phase = (anim.phase + anim.dna.angularSpeed * dt) % TAU
        }
      }

      snapshotRef.current.core.heat = heat
      snapshotRef.current.link =
        link === 'connected'
          ? 'connected'
          : link === 'connecting' || link === 'reconnecting'
            ? 'linking'
            : link === 'failed'
              ? 'failed'
              : 'idle'

      return (
        dragRef.current.active ||
        hoveredRef.current !== null ||
        replayRef.current.active ||
        sttOn ||
        shockRef.current.redPulse > 0.01 ||
        shockRef.current.botPulseT > 0.01 ||
        anyAnimatingScale
      )
    }

    const tick = (now: number): void => {
      const interactionActive = stepPhysics(now)
      draw(now)

      const delay = nextFrameDelay({
        heat,
        transients: ripples.length > 0 || comet !== null || interactionActive,
        focused: document.hasFocus()
      })
      if (delay === 0) raf = requestAnimationFrame(tick)
      else pace = setTimeout(() => (raf = requestAnimationFrame(tick)), delay)
    }

    // ── telemetry bindings ──
    const b = window.beacon
    const unsubs: (() => void)[] = []
    if (b) {
      void b.connection
        .status()
        .then((s) => {
          link = s.state
          limited = s.role === 'limited'
          snapshotRef.current.limited = limited
          loadOwnerTelemetry()
        })
        .catch(() => undefined)
      unsubs.push(
        b.connection.onStatus((s) => {
          link = s.state
          const was = limited
          limited = s.role === 'limited'
          snapshotRef.current.limited = limited
          if (was !== limited) loadOwnerTelemetry()
        })
      )
      unsubs.push(
        b.chat.onStream((f) => {
          if (f.kind === 'delta') bump(0.25)
          else if (f.kind === 'tool_start') {
            bump(0.5)
            ripple('tool')
          } else if (f.kind === 'done') bump(0.1)
        })
      )
      unsubs.push(
        b.events.onGateway((ev) => {
          bump(0.35)
          const cat = categorize(ev.type)
          if (cat === 'tool') ripple('tool')
          if (cat === 'signal') comet = { t0: performance.now(), u0: hourU(hourOf(ev.ts)) }
          if (ev.type.toLowerCase().includes('dream') || ev.type.toLowerCase().includes('sentinel')) {
            dreamActiveUntil = performance.now() + DREAM_WINDOW_MS
          }
          dialHours.push(hourOf(ev.ts))
          if (dialHours.length > 64) dialHours = dialHours.slice(-64)
          snapshotRef.current.growth.hourlyActivity = buildHourlyActivity(dialHours)
        })
      )
      void b.events
        .recent(64)
        .then((rows) => {
          const dayAgo = Date.now() - 24 * 3600 * 1000
          dialHours = rows
            .map((r) => eventRowTs(r.timestamp))
            .filter((t) => t >= dayAgo)
            .map(hourOf)
          snapshotRef.current.growth.hourlyActivity = buildHourlyActivity(dialHours)
          syncSnapshotUi()
        })
        .catch(() => undefined)

      const loadSessions = (): void => {
        void b.sessions
          .list()
          .then((rows) => {
            const cutoff = Date.now() - HOT_MS
            const mapped: ArmillaSessionNode[] = rows
              .slice()
              .sort((a, b2) => (b2.lastActive ?? 0) - (a.lastActive ?? 0))
              .slice(0, 8)
              .map((s) => ({
                id: s.id,
                title: s.title || s.id,
                hot: (s.lastActive ?? 0) >= cutoff,
                kind: 'chat'
              }))
            snapshotRef.current.sessions = mapped
            syncSnapshotUi()
            if (reduced) draw(performance.now())
          })
          .catch(() => undefined)
      }
      loadSessions()
      const iv = setInterval(loadSessions, 60_000)
      unsubs.push(() => clearInterval(iv))
      const ownerIv = setInterval(loadOwnerTelemetry, 120_000)
      unsubs.push(() => clearInterval(ownerIv))
    }

    if (reduced) draw(performance.now())
    else raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(pace)
      themeObs.disconnect()
      unsubs.forEach((u) => u())
    }
  }, [])

  const toViewBox = (clientX: number, clientY: number): [number, number] | null => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return [((clientX - rect.left) / rect.width) * VB_W, ((clientY - rect.top) / rect.height) * VB_H]
  }

  const pickHit = (vx: number, vy: number): HitTarget | null => {
    // Strictly prioritize baby Armillas (bots) over every other target, then satellites, then core.
    const list = hitTargetsRef.current
    let bestBot: HitTarget | null = null
    let bestBotDist = Infinity
    for (const t of list) {
      if (t.kind !== 'bot') continue
      const d = Math.hypot(vx - t.x, vy - t.y)
      if (d <= t.r && d < bestBotDist) {
        bestBot = t
        bestBotDist = d
      }
    }
    if (bestBot) return bestBot

    for (let i = list.length - 1; i >= 0; i--) {
      const t = list[i]
      if (t.kind === 'core' || t.kind === 'bot') continue
      const dx = vx - t.x
      const dy = vy - t.y
      if (dx * dx + dy * dy <= t.r * t.r) return t
    }
    const core = list.find((t) => t.kind === 'core')
    if (core) {
      const dx = vx - core.x
      const dy = vy - core.y
      if (dx * dx + dy * dy <= core.r * core.r) return core
    }
    return null
  }

  const activateTarget = (hit: HitTarget, shiftKey: boolean): void => {
    const p = propsRef.current
    if (hit.kind === 'core') {
      shockRef.current.redPulse = 1
      if (p.pendingApprovals > 0 && p.onOpenApprovals) {
        p.onOpenApprovals()
      } else if (p.onVoiceToggle) {
        p.onVoiceToggle()
      } else {
        p.onOpenView?.('config')
      }
      return
    }
    if (hit.kind === 'bot') {
      shockRef.current.botPulseId = hit.id
      shockRef.current.botPulseT = 1
      if (shiftKey && p.onOpenSession) {
        p.onOpenSession(botSessionId(hit.id))
      } else if (p.onOpenBot) {
        p.onOpenBot(hit.id)
      } else if (p.onOpenView) {
        p.onOpenView('bots')
      } else {
        p.onOpenSession?.(botSessionId(hit.id))
      }
      return
    }
    if (hit.kind === 'session') {
      p.onOpenSession?.(hit.id)
      return
    }
    if (hit.kind === 'cron') {
      p.onOpenView?.('loop-manager')
      return
    }
    if (hit.kind === 'pillar') {
      p.onOpenView?.('blackboard')
      return
    }
    if (hit.kind === 'handoff') {
      p.onOpenView?.('handoffs')
    }
  }

  const complications = buildComplications(snapshotUi)
  const earnedCount = complications.filter((c) => c.earned).length

  return (
    <div style={{ padding: '14px 16px 8px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, position: 'relative' }}>
      <div className="armilla-header-row" ref={menuWrapRef}>
        <div className="armilla-head">CODEX ARMILLA · SANTUCCI</div>
        <button
          type="button"
          className="armilla-menu-trigger"
          aria-label="Observatory options"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          title="Observatory options (frame, complications, replay, plate)"
          onClick={() => setMenuOpen((v) => !v)}
        >
          ···
        </button>

        {menuOpen && (
          <div className="armilla-popover" role="menu" aria-label="Observatory options">
            <div className="armilla-popover-section">
              <div className="armilla-popover-label">Instrument frame</div>
              <div className="armilla-frame-group" role="group" aria-label="Instrument frame">
                {(['santucci', 'keplerian', 'astrolabe'] as InstrumentFrame[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={`armilla-frame-opt${frame === f ? ' active' : ''}`}
                    aria-pressed={frame === f}
                    onClick={() => selectFrame(f)}
                  >
                    {f === 'santucci' ? 'Santucci' : f === 'keplerian' ? 'Keplerian' : 'Astrolabe'}
                  </button>
                ))}
              </div>
            </div>

            <div className="armilla-popover-divider" />

            <button
              type="button"
              role="menuitem"
              className="armilla-popover-item"
              aria-expanded={complicationsOpen}
              onClick={() => setComplicationsOpen((v) => !v)}
            >
              <span>Complications ({earnedCount}/{complications.length})</span>
              <span className="armilla-popover-chevron">{complicationsOpen ? '▴' : '▾'}</span>
            </button>

            {complicationsOpen && (
              <div className="armilla-complications" role="region" aria-label="Armilla complications">
                {complications.map((c) => (
                  <div key={c.id} className={`armilla-comp-row${c.earned ? ' earned' : ''}`}>
                    <div className="armilla-comp-head">
                      <span>
                        {c.earned ? '◆' : '◇'} {c.title}
                      </span>
                      <span className="armilla-comp-zone">{c.zone}</span>
                    </div>
                    <div className="armilla-comp-sub">{c.earned ? c.detail : c.blueprint}</div>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              role="menuitem"
              className="armilla-popover-item"
              disabled={replaying}
              onClick={() => {
                startReplay()
                setMenuOpen(false)
              }}
            >
              <span>{replaying ? 'Replaying Day 1 → Today…' : 'Replay Day 1 → Today'}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="armilla-popover-item"
              onClick={() => {
                exportZeroPiiPlate()
                setMenuOpen(false)
              }}
            >
              <span>Export Zero-PII Plate (.png)</span>
            </button>
          </div>
        )}
      </div>

      <div className="armilla-cap">
        Click the core to pulse crimson &amp; start Voice, click an orbiting bot to open its page, or drag to tilt.
        Nothing moves unless something is true.
      </div>
      <canvas
        ref={canvasRef}
        className="armilla-canvas"
        role="img"
        aria-label="Codex Armilla — telemetry-driven armillary instrument"
        onContextMenu={(e) => {
          e.preventDefault()
          setMenuOpen(true)
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          dragRef.current = {
            active: true,
            sx: e.clientX,
            sy: e.clientY,
            syaw: poseRef.current.yaw,
            spitch: poseRef.current.pitch,
            dist: 0
          }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (dragRef.current.active) {
            const dx = e.clientX - dragRef.current.sx
            const dy = e.clientY - dragRef.current.sy
            dragRef.current.dist = Math.max(dragRef.current.dist, Math.hypot(dx, dy))
            if (dragRef.current.dist >= 6) {
              poseRef.current.yaw = dragRef.current.syaw + dx * 0.0075
              poseRef.current.pitch = Math.max(-0.95, Math.min(0.95, dragRef.current.spitch + dy * 0.007))
            }
            return
          }
          const pt = toViewBox(e.clientX, e.clientY)
          if (!pt) return
          const hit = pickHit(pt[0], pt[1])
          hoveredRef.current = hit
          setWhisper(hit ? `${hit.label} · ${hit.sublabel}` : '')
          e.currentTarget.style.cursor = hit ? 'pointer' : 'grab'
        }}
        onPointerUp={(e) => {
          if (e.button !== 0) return
          const wasDrag = dragRef.current.dist >= 6
          dragRef.current.active = false
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId)
          }
          if (!wasDrag) {
            const pt = toViewBox(e.clientX, e.clientY)
            if (pt) {
              const hit = pickHit(pt[0], pt[1])
              if (hit) activateTarget(hit, e.shiftKey)
            }
          }
        }}
        onPointerCancel={(e) => {
          dragRef.current.active = false
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId)
          }
        }}
        onPointerLeave={() => {
          hoveredRef.current = null
          setWhisper('')
        }}
        onDoubleClick={() => {
          poseRef.current = { yaw: BASE_YAW, pitch: BASE_PITCH }
        }}
      />

      <div style={whisperStyle} aria-live="polite">
        {exportNotice || whisper || '\u00A0'}
      </div>

      {/* Keyboard-accessible mirror for core + live bots */}
      <div className="sr-only" role="region" aria-label="Armilla interactive targets">
        <button
          type="button"
          onClick={() => (pendingApprovals > 0 && onOpenApprovals ? onOpenApprovals() : onVoiceToggle?.())}
        >
          {pendingApprovals > 0 ? `Review ${pendingApprovals} pending approvals` : 'Toggle Beacon Voice'}
        </button>
        {snapshotUi.bots
          .filter((bot) => bot.enabled && !bot.paused)
          .map((bot) => (
            <button key={bot.id} type="button" onClick={() => (onOpenBot ? onOpenBot(bot.id) : onOpenView?.('bots'))}>
              Open bot page for {bot.name}
            </button>
          ))}
      </div>
    </div>
  )
}
