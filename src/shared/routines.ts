// Routines — human-friendly starter templates and schedule wording over Prometheus's /api/cron.
// Pure (no React, no Electron) so renderer panels and headless smokes share one source of truth.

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
  /** Starter prompt/command sent when the routine fires. */
  command: string
}

export const ROUTINE_TEMPLATES: readonly RoutineTemplate[] = [
  {
    id: 'morning-brief',
    name: 'morning-brief',
    label: 'Morning Brief',
    cadence: 'Daily · 07:30',
    schedule: '30 7 * * *',
    summary: 'Summarize overnight runs, pending approvals, and priorities for the day.',
    command: 'Prepare a concise morning brief: overnight runs, anything waiting on me, and top priorities for today.'
  },
  {
    id: 'repo-watchdog',
    name: 'repo-watchdog',
    label: 'Repo Watchdog',
    cadence: 'Every 4 hours',
    schedule: '0 */4 * * *',
    summary: 'Check active repos for dirty worktrees, failing checks, or stalled branches.',
    command: 'Check active workspace repositories for uncommitted changes, failing checks, or stalled branches and report only anomalies.'
  },
  {
    id: 'evening-wrap',
    name: 'evening-wrap',
    label: 'Evening Wind-Down',
    cadence: 'Daily · 21:00',
    schedule: '0 21 * * *',
    summary: 'Distill what shipped today and note open threads for tomorrow.',
    command: 'Summarize what was accomplished today across recent sessions and list any open follow-ups for tomorrow.'
  },
  {
    id: 'weekly-review',
    name: 'weekly-review',
    label: 'Weekly Review',
    cadence: 'Sundays · 18:00',
    schedule: '0 18 * * 0',
    summary: 'Roll up the week’s milestones, spend, and stale tasks.',
    command: 'Compile a weekly review covering major milestones, recurring issues, and stale board tasks.'
  }
]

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
