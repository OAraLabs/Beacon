// Toolsets — GET /api/sessions/{id}/toolsets (Prometheus PR 988, capability `toolsets`): which groups of tools a chat's
// NEXT run is offered, read-only. The daemon decides it with the same function a run starts with, so a held device, a
// voice origin, the chat's own profile or the active one all show here as groups that are off, each with a reason.
//
//   200 {session_id, applies: "next run start", groups: [{id, label, enabled, source, tools: [{name, read_only, enabled}], reason}]}
//   404 {"error": "unknown session"}       a scoped device asking about a chat that is not its own (or none)
//   503 {"error": ..., "kind": "unavailable"}   no agent loop runs on this daemon
//   401 / 403                                 this device may not ask
//
// A Prometheus that predates the route answers it as any unknown path: FastAPI's 404 {"detail":"Not Found"}. Told by
// its BODY, never the status alone, so an older daemon is told "not yet", never "this chat is unknown".
// No Node/Electron imports (same rule as the rest of src/shared).

export const TOOLSETS_CAPABILITY = 'toolsets'

export function toolsetsPath(sessionId: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/toolsets`
}

export interface ToolsetTool {
  name: string
  /** The tool's own declaration for any call; false when it depends on the arguments. */
  readOnly: boolean
  enabled: boolean
}

export interface ToolsetGroup {
  id: string
  label: string
  enabled: boolean
  /** "default" (first-party, always listed) or "mcp" (one per MCP server). */
  source: string
  tools: ToolsetTool[]
  /** Why the group is off, as the daemon says it; null when it is on. */
  reason: string | null
}

export interface Toolsets {
  sessionId: string
  groups: ToolsetGroup[]
}

export type ToolsetsAnswer =
  | { kind: 'toolsets'; toolsets: Toolsets }
  | { kind: 'daemonTooOld' }
  | { kind: 'unknownSession' }
  | { kind: 'noAgent' }
  | { kind: 'refused' }
  | { kind: 'failed' }

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

/** The 200 body. `failed` when it is not what the daemon sends. A malformed group or tool is dropped, not guessed. */
export function parseToolsets(body: unknown): ToolsetsAnswer {
  if (!body || typeof body !== 'object') return { kind: 'failed' }
  const b = body as Record<string, unknown>
  if (!Array.isArray(b.groups)) return { kind: 'failed' }
  const groups: ToolsetGroup[] = []
  for (const raw of b.groups as unknown[]) {
    const g = raw as Record<string, unknown> | null
    if (!g || typeof g !== 'object') continue
    const id = str(g.id)
    const label = str(g.label)
    if (!id || !label || typeof g.enabled !== 'boolean') continue
    const tools: ToolsetTool[] = []
    for (const t of Array.isArray(g.tools) ? (g.tools as unknown[]) : []) {
      const o = t as Record<string, unknown> | null
      const name = str(o?.name)
      if (!o || !name || typeof o.enabled !== 'boolean') continue
      tools.push({ name, readOnly: o.read_only === true, enabled: o.enabled })
    }
    const reason = str(g.reason)
    groups.push({ id, label, enabled: g.enabled, source: str(g.source) ?? 'default', tools, reason: g.enabled ? null : reason })
  }
  return { kind: 'toolsets', toolsets: { sessionId: str(b.session_id) ?? '', groups } }
}

/** A failed read, from the bridge's error ("HTTP 404: GET /api/sessions/x/toolsets — {body}"). */
export function toolsetsFromError(err: unknown): ToolsetsAnswer {
  const message = err instanceof Error ? err.message : String(err)
  const m = /HTTP (\d{3}): GET \/api\/sessions\/[^\s]*\/toolsets(?:\s|—|-)+([\s\S]*)$/.exec(message)
  if (!m) return { kind: 'failed' }
  const status = Number(m[1])
  let obj: Record<string, unknown> | null = null
  try {
    const parsed: unknown = JSON.parse(m[2].trim())
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) obj = parsed as Record<string, unknown>
  } catch {
    obj = null
  }
  // An approved (scoped) device asking a Prometheus that predates the route is refused by the gate that turns away every
  // route it does not list for such a device: 403 operator_only, not FastAPI's 404. Wherever the route exists it is
  // open to a scoped device for its own chats, so that refusal can only mean "too old" (as the phone reads it).
  if (status === 403 && obj?.error === 'operator_only') return { kind: 'daemonTooOld' }
  if (status === 401 || status === 403) return { kind: 'refused' }
  if (status === 404 && obj?.error === 'unknown session') return { kind: 'unknownSession' }
  if (status === 404 && obj && obj.error === undefined && obj.detail === 'Not Found') return { kind: 'daemonTooOld' }
  if (status === 503 && obj?.kind === 'unavailable') return { kind: 'noAgent' }
  return { kind: 'failed' }
}

/** What to say when there are no groups to show; null when there are. */
export function toolsetsSentence(a: ToolsetsAnswer): string | null {
  switch (a.kind) {
    case 'toolsets':
      return a.toolsets.groups.length === 0 ? 'Prometheus listed no tool groups for this chat.' : null
    case 'daemonTooOld':
      return "This Prometheus doesn't list a chat's tools yet. It arrives with its next update."
    case 'unknownSession':
      return "Prometheus doesn't know this chat as one of this device's."
    case 'noAgent':
      return 'No agent is running on this Prometheus, so no chat is offered any tools.'
    case 'refused':
      return "Prometheus won't show this chat's tools to this device."
    case 'failed':
      return "Beacon couldn't read this chat's tools just now."
  }
}

/** The chip's short count: groups on, of groups listed. */
export function toolsetsCount(t: Toolsets): { on: number; total: number } {
  return { on: t.groups.filter((g) => g.enabled).length, total: t.groups.length }
}

/** A group's line under its label: how many of its tools are on, or the reason it is off. */
export function groupLine(g: ToolsetGroup): string {
  if (!g.enabled) return g.reason ?? 'off'
  const on = g.tools.filter((t) => t.enabled).length
  const n = g.tools.length
  return on === n ? `${n} tool${n === 1 ? '' : 's'}` : `${on} of ${n} tools`
}

export interface ToolsetsSummary {
  groupsOff: number
  groupsTotal: number
  /** Tools the next run is offered: the ones on, in groups that are on. */
  toolsOn: number
  /** Every tool listed, in every group. */
  toolsTotal: number
  /** Something is held back: a group is off, or a tool inside a group that is on. */
  restricted: boolean
}

export function toolsetsSummary(t: Toolsets): ToolsetsSummary {
  let groupsOff = 0
  let toolsOn = 0
  let toolsTotal = 0
  for (const g of t.groups) {
    if (!g.enabled) groupsOff++
    toolsTotal += g.tools.length
    if (g.enabled) toolsOn += g.tools.filter((x) => x.enabled).length
  }
  return { groupsOff, groupsTotal: t.groups.length, toolsOn, toolsTotal, restricted: groupsOff > 0 || toolsOn < toolsTotal }
}

/** Whether the chip shows itself: only when the daemon listed groups and something is held back. A chat with
 *  everything on, an older Prometheus, or a failed read leaves it hidden (the chat's ⋯ menu still opens the panel). */
export function toolsetsRestricted(a: ToolsetsAnswer | null): boolean {
  return a?.kind === 'toolsets' && toolsetsSummary(a.toolsets).restricted
}

/** The chip's words, in groups AND tools, so "15" is never read as fifteen tools:
 *  "Tools: 3 groups off · 38 of 52 available", or "Tools: 38 of 52 available" when only single tools are off. */
export function toolsetsChipLabel(t: Toolsets): string {
  const s = toolsetsSummary(t)
  // A group that is off often lists no tools (an MCP server that failed to connect never said what it has), so all
  // the tools listed can be available with groups still off: then the count is just how many, not "52 of 52".
  const avail = s.toolsOn < s.toolsTotal ? `${s.toolsOn} of ${s.toolsTotal} available` : `${s.toolsOn} available`
  if (s.groupsOff === 0) return `Tools: ${avail}`
  return `Tools: ${s.groupsOff} group${s.groupsOff === 1 ? '' : 's'} off · ${avail}`
}

/** The chip's tooltip: each group that is off, with the daemon's reason, one per line. */
export function toolsetsOffReasons(t: Toolsets): string {
  return t.groups
    .filter((g) => !g.enabled)
    .map((g) => `${g.label}: ${g.reason ?? 'off'}`)
    .join('\n')
}

/** A group's tool count, beside its name in the panel: "6 tools", or "4 of 6 tools" when some are off. Empty for a
 *  group that is off and lists none: an MCP server that failed to connect never said how many it has, and "0 tools"
 *  would claim it has none. */
export function groupCount(g: ToolsetGroup): string {
  const n = g.tools.length
  if (n === 0 && !g.enabled) return ''
  const on = g.tools.filter((t) => t.enabled).length
  const noun = `tool${n === 1 ? '' : 's'}`
  return g.enabled && on < n ? `${on} of ${n} ${noun}` : `${n} ${noun}`
}
