/**
 * Curated MCP Connectors gallery — pure catalog + validation + request-body builders.
 * Zero React, zero Node, zero network calls.
 *
 * Every preset maps directly onto Prometheus's existing `POST /api/mcp/servers` contract
 * (`@shared/connectors`):
 * - Remote URL presets use `streamable-http` or `sse` with optional write-only auth headers
 *   (and `oauthCapable` metadata ready for upcoming OAuth 2.1 / PKCE sign-in).
 * - Local-first stdio presets run on the Prometheus host (`npx` / `uvx`) with secrets passed
 *   strictly through `env` (write-only in Prometheus's 0600 store), NEVER in `args`.
 */

import {
  DEFAULT_TOKEN_HEADER,
  urlServerBody,
  urlServerProblem,
  type McpServer,
  type UrlTransport
} from './connectors'
import type { ServiceIconId } from './service-icons'

export type ConnectorCategory = 'local' | 'productivity' | 'developer' | 'data' | 'design'

export interface ConnectorCategoryMeta {
  id: ConnectorCategory
  title: string
  subtitle: string
}

export const CONNECTOR_CATEGORIES: readonly ConnectorCategoryMeta[] = [
  {
    id: 'local',
    title: 'Local-First & Host Tools',
    subtitle: 'Runs directly on your Prometheus machine — no cloud account required.'
  },
  {
    id: 'productivity',
    title: 'Workspace & Productivity',
    subtitle: 'Notes, issues, docs, team chat, and home automation.'
  },
  {
    id: 'developer',
    title: 'Developer & Cloud',
    subtitle: 'Repositories, documentation, deploys, and error tracking.'
  },
  {
    id: 'data',
    title: 'Databases & Search',
    subtitle: 'Query local or hosted databases and search the web.'
  },
  {
    id: 'design',
    title: 'Design & Commerce',
    subtitle: 'Design systems, UI specs, and billing operations.'
  }
]

export interface ConnectorArgField {
  id: string
  label: string
  /** Optional CLI flag prepended before the value (e.g. '--db-path' or '--repository'). */
  flag?: string
  placeholder: string
  required: boolean
  hint?: string
}

export interface ConnectorEnvField {
  key: string
  label: string
  placeholder?: string
  /** True for API keys/tokens/URIs with credentials — rendered masked and cleared immediately after POST. */
  secret: boolean
  required: boolean
  hint?: string
}

export interface ConnectorPreset {
  /** Default server name (matches Prometheus `^[A-Za-z0-9_-]{1,64}$`). */
  id: string
  name: string
  tagline: string
  category: ConnectorCategory
  icon: ServiceIconId
  kind: 'url' | 'command'
  /** Official URL for remote MCP servers. Editable in the setup sheet when `urlEditable` is true. */
  url?: string
  urlEditable?: boolean
  transport?: UrlTransport
  headerName?: string
  tokenRequired?: boolean
  tokenPlaceholder?: string
  tokenHint?: string
  /** True when the remote server supports MCP OAuth 2.1 (ready for 1-click browser sign-in). */
  oauthCapable?: boolean
  /** Command + fixed leading args for stdio MCP servers. */
  command?: string
  baseArgs?: readonly string[]
  /** Non-secret dynamic arguments appended to `baseArgs` (paths, repo dirs, etc.). */
  argFields?: readonly ConnectorArgField[]
  /** Environment variables passed to the stdio server (stored write-only in Prometheus). */
  envFields?: readonly ConnectorEnvField[]
  docsUrl: string
  keywords: readonly string[]
}

export const CONNECTOR_CATALOG: readonly ConnectorPreset[] = [
  // ── Local-First & Host Tools ──────────────────────────────────────────────
  {
    id: 'filesystem',
    name: 'Filesystem',
    tagline: 'Read, search, and manage files inside a chosen folder on your Prometheus host.',
    category: 'local',
    icon: 'files',
    kind: 'command',
    command: 'npx',
    baseArgs: ['-y', '@modelcontextprotocol/server-filesystem'],
    argFields: [
      {
        id: 'root',
        label: 'Allowed directory (on Prometheus host)',
        placeholder: '~/Documents',
        required: true,
        hint: 'Only this directory and its subfolders are exposed to the server.'
      }
    ],
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem',
    keywords: ['files', 'folder', 'local', 'disk', 'documents', 'obsidian', 'vault']
  },
  {
    id: 'git',
    name: 'Git Repository',
    tagline: 'Inspect branches, diffs, commit history, and status in a local git repo.',
    category: 'local',
    icon: 'gitlab',
    kind: 'command',
    command: 'uvx',
    baseArgs: ['mcp-server-git'],
    argFields: [
      {
        id: 'repo',
        label: 'Repository path (on Prometheus host)',
        flag: '--repository',
        placeholder: '~/projects/my-repo',
        required: true
      }
    ],
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/git',
    keywords: ['git', 'repo', 'diff', 'commits', 'branches', 'local']
  },
  {
    id: 'playwright',
    name: 'Playwright Browser',
    tagline: 'Navigate pages, click, fill forms, and inspect live UI in a local browser.',
    category: 'local',
    icon: 'browser',
    kind: 'command',
    command: 'npx',
    baseArgs: ['-y', '@playwright/mcp'],
    docsUrl: 'https://github.com/microsoft/playwright-mcp',
    keywords: ['browser', 'web', 'automation', 'chrome', 'testing', 'playwright', 'local']
  },
  {
    id: 'fetch',
    name: 'Web Fetch',
    tagline: 'Fetch web pages and convert HTML documentation into clean Markdown.',
    category: 'local',
    icon: 'browser',
    kind: 'command',
    command: 'uvx',
    baseArgs: ['mcp-server-fetch'],
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/fetch',
    keywords: ['web', 'http', 'fetch', 'markdown', 'docs', 'scrape', 'local']
  },
  {
    id: 'memory',
    name: 'Knowledge Graph Memory',
    tagline: 'Local entity-and-relation graph memory persisted on the Prometheus host.',
    category: 'local',
    icon: 'memory',
    kind: 'command',
    command: 'npx',
    baseArgs: ['-y', '@modelcontextprotocol/server-memory'],
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/memory',
    keywords: ['memory', 'graph', 'notes', 'knowledge', 'local']
  },
  {
    id: 'time',
    name: 'Time & Timezones',
    tagline: 'Accurate local clocks and IANA timezone conversions on the host.',
    category: 'local',
    icon: 'cron',
    kind: 'command',
    command: 'uvx',
    baseArgs: ['mcp-server-time'],
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/time',
    keywords: ['time', 'clock', 'timezone', 'schedule', 'local']
  },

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
    tokenRequired: true,
    tokenPlaceholder: 'ntn_…',
    tokenHint: 'Create an internal integration token in Notion Settings → Connections.',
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
    tokenRequired: true,
    tokenPlaceholder: 'lin_api_…',
    tokenHint: 'Generate a personal API key in Linear Settings → Account → Security & Access.',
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
    tokenRequired: true,
    tokenPlaceholder: 'Atlassian bearer token',
    tokenHint: 'Uses Atlassian remote MCP authentication.',
    oauthCapable: true,
    docsUrl: 'https://support.atlassian.com/atlassian-rovo-mcp-server/',
    keywords: ['jira', 'confluence', 'atlassian', 'tickets', 'wiki', 'tasks']
  },
  {
    id: 'slack',
    name: 'Slack',
    tagline: 'Read channels, search threads, and post updates to your Slack workspace.',
    category: 'productivity',
    icon: 'slack',
    kind: 'command',
    command: 'npx',
    baseArgs: ['-y', '@modelcontextprotocol/server-slack'],
    envFields: [
      {
        key: 'SLACK_BOT_TOKEN',
        label: 'Slack Bot Token',
        placeholder: 'xoxb-…',
        secret: true,
        required: true,
        hint: 'Bot User OAuth Token from your Slack app (kept write-only by Prometheus).'
      },
      {
        key: 'SLACK_TEAM_ID',
        label: 'Workspace Team ID',
        placeholder: 'T01234567',
        secret: false,
        required: true
      }
    ],
    docsUrl: 'https://github.com/modelcontextprotocol/servers-archived/tree/main/src/slack',
    keywords: ['slack', 'chat', 'channels', 'messages', 'team']
  },
  {
    id: 'home-assistant',
    name: 'Home Assistant',
    tagline: 'Inspect sensors, rooms, and trigger automations on your local Home Assistant.',
    category: 'productivity',
    icon: 'home',
    kind: 'url',
    url: 'http://127.0.0.1:8123/mcp_server/sse',
    urlEditable: true,
    transport: 'sse',
    tokenRequired: true,
    tokenPlaceholder: 'Long-Lived Access Token',
    tokenHint: 'Enable the Model Context Protocol Server integration in Home Assistant and paste a Long-Lived Access Token. Update the URL to your LAN IP or HTTPS address.',
    docsUrl: 'https://www.home-assistant.io/integrations/mcp_server/',
    keywords: ['home', 'assistant', 'smart home', 'lights', 'iot', 'local', 'automation']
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
    tokenRequired: true,
    tokenPlaceholder: 'github_pat_… or ghp_…',
    tokenHint: 'Use a fine-grained Personal Access Token scoped to only the repositories you want the agent to reach.',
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
    tokenRequired: true,
    tokenPlaceholder: 'Cloudflare API token',
    tokenHint: 'Scoped API token from Cloudflare Dashboard → Profile → API Tokens.',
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
    tokenRequired: true,
    tokenPlaceholder: 'Vercel access token',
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
    tokenRequired: true,
    tokenPlaceholder: 'sntryu_…',
    tokenHint: 'User Auth Token from Sentry Settings → Developer Settings.',
    oauthCapable: true,
    docsUrl: 'https://docs.sentry.io/product/sentry-mcp/',
    keywords: ['sentry', 'errors', 'bugs', 'monitoring', 'traces', 'logs']
  },

  // ── Databases & Search ────────────────────────────────────────────────────
  {
    id: 'sqlite',
    name: 'SQLite',
    tagline: 'Inspect schemas and run SQL queries against a local SQLite database.',
    category: 'data',
    icon: 'database',
    kind: 'command',
    command: 'uvx',
    baseArgs: ['mcp-server-sqlite'],
    argFields: [
      {
        id: 'db',
        label: 'SQLite file path (on Prometheus host)',
        flag: '--db-path',
        placeholder: '~/data/app.db',
        required: true
      }
    ],
    docsUrl: 'https://github.com/modelcontextprotocol/servers-archived/tree/main/src/sqlite',
    keywords: ['sqlite', 'sql', 'database', 'db', 'local', 'query']
  },
  {
    id: 'postgres',
    name: 'PostgreSQL',
    tagline: 'Inspect schemas, explain plans, and query PostgreSQL safely.',
    category: 'data',
    icon: 'database',
    kind: 'command',
    command: 'uvx',
    baseArgs: ['postgres-mcp', '--access-mode=restricted'],
    envFields: [
      {
        key: 'DATABASE_URI',
        label: 'PostgreSQL connection URI',
        placeholder: 'postgresql://user:pass@localhost:5432/mydb',
        secret: true,
        required: true,
        hint: 'Stored write-only in Prometheus env (never placed in command arguments). Runs in restricted read-only mode by default.'
      }
    ],
    docsUrl: 'https://github.com/crystaldba/postgres-mcp',
    keywords: ['postgres', 'postgresql', 'sql', 'database', 'db', 'query']
  },
  {
    id: 'supabase',
    name: 'Supabase',
    tagline: 'Manage Supabase tables, SQL queries, edge functions, and logs.',
    category: 'data',
    icon: 'database',
    kind: 'url',
    url: 'https://mcp.supabase.com/mcp',
    transport: 'streamable-http',
    tokenRequired: true,
    tokenPlaceholder: 'sbp_…',
    tokenHint: 'Personal access token from Supabase Account → Access Tokens.',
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
    headerName: 'x-api-key',
    tokenRequired: false,
    tokenPlaceholder: 'Optional Exa API key',
    tokenHint: 'Leave blank for default rate limits or paste an Exa key for higher quota.',
    docsUrl: 'https://docs.exa.ai/reference/exa-mcp',
    keywords: ['search', 'web', 'research', 'exa', 'semantic']
  },
  {
    id: 'brave-search',
    name: 'Brave Search',
    tagline: 'Independent web and local search via the Brave Search API.',
    category: 'data',
    icon: 'browser',
    kind: 'command',
    command: 'npx',
    baseArgs: ['-y', '@modelcontextprotocol/server-brave-search'],
    envFields: [
      {
        key: 'BRAVE_API_KEY',
        label: 'Brave Search API Key',
        placeholder: 'BSA…',
        secret: true,
        required: true
      }
    ],
    docsUrl: 'https://github.com/modelcontextprotocol/servers-archived/tree/main/src/brave-search',
    keywords: ['search', 'web', 'brave', 'research']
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
    tokenRequired: true,
    tokenPlaceholder: 'figd_…',
    tokenHint: 'Personal access token from Figma Settings → Security.',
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
    tokenRequired: true,
    tokenPlaceholder: 'rk_test_… or rk_live_…',
    tokenHint: 'Strongly prefer a Restricted API Key (rk_…) with read-only permissions.',
    oauthCapable: true,
    docsUrl: 'https://docs.stripe.com/mcp',
    keywords: ['stripe', 'payments', 'billing', 'invoices', 'commerce']
  }
]

export interface PresetDraft {
  name: string
  url: string
  token: string
  args: Record<string, string>
  env: Record<string, string>
}

export function initialPresetDraft(preset: ConnectorPreset): PresetDraft {
  const args: Record<string, string> = {}
  for (const f of preset.argFields ?? []) args[f.id] = ''
  const env: Record<string, string> = {}
  for (const f of preset.envFields ?? []) env[f.key] = ''
  return {
    name: preset.id,
    url: preset.url ?? '',
    token: '',
    args,
    env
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
  const pUrl = preset.kind === 'url' ? normalizeEndpoint(preset.url) : ''
  return servers.find((s) => {
    if (s.id.toLowerCase() === pid || s.name.toLowerCase() === pid) return true
    if (pUrl && s.url && normalizeEndpoint(s.url) === pUrl) return true
    return false
  })
}

const SERVER_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/
// eslint-disable-next-line no-control-regex
const CTRL_RE = /[\u0000-\u001f\u007f]/

/** Validate a preset setup submission before any write. Returns '' when valid, else a clear message. */
export function presetProblem(preset: ConnectorPreset, draft: PresetDraft): string {
  const name = draft.name.trim()
  if (!name) return 'Give the connector a server name.'
  if (!SERVER_NAME_RE.test(name)) return 'Server names may only use letters, digits, hyphens, and underscores (up to 64 characters).'

  if (preset.kind === 'url') {
    const url = (preset.urlEditable ? draft.url : preset.url ?? draft.url).trim()
    if (preset.tokenRequired && !draft.token.trim()) {
      return `Paste a token for ${preset.name} before connecting.`
    }
    return urlServerProblem({
      name,
      url,
      transport: preset.transport ?? 'streamable-http',
      token: draft.token,
      headerName: preset.headerName ?? DEFAULT_TOKEN_HEADER
    })
  }

  for (const field of preset.argFields ?? []) {
    const val = (draft.args[field.id] ?? '').trim()
    if (field.required && !val) return `Enter ${field.label.toLowerCase()}.`
    if (val && CTRL_RE.test(val)) return `${field.label} contains an invalid control character.`
  }
  for (const field of preset.envFields ?? []) {
    const val = (draft.env[field.key] ?? '').trim()
    if (field.required && !val) return `Enter ${field.label}.`
    if (val && CTRL_RE.test(val)) return `${field.label} contains a line break or hidden control character. Paste it again.`
  }
  return ''
}

/** Build the exact `POST /api/mcp/servers` body for a preset. Secrets go strictly in `headers` or `env`. */
export function presetServerBody(preset: ConnectorPreset, draft: PresetDraft): Record<string, unknown> {
  const name = draft.name.trim()
  if (preset.kind === 'url') {
    const url = (preset.urlEditable ? draft.url : preset.url ?? draft.url).trim()
    return urlServerBody({
      name,
      url,
      transport: preset.transport ?? 'streamable-http',
      token: draft.token,
      headerName: preset.headerName ?? DEFAULT_TOKEN_HEADER
    })
  }

  const args: string[] = [...(preset.baseArgs ?? [])]
  for (const field of preset.argFields ?? []) {
    const val = (draft.args[field.id] ?? '').trim()
    if (!val) continue
    if (field.flag) args.push(field.flag)
    args.push(val)
  }

  const env: Record<string, string> = {}
  for (const field of preset.envFields ?? []) {
    const val = (draft.env[field.key] ?? '').trim()
    if (val) env[field.key] = val
  }

  const body: Record<string, unknown> = {
    name,
    command: preset.command ?? '',
    args
  }
  if (Object.keys(env).length > 0) body.env = env
  return body
}

/** Human-readable command preview shown in the setup sheet (never includes env values). */
export function presetCommandPreview(preset: ConnectorPreset, draft: PresetDraft): string {
  if (preset.kind !== 'command') return ''
  const parts: string[] = [preset.command ?? '', ...(preset.baseArgs ?? [])]
  for (const field of preset.argFields ?? []) {
    const val = (draft.args[field.id] ?? '').trim() || `<${field.id}>`
    if (field.flag) parts.push(field.flag)
    parts.push(val)
  }
  return parts.filter(Boolean).join(' ')
}
