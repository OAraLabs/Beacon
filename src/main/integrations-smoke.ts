// Integrations smoke — headless (ELECTRON_RUN_AS_NODE) checks for the generic
// control-surface layer (contract v0.1). Pure data-layer: no daemon, no DOM.
// Structure per nav-smoke: assert() counter, refuse-to-vacuously-pass guard,
// programmatic enumeration, fixed-count fail-loud total, RESULT banner.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  EMBED_IFRAME_SANDBOX,
  INTEGRATION_EMBED_SCHEME,
  IntegrationEntry,
  IntegrationStatus,
  SUPPORTED_CONTRACT_VERSION,
  VIEW_TYPES,
  asBrowser,
  asControls,
  asEvents,
  asVitals,
  buildEmbedSrc,
  classifyHealth,
  isAllowedEmbedUpstream,
  isAllowedIntegrationPath,
  isAuthFailure,
  isSupportedViewType,
  parseIntegrationEmbedUrl,
  parseManifest,
  promotedEmbedWorkspaces,
  sanitizeIntegrations
} from '../shared/integrations'
import { createIntegrationEmbedHandler } from './integrations-embed-protocol'
import { NAV_VIEWS, NAV_TREE, flattenNavTree } from '../shared/views'

let checks = 0
let failures = 0
function assert(cond: boolean, label: string): void {
  checks++
  if (cond) console.log(`[integrations-smoke] PASS ${label}`)
  else {
    failures++
    console.error(`[integrations-smoke] FAIL ${label}`)
  }
}

async function main(): Promise<void> {
  // Refuse to vacuously pass if the shared module lost its exports.
  if (!sanitizeIntegrations || !parseManifest || !isAllowedIntegrationPath || !VIEW_TYPES.length) {
    console.error('[integrations-smoke] shared/integrations exports missing — refusing to vacuously pass')
    process.exit(1)
  }

  // ── A. sanitize: garbage-safety + round-trip (6 checks) ────────────────
  assert(sanitizeIntegrations(null).length === 0, 'A1 sanitize(null) -> []')
  assert(sanitizeIntegrations([{ id: 'x y', baseUrl: 'http://h' }]).length === 0, 'A2 illegal id dropped')
  assert(sanitizeIntegrations([{ id: 'a', baseUrl: 'ftp://h' }]).length === 0, 'A3 non-http scheme dropped')
  const clean = sanitizeIntegrations([
    { id: 'jv', name: 'J', baseUrl: 'http://127.0.0.1:8015/', authRef: 'none' },
    { id: 'jv', name: 'dup', baseUrl: 'http://127.0.0.1:9' }
  ])
  assert(clean.length === 1 && clean[0].baseUrl === 'http://127.0.0.1:8015', 'A4 dedupe + trailing-slash strip')
  assert(clean[0].enabled === true, 'A5 enabled defaults true')
  const rt: IntegrationEntry[] = sanitizeIntegrations(JSON.parse(JSON.stringify(clean)))
  assert(rt.length === 1 && rt[0].id === 'jv', 'A6 JSON round-trip stable')

  // ── B. path guard (4 checks) ───────────────────────────────────────────
  assert(isAllowedIntegrationPath('/integration/vitals'), 'B1 allows /integration/vitals')
  assert(!isAllowedIntegrationPath('integration/vitals'), 'B2 rejects relative')
  assert(!isAllowedIntegrationPath('/a/../b'), 'B3 rejects traversal')
  assert(!isAllowedIntegrationPath('/x?u=http://evil'), 'B4 rejects smuggled scheme')

  // ── C. manifest parsing — all four view types enumerated (4 + 4 checks) ─
  const fixtureViews = [
    { type: 'vitals', title: 'V', endpoint: '/integration/vitals' },
    { type: 'browser', title: 'B', endpoint: '/integration/browse/x', searchable: true },
    { type: 'controls', title: 'C', endpoint: '/integration/controls' },
    { type: 'events', title: 'E', poll_endpoint: '/integration/events' }
  ]
  const good = parseManifest({
    contract_version: SUPPORTED_CONTRACT_VERSION,
    integration: { id: 'jv', name: 'J' },
    health_endpoint: '/health',
    views: fixtureViews
  })
  assert(good.problem === null && good.manifest !== null, 'C1 good manifest parses')
  assert(good.manifest!.views.length === 4, 'C2 all four view types kept')
  for (const t of VIEW_TYPES) {
    assert(isSupportedViewType(t), `C3 view type supported: ${t}`)
  }
  const badVer = parseManifest({ contract_version: 2, integration: { id: 'x', name: 'x' }, views: [] })
  assert(badVer.problem?.kind === 'version', 'C4 version mismatch is a LOUD problem')
  const badPath = parseManifest({
    contract_version: 1, integration: { id: 'x', name: 'x' },
    views: [{ type: 'vitals', title: 'V', endpoint: 'http://evil/x' }]
  })
  assert(badPath.problem?.kind === 'shape', 'C5 manifest-declared absolute URL rejected')

  // ── D. payload coercions never throw on garbage (4 checks) ─────────────
  assert(asVitals(undefined).sections.length === 0, 'D1 asVitals(garbage) safe')
  assert(asBrowser({ rows: 'x' }).rows.length === 0, 'D2 asBrowser(garbage) safe')
  assert(asControls({ controls: [{ id: 'k', endpoint: 'http://evil', method: 'POST', label: 'x', confirm: true }] }).controls.length === 0,
    'D3 asControls drops illegal endpoints')
  assert(String(asEvents(null).cursor) === '0', 'D4 asEvents(garbage) safe')

  // ── E. health classification (3 checks) ────────────────────────────────
  assert(classifyHealth({ status: 'ok', degraded: [] }).state === 'ok', 'E1 ok')
  assert(classifyHealth({ status: 'degraded', degraded: [{ component: 't', reason: 'r' }] }).state === 'degraded', 'E2 degraded')
  assert(classifyHealth({ nope: 1 }).state === 'error', 'E3 unrecognized -> error')
  assert(isAuthFailure('HTTP 401: GET /integration/browse/memories — denied'), 'E4 401 classified as auth failure')
  assert(!isAuthFailure('HTTP 500: GET /x — boom'), 'E5 non-401 not auth failure')

  // ── F. nav wiring (2 checks) ────────────────────────────────────────────
  assert(NAV_VIEWS.some((v) => v.id === 'integrations'), 'F1 integrations registered in NAV_VIEWS')
  assert(flattenNavTree(NAV_TREE).includes('integrations'), 'F2 reachable through the nav tree')
  // F3 REMOVED: it pinned NAV_VIEWS.length === 15 while nav-smoke.ts pins the
  // same number authoritatively (17, and it also proves tree coverage). Two
  // files pinning one count is how one goes stale, and this one had — it missed
  // Wiki (#82) and Devices (#88) and left this smoke RED on main. The registry's
  // size is nav-smoke's contract; what THIS file cares about is that
  // integrations is registered and reachable, which F1 and F2 already assert.

  // ── G. genericity guard: zero integration-specific identifiers (1 check) ─
  const shared = readFileSync(join(__dirname, '../../src/shared/integrations.ts'), 'utf8')
  assert(!/jarvis|oara/i.test(shared), 'G1 shared/integrations.ts is integration-agnostic')

  // ── H. embed view & beacon-integration:// proxy (E1–E4 from handoff spec) ─
  // E1: embed view type is supported
  assert(isSupportedViewType('embed') === true, 'E1 isSupportedViewType("embed") === true')

  // E2: parseManifest accepts valid embed view and rejects bad/missing endpoints
  const goodEmbed = parseManifest({
    contract_version: 1,
    integration: { id: 'studio', name: 'Workspace' },
    health_endpoint: '/health',
    views: [{ type: 'embed', title: 'Workspace', endpoint: '/ui', embed: { chromeless: true, min_height_px: 720 } }]
  })
  assert(
    goodEmbed.problem === null &&
      goodEmbed.manifest?.views[0].type === 'embed' &&
      goodEmbed.manifest?.views[0].embed?.chromeless === true &&
      goodEmbed.manifest?.views[0].embed?.min_height_px === 720,
    'E2a parseManifest accepts valid embed view with embed hints'
  )
  const badEmbedAbs = parseManifest({
    contract_version: 1,
    integration: { id: 'studio', name: 'Workspace' },
    views: [{ type: 'embed', title: 'Workspace', endpoint: 'https://evil.test' }]
  })
  const badEmbedTrav = parseManifest({
    contract_version: 1,
    integration: { id: 'studio', name: 'Workspace' },
    views: [{ type: 'embed', title: 'Workspace', endpoint: '/../secret' }]
  })
  const badEmbedEnc = parseManifest({
    contract_version: 1,
    integration: { id: 'studio', name: 'Workspace' },
    views: [{ type: 'embed', title: 'Workspace', endpoint: '/%2e%2e/secret' }]
  })
  const badEmbedMissing = parseManifest({
    contract_version: 1,
    integration: { id: 'studio', name: 'Workspace' },
    views: [{ type: 'embed', title: 'Workspace' }]
  })
  assert(
    badEmbedAbs.problem?.kind === 'shape' &&
      badEmbedTrav.problem?.kind === 'shape' &&
      badEmbedEnc.problem?.kind === 'shape' &&
      badEmbedMissing.problem?.kind === 'shape',
    'E2b parseManifest rejects embed views with absolute, traversal, encoded-traversal, or missing endpoints'
  )
  assert(
    buildEmbedSrc('studio', { endpoint: '/ui', embed: { chromeless: true } }) === `${INTEGRATION_EMBED_SCHEME}://studio/ui?embedded=1` &&
      buildEmbedSrc('studio', { endpoint: '/ui?tab=1', embed: { chromeless: true } }) === `${INTEGRATION_EMBED_SCHEME}://studio/ui?tab=1&embedded=1` &&
      buildEmbedSrc('studio', { endpoint: '/ui', embed: { chromeless: false } }) === `${INTEGRATION_EMBED_SCHEME}://studio/ui` &&
      buildEmbedSrc('studio', { endpoint: 'https://evil.test' }) === null,
    'E2c buildEmbedSrc formats chromeless query cleanly and rejects illegal endpoints'
  )
  assert(
    isAllowedEmbedUpstream('http://127.0.0.1:8125') &&
      isAllowedEmbedUpstream('http://localhost:8125') &&
      isAllowedEmbedUpstream('http://[::1]:8125') &&
      !isAllowedEmbedUpstream('http://192.168.1.50:8125') &&
      !isAllowedEmbedUpstream('http://192.168.1.50:8125', true) &&
      isAllowedEmbedUpstream('https://studio.example.com', true) &&
      !isAllowedEmbedUpstream('https://studio.example.com', false) &&
      !isAllowedEmbedUpstream('http://127.0.0.1:8125?x=1') &&
      !isAllowedEmbedUpstream('http://127.0.0.1:8125#frag'),
    'E2d isAllowedEmbedUpstream allows loopback by default, rejects query/hash, and requires explicit opt-in + https for remote'
  )

  // E3: real beacon-integration:// main-process proxy handler
  {
    const SECRET_TOKEN = 'tok-embed-secret-9999'
    const entries: IntegrationEntry[] = [
      { id: 'studio', name: 'Studio', baseUrl: 'http://127.0.0.1:8125', authRef: 'stored', enabled: true },
      { id: 'off', name: 'Disabled', baseUrl: 'http://127.0.0.1:8126', authRef: 'none', enabled: false },
      { id: 'lan', name: 'PlainLAN', baseUrl: 'http://192.168.1.50:8127', authRef: 'none', enabled: true },
      { id: 'prefixed', name: 'Prefixed', baseUrl: 'http://127.0.0.1:8128/plugin', authRef: 'none', enabled: true }
    ]
    const seenCalls: Array<{ url: string; init?: RequestInit }> = []
    const stubFetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      seenCalls.push({ url, init })
      if (url.endsWith('/redirect-evil')) {
        return new Response(null, { status: 302, headers: { Location: 'https://evil.example/steal' } })
      }
      if (url.endsWith('/redirect-local')) {
        return new Response(null, { status: 302, headers: { Location: '/ui/ready?embedded=1' } })
      }
      if (url.endsWith('/plugin/redirect-sub')) {
        return new Response(null, { status: 302, headers: { Location: '/plugin/ui' } })
      }
      if (url.endsWith('/plugin/redirect-escape')) {
        return new Response(null, { status: 302, headers: { Location: '/other/secret' } })
      }
      if (url.endsWith('/deny-frame')) {
        return new Response('nope', {
          status: 200,
          headers: { 'Content-Security-Policy': "frame-ancestors 'none'" }
        })
      }
      if (url.endsWith('/empty-204')) {
        return new Response(null, { status: 204 })
      }
      return new Response('<html>ok</html>', {
        status: 206,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Encoding': 'gzip',
          'Content-Length': '999',
          Refresh: '0; url=https://evil.example/',
          'Set-Cookie': 'sid=leaked; HttpOnly',
          'Access-Control-Allow-Origin': '*',
          'Content-Security-Policy': "frame-ancestors 'self' beacon-integration: app: http://127.0.0.1:*, script-src 'self'"
        }
      })
    }) as typeof fetch

    const handler = createIntegrationEmbedHandler({
      getManager: () => ({
        entry: (id: string) => entries.find((e) => e.id.toLowerCase() === id.toLowerCase()) ?? null
      }),
      tokenFor: (e) => (e.authRef === 'stored' ? SECRET_TOKEN : null),
      fetchImpl: stubFetch
    })

    const rUnknown = await handler(new Request('beacon-integration://unknown/ui'))
    const rDisabled = await handler(new Request('beacon-integration://off/ui'))
    // Pass raw un-normalized request object (Node's Request constructor collapses %2e%2e before handler runs).
    const rBadPath = await handler({
      url: 'beacon-integration://studio/%2e%2e/secret',
      method: 'GET',
      headers: new Headers(),
      body: null
    } as unknown as Request)
    const rQuadEnc = await handler({
      url: 'beacon-integration://studio/%2525252e%2525252e/secret',
      method: 'GET',
      headers: new Headers(),
      body: null
    } as unknown as Request)
    const rLan = await handler(new Request('beacon-integration://lan/ui'))
    const rCrossPlugin = await handler(
      new Request('beacon-integration://studio/api/projects', {
        headers: { Origin: 'beacon-integration://other-plugin' }
      })
    )
    const rNullOrigin = await handler(
      new Request('beacon-integration://studio/api/projects', {
        method: 'POST',
        headers: { Origin: 'null' }
      })
    )
    const rPostNoOrigin = await handler(
      new Request('beacon-integration://studio/api/projects', { method: 'POST' })
    )
    const rCrossFetchMeta = await handler(
      new Request('beacon-integration://studio/api/projects', {
        headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'script' }
      })
    )
    const rCrossReferer = await handler(
      new Request('beacon-integration://studio/api/projects', {
        headers: { Referer: 'beacon-integration://other-plugin/ui' }
      })
    )
    assert(
      rUnknown.status === 404 &&
        rDisabled.status === 404 &&
        rBadPath.status === 403 &&
        rQuadEnc.status === 403 &&
        rLan.status === 403 &&
        rCrossPlugin.status === 403 &&
        rNullOrigin.status === 403 &&
        rPostNoOrigin.status === 403 &&
        rCrossFetchMeta.status === 403 &&
        rCrossReferer.status === 403,
      'E3a proxy refuses unknown, disabled, encoded/multi-encoded traversal, plain LAN, Origin:null, Origin-less POST, cross-site subresource, and cross-plugin Origin/Referer'
    )
    assert(seenCalls.length === 0, 'E3b refused requests never touch upstream fetch')

    const rOk = await handler(
      new Request('beacon-integration://studio/ui?embedded=1', {
        headers: {
          Cookie: 'session=attacker',
          Authorization: 'Bearer wrong',
          Origin: 'beacon-integration://studio',
          Referer: 'beacon-integration://studio/ui',
          'Sec-Fetch-Site': 'same-origin',
          Range: 'bytes=0-1023'
        }
      })
    )
    const rInitialIframe = await handler(
      new Request('beacon-integration://studio/ui?embedded=1', {
        headers: {
          'Sec-Fetch-Site': 'cross-site',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Dest': 'iframe'
        }
      })
    )
    const rSameOriginPost = await handler(
      new Request('beacon-integration://studio/api/render', {
        method: 'POST',
        headers: { Origin: 'beacon-integration://studio', 'Sec-Fetch-Site': 'same-origin' }
      })
    )
    const sentHeaders = new Headers(seenCalls[0]?.init?.headers)
    assert(
      rOk.status === 206 &&
        rInitialIframe.status === 206 &&
        rSameOriginPost.status === 206 &&
        seenCalls[0]?.url === 'http://127.0.0.1:8125/ui?embedded=1' &&
        seenCalls[0]?.init?.redirect === 'manual' &&
        sentHeaders.get('cookie') === null &&
        sentHeaders.get('origin') === null &&
        sentHeaders.get('referer') === null &&
        sentHeaders.get('authorization') === `Bearer ${SECRET_TOKEN}` &&
        sentHeaders.get('range') === 'bytes=0-1023',
      'E3c proxy allows same-origin requests + initial iframe nav, strips Cookie/Origin/Referer/incoming Auth, injects stored Bearer token, preserves Range, and sets redirect: manual'
    )
    const cspOut = rOk.headers.get('content-security-policy') ?? ''
    assert(
      rOk.headers.get('set-cookie') === null &&
        rOk.headers.get('refresh') === null &&
        rOk.headers.get('content-encoding') === null &&
        rOk.headers.get('content-length') === null &&
        rOk.headers.get('access-control-allow-origin') === null &&
        rOk.headers.get('x-content-type-options') === 'nosniff' &&
        rOk.headers.get('referrer-policy') === 'no-referrer' &&
        cspOut === "frame-ancestors 'self' beacon-integration://studio app: http://127.0.0.1:* file:, script-src 'self'",
      'E3d proxy strips Set-Cookie/Refresh/Encoding/CORS, enforces nosniff + no-referrer, and narrows frame-ancestors per-policy without mutating sibling policies'
    )

    const rEvilRedir = await handler(new Request('beacon-integration://studio/redirect-evil'))
    const rLocalRedir = await handler(new Request('beacon-integration://studio/redirect-local'))
    const rPrefixedRedir = await handler(new Request('beacon-integration://prefixed/redirect-sub'))
    const rPrefixedEscape = await handler(new Request('beacon-integration://prefixed/redirect-escape'))
    const rDenyFrame = await handler(new Request('beacon-integration://studio/deny-frame'))
    const rEmpty204 = await handler(new Request('beacon-integration://studio/empty-204'))
    assert(
      rEvilRedir.status === 502 &&
        rLocalRedir.status === 302 &&
        rLocalRedir.headers.get('location') === 'beacon-integration://studio/ui/ready?embedded=1' &&
        rPrefixedRedir.status === 302 &&
        rPrefixedRedir.headers.get('location') === 'beacon-integration://prefixed/ui' &&
        rPrefixedEscape.status === 502 &&
        rDenyFrame.headers.get('content-security-policy') === "frame-ancestors 'none'" &&
        rEmpty204.status === 204,
      'E3e cross-origin & base-path-escaping 3xx redirects are refused (502), same-origin/prefixed redirects rewrite cleanly, frame-ancestors none is preserved, and 204 null body succeeds'
    )
    assert(
      parseIntegrationEmbedUrl('beacon-integration://user:pass@studio/ui') === null &&
        parseIntegrationEmbedUrl('beacon-integration://@studio/ui') === null &&
        parseIntegrationEmbedUrl('beacon-integration://studio:9999/ui') === null &&
        parseIntegrationEmbedUrl('beacon-integration://studio:/ui') === null &&
        sanitizeIntegrations([
          { id: 'Studio', baseUrl: 'http://127.0.0.1:8125' },
          { id: 'studio', baseUrl: 'http://127.0.0.1:8126' }
        ]).length === 1,
      'E3f parseIntegrationEmbedUrl rejects userinfo/ports (incl. empty @/:) and sanitizeIntegrations dedupes case-insensitively'
    )
  }

  // E4: EmbedFrame iframe sandbox & CSP wiring
  {
    const embedSrc = readFileSync(join(__dirname, '../../src/renderer/src/components/EmbedWorkspaceView.tsx'), 'utf8')
    const panelSrc = readFileSync(join(__dirname, '../../src/renderer/src/components/IntegrationsPanel.tsx'), 'utf8')
    const mainSrc = readFileSync(join(__dirname, '../../src/main/index.ts'), 'utf8')
    assert(
      !EMBED_IFRAME_SANDBOX.includes('allow-top-navigation') &&
        !EMBED_IFRAME_SANDBOX.includes('allow-popups') &&
        !EMBED_IFRAME_SANDBOX.includes('allow-popups-to-escape-sandbox') &&
        embedSrc.includes('sandbox={EMBED_IFRAME_SANDBOX}') &&
        embedSrc.includes('referrerPolicy="no-referrer"') &&
        embedSrc.includes("postMessage({ type: 'beacon:theme', tokens }, targetOrigin)") &&
        !/postMessage\([^)]*,\s*['"]\*['"]\)/.test(embedSrc) &&
        !/postMessage\([^)]*,\s*['"]\*['"]\)/.test(panelSrc) &&
        panelSrc.includes('<EmbedFrame '),
      'E4a EmbedFrame iframe enforces strict sandbox (no top-navigation/popups), no-referrer, and scoped beacon:theme targetOrigin'
    )
    assert(
      mainSrc.includes('frame-src beacon-artifact: beacon-integration: blob:') &&
        mainSrc.includes('registerIntegrationEmbedProtocol('),
      'E4b main shell CSP admits beacon-integration: in frame-src and registers the protocol handler'
    )
  }

  // E5: Browse Extensions catalog only offers install commands for published packages and verified CLI commands
  {
    const PUBLISHED_INSTALL_PACKAGES = new Set<string>(['oara-prometheus'])
    const VERIFIED_OARA_SUBCOMMANDS = new Set<string>([
      'setup',
      'token',
      'pair',
      'acp',
      'doctor',
      'retention',
      'install-service',
      'gepa',
      'scrub',
      'memory-repair',
      'tailscale',
      'daemon',
      'identity',
      'vault',
      'migrate',
      'code',
      'ingest',
      'bakeoff',
      'export',
      'config'
    ])

    const normalizePkg = (raw: string): string =>
      raw
        .replace(/^['"]|['"]$/g, '')
        .replace(/\[[^\]]*\]$/, '')
        .replace(/([=<>!~]=?|@).*$/, '')
        .trim()
        .toLowerCase()
        .replace(/_/g, '-')

    const validateCatalogInstallCommand = (cmd: string): string | null => {
      const trimmed = cmd.trim()
      if (!trimmed) return 'empty installCommand'
      const segments = trimmed.split(/\s*(?:&&|\|\||;|\|)\s*/).filter(Boolean)
      if (segments.length === 0) return 'empty installCommand'

      for (const seg of segments) {
        const tokens = seg.match(/'[^']*'|"[^"]*"|\S+/g) ?? []
        const first = tokens[0]
        if (!first) return 'empty segment'
        const bin = first.toLowerCase()

        if (bin === 'pip' || bin === 'pip3' || bin === 'pipx' || bin === 'brew' || bin === 'npm' || bin === 'npx') {
          let idx = 1
          if (bin !== 'npx') {
            if (tokens[idx]?.toLowerCase() !== 'install') return `unsupported ${bin} subcommand: ${tokens[idx] ?? ''}`
            idx += 1
          }
          const pkgs: string[] = []
          for (; idx < tokens.length; idx += 1) {
            const t = tokens[idx]
            if (!t || t.startsWith('-')) continue
            pkgs.push(normalizePkg(t))
          }
          if (pkgs.length === 0) return `no package name in: ${seg}`
          for (const pkg of pkgs) {
            if (!PUBLISHED_INSTALL_PACKAGES.has(pkg)) return `unpublished package: ${pkg}`
          }
          continue
        }

        if (bin === 'uv') {
          const sub1 = tokens[1]?.toLowerCase()
          const sub2 = tokens[2]?.toLowerCase()
          if ((sub1 !== 'pip' && sub1 !== 'tool') || sub2 !== 'install') return `unsupported uv command: ${seg}`
          const pkgs: string[] = []
          for (let idx = 3; idx < tokens.length; idx += 1) {
            const t = tokens[idx]
            if (!t || t.startsWith('-')) continue
            pkgs.push(normalizePkg(t))
          }
          if (pkgs.length === 0) return `no package name in: ${seg}`
          for (const pkg of pkgs) {
            if (!PUBLISHED_INSTALL_PACKAGES.has(pkg)) return `unpublished package: ${pkg}`
          }
          continue
        }

        if (bin === 'oara' || bin === 'prometheus') {
          const sub = tokens[1]?.toLowerCase() ?? ''
          if (!VERIFIED_OARA_SUBCOMMANDS.has(sub)) return `unverified ${bin} subcommand: ${sub}`
          continue
        }

        return `unverified command binary: ${bin}`
      }
      return null
    }

    const catalogRaw = JSON.parse(
      readFileSync(join(__dirname, '../../src/renderer/src/extensions-catalog.json'), 'utf8')
    ) as unknown
    const catalogBad: string[] = []
    if (!Array.isArray(catalogRaw)) {
      catalogBad.push('extensions-catalog.json must be an array')
    } else {
      for (const item of catalogRaw) {
        if (!item || typeof item !== 'object') {
          catalogBad.push('invalid catalog item')
          continue
        }
        const entry = item as Record<string, unknown>
        if (typeof entry.installCommand === 'string' && entry.installCommand.trim()) {
          const err = validateCatalogInstallCommand(entry.installCommand)
          if (err) catalogBad.push(`${String(entry.id ?? '?')}: ${err}`)
        }
      }
    }
    assert(
      catalogBad.length === 0,
      `E5a every extensions-catalog.json installCommand targets only published packages and verified CLI commands (${catalogBad.join('; ') || 'ok'})`
    )
    assert(
      validateCatalogInstallCommand("pip install 'oara-prometheus[voice]'") === null &&
        validateCatalogInstallCommand('oara daemon') === null &&
        validateCatalogInstallCommand('pipx install oara-studio && oara-studio serve') !== null &&
        validateCatalogInstallCommand('pipx install oara-gym && oara-gym serve') !== null &&
        validateCatalogInstallCommand('oara voice serve') !== null &&
        validateCatalogInstallCommand('pip install not-in-allowlist') !== null,
      'E5b catalog installCommand validator accepts published packages/commands and rejects unpublished or unverified ones'
    )
  }

  // E6: Promoted embed workspaces surface in Workspace SubNav + ⌘K and Integrations stays compact
  {
    const mkStatus = (
      id: string,
      name: string,
      opts: {
        baseUrl?: string
        enabled?: boolean
        allowRemote?: boolean
        health?: IntegrationStatus['health']
        views?: { type: string; title: string; endpoint?: string }[]
      } = {}
    ): IntegrationStatus => ({
      entry: {
        id,
        name,
        baseUrl: opts.baseUrl ?? 'http://127.0.0.1:18140',
        authRef: 'stored',
        enabled: opts.enabled ?? true,
        ...(opts.allowRemote ? { options: { allowRemoteEmbed: true } } : {})
      },
      manifest: opts.views
        ? {
            contract_version: 1,
            integration: { id, name },
            health_endpoint: '/health',
            views: opts.views,
            capabilities: []
          }
        : null,
      problem: null,
      health: opts.health ?? { state: 'ok', degraded: [] }
    })

    const promoted = promotedEmbedWorkspaces([
      mkStatus('zeta', 'Zeta Deck', { views: [{ type: 'embed', title: 'Zeta Workspace', endpoint: '/ui/' }] }),
      mkStatus('alpha', 'Alpha Canvas', {
        health: { state: 'degraded', degraded: [{ component: 'gpu', reason: 'busy' }] },
        views: [{ type: 'vitals', title: 'Vitals', endpoint: '/v1/vitals' }, { type: 'embed', title: 'Canvas', endpoint: '/ui' }]
      }),
      mkStatus('remote-ok', 'Remote Opt-In', {
        baseUrl: 'https://app.example.com',
        allowRemote: true,
        views: [{ type: 'embed', title: 'Remote', endpoint: '/ui' }]
      }),
      mkStatus('remote-denied', 'Remote Denied', {
        baseUrl: 'https://blocked.example.com',
        views: [{ type: 'embed', title: 'Blocked', endpoint: '/ui' }]
      }),
      mkStatus('disabled', 'Disabled App', {
        enabled: false,
        views: [{ type: 'embed', title: 'Off', endpoint: '/ui' }]
      }),
      mkStatus('down', 'Unreachable App', {
        health: { state: 'unreachable', detail: 'HTTP 401' },
        views: [{ type: 'embed', title: 'Down', endpoint: '/ui' }]
      }),
      mkStatus('vitals-only', 'Vitals Only', {
        views: [{ type: 'vitals', title: 'Vitals', endpoint: '/v1/vitals' }]
      }),
      mkStatus('bad-ep', 'Bad Endpoint', {
        views: [{ type: 'embed', title: 'Bad', endpoint: 'https://evil.test' }]
      })
    ])

    assert(
      promoted.map((p) => p.id).join(',') === 'alpha,remote-ok,zeta' &&
        promoted[0].healthState === 'degraded' &&
        promoted[0].viewTitle === 'Canvas' &&
        promoted[2].healthState === 'ok',
      'E6a promotedEmbedWorkspaces filters to enabled ok/degraded integrations with valid allowed embed views and sorts by name'
    )

    const subNavSrc = readFileSync(join(__dirname, '../../src/renderer/src/components/SubNav.tsx'), 'utf8')
    const mainViewSrc = readFileSync(join(__dirname, '../../src/renderer/src/components/MainView.tsx'), 'utf8')
    const panelSrc = readFileSync(join(__dirname, '../../src/renderer/src/components/IntegrationsPanel.tsx'), 'utf8')
    const voiceSrc = readFileSync(join(__dirname, '../../src/renderer/src/components/VoiceSection.tsx'), 'utf8')
    assert(
      subNavSrc.includes('subnav-embed-') &&
        mainViewSrc.includes('<EmbedWorkspaceSurface') &&
        mainViewSrc.includes('id: `embed:${w.id}`') &&
        panelSrc.includes('<VoiceSection collapsible defaultExpanded={false} />') &&
        panelSrc.includes('data-testid="capabilities-toggle"') &&
        voiceSrc.includes('data-testid="voice-section-toggle"'),
      'E6b promoted embed workspaces wire into Workspace SubNav, Command Palette, full-bleed surface, and compact collapsible Integrations panel'
    )
  }

  const EXPECTED = 6 + 4 + (2 + VIEW_TYPES.length + 2) + 4 + 5 + 2 + 1 + 9 + 13 + 2 + 2 // +13: E1-E4, +2: E5 catalog allowlist, +2: E6 promoted embed surface
  // NB: the argument evaluates BEFORE assert() increments — compare to EXPECTED, not EXPECTED+1.
  // ── manifest capabilities (B6 Config surfacing) ───────────────────────────
  // Optional and additive: an integration that predates the field must keep its
  // views, because Beacon disables an integration it cannot parse and voice would
  // go dark on any middleware not updated in lockstep.
  {
    const withCaps = parseManifest({
      contract_version: 1,
      integration: { id: 'oara', name: 'OAra Voice' },
      health_endpoint: '/health',
      views: [],
      capabilities: [
        { id: 'dictation', title: 'Dictation', detail: 'Transcription only.' },
        { id: 'voice_turn', title: 'Voice turns' }
      ]
    })
    assert(withCaps.manifest?.capabilities.length === 2, 'declared capabilities are parsed')
    assert(withCaps.manifest?.capabilities[0].detail === 'Transcription only.', 'detail survives')
    assert(withCaps.manifest?.capabilities[1].detail === undefined, 'a capability without detail is still valid')

    const noCaps = parseManifest({
      contract_version: 1,
      integration: { id: 'old', name: 'Older middleware' },
      health_endpoint: '/health',
      views: [{ type: 'vitals', title: 'Vitals', endpoint: '/integration/vitals' }]
    })
    assert(noCaps.problem === null, 'a manifest with NO capabilities is not a problem')
    assert(noCaps.manifest?.capabilities.length === 0, 'it simply declares none')
    assert(noCaps.manifest?.views.length === 1, 'and it keeps its views — the field is decorative, never fatal')

    const junk = parseManifest({
      contract_version: 1,
      integration: { id: 'x', name: 'x' },
      health_endpoint: '/health',
      views: [{ type: 'vitals', title: 'V', endpoint: '/integration/vitals' }],
      capabilities: [{ id: 'ok', title: 'Fine' }, { id: 'ok', title: 'Duplicate' }, { title: 'No id' }, 'nope', null]
    })
    assert(junk.problem === null, 'malformed capabilities do NOT fail the manifest')
    assert(junk.manifest?.capabilities.length === 1, 'the bad ones are dropped, the good one kept')
    assert(junk.manifest?.views.length === 1, 'and the views survive a garbage capabilities list')
  }

  assert(checks === EXPECTED, `count guard (${checks} checks before this one)`)
  console.log(`[integrations-smoke] RESULT ${failures === 0 ? 'PASS' : 'FAIL'} — ${checks} checks, ${failures} failures`)
  process.exit(failures === 0 ? 0 : 1)
}

void main().catch((err) => {
  console.error('[integrations-smoke] CRASH', err)
  process.exit(1)
})
