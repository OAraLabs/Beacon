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
export type ConnectorAuthMode = 'oauth-only' | 'oauth-client-app' | 'oauth-or-token' | 'token-only' | 'optional-token'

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
  /** Default OAuth scopes requested for pre-registered OAuth client-app presets (e.g. Google Workspace). */
  defaultScopes?: readonly string[]
  docsUrl: string
  keywords: readonly string[]
}

const GOOGLE_OAUTH_HINT =
  'Uses Google’s official remote MCP server directly from your machine (no third-party proxy). Create one Desktop app OAuth Client ID + Secret in Google Cloud Console (reusable across Gmail, Calendar, Drive, Docs, Sheets & Slides) — requires Prometheus 0.10.2 or later.'

export const CONNECTOR_CATALOG: readonly ConnectorPreset[] = [
  // ── Workspace & Productivity ──────────────────────────────────────────────
  {
    id: 'gmail',
    name: 'Gmail',
    tagline: 'Search threads, read messages, and draft replies in your Gmail account.',
    category: 'productivity',
    icon: 'mail',
    kind: 'url',
    url: 'https://gmailmcp.googleapis.com/mcp/v1',
    transport: 'streamable-http',
    authMode: 'oauth-client-app',
    tokenRequired: false,
    tokenHint: GOOGLE_OAUTH_HINT,
    oauthCapable: true,
    defaultScopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.compose'
    ],
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
    keywords: ['gmail', 'google', 'email', 'mail', 'inbox', 'messages', 'workspace']
  },
  {
    id: 'google-calendar',
    name: 'Google Calendar',
    tagline: 'Check upcoming events, availability, and create or update calendar invites.',
    category: 'productivity',
    icon: 'calendar',
    kind: 'url',
    url: 'https://calendarmcp.googleapis.com/mcp/v1',
    transport: 'streamable-http',
    authMode: 'oauth-client-app',
    tokenRequired: false,
    tokenHint: GOOGLE_OAUTH_HINT,
    oauthCapable: true,
    defaultScopes: [
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/calendar.events'
    ],
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
    keywords: ['google', 'calendar', 'gcal', 'events', 'schedule', 'meetings', 'workspace']
  },
  {
    id: 'google-drive',
    name: 'Google Drive',
    tagline: 'Search, read, and organize files and folders in Google Drive.',
    category: 'productivity',
    icon: 'files',
    kind: 'url',
    url: 'https://drivemcp.googleapis.com/mcp/v1',
    transport: 'streamable-http',
    authMode: 'oauth-client-app',
    tokenRequired: false,
    tokenHint: GOOGLE_OAUTH_HINT,
    oauthCapable: true,
    defaultScopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/drive.file'
    ],
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
    keywords: ['google', 'drive', 'gdrive', 'files', 'storage', 'folders', 'workspace']
  },
  {
    id: 'google-docs',
    name: 'Google Docs',
    tagline: 'Read, draft, and edit Google Docs documents directly.',
    category: 'productivity',
    icon: 'files',
    kind: 'url',
    url: 'https://docsmcp.googleapis.com/mcp/v1',
    transport: 'streamable-http',
    authMode: 'oauth-client-app',
    tokenRequired: false,
    tokenHint: GOOGLE_OAUTH_HINT,
    oauthCapable: true,
    defaultScopes: [
      'https://www.googleapis.com/auth/documents',
      'https://www.googleapis.com/auth/drive.readonly'
    ],
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
    keywords: ['google', 'docs', 'gdocs', 'documents', 'writing', 'notes', 'workspace']
  },
  {
    id: 'google-sheets',
    name: 'Google Sheets',
    tagline: 'Read, query, and update spreadsheets and cell ranges in Google Sheets.',
    category: 'productivity',
    icon: 'database',
    kind: 'url',
    url: 'https://sheetsmcp.googleapis.com/mcp/v1',
    transport: 'streamable-http',
    authMode: 'oauth-client-app',
    tokenRequired: false,
    tokenHint: GOOGLE_OAUTH_HINT,
    oauthCapable: true,
    defaultScopes: [
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/drive.readonly'
    ],
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
    keywords: ['google', 'sheets', 'gsheets', 'spreadsheets', 'tables', 'data', 'workspace']
  },
  {
    id: 'google-slides',
    name: 'Google Slides',
    tagline: 'Inspect, create, and update slide decks in Google Slides.',
    category: 'productivity',
    icon: 'skills',
    kind: 'url',
    url: 'https://slidesmcp.googleapis.com/mcp/v1',
    transport: 'streamable-http',
    authMode: 'oauth-client-app',
    tokenRequired: false,
    tokenHint: GOOGLE_OAUTH_HINT,
    oauthCapable: true,
    defaultScopes: [
      'https://www.googleapis.com/auth/presentations',
      'https://www.googleapis.com/auth/drive.readonly'
    ],
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
    keywords: ['google', 'slides', 'gslides', 'presentations', 'decks', 'workspace']
  },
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
    id: 'todoist',
    name: 'Todoist',
    tagline: 'Create, complete, and organize tasks, projects, and reminders in Todoist.',
    category: 'productivity',
    icon: 'tasks',
    kind: 'url',
    url: 'https://ai.todoist.net/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Todoist’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://developer.todoist.com/',
    keywords: ['todoist', 'tasks', 'todos', 'reminders', 'projects', 'checklist']
  },
  {
    id: 'clickup',
    name: 'ClickUp',
    tagline: 'Manage ClickUp tasks, spaces, lists, docs, and sprint status.',
    category: 'productivity',
    icon: 'tasks',
    kind: 'url',
    url: 'https://mcp.clickup.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'ClickUp’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://developer.clickup.com/',
    keywords: ['clickup', 'tasks', 'projects', 'sprints', 'docs', 'workspace']
  },
  {
    id: 'monday',
    name: 'monday.com',
    tagline: 'Query and update monday.com boards, items, columns, and timelines.',
    category: 'productivity',
    icon: 'tasks',
    kind: 'url',
    url: 'https://mcp.monday.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'monday.com’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://developer.monday.com/',
    keywords: ['monday', 'boards', 'projects', 'tasks', 'crm', 'work']
  },
  {
    id: 'granola',
    name: 'Granola',
    tagline: 'Search and summarize your Granola meeting notes and transcripts.',
    category: 'productivity',
    icon: 'memory',
    kind: 'url',
    url: 'https://mcp.granola.ai/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Granola’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://www.granola.ai/',
    keywords: ['granola', 'meetings', 'notes', 'transcripts', 'calls', 'summaries']
  },
  {
    id: 'calendly',
    name: 'Calendly',
    tagline: 'Check scheduling availability, upcoming bookings, and invitee details in Calendly.',
    category: 'productivity',
    icon: 'calendar',
    kind: 'url',
    url: 'https://mcp.calendly.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Calendly’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://developer.calendly.com/',
    keywords: ['calendly', 'calendar', 'scheduling', 'meetings', 'bookings', 'availability']
  },
  {
    id: 'dropbox',
    name: 'Dropbox',
    tagline: 'Search, read, and organize files and shared folders in your Dropbox.',
    category: 'productivity',
    icon: 'files',
    kind: 'url',
    url: 'https://mcp.dropbox.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Dropbox’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://www.dropbox.com/developers',
    keywords: ['dropbox', 'files', 'storage', 'cloud', 'documents', 'folders']
  },
  {
    id: 'zapier',
    name: 'Zapier',
    tagline: 'Run Zapier actions and connect workflows across thousands of apps.',
    category: 'productivity',
    icon: 'plug',
    kind: 'url',
    url: 'https://mcp.zapier.com/api/mcp/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Zapier’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://zapier.com/mcp',
    keywords: ['zapier', 'automation', 'workflows', 'zaps', 'gmail', 'slack', 'calendar', 'apps']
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
    id: 'railway',
    name: 'Railway',
    tagline: 'Deploy services, inspect logs, manage environments, and query variables on Railway.',
    category: 'developer',
    icon: 'cloud',
    kind: 'url',
    url: 'https://mcp.railway.com',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Railway’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://docs.railway.com/',
    keywords: ['railway', 'deploy', 'hosting', 'cloud', 'services', 'logs', 'containers']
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

  {
    id: 'posthog',
    name: 'PostHog',
    tagline: 'Query product analytics, feature flags, experiments, and error insights in PostHog.',
    category: 'developer',
    icon: 'system',
    kind: 'url',
    url: 'https://mcp.posthog.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'PostHog’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://posthog.com/docs/model-context-protocol',
    keywords: ['posthog', 'analytics', 'events', 'flags', 'experiments', 'metrics']
  },
  {
    id: 'intercom',
    name: 'Intercom',
    tagline: 'Search customer conversations, contacts, and help center articles in Intercom.',
    category: 'developer',
    icon: 'messaging',
    kind: 'url',
    url: 'https://mcp.intercom.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Intercom’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://developers.intercom.com/',
    keywords: ['intercom', 'support', 'tickets', 'customers', 'chat', 'helpdesk']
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

  {
    id: 'airtable',
    name: 'Airtable',
    tagline: 'Browse bases, inspect table schemas, and query or update records in Airtable.',
    category: 'data',
    icon: 'database',
    kind: 'url',
    url: 'https://mcp.airtable.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Airtable’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://airtable.com/developers/web/api/introduction',
    keywords: ['airtable', 'tables', 'bases', 'spreadsheets', 'database', 'records']
  },
  {
    id: 'neon',
    name: 'Neon',
    tagline: 'Manage serverless Postgres projects, branches, SQL queries, and migrations on Neon.',
    category: 'data',
    icon: 'database',
    kind: 'url',
    url: 'https://mcp.neon.tech/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Neon’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://neon.tech/docs/ai/neon-mcp-server',
    keywords: ['neon', 'postgres', 'postgresql', 'sql', 'database', 'branches']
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
  },
  {
    id: 'canva',
    name: 'Canva',
    tagline: 'Search, create, resize, and review Canva designs and presentations.',
    category: 'design',
    icon: 'skills',
    kind: 'url',
    url: 'https://mcp.canva.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Canva’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://www.canva.dev/',
    keywords: ['canva', 'design', 'graphics', 'slides', 'brand', 'presentations']
  },
  {
    id: 'webflow',
    name: 'Webflow',
    tagline: 'Inspect sites, edit CMS collections, and publish updates on Webflow.',
    category: 'design',
    icon: 'browser',
    kind: 'url',
    url: 'https://mcp.webflow.com/mcp',
    transport: 'streamable-http',
    authMode: 'oauth-only',
    tokenRequired: false,
    tokenHint: 'Webflow’s hosted MCP server uses browser OAuth 2.1 sign-in.',
    oauthCapable: true,
    docsUrl: 'https://developers.webflow.com/',
    keywords: ['webflow', 'websites', 'cms', 'pages', 'design', 'publish']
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
  if (preset.authMode === 'oauth-only' || preset.authMode === 'oauth-client-app') {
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
    token: preset.authMode === 'oauth-only' || preset.authMode === 'oauth-client-app' ? '' : draft.token,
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
