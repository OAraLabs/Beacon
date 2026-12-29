/**
 * Headless smoke for Beacon's MCP OAuth 2.1 browser sign-in (`src/main/mcp-oauth.ts`).
 *
 * Verifies all five security invariants live against a real loopback HTTP listener:
 * 1. Binds strictly 127.0.0.1 on a random ephemeral port (0).
 * 2. Accepts at most one callback matching the expected `state`, then closes immediately (10-min cap).
 * 3. Opens only https:// authorize URLs in the system browser (`openExternal`).
 * 4. Returns the issuer host from `/oauth/start` before ever opening the browser.
 * 5. Never logs or returns the authorization `code`, forwards it straight to `/oauth/complete`,
 *    and scrubs `code`/`state` from any error text.
 *
 * Run: npm run smoke:mcp-oauth
 */
import { readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { join } from 'node:path'
import {
  MCP_OAUTH_CALLBACK_PATH,
  MCP_OAUTH_WAIT_MS,
  parseOAuthCallbackUrl,
  parseOAuthStartResponse,
  validateOAuthHttpsUrl
} from '@shared/connectors'
import { McpOAuthFlowManager } from './mcp-oauth'

let failures = 0
let checks = 0
function assert(cond: boolean, what: string, extra?: unknown): void {
  checks++
  console.log(`[mcp-oauth-smoke] ${cond ? 'PASS' : 'FAIL'}  ${what}${!cond && extra !== undefined ? ` — ${JSON.stringify(extra)}` : ''}`)
  if (!cond) failures++
}

function httpGet(
  port: number,
  path: string,
  method = 'GET'
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method }, (res) => {
      let body = ''
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

async function run(): Promise<void> {
  console.log('[mcp-oauth-smoke] === 1. pure URL & start/callback parsers ===')
  assert(validateOAuthHttpsUrl('https://auth.example.com/authorize?x=1').ok, 'https authorize URL passes')
  assert(!validateOAuthHttpsUrl('http://auth.example.com/authorize').ok, 'http authorize URL is refused')
  assert(!validateOAuthHttpsUrl('javascript:alert(1)').ok, 'javascript: URL is refused')
  assert(!validateOAuthHttpsUrl('file:///etc/passwd').ok, 'file:// URL is refused')
  assert(!validateOAuthHttpsUrl('https://user:pass@auth.example.com/authorize').ok, 'URL with userinfo is refused')
  assert(!validateOAuthHttpsUrl('https://auth.example.com\\evil').ok, 'URL with backslash is refused')

  const validStart = parseOAuthStartResponse({
    ok: true,
    authorize_url: 'https://login.notion.so/authorize?client_id=abc',
    issuer: 'https://mcp.notion.com',
    state: 's'.repeat(43),
    expires_in: 99999
  })
  assert(
    validStart.ok &&
      validStart.start.issuerHost === 'mcp.notion.com' &&
      validStart.start.authorizeHost === 'login.notion.so' &&
      validStart.start.expiresIn === 600,
    'valid /oauth/start parses issuerHost, authorizeHost, and clamps expires_in to 600s (10 min)'
  )
  assert(
    !parseOAuthStartResponse({
      authorize_url: 'http://insecure.example.com/authorize',
      issuer: 'https://mcp.notion.com',
      state: 's'.repeat(43)
    }).ok,
    'non-https authorize_url in /oauth/start is refused'
  )
  assert(
    !parseOAuthStartResponse({
      authorize_url: 'https://login.notion.so/authorize',
      issuer: 'http://insecure.example.com',
      state: 's'.repeat(43)
    }).ok,
    'non-https issuer in /oauth/start is refused'
  )
  assert(
    parseOAuthCallbackUrl(`${MCP_OAUTH_CALLBACK_PATH}?code=abc&state=wrong`, 'expected', (a, b) => a === b).kind === 'not-ours',
    'callback with wrong state is rejected as not-ours'
  )
  assert(
    parseOAuthCallbackUrl(`${MCP_OAUTH_CALLBACK_PATH}?error=access_denied`, 'expected', (a, b) => a === b).kind === 'not-ours',
    'error callback without matching state is rejected as not-ours'
  )
  assert(
    parseOAuthCallbackUrl(`//evil.example${MCP_OAUTH_CALLBACK_PATH}?code=abc&state=expected`, 'expected', (a, b) => a === b).kind === 'not-ours',
    'protocol-relative callback path is rejected as not-ours'
  )
  const withIss = parseOAuthCallbackUrl(
    `${MCP_OAUTH_CALLBACK_PATH}?code=abc&state=expected&iss=${encodeURIComponent('https://id.example.com')}`,
    'expected',
    (a, b) => a === b
  )
  assert(
    withIss.kind === 'code' && withIss.iss === 'https://id.example.com',
    'callback with RFC 9207 iss preserves exact iss string',
    withIss
  )
  assert(
    parseOAuthCallbackUrl(
      `${MCP_OAUTH_CALLBACK_PATH}?code=abc&state=expected&iss=${encodeURIComponent('https://id.example.com\r\nbad')}`,
      'expected',
      (a, b) => a === b
    ).kind === 'not-ours',
    'callback with control chars in iss is rejected as not-ours'
  )
  assert(
    parseOAuthCallbackUrl(
      `${MCP_OAUTH_CALLBACK_PATH}?code=abc&state=expected&iss=${encodeURIComponent('https://id.example.com')}&iss=${encodeURIComponent('https://evil.example.com')}`,
      'expected',
      (a, b) => a === b
    ).kind === 'not-ours',
    'callback with duplicate RFC 9207 iss parameters is rejected as not-ours'
  )
  assert(
    parseOAuthCallbackUrl(
      `${MCP_OAUTH_CALLBACK_PATH}?code=abc&code=def&state=expected`,
      'expected',
      (a, b) => a === b
    ).kind === 'not-ours',
    'callback with duplicate code parameters is rejected as not-ours'
  )
  assert(
    parseOAuthCallbackUrl(
      `${MCP_OAUTH_CALLBACK_PATH}?code=abc&state=expected&state=expected`,
      'expected',
      (a, b) => a === b
    ).kind === 'not-ours',
    'callback with duplicate state parameters is rejected as not-ours'
  )
  assert(
    parseOAuthCallbackUrl(
      `${MCP_OAUTH_CALLBACK_PATH}?code=abc&state=expected&iss=${'a'.repeat(2049)}`,
      'expected',
      (a, b) => a === b
    ).kind === 'not-ours',
    'callback with oversized iss (>2048 chars) is rejected as not-ours'
  )
  const emptyIss = parseOAuthCallbackUrl(
    `${MCP_OAUTH_CALLBACK_PATH}?code=abc&state=expected&iss=`,
    'expected',
    (a, b) => a === b
  )
  assert(
    emptyIss.kind === 'code' && emptyIss.iss === '',
    'callback with empty iss= forwards empty string so daemon rejects it fail-closed',
    emptyIss
  )
  const scrubbedDecline = parseOAuthCallbackUrl(
    `${MCP_OAUTH_CALLBACK_PATH}?error=access_denied&error_description=${encodeURIComponent('bad\x00\x01state_secret_9999\x02code_secret_8888')}&state=state_secret_9999&code=code_secret_8888`,
    'state_secret_9999',
    (a, b) => a === b
  )
  assert(
    scrubbedDecline.kind === 'declined' &&
      !scrubbedDecline.detail.includes('state_secret_9999') &&
      !scrubbedDecline.detail.includes('code_secret_8888') &&
      !/[\u0000-\u001f\u007f]/.test(scrubbedDecline.detail),
    'declined callback strips all control chars and scrubs state/code from error_description',
    scrubbedDecline
  )

  console.log('[mcp-oauth-smoke] === 2. happy path: 127.0.0.1 bind, issuer confirm before browser, single state-checked callback ===')
  {
    const STATE = 'st_live_0123456789abcdefghijklmnopqrstuvwxyz'
    const CODE = 'ac_secret_code_should_never_leak_987654321'
    const opened: string[] = []
    const writes: Array<{ path: string; body: unknown; method?: string }> = []

    const mgr = new McpOAuthFlowManager({
      isConnected: () => true,
      openExternal: async (url) => {
        opened.push(url)
      },
      writeDaemon: async (path, body, method) => {
        writes.push({ path, body, method })
        if (path.endsWith('/oauth/start')) {
          return {
            ok: true,
            authorize_url: 'https://auth.example.com/oauth/authorize?response_type=code',
            issuer: 'https://id.example.com',
            state: STATE,
            expires_in: 600
          }
        }
        if (path.endsWith('/oauth/complete')) {
          return {
            ok: true,
            applies: 'live',
            oauth: {
              status: 'connected',
              has_refresh_token: true,
              issuer: 'https://id.example.com',
              access_token: 'SHOULD_BE_DROPPED_SECRET'
            }
          }
        }
        throw new Error(`unexpected path ${path}`)
      }
    })

    const prep = await mgr.prepare('notion')
    assert(prep.ok === true, 'prepare() succeeds against /oauth/start', prep)
    assert(opened.length === 0, 'prepare() NEVER opens the browser before user confirmation')
    assert(
      prep.ok &&
        prep.issuerHost === 'id.example.com' &&
        prep.authorizeHost === 'auth.example.com' &&
        !JSON.stringify(prep).includes(STATE) &&
        !JSON.stringify(prep).includes('response_type=code'),
      'prepare() returns issuerHost/authorizeHost for confirmation without leaking state or authorize_url',
      prep
    )

    const startBody = writes[0]?.body as { redirect_uri?: string }
    const port = mgr.port
    assert(
      port !== null && port > 0 && startBody?.redirect_uri === `http://127.0.0.1:${port}${MCP_OAUTH_CALLBACK_PATH}`,
      'listener binds strictly 127.0.0.1 on an ephemeral port and sends matching redirect_uri',
      { port, redirect_uri: startBody?.redirect_uri }
    )

    // Callback before confirm() must be rejected and leave the flow alive.
    const early = await httpGet(port!, `${MCP_OAUTH_CALLBACK_PATH}?code=${CODE}&state=${STATE}`)
    assert(early.status === 404, 'callback arriving before confirm() is refused with 404')

    const confirmPromise = mgr.confirm(prep.ok ? prep.flowId : '')
    // Wait a tick for openExternal to be invoked
    await new Promise((r) => setTimeout(r, 20))
    assert(
      opened.length === 1 && opened[0] === 'https://auth.example.com/oauth/authorize?response_type=code',
      'confirm() opens the verified https:// authorize URL in the system browser',
      opened
    )

    // Wrong path, wrong method, wrong state must get 404 and NOT close the listener.
    const badPath = await httpGet(port!, `/other?code=${CODE}&state=${STATE}`)
    const badMethod = await httpGet(port!, `${MCP_OAUTH_CALLBACK_PATH}?code=${CODE}&state=${STATE}`, 'POST')
    const badState = await httpGet(port!, `${MCP_OAUTH_CALLBACK_PATH}?code=${CODE}&state=${'x'.repeat(STATE.length)}`)
    const badError = await httpGet(port!, `${MCP_OAUTH_CALLBACK_PATH}?error=access_denied&state=wrong`)
    assert(
      badPath.status === 404 && badMethod.status === 404 && badState.status === 404 && badError.status === 404,
      'wrong path, method, or state gets 404 and does not consume the flow'
    )

    // Valid callback with expected state
    const okRes = await httpGet(port!, `${MCP_OAUTH_CALLBACK_PATH}?code=${encodeURIComponent(CODE)}&state=${encodeURIComponent(STATE)}`)
    assert(
      okRes.status === 200 &&
        okRes.headers['content-security-policy'] === "default-src 'none'" &&
        okRes.headers['cache-control'] === 'no-store',
      'matching callback gets 200 static page with strict CSP and no-store'
    )

    const result = await confirmPromise
    assert(
      result.ok === true &&
        result.applies === 'live' &&
        result.oauth?.status === 'connected' &&
        result.oauth?.hasRefreshToken === true &&
        !JSON.stringify(result).includes(CODE) &&
        !JSON.stringify(result).includes('SHOULD_BE_DROPPED_SECRET'),
      'confirm() returns non-secret OAuth status and never leaks code or tokens',
      result
    )

    // Verify code went straight to /oauth/complete
    const completeCall = writes[1]
    assert(
      completeCall?.path === '/api/mcp/servers/notion/oauth/complete' &&
        completeCall?.method === 'POST' &&
        JSON.stringify(completeCall?.body) === JSON.stringify({ code: CODE, state: STATE }),
      'code and state are forwarded straight to POST /api/mcp/servers/{name}/oauth/complete',
      completeCall
    )

    // Listener must now be closed (second callback refused at socket level)
    assert(mgr.port === null, 'port is cleared immediately after single callback')
    let secondFailed = false
    try {
      await httpGet(port!, `${MCP_OAUTH_CALLBACK_PATH}?code=replay&state=${STATE}`)
    } catch {
      secondFailed = true
    }
    assert(secondFailed, 'second callback after completion fails because the listener is closed')
  }

  console.log('[mcp-oauth-smoke] === 3. security refusals: non-https URL, error code scrubbing, declined, cancel, timeout ===')
  {
    const opened: string[] = []
    const badUrlMgr = new McpOAuthFlowManager({
      isConnected: () => true,
      openExternal: async (url) => {
        opened.push(url)
      },
      writeDaemon: async () => ({
        ok: true,
        authorize_url: 'http://evil.example.com/oauth',
        issuer: 'https://id.example.com',
        state: 's'.repeat(43),
        expires_in: 600
      })
    })
    const prep = await badUrlMgr.prepare('notion')
    assert(!prep.ok && prep.kind === 'invalid-response' && badUrlMgr.port === null && opened.length === 0, 'non-https authorize_url is refused, listener closed, openExternal never called')
  }

  {
    const STATE = 'st_scrub_0123456789abcdefghijklmnopqrstuvwxyz'
    const CODE = 'ac_echoed_secret_code_1122334455'
    const mgr = new McpOAuthFlowManager({
      isConnected: () => true,
      openExternal: async () => undefined,
      writeDaemon: async (path) => {
        if (path.endsWith('/oauth/start')) {
          return { ok: true, authorize_url: 'https://auth.example.com/a', issuer: 'https://id.example.com', state: STATE, expires_in: 600 }
        }
        throw new Error(`HTTP 400: POST /api/mcp/servers/notion/oauth/complete — provider rejected code ${CODE} for state ${STATE}`)
      }
    })
    const prep = await mgr.prepare('notion')
    const port = mgr.port!
    const done = mgr.confirm(prep.ok ? prep.flowId : '')
    await new Promise((r) => setTimeout(r, 15))
    await httpGet(port, `${MCP_OAUTH_CALLBACK_PATH}?code=${CODE}&state=${STATE}`)
    const res = await done
    assert(
      !res.ok && res.kind === 'exchange-failed' && !res.detail.includes(CODE) && !res.detail.includes(STATE),
      'code and state are scrubbed from /oauth/complete error messages',
      res
    )
  }

  {
    const STATE = 'st_decline_0123456789abcdefghijklmnopqrstuvwx'
    const mgr = new McpOAuthFlowManager({
      isConnected: () => true,
      openExternal: async () => undefined,
      writeDaemon: async () => ({ ok: true, authorize_url: 'https://auth.example.com/a', issuer: 'https://id.example.com', state: STATE, expires_in: 600 })
    })
    const prep = await mgr.prepare('notion')
    const port = mgr.port!
    const done = mgr.confirm(prep.ok ? prep.flowId : '')
    await new Promise((r) => setTimeout(r, 15))
    await httpGet(port, `${MCP_OAUTH_CALLBACK_PATH}?error=access_denied&error_description=User+cancelled&state=${STATE}`)
    const res = await done
    assert(!res.ok && res.kind === 'declined' && mgr.port === null, 'declined callback with matching state closes listener cleanly', res)
  }

  {
    const mgr = new McpOAuthFlowManager({
      isConnected: () => true,
      openExternal: async () => undefined,
      writeDaemon: async () => ({ ok: true, authorize_url: 'https://auth.example.com/a', issuer: 'https://id.example.com', state: 'c'.repeat(43), expires_in: 600 })
    })
    const prep = await mgr.prepare('notion')
    const port = mgr.port!
    const done = mgr.confirm(prep.ok ? prep.flowId : '')
    await new Promise((r) => setTimeout(r, 15))
    mgr.cancel()
    const res = await done
    let closed = false
    try {
      await httpGet(port, MCP_OAUTH_CALLBACK_PATH)
    } catch {
      closed = true
    }
    assert(!res.ok && res.kind === 'canceled' && mgr.port === null && closed, 'cancel() resolves canceled and closes the loopback listener')
  }

  {
    const mgr = new McpOAuthFlowManager({
      isConnected: () => true,
      openExternal: async () => undefined,
      maxWaitMs: 80,
      writeDaemon: async () => ({ ok: true, authorize_url: 'https://auth.example.com/a', issuer: 'https://id.example.com', state: 't'.repeat(43), expires_in: 600 })
    })
    const prep = await mgr.prepare('notion')
    const done = mgr.confirm(prep.ok ? prep.flowId : '')
    const res = await done
    assert(!res.ok && res.kind === 'timed-out' && mgr.port === null, 'timeout closes listener and returns timed-out', res)
  }

  console.log('[mcp-oauth-smoke] === 3b. pre-registered client_id + client_secret + scopes ===')
  {
    const writes: Array<{ path: string; body: unknown; method?: string }> = []
    const SECRET = 'GOCSPX-super-secret-client-012345'
    const mgr = new McpOAuthFlowManager({
      isConnected: () => true,
      openExternal: async () => undefined,
      writeDaemon: async (path, body, method) => {
        writes.push({ path, body, method })
        return {
          ok: true,
          authorize_url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=cid&state=x',
          issuer: 'https://accounts.google.com',
          state: 'g'.repeat(43),
          expires_in: 600
        }
      }
    })
    const badOrphan = await mgr.prepare('gmail', { clientSecret: SECRET })
    assert(!badOrphan.ok && badOrphan.kind === 'refused' && writes.length === 0, 'clientSecret without clientId is refused before any network call')
    const badCtrl = await mgr.prepare('gmail', { clientId: 'cid-123', clientSecret: 'bad\r\nsecret' })
    assert(!badCtrl.ok && badCtrl.kind === 'refused' && writes.length === 0, 'control characters in clientSecret are refused before any network call')
    const badTrailCtrl = await mgr.prepare('gmail', { clientId: 'cid-123', clientSecret: `${SECRET}\n` })
    assert(!badTrailCtrl.ok && badTrailCtrl.kind === 'refused' && writes.length === 0, 'trailing newline control char in clientSecret is refused before trim')
    const badTypes1 = await mgr.prepare('gmail', { clientId: 123 as unknown as string })
    const badTypes2 = await mgr.prepare('gmail', { clientId: 'cid-123', clientSecret: 123 as unknown as string })
    const badTypes3 = await mgr.prepare('gmail', { clientId: 'cid-123', scopes: ['ok', 123 as unknown as string] })
    const badTypes4 = await mgr.prepare('gmail', { clientId: 'cid-123', scopes: 'not-an-array' as unknown as string[] })
    assert(
      !badTypes1.ok && !badTypes2.ok && !badTypes3.ok && !badTypes4.ok && writes.length === 0 && mgr.port === null,
      'malformed option field types are explicitly refused before binding a listener or contacting Prometheus'
    )

    const prep = await mgr.prepare('gmail', {
      clientId: '123456.apps.googleusercontent.com',
      clientSecret: SECRET,
      scopes: ['https://www.googleapis.com/auth/gmail.readonly']
    })
    assert(prep.ok && prep.issuerHost === 'accounts.google.com' && !JSON.stringify(prep).includes(SECRET), 'prepare() forwards client credentials, returns issuer host, and never echoes clientSecret')
    const startBody = writes[0]?.body as Record<string, unknown>
    assert(
      startBody?.client_id === '123456.apps.googleusercontent.com' &&
        startBody?.client_secret === SECRET &&
        Array.isArray(startBody?.scopes) &&
        (startBody.scopes as string[])[0] === 'https://www.googleapis.com/auth/gmail.readonly',
      'POST /oauth/start carries client_id, client_secret, and scopes'
    )
    mgr.cancel()
  }

  {
    const SECRET = 'GOCSPX-echoed-secret-99887766'
    const mgr = new McpOAuthFlowManager({
      isConnected: () => true,
      openExternal: async () => undefined,
      writeDaemon: async () => {
        throw new Error(`HTTP 400: POST /api/mcp/servers/gmail/oauth/start — bad secret ${SECRET}`)
      }
    })
    const prep = await mgr.prepare('gmail', { clientId: 'cid-123', clientSecret: SECRET })
    assert(!prep.ok && !prep.detail.includes(SECRET), 'client_secret is scrubbed from /oauth/start error messages', prep)
  }

  console.log('[mcp-oauth-smoke] === 3b. RFC 9207 iss callback forwarding ===')
  {
    const STATE = 'st_rfc9207_0123456789abcdefghijklmnopqrstuvwxyz'
    const CODE = 'ac_rfc9207_secret_code_5555'
    const ISS = 'https://id.example.com'
    const writes: Array<{ path: string; body: unknown; method?: string }> = []
    const mgr = new McpOAuthFlowManager({
      isConnected: () => true,
      openExternal: async () => undefined,
      writeDaemon: async (path, body, method) => {
        writes.push({ path, body, method })
        if (path.endsWith('/oauth/start')) {
          return {
            ok: true,
            authorize_url: 'https://auth.example.com/oauth/authorize?response_type=code',
            issuer: ISS,
            state: STATE,
            expires_in: 600
          }
        }
        return { ok: true, applies: 'live', oauth: { status: 'connected', has_refresh_token: false, issuer: ISS } }
      }
    })
    const prep = await mgr.prepare('linear')
    const port = mgr.port!
    const confirmPromise = mgr.confirm(prep.ok ? prep.flowId : '')
    await new Promise((r) => setTimeout(r, 20))
    const okRes = await httpGet(
      port,
      `${MCP_OAUTH_CALLBACK_PATH}?code=${encodeURIComponent(CODE)}&state=${encodeURIComponent(STATE)}&iss=${encodeURIComponent(ISS)}`
    )
    assert(okRes.status === 200, 'callback carrying RFC 9207 iss is accepted with 200')
    const done = await confirmPromise
    assert(done.ok === true, 'confirm() completes cleanly when callback carries RFC 9207 iss', done)
    const completeBody = writes[1]?.body as Record<string, unknown>
    assert(
      completeBody?.code === CODE && completeBody?.state === STATE && completeBody?.iss === ISS,
      'POST /oauth/complete forwards exact RFC 9207 iss alongside code and state',
      completeBody
    )
  }

  console.log('[mcp-oauth-smoke] === 4. static security guards ===')
  {
    const mainSrc = readFileSync(join(process.cwd(), 'src/main/mcp-oauth.ts'), 'utf8')
    const ipcSrc = readFileSync(join(process.cwd(), 'src/main/mcp-oauth-ipc.ts'), 'utf8')
    assert(!/console\.(log|warn|error|info|debug)\(/.test(mainSrc), 'src/main/mcp-oauth.ts contains zero console.* calls (code is never logged)')
    assert(!/console\.(log|warn|error|info|debug)\(/.test(ipcSrc), 'src/main/mcp-oauth-ipc.ts contains zero console.* calls')
    assert(mainSrc.includes("listen(0, '127.0.0.1'"), 'listener binds strictly 127.0.0.1 on port 0')
    assert(!mainSrc.includes("'::1'") && !mainSrc.includes("'0.0.0.0'"), 'listener never binds ::1 or 0.0.0.0')
    assert(mainSrc.includes('timingSafeEqual'), 'state comparison uses timingSafeEqual')
    assert(MCP_OAUTH_WAIT_MS === 10 * 60 * 1000, 'default wait limit is exactly 10 minutes')
  }

  console.log('')
  console.log(`[mcp-oauth-smoke] outcome: ${failures === 0 ? `PASS ✓ (${checks} checks)` : `FAIL ✗ (${failures}/${checks})`}`)
  process.exit(failures === 0 ? 0 : 1)
}

void run()
