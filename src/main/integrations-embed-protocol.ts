import { protocol } from 'electron'
import {
  INTEGRATION_EMBED_SCHEME,
  isAllowedEmbedUpstream,
  parseIntegrationEmbedUrl,
  type IntegrationEntry
} from '@shared/integrations'

// beacon-integration://<integrationId>/<path> — main-process reverse proxy for
// embedded control-surface integration UIs (`type: "embed"`).
//
// Trust & secret ownership:
// - Neither the Beacon renderer nor any embedded iframe ever receives an entry's
//   raw upstream baseUrl or keychain bearer token.
// - Each integration gets its own Chromium origin (`beacon-integration://<id>`),
//   isolating localStorage/DOM across plugins with zero access to `window.beacon`.
// - Incoming Cookie / Authorization / Origin / Referer headers are stripped before
//   forwarding; main injects the stored bearer token for the target entry only.
// - `redirect: 'manual'` blocks upstream 3xx SSRF; cross-origin redirects are refused
//   loudly (502) and relative/same-origin redirects are rewritten back onto the
//   `beacon-integration://<id>` origin.
// - Upstream Set-Cookie headers are stripped, X-Content-Type-Options: nosniff and
//   Referrer-Policy: no-referrer are enforced, and Range headers pass through for
//   streaming media playback (`stream: true` on the scheme registration).

export const INTEGRATION_EMBED_SCHEME_SPEC = {
  scheme: INTEGRATION_EMBED_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    stream: true
  }
} as const

export interface IntegrationEmbedSource {
  entry(id: string): IntegrationEntry | null
}

export interface IntegrationEmbedDeps {
  getManager: () => IntegrationEmbedSource
  tokenFor: (entry: IntegrationEntry) => string | null
  fetchImpl?: typeof fetch
}

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const NULL_BODY_STATUSES = new Set([204, 205, 304])

const STRIP_REQUEST_HEADERS = [
  'cookie',
  'authorization',
  'proxy-authorization',
  'host',
  'origin',
  'referer',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade'
]

const STRIP_RESPONSE_HEADERS = [
  'set-cookie',
  'set-cookie2',
  'refresh',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'proxy-authenticate',
  // Never allow one embedded integration to read another integration's authenticated responses via CORS.
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-allow-methods',
  'access-control-allow-headers',
  'access-control-expose-headers'
]

function refuse(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    }
  })
}

/** Packaged Beacon renders from `file://`. When an upstream plugin explicitly opts into
 *  Beacon embedding by listing `beacon-integration:` in its CSP `frame-ancestors`, narrow
 *  that scheme-wide token to this plugin's exact `selfOrigin` (blocking other plugins from
 *  framing it) and admit `file:` so packaged builds render cleanly. Respects `;` and `,`
 *  policy boundaries and leaves `frame-ancestors 'none'` untouched. */
function adjustEmbedCsp(csp: string | null, selfOrigin: string): string | null {
  if (!csp) return null
  return csp.replace(/(^|[;,]\s*)(frame-ancestors\s+)([^;,]+)/gi, (full, lead: string, directive: string, sources: string) => {
    const tokens = sources.trim().split(/\s+/).filter(Boolean)
    if (!tokens.some((t) => t.toLowerCase() === `${INTEGRATION_EMBED_SCHEME}:`)) return full
    const narrowed = tokens.map((t) => (t.toLowerCase() === `${INTEGRATION_EMBED_SCHEME}:` ? selfOrigin : t))
    if (!narrowed.some((t) => t.toLowerCase() === 'file:')) narrowed.push('file:')
    return `${lead}${directive}${narrowed.join(' ')}`
  })
}

/** Pure protocol handler factory (testable directly under ELECTRON_RUN_AS_NODE). */
export function createIntegrationEmbedHandler(
  deps: IntegrationEmbedDeps
): (request: Request) => Promise<Response> {
  const doFetch = deps.fetchImpl ?? fetch

  return async (request: Request): Promise<Response> => {
    const method = (request.method || 'GET').toUpperCase()
    if (!ALLOWED_METHODS.has(method)) return refuse(405, 'method_not_allowed')

    const parsed = parseIntegrationEmbedUrl(request.url)
    if (!parsed) return refuse(403, 'illegal_path')

    const entry = deps.getManager().entry(parsed.integrationId)
    if (!entry || !entry.enabled) return refuse(404, 'integration_disabled')

    const allowRemote = entry.options?.allowRemoteEmbed === true
    if (!isAllowedEmbedUpstream(entry.baseUrl, allowRemote)) {
      return refuse(403, 'upstream_not_allowed')
    }

    // Cross-integration isolation:
    // 1. Any present Origin header (including `Origin: null` from opaque sandboxed frames)
    //    must strictly equal `selfOrigin`.
    // 2. State-changing methods (POST/PUT/PATCH/DELETE) require `Origin === selfOrigin`.
    // 3. When Chromium emits `Sec-Fetch-Site`, cross-origin requests are refused except for
    //    the initial top-level iframe document navigation (`GET` + `navigate` + `iframe`).
    // 4. Any `beacon-integration://` Referer from a different plugin ID is refused.
    const selfOrigin = `${INTEGRATION_EMBED_SCHEME}://${entry.id.toLowerCase()}`
    const incomingOrigin = (request.headers.get('origin') ?? '').trim().toLowerCase()
    if (incomingOrigin && incomingOrigin !== selfOrigin) {
      return refuse(403, 'cross_origin_refused')
    }
    if (STATE_CHANGING_METHODS.has(method) && incomingOrigin !== selfOrigin) {
      return refuse(403, 'cross_origin_refused')
    }
    const secFetchSite = (request.headers.get('sec-fetch-site') ?? '').trim().toLowerCase()
    if (secFetchSite && secFetchSite !== 'same-origin') {
      const secFetchMode = (request.headers.get('sec-fetch-mode') ?? '').trim().toLowerCase()
      const secFetchDest = (request.headers.get('sec-fetch-dest') ?? '').trim().toLowerCase()
      const isInitialIframeNav = method === 'GET' && secFetchMode === 'navigate' && secFetchDest === 'iframe'
      if (!isInitialIframeNav) {
        return refuse(403, 'cross_origin_refused')
      }
    }
    const incomingReferer = (request.headers.get('referer') ?? '').trim()
    if (incomingReferer.toLowerCase().startsWith(`${INTEGRATION_EMBED_SCHEME}://`)) {
      try {
        const refHost = new URL(incomingReferer).hostname.toLowerCase()
        if (refHost !== entry.id.toLowerCase()) {
          return refuse(403, 'cross_origin_refused')
        }
      } catch {
        return refuse(403, 'cross_origin_refused')
      }
    }

    const fwdHeaders = new Headers(request.headers)
    for (const h of STRIP_REQUEST_HEADERS) fwdHeaders.delete(h)
    const token = deps.tokenFor(entry)
    if (token) fwdHeaders.set('Authorization', `Bearer ${token}`)

    const upstreamUrl = `${entry.baseUrl}${parsed.relPath}`
    let upstream: Response
    try {
      const init: RequestInit & { duplex?: 'half' } = {
        method,
        headers: fwdHeaders,
        redirect: 'manual',
        ...(request.signal ? { signal: request.signal } : {})
      }
      if (method !== 'GET' && method !== 'HEAD' && request.body !== null) {
        init.body = request.body
        init.duplex = 'half'
      }
      upstream = await doFetch(upstreamUrl, init)
    } catch {
      return refuse(502, 'integration_unreachable')
    }

    const respHeaders = new Headers(upstream.headers)
    for (const h of STRIP_RESPONSE_HEADERS) respHeaders.delete(h)
    // Node's fetch transparently decompresses gzip/br bodies; drop stale encoding/length headers.
    if (respHeaders.has('content-encoding')) {
      respHeaders.delete('content-encoding')
      respHeaders.delete('content-length')
    }
    respHeaders.set('X-Content-Type-Options', 'nosniff')
    respHeaders.set('Referrer-Policy', 'no-referrer')

    // Never allow a 3xx upstream redirect to escape the plugin's own origin (or baseUrl
    // path prefix) onto arbitrary LAN/external hosts. Same-origin redirects rewrite back to
    // the `beacon-integration://<id>` origin; escaping redirects fail closed (502).
    if (upstream.status >= 300 && upstream.status < 400) {
      const loc = respHeaders.get('location')
      if (loc) {
        try {
          const base = new URL(entry.baseUrl)
          const resolved = new URL(loc, upstreamUrl)
          if (resolved.origin !== base.origin) {
            return refuse(502, 'upstream_redirect_refused')
          }
          const basePath = base.pathname.replace(/\/+$/, '')
          let relPathname = resolved.pathname
          if (basePath) {
            if (relPathname === basePath) {
              relPathname = '/'
            } else if (relPathname.startsWith(`${basePath}/`)) {
              relPathname = relPathname.slice(basePath.length)
            } else {
              return refuse(502, 'upstream_redirect_refused')
            }
          }
          const rewritten = `${relPathname}${resolved.search}`
          const check = parseIntegrationEmbedUrl(
            `${INTEGRATION_EMBED_SCHEME}://${encodeURIComponent(entry.id)}${rewritten}`
          )
          if (!check) return refuse(502, 'upstream_redirect_refused')
          respHeaders.set(
            'location',
            `${INTEGRATION_EMBED_SCHEME}://${encodeURIComponent(entry.id)}${check.relPath}`
          )
        } catch {
          return refuse(502, 'upstream_redirect_refused')
        }
      }
    }

    const adjustedCsp = adjustEmbedCsp(respHeaders.get('content-security-policy'), selfOrigin)
    if (adjustedCsp !== null) {
      respHeaders.set('Content-Security-Policy', adjustedCsp)
    }

    const responseBody = NULL_BODY_STATUSES.has(upstream.status) ? null : upstream.body
    return new Response(responseBody, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: respHeaders
    })
  }
}

/** Register the `beacon-integration://` handler after `app.whenReady()`. */
export function registerIntegrationEmbedProtocol(deps: IntegrationEmbedDeps): void {
  protocol.handle(INTEGRATION_EMBED_SCHEME, createIntegrationEmbedHandler(deps))
}
