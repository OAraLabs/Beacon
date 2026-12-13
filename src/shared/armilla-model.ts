// Armilla v2 — "Living Orrery" shared data model & deterministic orbital math.
// Pure TypeScript (no React, no DOM, no Node) so headless smokes pin every invariant and
// Beacon iOS can mirror the exact formulas in Swift.
//
// Contract: "Nothing moves unless something is true."
// Privacy guarantee: buildZeroPiiColophon() consumes ONLY aggregate counts — never names,
// paths, hostnames, model strings, or prompts.

import type { BotArmillaGeometry, BotArmillaPigment } from './bots'

export type ArmillaLinkState = 'connected' | 'linking' | 'idle' | 'failed'
export type ArmillaVoicePhase = 'off' | 'listening' | 'capturing' | 'processing' | 'speaking'
export type InstrumentFrame = 'santucci' | 'keplerian' | 'astrolabe'
export type BotMetalToken = 'geo' | 'lapis' | 'online' | 'sang' | 'ink3'

export const ARMILLA_FRAME_KEY = 'armilla:frame'

export interface ArmillaSessionNode {
  id: string
  title: string
  hot: boolean
  kind: 'chat' | 'acp'
}

export interface ArmillaBotSatellite {
  id: string
  name: string
  group?: string | null
  exposure: 'internal' | 'internet-facing' | 'unknown'
  enabled: boolean
  paused: boolean
  running?: boolean
  needsApproval?: boolean
  spendUsed: number
  spendCap: number
  tenureDays: number
  pinned?: boolean
  metal?: BotMetalToken
  /** Optional display-only Codex pigment from bot tags (`armilla:<pigment>`). */
  pigment?: BotArmillaPigment
  /** Optional display-only ring geometry from bot tags (`ring:<geometry>`). */
  ringGeometry?: BotArmillaGeometry
  /** True when the bot runs on a local backend (free, no USD budget). */
  isLocal?: boolean
}

export interface ArmillaCronOrbit {
  id: string
  name: string
  schedule: string
  intervalSec: number
  nextRunMs: number
  botId?: string
}

export interface ArmillaPillarSigil {
  id: string
  name: string
  healthy: boolean
  running: boolean
  missionProgress?: number
}

export interface ArmillaIntegrationTick {
  id: string
  name: string
  kind: 'mcp' | 'plugin'
  lastActiveMs?: number
}

export interface ArmillaNodeStar {
  id: string
  healthy: boolean
}

export interface ArmillaGrowthHistory {
  firstSeenMs?: number
  memoryCount: number
  dreamCount: number
  gymTrained: boolean
  missionsShipped: number
  /** 24-element array (hours 0..23) normalized 0..1 from real local signal timestamps. */
  hourlyActivity: number[]
}

export interface ArmillaSnapshot {
  link: ArmillaLinkState
  paused: boolean
  limited: boolean
  everydayMode: boolean
  core: {
    heat: number
    voicePhase: ArmillaVoicePhase
    micRms: number
    pendingApprovals: number
  }
  sessions: ArmillaSessionNode[]
  bots: ArmillaBotSatellite[]
  crons: ArmillaCronOrbit[]
  pillars: ArmillaPillarSigil[]
  integrations: ArmillaIntegrationTick[]
  nodes: ArmillaNodeStar[]
  handoffs: { active: boolean; count: number }
  growth: ArmillaGrowthHistory
}

export interface BotOrbitalDNA {
  id: string
  orbitRadius: number
  inclination: number
  ascendingNode: number
  phase0: number
  angularSpeed: number
  miniScale: number
  /** 2 rings for a brand-new bot, up to 4 finer concentric rings with tenure. */
  engravingRings: number
  spendRatio: number
  metalToken: BotMetalToken
  lod: 'full' | 'moonlet'
}

export interface CronOrbitSpec {
  /** Radius relative to unit sphere (sits on/outside the 1.30 horizon band). */
  radius: number
  /** Continuous orbital angular velocity in rad/s (brisk for 5m jobs, stately for weekly). */
  angularSpeed: number
  cadenceLabel: string
}

export interface ArmillaComplication {
  id: string
  title: string
  zone: string
  earned: boolean
  detail: string
  blueprint: string
}

export const TAU = Math.PI * 2

/** Deterministic 32-bit djb2 hash matching ArmillaGeometry.longitude on iOS. */
export function djb2(text: string): number {
  let h = 5381
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h + text.charCodeAt(i)) | 0
  }
  return h >>> 0
}

/** Stable longitude in [0, 2π) — identical across refreshes, Desktop, and iOS. */
export function longitudeOf(id: string): number {
  return ((djb2(id) % 3600) / 3600) * TAU
}

/** Estimate the repeat interval in seconds for a standard 5-field cron expression.
 *  Falls back to 3600s (hourly) when an expression is non-standard or empty. */
export function cronIntervalSeconds(expr: string): number {
  const clean = expr.trim()
  if (!clean) return 3600
  if (clean === '@hourly') return 3600
  if (clean === '@daily' || clean === '@midnight') return 86_400
  if (clean === '@weekly') return 604_800
  if (clean === '@monthly') return 2_592_000
  const parts = clean.split(/\s+/)
  if (parts.length !== 5) return 3600
  const [min, hr, dom, _mon, dow] = parts

  // Every minute or every N minutes
  if (hr === '*' && dom === '*' && dow === '*') {
    if (min === '*' || min === '*/1') return 60
    const mStep = /^\*\/(\d+)$/.exec(min)
    if (mStep) {
      const n = Math.max(1, Math.min(60, Number(mStep[1])))
      return n * 60
    }
    if (/^\d+(,\d+)+$/.test(min)) {
      const count = min.split(',').length
      return Math.max(60, Math.round(3600 / count))
    }
    return 3600
  }

  // Every N hours
  if (dom === '*' && dow === '*') {
    const hStep = /^\*\/(\d+)$/.exec(hr)
    if (hStep) {
      const n = Math.max(1, Math.min(24, Number(hStep[1])))
      return n * 3600
    }
    if (/^\d+(,\d+)+$/.test(hr)) {
      const count = hr.split(',').length
      return Math.max(3600, Math.round(86_400 / count))
    }
    return 86_400
  }

  // Specific days of week
  if (dom === '*' && dow !== '*') {
    if (dow === '1-5') return Math.round((7 / 5) * 86_400)
    if (/^\d+(,\d+)+$/.test(dow)) {
      const count = Math.max(1, dow.split(',').length)
      return Math.round((7 / count) * 86_400)
    }
    return 604_800
  }

  // Monthly
  if (dom !== '*') return 2_592_000
  return 86_400
}

/** Continuous logarithmic mapping from cron interval → orbital track & speed.
 *  Zero rigid buckets: a 5m routine rides a brisk inner track; a daily routine glides outer. */
export function cronOrbitSpec(intervalSec: number): CronOrbitSpec {
  const clamped = Math.max(60, Math.min(2_592_000, intervalSec))
  const logMin = Math.log(60)
  const logMax = Math.log(2_592_000)
  const t = (Math.log(clamped) - logMin) / (logMax - logMin) // 0 = 1m, 1 = 30d

  const radius = 1.18 + t * 0.22 // 1.18..1.40 around the 1.30 horizon band
  // Period on screen: ~18s for 1m cron, ~45s for 15m, ~95s for hourly, ~240s for daily/weekly.
  const visualPeriodSec = 18 * Math.pow(16, t)
  const angularSpeed = TAU / visualPeriodSec

  let cadenceLabel: string
  if (clamped < 3600) {
    const m = Math.max(1, Math.round(clamped / 60))
    cadenceLabel = m === 1 ? 'every 1m' : `every ${m}m`
  } else if (clamped < 86_400) {
    const h = Math.round(clamped / 3600)
    cadenceLabel = h === 1 ? 'hourly' : `every ${h}h`
  } else if (clamped < 604_800) {
    cadenceLabel = 'daily'
  } else if (clamped < 2_592_000) {
    cadenceLabel = 'weekly'
  } else {
    cadenceLabel = 'monthly'
  }

  return { radius, angularSpeed, cadenceLabel }
}

/** Deterministic orbital DNA for every bot — zero hard cutoffs; Solar-System LOD decides
 *  whether a bot renders as a full 3D mini-Armilla or a moonlet that blooms on wake/hover. */
export function botOrbitalDNA(bot: ArmillaBotSatellite, index: number, total: number): BotOrbitalDNA {
  const h = djb2(bot.id)
  const groupHash = bot.group ? djb2(bot.group) : h

  // Priority bots always render as full 3D mini-Armillas; quieter outer bots beyond 6
  // become delicate moonlets grouped along their group's orbital belt until hovered or active.
  const isPriority = Boolean(bot.running || bot.needsApproval || bot.pinned || (bot.enabled && index < 6))
  const lod: 'full' | 'moonlet' = isPriority ? 'full' : 'moonlet'

  // Distribute orbits cleanly outward as fleet size grows — no colliding slots.
  const tier = Math.floor(index / 6)
  const baseRadius = lod === 'full' ? 1.44 + (index % 6) * 0.065 : 1.72 + tier * 0.1 + ((h % 100) / 100) * 0.14
  // Group members share a gentle inclination family so groups read like planetary families.
  const groupTilt = (((groupHash % 1000) / 1000) - 0.5) * 0.55
  const exposureBias = bot.exposure === 'internet-facing' ? 0.14 : -0.05
  const inclination = Math.max(-0.62, Math.min(0.62, groupTilt + exposureBias))

  const ascendingNode = (((h >>> 8) % 3600) / 3600) * TAU
  const slotSpread = total > 0 ? (index / Math.max(1, total)) * TAU : 0
  const phase0 = (slotSpread + (((h % 360) / 360) * 0.45)) % TAU

  // Inner orbits move slightly faster (Keplerian feel), paused/disabled bots drift gently.
  const baseSpeed = TAU / (42 + (baseRadius - 1.4) * 58)
  const angularSpeed = bot.running ? baseSpeed * 1.9 : bot.enabled && !bot.paused ? baseSpeed : baseSpeed * 0.28

  const spendRatio = bot.spendCap > 0 ? Math.max(0, Math.min(1, bot.spendUsed / bot.spendCap)) : 0
  const tenureBonus = Math.min(2, Math.floor(Math.max(0, bot.tenureDays) / 30))
  const engravingRings = 2 + tenureBonus // 2..4 concentric rings earned by tenure
  const miniScale = lod === 'full' ? 0.21 + (bot.pinned ? 0.03 : 0) + tenureBonus * 0.012 : 0.11

  const defaultMetal: BotMetalToken =
    bot.exposure === 'internet-facing' ? 'sang' : bot.enabled ? 'geo' : 'ink3'
  const metalToken: BotMetalToken = bot.metal ?? defaultMetal

  return {
    id: bot.id,
    orbitRadius: baseRadius,
    inclination,
    ascendingNode,
    phase0,
    angularSpeed,
    miniScale,
    engravingRings,
    spendRatio,
    metalToken,
    lod
  }
}

/** Dynamic camera framing: breathes smoothly outward as bots and loops grow so larger
 *  organisms feel visibly grander instead of clipping or crowding. */
export function cameraScaleForFleet(botCount: number, cronCount: number): number {
  const load = Math.max(0, botCount) + Math.max(0, cronCount) * 0.25
  if (load <= 1) return 1.0
  if (load <= 4) return 1.0 - (load - 1) * 0.04 // 1.00 -> 0.88
  const extra = Math.min(16, load - 4)
  return Math.max(0.68, 0.88 - extra * 0.0125)
}

/** Normalize raw 24-hour event timestamps into a 24-slot circadian activity curve (0..1). */
export function buildHourlyActivity(hours: number[]): number[] {
  const buckets = new Array<number>(24).fill(0)
  for (const h of hours) {
    const idx = ((Math.floor(h) % 24) + 24) % 24
    buckets[idx] += 1
  }
  const peak = Math.max(1, ...buckets)
  return buckets.map((count) => (count === 0 ? 0 : Math.min(1, count / peak)))
}

/** Earned horological complications + quiet unbuilt architectural blueprints. */
export function buildComplications(snapshot: ArmillaSnapshot): ArmillaComplication[] {
  const activeBots = snapshot.bots.filter((b) => b.enabled).length
  const totalBots = snapshot.bots.length
  const activeLoops = snapshot.crons.length
  const activePillars = snapshot.pillars.filter((p) => p.running || p.healthy).length
  const circadianHours = snapshot.growth.hourlyActivity.filter((v) => v > 0).length

  return [
    {
      id: 'prime-sphere',
      title: 'Prime Sphere',
      zone: 'Core & Inner',
      earned: snapshot.link === 'connected' || snapshot.sessions.length > 0,
      detail: snapshot.sessions.length > 0 ? `${snapshot.sessions.length} active session${snapshot.sessions.length === 1 ? '' : 's'}` : 'Connected observatory',
      blueprint: 'Connect to Prometheus to ignite the primary Santucci sphere.'
    },
    {
      id: 'circadian-dial',
      title: 'Circadian Horizon Arc',
      zone: '24h Stand',
      earned: circadianHours >= 3,
      detail: `${circadianHours} active hour${circadianHours === 1 ? '' : 's'} etched today`,
      blueprint: 'Use Prometheus across the day to etch your working hours into the 24h dial.'
    },
    {
      id: 'bot-epicycles',
      title: 'Bot Epicycles',
      zone: 'Outer Orbit',
      earned: totalBots > 0,
      detail: `${activeBots} active · ${totalBots} total`,
      blueprint: 'Create a declarative bot to launch an orbiting 3D mini-Armilla.'
    },
    {
      id: 'cadence-loops',
      title: 'Cadence Loops',
      zone: 'Horizon Tracks',
      earned: activeLoops > 0,
      detail: `${activeLoops} armed routine${activeLoops === 1 ? '' : 's'}`,
      blueprint: 'Schedule a routine to park a cadence diamond on its true interval ring.'
    },
    {
      id: 'memory-starfield',
      title: 'Equatorial Starfield',
      zone: 'Inner Volume',
      earned: snapshot.growth.memoryCount > 0 || snapshot.growth.dreamCount > 0,
      detail: `${snapshot.growth.dreamCount} dreams · ${snapshot.growth.memoryCount} memory nodes`,
      blueprint: 'Build durable memory and Sentinel dreams to weave the equatorial starfield.'
    },
    {
      id: 'gym-tourbillon',
      title: 'OAra Gym Tourbillon',
      zone: 'Inner Ring',
      earned: snapshot.growth.gymTrained,
      detail: 'Local fine-tuned model etched',
      blueprint: 'Train a local checkpoint in OAra Gym to unlock the inner tourbillon ring.'
    },
    {
      id: 'blackboard-pillar',
      title: 'Blackboard Meridian Sigil',
      zone: 'Outer Meridian',
      earned: activePillars > 0 || snapshot.growth.missionsShipped > 0,
      detail: activePillars > 0 ? `${activePillars} active pillar` : `${snapshot.growth.missionsShipped} missions`,
      blueprint: 'Connect an OAra Blackboard pillar to anchor its sigil on the outer meridian.'
    },
    {
      id: 'mcp-bezel',
      title: 'MCP Compass Bezel',
      zone: 'Outer Rim',
      earned: snapshot.integrations.length > 0,
      detail: `${snapshot.integrations.length} server${snapshot.integrations.length === 1 ? '' : 's'} milled`,
      blueprint: 'Attach an MCP server or plugin to mill compass ticks onto the outer bezel.'
    }
  ]
}

/** Zero-PII engraved colophon for Observatory Plate exports.
 *  SECURITY / PRIVACY INVARIANT: Receives ONLY aggregate counts — never names, paths,
 *  hostnames, model identifiers, or prompt text. */
export function buildZeroPiiColophon(snapshot: ArmillaSnapshot): string {
  const parts: string[] = ['ARMILLA PLATE']
  if (snapshot.bots.length > 0) {
    parts.push(`${snapshot.bots.length} ${snapshot.bots.length === 1 ? 'BOT' : 'BOTS'}`)
  }
  if (snapshot.crons.length > 0) {
    parts.push(`${snapshot.crons.length} ${snapshot.crons.length === 1 ? 'LOOP' : 'LOOPS'}`)
  }
  if (snapshot.pillars.length > 0) {
    parts.push(`${snapshot.pillars.length} ${snapshot.pillars.length === 1 ? 'PILLAR' : 'PILLARS'}`)
  }
  if (snapshot.nodes.length > 0) {
    parts.push(`${snapshot.nodes.length} ${snapshot.nodes.length === 1 ? 'NODE' : 'NODES'}`)
  }
  if (snapshot.growth.dreamCount > 0) {
    parts.push(`${snapshot.growth.dreamCount} ${snapshot.growth.dreamCount === 1 ? 'DREAM' : 'DREAMS'}`)
  }
  if (snapshot.integrations.length > 0) {
    parts.push(`${snapshot.integrations.length} ${snapshot.integrations.length === 1 ? 'TOOL' : 'TOOLS'}`)
  }
  parts.push('LOCAL-FIRST')
  return parts.join(' · ')
}

/** Parse persisted InstrumentFrame safely. */
export function parseInstrumentFrame(raw: unknown): InstrumentFrame {
  if (raw === 'keplerian' || raw === 'astrolabe' || raw === 'santucci') return raw
  return 'santucci'
}

export function emptyArmillaSnapshot(): ArmillaSnapshot {
  return {
    link: 'idle',
    paused: false,
    limited: false,
    everydayMode: false,
    core: { heat: 0, voicePhase: 'off', micRms: 0, pendingApprovals: 0 },
    sessions: [],
    bots: [],
    crons: [],
    pillars: [],
    integrations: [],
    nodes: [],
    handoffs: { active: false, count: 0 },
    growth: {
      memoryCount: 0,
      dreamCount: 0,
      gymTrained: false,
      missionsShipped: 0,
      hourlyActivity: new Array<number>(24).fill(0)
    }
  }
}
