// What changed the view, for the moment Settings opens. On a real Mac ⌘, from Chats left Mission Control behind the Settings sheet,
// and it couldn't be reproduced on a copy of that profile. Nothing in the renderer sets Mission Control except a fresh page (MainView
// keeps its view across remounts), so the line says how long the page has been up, each recent change of view (a mount is a fresh
// MainView) and the input just before it. Main appends it to <profile>/logs/view-trail.log (src/main/view-trail-log.ts).
//
// A click goes by its control's label only when that label is one of Beacon's own names (ownNames), else by its tag: a label can hold an
// address, a model, a chat's title or an error.
//
// No Node/Electron imports (same rule as the rest of src/shared).

import { homeLabel, navTreeFor, type UiMode } from './ui-mode'
import { NAV_VIEWS } from './views'

export interface ViewStep {
  at: number
  from: string | null
  to: string
  how: 'mount' | 'change'
  /** The last click or key before the change (inputLabel), or null when there was none. */
  input: string | null
  inputAgoMs: number | null
}

/** How many changes the line carries. */
export const VIEW_TRAIL_KEEP = 12
/** The log file is cut to its last whole lines within this many characters. */
export const VIEW_TRAIL_MAX_CHARS = 64 * 1024

export function pushStep(trail: ViewStep[], step: ViewStep): ViewStep[] {
  return [...trail, step].slice(-VIEW_TRAIL_KEEP)
}

export function trailLine(o: { at: number; opener: string; view: string; rendererUpMs: number; steps: ViewStep[] }): string {
  const steps = o.steps.map((s) => {
    const what = s.how === 'mount' ? `mount → ${s.to}` : `${s.from ?? '?'} → ${s.to}`
    const why = s.input ? ` after ${s.input} (${s.inputAgoMs ?? '?'} ms)` : ''
    return `${new Date(s.at).toISOString().slice(11, 23)} ${what}${why}`
  })
  return `${new Date(o.at).toISOString()} settings opened (${o.opener}) on ${o.view}; renderer up ${(o.rendererUpMs / 1000).toFixed(1)}s; views: ${steps.join(' | ') || 'none'}`.replace(/[\r\n]+/g, ' ')
}

type Input = { kind: 'key'; key: string; meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean } | { kind: 'click'; label: string }

/** An input as the trail names it: a click by its control (clickName), a shortcut by its keys, typing never by what was typed. */
export function inputLabel(i: Input): string {
  if (i.kind === 'click') return `click ${i.label}`
  const mods = `${i.ctrl ? '⌃' : ''}${i.alt ? '⌥' : ''}${i.meta ? '⌘' : ''}`
  if (i.key.length === 1 && !i.meta && !i.ctrl && !i.alt) return 'key (typing)'
  return `key ${mods}${i.key}`
}

/** The controls outside the rail that open Settings or change the view, and have a label of their own. Each takes it from here. */
export const TRAIL_CONTROLS = {
  connectionSettings: 'Connection settings',
  mainKeySettings: 'Connect with Prometheus’s main key in Settings → Connection → Advanced to add connectors',
  activityFeed: 'Open the Activity feed',
  allSessions: 'All sessions — the full tree, purge and export',
  connectors: 'Browse and manage MCP Connectors (Config → Connectors)',
  sendToChat: 'Send to chat',
  openInChats: 'Open this bot conversation in the Chats view'
} as const

const MODES: readonly UiMode[] = ['full', 'everyday']

/** Every label the trail may write: the views, the rail's groups and the home as each mode names them, and TRAIL_CONTROLS. Read from the
 *  registries at each click, so a new view is on it by itself. */
export function ownNames(): string[] {
  const rail = MODES.flatMap((mode) => [homeLabel(mode), ...navTreeFor(mode).flatMap((e) => (e.kind === 'group' ? [e.group.label] : []))])
  return [...new Set([...NAV_VIEWS.map((v) => v.label), ...rail, ...Object.values(TRAIL_CONTROLS)])]
}

/** What a clicked control is called in the trail: its tooltip or label when that is exactly one of ownNames, else its tag. Text marked
 *  `data-untrusted` never counts, so a device that happens to be named "Files" is not taken for the page. */
export function clickName(el: { tagName: string; getAttribute(name: string): string | null; hasAttribute(name: string): boolean } | null | undefined): string {
  if (!el) return 'page'
  const labels = el.hasAttribute('data-untrusted') ? [] : [el.getAttribute('title'), el.getAttribute('aria-label')]
  return ownNames().find((name) => labels.includes(name)) ?? el.tagName.toLowerCase()
}

/** The end of a log, cut at a line boundary so it is at most `max` characters. */
export function keepTail(text: string, max: number): string {
  if (text.length <= max) return text
  const tail = text.slice(text.length - max)
  const nl = tail.indexOf('\n')
  return nl < 0 ? '' : tail.slice(nl + 1)
}
