// Routines — human-friendly starter templates and schedule wording over Prometheus's /api/cron.
// Pure (no React, no Electron) so renderer panels and headless smokes share one source of truth.
//
// IMPORTANT: Prometheus /api/cron executes `command` in a shell vetted by SecurityGate at system
// trust (not natural-language prompts — scheduled LLM prompts live on Bots). Every starter command
// below is a real built-in Prometheus CLI job that passes SecurityGate out of the box.

export interface RoutineTemplate {
  id: string
  /** Default cron job slug (short, lowercase, no spaces). */
  name: string
  /** Display title on the starter card. */
  label: string
  /** Plain-English cadence shown on the card. */
  cadence: string
  /** Standard 5-field cron expression. */
  schedule: string
  /** One-sentence explanation of what the routine does. */
  summary: string
  /** Built-in Prometheus CLI command executed when the routine fires. */
  command: string
  /** Optional prerequisite shown honestly on the card (e.g. Telegram config). */
  requires?: string
}

export const ROUTINE_TEMPLATES: readonly RoutineTemplate[] = [
  {
    id: 'db-snapshot',
    name: 'db-snapshot',
    label: 'Nightly DB Snapshot',
    cadence: 'Daily · 03:00',
    schedule: '0 3 * * *',
    summary: 'Takes point-in-time consistent SQLite snapshots of your chats and memory under ~/.prometheus/db-snapshots.',
    command: 'python3 -m prometheus.jobs.db_snapshot'
  },
  {
    id: 'daily-briefing',
    name: 'daily-briefing',
    label: 'Daily Morning Briefing',
    cadence: 'Daily · 08:00',
    schedule: '0 8 * * *',
    summary: 'Fetches world and market headlines, summarizes them with your primary model, and sends the briefing to Telegram.',
    command: 'python3 -m prometheus.jobs.daily_briefing',
    requires: 'Requires Telegram configured in prometheus.yaml.'
  },
  {
    id: 'weekly-doctor',
    name: 'weekly-doctor',
    label: 'Weekly Health Check',
    cadence: 'Mon · 09:00',
    schedule: '0 9 * * 1',
    summary: 'Runs Prometheus diagnostics across config, model connectivity, web server, and data directories.',
    command: 'python3 -m prometheus doctor'
  },
  {
    id: 'memory-check',
    name: 'memory-check',
    label: 'Weekly Memory Audit',
    cadence: 'Sun · 09:30',
    schedule: '30 9 * * 0',
    summary: 'Dry-run report of stale memory facts and wiki pages without modifying anything.',
    command: 'python3 -m prometheus memory-repair'
  },
  {
    id: 'retention-preview',
    name: 'retention-preview',
    label: 'Weekly Retention Preview',
    cadence: 'Sun · 10:00',
    schedule: '0 10 * * 0',
    summary: 'Dry-run preview of old forgotten chats and logs eligible for cleanup without deleting anything.',
    command: 'python3 -m prometheus retention'
  }
]

/** True when a starter routine is already configured on Prometheus (by name or exact command). */
export function isRoutineTemplateInstalled(
  tpl: Pick<RoutineTemplate, 'name' | 'command'>,
  jobs: readonly { name: string; command: string }[]
): boolean {
  return jobs.some((j) => j.name === tpl.name || j.command.trim() === tpl.command)
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** Turn common 5-field cron expressions into readable cadence text; falls back to the raw string. */
export function humanizeCron(expr: string | null | undefined): string {
  const raw = (expr ?? '').trim()
  if (!raw) return ''
  const parts = raw.split(/\s+/)
  if (parts.length !== 5) return raw
  const [min, hr, dom, mon, dow] = parts
  if (dom === '*' && mon === '*') {
    const everyMin = /^\*\/(\d+)$/.exec(min)
    if (everyMin && hr === '*' && dow === '*') return `Every ${everyMin[1]}m`
    const everyHr = /^\*\/(\d+)$/.exec(hr)
    if (min === '0' && everyHr && dow === '*') return `Every ${everyHr[1]}h`
    if (/^\d+$/.test(min) && /^\d+$/.test(hr)) {
      const clock = `${pad2(Number(hr))}:${pad2(Number(min))}`
      if (dow === '*') return `Daily · ${clock}`
      if (/^[0-6]$/.test(dow)) return `${WEEKDAYS[Number(dow)]} · ${clock}`
      if (dow === '1-5') return `Weekdays · ${clock}`
    }
  }
  return raw
}
