/**
 * Curated remote MCP Connectors gallery — pure catalog + validation + request-body builders.
 * Zero React, zero Node, zero network calls.
 *
 * Every preset in this catalog is a remote URL MCP server (`streamable-http` or `sse`) that maps
 * directly onto Prometheus's `POST /api/mcp/servers` contract (`@shared/connectors`). No local
 * host processes are launched by gallery presets; custom commands stay under the manual
 * "Add server" form.
 */

import {
  DEFAULT_TOKEN_HEADER,
  isLoopbackHost,
  MCP_SERVER_NAME_RE,
  urlServerBody,
  urlServerProblem,
  type McpServer,
  type UrlTransport
} from './connectors'
import type { ServiceIconId } from './service-icons'

export type ConnectorCategory = 'productivity' | 'developer' | 'data' | 'design'
export type ConnectorAuthMode = 'oauth-only' | 'oauth-or-token' | 'token-only' | 'optional-token'

export interface ConnectorCategoryMeta {
  id: ConnectorCategory
  title: string
  subtitle: string
}

export const CONNECTOR_CATEGORIES: readonly ConnectorCategoryMeta[] = [
  {
    id: 'productivity',
    title: 'Workspace & Productivity',
    subtitle: 'Notes, issues, docs, and home automation.'
  },
  {
    id: 'developer',
    title: 'Developer & Cloud',
    subtitle: 'Repositories, documentation, deploys, and error tracking.'
  },
  {
    id: 'data',
    title: 'Databases & Search',
    subtitle: 'Hosted databases and semantic web search.'
  },
  {
    id: 'design',
    title: 'Design & Commerce',
    subtitle: 'Design systems, UI specs, and billing operations.'
  }
]

export interface ConnectorPreset {
  /** Default server name (matches Prometheus `^[A-Za-z0-9_-]{1,64}$`). */
  id: string
  name: string
  tagline: string
  category: ConnectorCategory
  icon: ServiceIconId
  kind: 'url'
  /** Official endpoint URL for the remote MCP server. Editable when `urlEditable` is true. */
  url: string
  urlEditable?: boolean
  /** When true, plain `http://` is permitted ONLY for loopback hosts (127.0.0.1, localhost, ::1). */
  loopbackOnlyHttp?: boolean
  transport: UrlTransport
  authMode: ConnectorAuthMode
  headerName?: string
  tokenRequired: boolean
  tokenPlaceholder?: string
  tokenHint?: string
  /** True when the remote server supports MCP OAuth 2.1 browser sign-in. */
  oauthCapable?: boolean
  docsUrl: string
  keywords: readonly string[]
}

export const CONNECTOR_CATALOG: readonly ConnectorPreset[] = [
  // ── Workspace & Productivity ──────────────────────────────────────────────
  {
    id: 'notion',
    name: 'Notion',
    tagline: 'Search pages, query databases, and draft notes in your Notion workspace.',
    category: 'productivity',
    icon: 'notion',
    kind: 'url',
    url: 'https://mcp.notion.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Notion’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://developers.notion.com/docs/mcp',
    keywords: ['notion', 'notes', 'wiki', 'docs', 'databases', 'workspace']
  },
  {
    id: 'linear',
    name: 'Linear',
    tagline: 'Search, create, and triage Linear issues, cycles, and projects.',
    category: 'productivity',
    icon: 'linear',
    kind: 'url',
    url: 'https://mcp.linear.app/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-or-token',
    tokenRequired: true,
    tokenPlaceholder: 'lin_api_…',
    tokenHint: 'Sign in with Linear OAuth, or paste a personal API key from Linear Settings → Account → Security & Access.',
    oauthCapable: true,
    docsUrl: 'https://linear.app/docs/mcp',
    keywords: ['linear', 'issues', 'tasks', 'projects', 'tickets', 'sprints']
  },
  {
    id: 'atlassian',
    name: 'Jira & Confluence',
    tagline: 'Query Jira issues, sprint boards, and Confluence pages.',
    category: 'productivity',
    icon: 'tasks',
    kind: 'url',
    url: 'https://mcp.atlassian.com/v1/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Atlassian’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://support.atlassian.com/atlassian-rovo-mcp-server/',
    keywords: ['jira', 'confluence', 'atlassian', 'tickets', 'wiki', 'tasks']
  },
  {
    id: 'home-assistant',
    name: 'Home Assistant',
    tagline: 'Inspect sensors, rooms, and trigger automations on your Home Assistant instance.',
    category: 'productivity',
    icon: 'home',
    kind: 'url',
    url: 'http://127.0.0.1:8123/mcp_server/sse',
    urlEditable: true,
    loopbackOnlyHttp: true,
    transport: 'sse',
    authMode: 'token-only',
    tokenRequired: true,
    tokenPlaceholder: 'Long-Lived Access Token',
    tokenHint: 'Enable the Model Context Protocol Server integration in Home Assistant and paste a Long-Lived Access Token. Plain http:// is only allowed on loopback; if Home Assistant runs on another machine, use https:// (for example via a reverse proxy or HTTPS on your tailnet).',
    docsUrl: 'https://www.home-assistant.io/integrations/mcp_server/',
    keywords: ['home', 'assistant', 'smart home', 'lights', 'iot', 'automation']
  },

  // ── Developer & Cloud ─────────────────────────────────────────────────────
  {
    id: 'github',
    name: 'GitHub',
    tagline: 'Browse repositories, issues, pull requests, actions, and code search.',
    category: 'developer',
    icon: 'github',
    kind: 'url',
    url: 'https://api.githubcopilot.com/mcp/',
    transport: 'streamable-http',
    authMode: 'oauth-or-token',
    tokenRequired: true,
    tokenPlaceholder: 'github_pat_… or ghp_…',
    tokenHint: 'Sign in with GitHub OAuth, or use a fine-grained Personal Access Token scoped to only the repositories you want the agent to reach.',
    oauthCapable: true,
    docsUrl: 'https://github.com/github/github-mcp-server',
    keywords: ['github', 'git', 'pr', 'pull requests', 'issues', 'code', 'repos']
  },
  {
    id: 'context7',
    name: 'Context7 Docs',
    tagline: 'Pull live, version-accurate library documentation straight into context.',
    category: 'developer',
    icon: 'code',
    kind: 'url',
    url: 'https://mcp.context7.com/mcp',
    transport: 'streamable-http',
    authMode: 'optional-token',
    tokenRequired: false,
    tokenPlaceholder: 'Optional API key (works without one)',
    tokenHint: 'Optional key for higher rate limits; leave blank to connect immediately.',
    docsUrl: 'https://github.com/upstash/context7',
    keywords: ['docs', 'documentation', 'libraries', 'api', 'context7', 'upstash']
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    tagline: 'Manage Workers, Pages, KV, D1, R2, and DNS on Cloudflare.',
    category: 'developer',
    icon: 'cloud',
    kind: 'url',
    url: 'https://bindings.mcp.cloudflare.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-or-token',
    tokenRequired: true,
    tokenPlaceholder: 'Cloudflare API token',
    tokenHint: 'Sign in with Cloudflare OAuth, or paste a scoped API token from Cloudflare Dashboard → Profile → API Tokens.',
    oauthCapable: true,
    docsUrl: 'https://github.com/cloudflare/mcp-server-cloudflare',
    keywords: ['cloudflare', 'workers', 'pages', 'dns', 'cloud', 'deploy']
  },
  {
    id: 'vercel',
    name: 'Vercel',
    tagline: 'Inspect deployments, build logs, projects, and environment config on Vercel.',
    category: 'developer',
    icon: 'cloud',
    kind: 'url',
    url: 'https://mcp.vercel.com',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Vercel’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://vercel.com/docs/mcp/vercel-mcp',
    keywords: ['vercel', 'deploy', 'hosting', 'logs', 'cloud']
  },
  {
    id: 'sentry',
    name: 'Sentry',
    tagline: 'Triage production errors, stack traces, and releases from Sentry.',
    category: 'developer',
    icon: 'system',
    kind: 'url',
    url: 'https://mcp.sentry.dev/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Sentry’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://docs.sentry.io/product/sentry-mcp/',
    keywords: ['sentry', 'errors', 'bugs', 'monitoring', 'traces', 'logs']
  },

  // ── Databases & Search ────────────────────────────────────────────────────
  {
    id: 'supabase',
    name: 'Supabase',
    tagline: 'Manage Supabase tables, SQL queries, edge functions, and logs.',
    category: 'data',
    icon: 'database',
    kind: 'url',
    url: 'https://mcp.supabase.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-or-token',
    tokenRequired: true,
    tokenPlaceholder: 'sbp_…',
    tokenHint: 'Sign in with Supabase OAuth, or paste a personal access token from Supabase Account → Access Tokens.',
    oauthCapable: true,
    docsUrl: 'https://supabase.com/docs/guides/getting-started/mcp',
    keywords: ['supabase', 'postgres', 'database', 'auth', 'cloud']
  },
  {
    id: 'exa',
    name: 'Exa Web Search',
    tagline: 'Semantic web and code search built for AI agents.',
    category: 'data',
    icon: 'browser',
    kind: 'url',
    url: 'https://mcp.exa.ai/mcp',
    transport: 'streamable-http',
    authMode: 'optional-token',
    headerName: 'x-api-key',
    tokenRequired: false,
    tokenPlaceholder: 'Optional Exa API key',
    tokenHint: 'Leave blank for default rate limits or paste an Exa key for higher quota.',
    docsUrl: 'https://docs.exa.ai/reference/exa-mcp',
    keywords: ['search', 'web', 'research', 'exa', 'semantic']
  },

  // ── Design & Commerce ─────────────────────────────────────────────────────
  {
    id: 'figma',
    name: 'Figma',
    tagline: 'Inspect Figma frames, design tokens, variables, and Code Connect mappings.',
    category: 'design',
    icon: 'figma',
    kind: 'url',
    url: 'https://mcp.figma.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Figma’s remote MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://help.figma.com/hc/en-us/articles/32132100833559-Guide-to-the-Dev-Mode-MCP-Server',
    keywords: ['figma', 'design', 'ui', 'tokens', 'frames', 'components']
  },
  {
    id: 'stripe',
    name: 'Stripe',
    tagline: 'Look up customers, invoices, subscriptions, and payment links in Stripe.',
    category: 'design',
    icon: 'tasks',
    kind: 'url',
    url: 'https://mcp.stripe.com',
    transport: 'streamable-http',
    authMode: 'oauth-or-token',
    tokenRequired: true,
    tokenPlaceholder: 'rk_test_… or rk_live_…',
    tokenHint: 'Sign in with Stripe OAuth, or use a Restricted API Key (rk_…) with read-only permissions.',
    oauthCapable: true,
    docsUrl: 'https://docs.stripe.com/mcp',
    keywords: ['stripe', 'payments', 'billing', 'invoices', 'commerce']
  }
]

export interface PresetDraft {
  name: string
  url: string
  token: string
}

export function initialPresetDraft(preset: ConnectorPreset): PresetDraft {
  return {
    name: preset.id,
    url: preset.url,
    token: ''
  }
}

/** Case-insensitive search across name, id, tagline, and keywords, filtered by category. */
export function filterConnectorCatalog(
  query: string,
  category: ConnectorCategory | 'all' = 'all'
): ConnectorPreset[] {
  const q = query.trim().toLowerCase()
  return CONNECTOR_CATALOG.filter((p) => {
    if (category !== 'all' && p.category !== category) return false
    if (!q) return true
    if (p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q) || p.tagline.toLowerCase().includes(q)) return true
    return p.keywords.some((k) => k.toLowerCase().includes(q))
  })
}

function normalizeEndpoint(raw: string | undefined): string {
  if (!raw) return ''
  try {
    const u = new URL(raw.trim())
    return `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`
  } catch {
    return raw.trim().toLowerCase().replace(/\/+$/, '')
  }
}

/** Find the installed server matching a preset (by server name or normalized remote URL). */
export function findInstalledForPreset(preset: ConnectorPreset, servers: readonly McpServer[]): McpServer | undefined {
  const pid = preset.id.toLowerCase()
  const pUrl = normalizeEndpoint(preset.url)
  return servers.find((s) => {
    if (s.id.toLowerCase() === pid || s.name.toLowerCase() === pid) return true
    if (pUrl && s.url && normalizeEndpoint(s.url) === pUrl) return true
    return false
  })
}

/** Find the curated preset matching an installed server (by id/name or normalized remote URL). */
export function findPresetForServer(server: Pick<McpServer, 'id' | 'name' | 'url'>): ConnectorPreset | undefined {
  const sid = server.id.toLowerCase()
  const sname = server.name.toLowerCase()
  const sUrl = normalizeEndpoint(server.url)
  return CONNECTOR_CATALOG.find((p) => {
    if (p.id.toLowerCase() === sid || p.id.toLowerCase() === sname) return true
    if (sUrl && normalizeEndpoint(p.url) === sUrl) return true
    return false
  })
}

function presetBaseProblem(preset: ConnectorPreset, draft: PresetDraft, token: string): string {
  const name = draft.name.trim()
  if (!name) return 'Give the connector a server name.'
  if (!MCP_SERVER_NAME_RE.test(name)) return 'Server names may only use letters, digits, hyphens, and underscores (up to 64 characters).'

  const url = (preset.urlEditable ? draft.url : preset.url).trim()
  if (preset.loopbackOnlyHttp) {
    try {
      const u = new URL(url)
      if (u.protocol === 'http:' && !isLoopbackHost(u.hostname)) {
        return `Use https:// for ${preset.name} on another machine. Plain http:// is only allowed for loopback (127.0.0.1 or localhost).`
      }
    } catch {
      /* urlServerProblem below reports the malformed address */
    }
  }
  return urlServerProblem({
    name,
    url,
    transport: preset.transport,
    token,
    headerName: preset.headerName ?? DEFAULT_TOKEN_HEADER
  })
}

/** Validate a preset token/direct setup submission before any write. Returns '' when valid, else a clear message. */
export function presetProblem(preset: ConnectorPreset, draft: PresetDraft): string {
  if (preset.authMode === 'oauth-only') {
    return presetBaseProblem(preset, draft, '')
  }
  if (preset.tokenRequired && !draft.token.trim()) {
    return `Paste a token for ${preset.name} before connecting.`
  }
  return presetBaseProblem(preset, draft, draft.token)
}

/** Validate a preset before starting browser OAuth sign-in (name + URL only; no static token required). */
export function presetOAuthProblem(preset: ConnectorPreset, draft: PresetDraft): string {
  if (!preset.oauthCapable) return `${preset.name} does not support browser OAuth sign-in.`
  return presetBaseProblem(preset, draft, '')
}

/** Build the exact `POST /api/mcp/servers` body for a remote preset. Secrets go strictly in `headers`. */
export function presetServerBody(preset: ConnectorPreset, draft: PresetDraft): Record<string, unknown> {
  const name = draft.name.trim()
  const url = (preset.urlEditable ? draft.url : preset.url).trim()
  return urlServerBody({
    name,
    url,
    transport: preset.transport,
    token: preset.authMode === 'oauth-only' ? '' : draft.token,
    headerName: preset.headerName ?? DEFAULT_TOKEN_HEADER
  })
}

/** Build the URL-only `POST /api/mcp/servers` body before launching browser OAuth sign-in (never carries a token). */
export function presetOAuthServerBody(preset: ConnectorPreset, draft: PresetDraft): Record<string, unknown> {
  const name = draft.name.trim()
  const url = (preset.urlEditable ? draft.url : preset.url).trim()
  return urlServerBody({
    name,
    url,
    transport: preset.transport,
    token: '',
    headerName: preset.headerName ?? DEFAULT_TOKEN_HEADER
  })
}
