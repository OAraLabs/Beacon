// Control-surface integrations — pure contracts + logic (no React, no Node).
// Implements the GENERIC side of control-surface-integration-contract-v0.2.md
// (published in the integration provider's docs/): registry entries, manifest
// parsing, the four fixed view types, path guarding, health classification.
// ZERO integration-specific code lives anywhere in Beacon — everything renders
// from manifest data (the smoke grep-guards this file for provider names).
// Anti-overbuild: contract_version pinned at 1; unknown view types surface as
// visible "unsupported" markers, never silently dropped (loud-failure law).

export const SUPPORTED_CONTRACT_VERSION = 1

/** Custom privileged Electron scheme that proxies embedded plugin views through main. */
export const INTEGRATION_EMBED_SCHEME = 'beacon-integration'

/** Strict iframe sandbox for embedded integration UIs: no top-navigation, no popups, no Beacon IPC. */
export const EMBED_IFRAME_SANDBOX = 'allow-scripts allow-forms allow-downloads allow-same-origin'

// ── Registry ────────────────────────────────────────────────────────────

/** One config-file-declared integration. Tokens NEVER live here (authRef only). */
export interface IntegrationEntry {
  id: string
  name: string
  baseUrl: string
  /** 'none' = unauthenticated; 'stored' = keyed safeStorage blob in main. */
  authRef: 'none' | 'stored'
  enabled: boolean
  /**
   * Per-integration settings a person writes into integrations.json, read by the code that knows that
   * integration (this registry does not, by design: integrations-smoke G1). Plain values only: a key
   * is an identifier, a value a string, a finite number or a boolean; anything else is dropped, and
   * at most MAX_OPTIONS keys are kept. Kept by the sanitizer, so a save never erases them.
   */
  options?: Record<string, string | number | boolean>
}

export const MAX_OPTIONS = 16

/** The sanitized options bag, or undefined when nothing usable is in it. */
export function sanitizeOptions(raw: unknown): Record<string, string | number | boolean> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, string | number | boolean> = {}
  let n = 0
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (n >= MAX_OPTIONS) break
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k)) continue
    const ok = typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 512)
    if (!ok) continue
    out[k] = v as string | number | boolean
    n += 1
  }
  return n > 0 ? out : undefined
}

/** Mirror of sanitizeProjects (@shared/loop): garbage in → clean list out. */
export function sanitizeIntegrations(raw: unknown): IntegrationEntry[] {
  if (!Array.isArray(raw)) return []
  const out: IntegrationEntry[] = []
  const seen = new Set<string>()
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const id = typeof o.id === 'string' ? o.id.trim() : ''
    const baseUrl = typeof o.baseUrl === 'string' ? o.baseUrl.trim().replace(/\/+$/, '') : ''
    const idKey = id.toLowerCase()
    if (!id || !/^[a-z0-9][a-z0-9_-]*$/i.test(id) || seen.has(idKey)) continue
    if (!/^https?:\/\//.test(baseUrl)) continue
    seen.add(idKey)
    out.push({
      id,
      name: typeof o.name === 'string' && o.name.trim() ? o.name.trim() : id,
      baseUrl,
      authRef: o.authRef === 'stored' ? 'stored' : 'none',
      enabled: o.enabled !== false,
      ...(sanitizeOptions(o.options) ? { options: sanitizeOptions(o.options) } : {}),
    })
  }
  return out
}

/** Sibling of isAllowedDaemonPath: integration paths are relative to the
 *  entry's own baseUrl — leading slash, no traversal (raw or percent-encoded),
 *  no scheme-relative prefix, no smuggled schemes, no backslashes or control chars. */
export function isAllowedIntegrationPath(path: string): boolean {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return false
  if (path.includes('..') || path.includes('://') || path.includes('\\')) return false
  if (/[\x00-\x1f\x7f]/.test(path)) return false
  const pathOnly = path.split(/[?#]/, 1)[0]
  let cur = pathOnly
  for (let i = 0; i < 3; i++) {
    let next: string
    try {
      next = decodeURIComponent(cur)
    } catch {
      return false
    }
    if (
      next.includes('..') ||
      next.includes('\\') ||
      next.startsWith('//') ||
      /[\x00-\x1f\x7f]/.test(next)
    ) {
      return false
    }
    if (next === cur) break
    cur = next
  }
  try {
    if (decodeURIComponent(cur) !== cur) return false
  } catch {
    return false
  }
  return true
}

/** Parse and validate a `beacon-integration://<id>/<path>` proxy request URL. */
export function parseIntegrationEmbedUrl(rawUrl: string): {
  integrationId: string
  pathname: string
  search: string
  relPath: string
} | null {
  if (typeof rawUrl !== 'string' || /[\x00-\x1f\x7f\\]/.test(rawUrl)) return null
  // Validate the raw path before WHATWG `new URL()` collapses dot segments like `/%2e%2e/`.
  const prefix = `${INTEGRATION_EMBED_SCHEME}://`
  if (!rawUrl.toLowerCase().startsWith(prefix)) return null
  const afterScheme = rawUrl.slice(prefix.length)
  const delimIdx = afterScheme.search(/[/?#]/)
  const rawAuthority = delimIdx === -1 ? afterScheme : afterScheme.slice(0, delimIdx)
  if (!rawAuthority || rawAuthority.includes('@') || rawAuthority.includes(':')) return null
  const rawTail =
    delimIdx === -1
      ? '/'
      : afterScheme[delimIdx] === '/'
        ? afterScheme.slice(delimIdx).split('#', 1)[0]
        : `/${afterScheme.slice(delimIdx).split('#', 1)[0]}`
  if (!isAllowedIntegrationPath(rawTail)) return null

  let u: URL
  try {
    u = new URL(rawUrl)
  } catch {
    return null
  }
  if (u.protocol !== `${INTEGRATION_EMBED_SCHEME}:`) return null
  if (u.username || u.password || u.port) return null
  const integrationId = u.hostname
  if (!integrationId || !/^[a-z0-9][a-z0-9_-]*$/i.test(integrationId)) return null
  const pathname = u.pathname || '/'
  if (!isAllowedIntegrationPath(pathname)) return null
  const relPath = `${pathname}${u.search}`
  if (!isAllowedIntegrationPath(relPath)) return null
  return { integrationId, pathname, search: u.search, relPath }
}

/** Whether an integration entry's upstream baseUrl is safe for the embed proxy:
 *  loopback (127.0.0.1 / localhost / ::1) over http(s), or https:// only when
 *  explicitly opted into remote embedding via `options.allowRemoteEmbed === true`. */
export function isAllowedEmbedUpstream(baseUrl: string, allowRemote = false): boolean {
  let u: URL
  try {
    u = new URL(baseUrl)
  } catch {
    return false
  }
  if (u.username || u.password || u.search || u.hash) return false
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1'
  if (loopback) return true
  return allowRemote && u.protocol === 'https:'
}

// ── Manifest (contract §2) ──────────────────────────────────────────────

export type ViewType = 'vitals' | 'browser' | 'controls' | 'events' | 'embed'
export const VIEW_TYPES: readonly ViewType[] = ['vitals', 'browser', 'controls', 'events', 'embed']

export interface ManifestEmbedHints {
  /** Default true — appends ?embedded=1 so the embedded app hides standalone header chrome. */
  chromeless?: boolean
  /** Optional minimum height in px (clamped to 240..2400). */
  min_height_px?: number
}

export interface ManifestView {
  type: string // kept raw so unsupported types can be SHOWN as unsupported
  title: string
  endpoint?: string
  searchable?: boolean
  poll_seconds?: number
  transport?: 'ws' | 'poll'
  ws_path?: string
  poll_endpoint?: string
  /** Optional embed hints (only used when type === 'embed'). */
  embed?: ManifestEmbedHints
}

/** Build the sandboxed iframe src for an `embed` view, or null if invalid. */
export function buildEmbedSrc(integrationId: string, view: Pick<ManifestView, 'endpoint' | 'embed'>): string | null {
  const id = integrationId.trim()
  if (!id || !/^[a-z0-9][a-z0-9_-]*$/i.test(id)) return null
  const ep = typeof view.endpoint === 'string' ? view.endpoint.trim() : ''
  if (!ep || !isAllowedIntegrationPath(ep)) return null
  const chromeless = view.embed?.chromeless !== false
  const sep = ep.includes('?') ? '&' : '?'
  return `${INTEGRATION_EMBED_SCHEME}://${encodeURIComponent(id)}${ep}${chromeless ? `${sep}embedded=1` : ''}`
}

/** What an integration says it can DO, as opposed to what it can show.
 *
 * Optional by design: an integration that predates this field is not broken,
 * it simply declares nothing. Making it required would turn a purely additive
 * field into a breaking change — and Beacon DISABLES an integration whose
 * contract_version it does not recognise, so voice would go dark on any
 * middleware not updated in lockstep. */
export interface ManifestCapability {
  id: string
  title: string
  detail?: string
}

export interface IntegrationManifest {
  contract_version: number
  integration: { id: string; name: string; description?: string }
  health_endpoint: string
  views: ManifestView[]
  capabilities: ManifestCapability[]
}

/** Garbage in → empty list out. A malformed capability is DROPPED rather than
 * failing the manifest: a decorative field must never cost an integration its
 * views. */
export function sanitizeCapabilities(raw: unknown): ManifestCapability[] {
  if (!Array.isArray(raw)) return []
  const out: ManifestCapability[] = []
  const seen = new Set<string>()
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const id = typeof o.id === 'string' ? o.id.trim() : ''
    const title = typeof o.title === 'string' ? o.title.trim() : ''
    if (!id || !title || seen.has(id)) continue
    seen.add(id)
    out.push({ id, title, detail: typeof o.detail === 'string' ? o.detail.trim() : undefined })
  }
  return out
}

export type ManifestProblem =
  | { kind: 'version'; got: number; want: number }
  | { kind: 'shape'; detail: string }

/** Parse + validate a manifest. Contract-version mismatch is a LOUD problem
 *  that disables the integration (the loud-failure law applies to contracts). */
export function parseManifest(raw: unknown): { manifest: IntegrationManifest | null; problem: ManifestProblem | null } {
  if (!raw || typeof raw !== 'object')
    return { manifest: null, problem: { kind: 'shape', detail: 'manifest is not an object' } }
  const o = raw as Record<string, unknown>
  const version = typeof o.contract_version === 'number' ? o.contract_version : -1
  if (version !== SUPPORTED_CONTRACT_VERSION)
    return { manifest: null, problem: { kind: 'version', got: version, want: SUPPORTED_CONTRACT_VERSION } }
  const integ = (o.integration ?? {}) as Record<string, unknown>
  if (typeof integ.id !== 'string' || typeof integ.name !== 'string')
    return { manifest: null, problem: { kind: 'shape', detail: 'integration.id/name missing' } }
  const views = Array.isArray(o.views) ? (o.views as ManifestView[]) : []
  const cleanViews: ManifestView[] = []
  for (const v of views) {
    if (!v || typeof v !== 'object' || typeof v.title !== 'string' || typeof v.type !== 'string') continue
    for (const key of ['endpoint', 'ws_path', 'poll_endpoint'] as const) {
      const p = (v as unknown as Record<string, unknown>)[key]
      if (typeof p === 'string' && !isAllowedIntegrationPath(p))
        return { manifest: null, problem: { kind: 'shape', detail: `view "${v.title}" has illegal path in ${key}` } }
    }
    if (v.type === 'embed') {
      if (typeof v.endpoint !== 'string' || !isAllowedIntegrationPath(v.endpoint)) {
        return { manifest: null, problem: { kind: 'shape', detail: `embed view "${v.title}" requires a valid relative endpoint` } }
      }
      const rawEmbed = (v as unknown as Record<string, unknown>).embed
      let cleanEmbed: ManifestEmbedHints | undefined
      if (rawEmbed && typeof rawEmbed === 'object' && !Array.isArray(rawEmbed)) {
        const er = rawEmbed as Record<string, unknown>
        cleanEmbed = {}
        if (typeof er.chromeless === 'boolean') cleanEmbed.chromeless = er.chromeless
        if (typeof er.min_height_px === 'number' && Number.isFinite(er.min_height_px)) {
          cleanEmbed.min_height_px = Math.max(240, Math.min(2400, Math.round(er.min_height_px)))
        }
      }
      cleanViews.push({ ...v, ...(cleanEmbed ? { embed: cleanEmbed } : {}) })
      continue
    }
    cleanViews.push(v)
  }
  return {
    manifest: {
      contract_version: version,
      integration: { id: integ.id, name: integ.name, description: typeof integ.description === 'string' ? integ.description : undefined },
      health_endpoint: typeof o.health_endpoint === 'string' && isAllowedIntegrationPath(o.health_endpoint) ? o.health_endpoint : '/health',
      views: cleanViews,
      capabilities: sanitizeCapabilities(o.capabilities),
    },
    problem: null,
  }
}

export function isSupportedViewType(t: string): t is ViewType {
  return (VIEW_TYPES as readonly string[]).includes(t)
}

// ── View payload shapes (contract §3) ───────────────────────────────────

export interface VitalsPayload {
  sections: { title: string; rows: { label: string; value: string; status: 'ok' | 'warn' | 'error' | null; detail?: string | null }[] }[]
}
export interface BrowserPayload {
  columns: { key: string; label: string }[]
  rows: Record<string, unknown>[]
  total: number
}
export interface ControlsPayload {
  controls: { id: string; label: string; description?: string; method: string; endpoint: string; confirm: boolean; danger?: boolean }[]
}
export interface EventsPayload {
  events: Record<string, unknown>[]
  cursor: number | string
}

/** Defensive coercions: a bad payload must never white-screen a renderer. */
export function asVitals(raw: unknown): VitalsPayload {
  const o = (raw ?? {}) as Record<string, unknown>
  return { sections: Array.isArray(o.sections) ? (o.sections as VitalsPayload['sections']) : [] }
}
export function asBrowser(raw: unknown): BrowserPayload {
  const o = (raw ?? {}) as Record<string, unknown>
  return {
    columns: Array.isArray(o.columns) ? (o.columns as BrowserPayload['columns']) : [],
    rows: Array.isArray(o.rows) ? (o.rows as BrowserPayload['rows']) : [],
    total: typeof o.total === 'number' ? o.total : 0,
  }
}
export function asControls(raw: unknown): ControlsPayload {
  const o = (raw ?? {}) as Record<string, unknown>
  const list = Array.isArray(o.controls) ? (o.controls as ControlsPayload['controls']) : []
  return { controls: list.filter((c) => c && typeof c.endpoint === 'string' && isAllowedIntegrationPath(c.endpoint)) }
}
export function asEvents(raw: unknown): EventsPayload {
  const o = (raw ?? {}) as Record<string, unknown>
  return {
    events: Array.isArray(o.events) ? (o.events as EventsPayload['events']) : [],
    cursor: typeof o.cursor === 'number' || typeof o.cursor === 'string' ? o.cursor : 0,
  }
}

// ── Health classification (mirrors connectionTestLabel semantics) ───────

export type IntegrationHealth =
  | { state: 'ok'; degraded: { component: string; reason: string }[] }
  | { state: 'degraded'; degraded: { component: string; reason: string }[] }
  | { state: 'error'; detail: string }
  | { state: 'disabled' }
  | { state: 'version-mismatch'; got: number; want: number }

/** 401s must present as a NAMED auth failure, never a mysteriously empty view
 *  (loud-failure law). Works on the load-bearing 'HTTP <status>:' prefix. */
export function isAuthFailure(detail: string): boolean {
  return /HTTP 401\b/.test(detail)
}

export function classifyHealth(raw: unknown): IntegrationHealth {
  const o = (raw ?? {}) as Record<string, unknown>
  const degraded = Array.isArray(o.degraded) ? (o.degraded as { component: string; reason: string }[]) : []
  if (o.status === 'ok') return { state: 'ok', degraded }
  if (o.status === 'degraded') return { state: 'degraded', degraded }
  return { state: 'error', detail: typeof o.status === 'string' ? o.status : 'unrecognized health payload' }
}

/** Snapshot main sends the renderer per entry (no tokens, no raw errors lost). */
export interface IntegrationStatus {
  entry: IntegrationEntry
  manifest: IntegrationManifest | null
  problem: ManifestProblem | null
  health: IntegrationHealth | { state: 'unreachable'; detail: string }
}

/** A connected, healthy integration that advertises a valid `type: "embed"` workspace,
 *  promoted into Workspace's top pill row and ⌘K palette for one-click full-bleed access. */
export interface PromotedEmbedWorkspace {
  id: string
  name: string
  viewTitle: string
  view: ManifestView
  healthState: 'ok' | 'degraded'
}

export function promotedEmbedWorkspaces(
  statuses: readonly IntegrationStatus[] | null | undefined
): PromotedEmbedWorkspace[] {
  if (!statuses || !Array.isArray(statuses)) return []
  const out: PromotedEmbedWorkspace[] = []
  for (const s of statuses as readonly IntegrationStatus[]) {
    if (!s?.entry?.enabled || !s.manifest) continue
    if (s.health.state !== 'ok' && s.health.state !== 'degraded') continue
    const allowRemote = s.entry.options?.allowRemoteEmbed === true
    if (!isAllowedEmbedUpstream(s.entry.baseUrl, allowRemote)) continue
    const embedView = s.manifest.views.find(
      (v: ManifestView) => v.type === 'embed' && buildEmbedSrc(s.entry.id, v) !== null
    )
    if (!embedView) continue
    out.push({
      id: s.entry.id,
      name: s.entry.name,
      viewTitle: embedView.title,
      view: embedView,
      healthState: s.health.state
    })
  }
  out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id))
  return out
}
