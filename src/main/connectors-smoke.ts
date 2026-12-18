/**
 * Headless smoke for the Connectors tab's pure model — the wire parser Beacon
 * expects from Prometheus#332, and above all the allowed_tools TOGGLE SEMANTICS, which are the
 * load-bearing part: null means "all", so unchecking one tool while at null must MATERIALIZE the
 * inventory minus that tool, and re-checking the last excluded one must collapse back to null so
 * "everything allowed" never silently pins today's inventory.
 *
 * Run: npm run smoke:connectors
 */
import {
  addServerProblem,
  enableReadOnlyForBots,
  healthLabel,
  MCP_SERVERS_PATH,
  mcpToolRegistryName,
  parseMcpServers,
  capturedMcpServers,
  splitMcpRegistryName,
  toggleTool,
  toggleUnattendedTool,
  toolAllowed,
  toolUnattendedSafe,
  type McpToolInfo,
  DEFAULT_TOKEN_HEADER,
  isLoopbackHost,
  isRemoteHttpsServer,
  MAIN_KEY_NOTE,
  holdsMainKey,
  keyKnowledge,
  offersWrites,
  parseMcpOAuth,
  parseMcpWriteScope,
  scrubSecret,
  scrubWriteError,
  tokenHeaderValue,
  urlServerBody,
  urlServerProblem,
  writeFailure,
  type UrlServerForm
} from '@shared/connectors'
import { CONFIG_TABS, isAllowedDaemonPath } from '@shared/daemon-api'
import {
  CONNECTOR_CATALOG,
  CONNECTOR_CATEGORIES,
  filterConnectorCatalog,
  findInstalledForPreset,
  findPresetForServer,
  initialPresetDraft,
  presetOAuthProblem,
  presetOAuthServerBody,
  presetProblem,
  presetServerBody
} from '@shared/connector-catalog'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

let failures = 0
function assert(cond: boolean, what: string): void {
  console.log(`[smoke] ${cond ? 'PASS' : 'FAIL'}  ${what}`)
  if (!cond) failures++
}

console.log('[smoke] === 1. the wire parser — the SHIPPED Prometheus PR 342 shape ===')
const parsed = parseMcpServers(capturedMcpServers())
assert(parsed.length === 3, 'the captured fixture parses whole')
assert(parsed[0].id === 'context7' && parsed[0].name === 'context7', 'name IS the identity (no separate id on the wire)')
assert(parsed[0].readOnly === true, "source: 'config' (prometheus.yaml) marks the card READ-ONLY over REST")
assert(!parsed[1].readOnly, "source: 'store' cards are mutable")
assert(parsed[0].health === 'connected' && parsed[0].transport === 'stdio', 'health OBJECT parses: state + transport lifted out')
assert(parsed[2].health === 'failed' && (parsed[2].healthDetail ?? '').includes('ENOENT'), 'not_running maps to failed and the DETAIL survives')
assert(parsed[0].command === 'npx -y @upstash/context7-mcp', 'command + args join into one display line')
assert(parsed[0].tools.length === 2 && parsed[0].tools[0].name === 'resolve-library-id', 'tools[].tool_name parses as the name')
assert(parsed[0].tools[0].readOnlyHint === true && parsed[1].tools[1].readOnlyHint === false, 'read_only_hint carried both ways (a writes-tool is gate-approved)')
assert(parsed[0].allowedTools === null && parsed[1].allowedTools?.join(',') === 'query', 'absent allowed_tools = all; an array is authoritative')
assert(parseMcpServers(null).length === 0 && parseMcpServers('garbage').length === 0, 'garbage yields [], never a throw')
assert(parseMcpServers([{ tools: [] }, 42, null]).length === 0, 'rows without a name are dropped, not guessed at')
assert(parseMcpServers([{ id: 'legacy', health: 'connected', tools: ['a'] }])[0].health === 'connected', 'the pre-342 flat shape still parses (old fixtures stay honest)')

console.log('[smoke] === 2. allowed_tools semantics — the #331 control ===')
const INV: McpToolInfo[] = [{ name: 'a' }, { name: 'b' }, { name: 'c' }]
assert(toolAllowed(null, 'a'), 'null allowlist = everything allowed')
assert(!toolAllowed([], 'a'), 'an EMPTY allowlist is authoritative — it means none, not all')
const offOne = toggleTool(null, INV, 'b')
assert(Array.isArray(offOne) && offOne.length === 2 && !offOne.includes('b'), 'unchecking one tool at null MATERIALIZES inventory-minus-one')
const backOn = toggleTool(offOne, INV, 'b')
assert(backOn === null, 're-checking the last excluded tool collapses back to null (absent-field default)')
const offTwo = toggleTool(offOne, INV, 'c')
assert(Array.isArray(offTwo) && offTwo.join(',') === 'a', 'a second uncheck narrows the explicit list')
assert(toggleTool([], INV, 'a')?.join(',') === 'a', 'checking from empty grows the list')

console.log('[smoke] === 3. every card state says something ===')
for (const s of parsed) assert(healthLabel(s).length > 0, `${s.id}: health renders a sentence, never a bare enum`)
// parsed[1] is a CONNECTED server and healthLabel says 'unreachable', not 'refused' — this
// asserted the wrong index against wording that no longer exists, and had been red on main.
// What "says why" actually means: the failed card carries the DETAIL, not a bare enum.
assert(healthLabel(parsed[2]).includes('ENOENT'), 'a failed server SAYS WHY on the card (the detail reaches the label)')
assert(healthLabel(parsed[2]) !== 'failed', 'and never renders as a bare enum')

console.log('[smoke] === 4. the add form refuses before it writes ===')
assert(addServerProblem({ name: '', transport: 'stdio', command: 'x' }) !== '', 'no name → a named problem')
assert(addServerProblem({ name: 'n', transport: 'stdio' }) !== '', 'stdio without a command refuses')
assert(addServerProblem({ name: 'n', transport: 'http', url: 'ftp://x' }) !== '', 'a non-http url refuses')
assert(addServerProblem({ name: 'n', transport: 'http', url: 'https://x' }) === '', 'a sane http server passes')
assert(addServerProblem({ name: 'n', transport: 'stdio', command: 'uvx mcp-server' }) === '', 'a sane stdio server passes')

console.log('[smoke] === 4b. a server at an address, and its token ===')
{
  const base: UrlServerForm = { name: 'notes', url: 'https://example.com/mcp', transport: 'streamable-http', token: '', headerName: DEFAULT_TOKEN_HEADER }
  const TOKEN = 'tok-test-0001'
  assert(urlServerProblem(base) === '', 'an https address with no token passes')
  assert(urlServerProblem({ ...base, token: TOKEN }) === '', 'and with a token')
  assert(urlServerProblem({ ...base, name: ' ' }) !== '', 'no name refuses')
  assert(urlServerProblem({ ...base, url: '' }) !== '', 'no address refuses')
  assert(urlServerProblem({ ...base, url: 'example.com/mcp' }) !== '', 'an address with no scheme refuses')
  assert(urlServerProblem({ ...base, url: 'ftp://example.com' }) !== '', 'a scheme that is not http(s) refuses')
  assert(urlServerProblem({ ...base, url: 'https://exa mple.com' }) !== '', 'a space in the address refuses')
  assert(/https/.test(urlServerProblem({ ...base, url: 'http://example.com/mcp' })), 'plain http to the internet refuses, and says to use https')
  for (const ok of ['http://localhost:8080/mcp', 'http://127.0.0.1:9000', 'http://192.168.1.20/mcp', 'http://10.0.0.5:3000', 'http://[::1]:8080/mcp']) {
    assert(urlServerProblem({ ...base, url: ok, token: TOKEN }) === '', `plain http to a private address passes (${ok})`)
  }
  // A Tailscale address (the 100.64/10 range), built here so no such address is written in the source.
  assert(urlServerProblem({ ...base, url: `http://${[100, 64, 0, 9].join('.')}/sse`, token: TOKEN }) === '', 'plain http to a Tailscale address passes')
  assert(urlServerProblem({ ...base, url: 'http://203.0.113.9/mcp' }) !== '', 'plain http to a public number address refuses')
  assert(/token field/.test(urlServerProblem({ ...base, url: 'https://user:pw@example.com/mcp' })), 'a name and password in the address refuses, pointing at the token field')
  assert(urlServerProblem({ ...base, token: 'abc\r\nX-Evil: 1' }) !== '', 'a token with a line break refuses (it would split the request)')
  assert(urlServerProblem({ ...base, token: 'x'.repeat(5000) }) !== '', 'an absurdly long token refuses')
  assert(urlServerProblem({ ...base, token: '   ' }) !== '', 'a token of only spaces refuses (it would add the server with no sign-in, silently)')
  assert(urlServerProblem({ ...base, token: 'tökén-value' }) !== '' && urlServerProblem({ ...base, token: 'abc def' }) !== '', 'a token with a character a header cannot carry refuses')
  assert(urlServerProblem({ ...base, token: 'Bearer' }) !== '' && urlServerProblem({ ...base, token: ' basic ' }) !== '', 'the scheme word alone, with no token, refuses')
  assert(urlServerProblem({ ...base, token: 'abc def' }) === '', 'a token with a space inside it is a token')
  for (const q of ['api_key', 'token', 'access_token', 'sig', 'X-Auth', 'password', 'apikey']) {
    assert(/token field/.test(urlServerProblem({ ...base, url: `https://example.com/mcp?${q}=abc123` })), `a "${q}" in the address refuses: an address is kept and shown as it is`)
  }
  assert(urlServerProblem({ ...base, url: 'https://example.com/mcp?workspace=7&monkey=1' }) === '', 'an ordinary query in the address passes')
  for (const no of ['http://localhost.example.com/mcp', 'http://10.0.0.5.example.com/', 'http://0.0.0.0:8080/', 'http://169.254.1.1/']) {
    assert(urlServerProblem({ ...base, url: no }) !== '', `plain http to ${no} refuses (it only looks private)`)
  }
  assert(urlServerProblem({ ...base, token: TOKEN, headerName: 'X API Key' }) !== '', 'a header name with a space refuses')
  assert(urlServerProblem({ ...base, token: TOKEN, headerName: 'X-API-Key' }) === '', 'a sane other header passes')
  assert(urlServerProblem({ ...base, token: '', headerName: 'bad name' }) === '', 'with no token the header name is not looked at')

  assert(tokenHeaderValue('Authorization', TOKEN) === `Bearer ${TOKEN}`, 'in Authorization the token is sent as Bearer')
  assert(tokenHeaderValue('authorization', ` ${TOKEN} `) === `Bearer ${TOKEN}`, 'whatever the case of the header, and trimmed')
  assert(tokenHeaderValue('Authorization', `Bearer ${TOKEN}`) === `Bearer ${TOKEN}`, 'a pasted "Bearer …" is not doubled')
  assert(tokenHeaderValue('Authorization', 'Basic dXNlcjpwdw==') === 'Basic dXNlcjpwdw==', 'another scheme pasted with it is left alone')
  assert(tokenHeaderValue('X-API-Key', TOKEN) === TOKEN, 'in any other header the token goes as it is')
  assert(tokenHeaderValue('Authorization', 'abc def') === 'Bearer abc def', 'a token with a space is not mistaken for a scheme and a token')
  assert(tokenHeaderValue('Authorization', 'token abc') === 'token abc' && tokenHeaderValue('Authorization', 'Custom abc') === 'Bearer Custom abc', 'only a known scheme word is left alone')
  assert(JSON.stringify(urlServerBody({ ...base, token: TOKEN, headerName: ' ' }).headers) === JSON.stringify({ Authorization: `Bearer ${TOKEN}` }), 'an empty header name means Authorization, Bearer included')

  const plain = urlServerBody(base)
  assert(JSON.stringify(plain) === JSON.stringify({ name: 'notes', url: 'https://example.com/mcp', transport: 'streamable-http' }), 'with no token the body has no headers at all')
  const withTok = urlServerBody({ ...base, name: ' notes ', url: ' https://example.com/mcp ', token: TOKEN })
  assert(JSON.stringify(withTok.headers) === JSON.stringify({ Authorization: `Bearer ${TOKEN}` }) && withTok.name === 'notes' && withTok.url === 'https://example.com/mcp', 'with a token: one header, name and address trimmed')
  assert(JSON.stringify(urlServerBody({ ...base, transport: 'sse', token: TOKEN, headerName: 'X-API-Key' })) === JSON.stringify({ name: 'notes', url: 'https://example.com/mcp', transport: 'sse', headers: { 'X-API-Key': TOKEN } }), 'another header and the sse transport are sent as chosen')
  assert(!('command' in withTok) && !('env' in withTok), 'an address server never carries a command')

  assert(scrubSecret(`header 'Authorization' value Bearer ${TOKEN} refused`, TOKEN, `Bearer ${TOKEN}`) === "header 'Authorization' value Bearer ••• refused", 'a refusal that quotes the token has it blanked')
  assert(scrubSecret('nothing secret here', TOKEN) === 'nothing secret here', 'text without it is left as it is')
  assert(scrubSecret('abc', 'ab') === 'abc', 'a "secret" too short to be one is not used to blank text')
  assert(scrubSecret(`x ${TOKEN} y ${TOKEN}`, TOKEN) === 'x ••• y •••', 'every appearance is blanked')

  // What the daemon returns for such a server: header NAMES. Even a daemon that wrongly echoed the
  // values could not put one on screen, because the model has nowhere to hold it.
  const listed = parseMcpServers({ servers: [{ name: 'notes', source: 'store', enabled: true, url: 'https://example.com/mcp', transport: 'streamable-http', header_names: ['Authorization'], headers: { Authorization: `Bearer ${TOKEN}` }, env: { KEY: TOKEN }, health: { state: 'connected', transport: 'http', detail: '' }, tools: [] }] })
  assert(listed.length === 1 && listed[0].headerNames.join() === 'Authorization' && listed[0].transport === 'http' && listed[0].url === 'https://example.com/mcp', 'a listed address server has its address, transport and header names')
  assert(!JSON.stringify(listed).includes(TOKEN), 'and no header or env VALUE survives the parse, even if the wire carried one')
  assert(parsed.every((s) => Array.isArray(s.headerNames) && s.headerNames.length === 0), 'a server with no headers has an empty list of names')
}

console.log('[smoke] === 4b2. a refusal is blanked, wherever the secret hides in it ===')
{
  const T = 'tok-test-0001'
  const body = { name: 'n', url: 'https://example.com', headers: { Authorization: `Bearer ${T}`, 'X-Other': 'second-secret-value' }, env: { API_KEY: 'env-secret-value' } }
  const HEAD = 'HTTP 400: POST /api/mcp/servers — '
  const out = scrubWriteError(`${HEAD}{"error":"got Bearer ${T} and second-secret-value and env-secret-value"}`, body)
  assert(!out.includes(T) && !out.includes('second-secret-value') && !out.includes('env-secret-value'), 'every header and env value the request carried is blanked')
  assert(out.startsWith(HEAD), "Beacon's own words in front of the daemon's are left as they are")
  assert(scrubWriteError(`${HEAD}token ${T} alone`, body) === `${HEAD}token ••• alone`, 'the token is blanked even when quoted without its scheme')
  // The REST layer keeps 200 characters of a refusal, so an echo can be cut mid-token.
  assert(!scrubWriteError(`${HEAD}the value was Bearer ${T.slice(0, 9)}`, body).includes(T.slice(0, 9)), 'a token cut off by the end of the message is blanked too')
  assert(!scrubWriteError(`${HEAD}the value was second-secr`, body).includes('second-secr'), 'and so is a cut-off value from another header')
  const odd = { headers: { 'X-Key': 'p"q\\r/s t' } }
  assert(!scrubWriteError(`${HEAD}{"error":"bad ${JSON.stringify(odd.headers['X-Key']).slice(1, -1)}"}`, odd).includes('p\\"q'), 'a value echoed JSON-escaped is blanked')
  assert(!scrubWriteError(`${HEAD}url had ${encodeURIComponent(odd.headers['X-Key'])}`, odd).includes('p%22q'), 'and URL-encoded')
  assert(!scrubWriteError(`${HEAD}b64 ${Buffer.from(`Bearer ${T}`).toString('base64')}`, body).includes(Buffer.from(`Bearer ${T}`).toString('base64')), 'and base64')
  const short = { headers: { 'X-Mode': 'name' } }
  assert(scrubWriteError('HTTP 400: POST /api/mcp/servers/name — needs a name', short) === 'HTTP 400: POST /api/mcp/servers/name — needs a •••', "a short value blanks only inside the daemon's words, never the path Beacon wrote")
  assert(scrubWriteError(`${HEAD}x`, { headers: { a: 'abc' } }) === `${HEAD}x`, 'a value under four characters is not used at all')
  const msg = `${HEAD}{"error":"plain refusal"}`
  assert(scrubWriteError(msg, undefined) === msg && scrubWriteError(msg, { enabled: false }) === msg, 'a write with no secrets in it is not touched')
  const ipc = readFileSync(join(process.cwd(), 'src/main/ipc.ts'), 'utf8')
  const handler = ipc.slice(ipc.indexOf('IPC.DAEMON_WRITE'), ipc.indexOf('IPC.SETTINGS_GET'))
  assert(/throw new Error\(scrubWriteError\(/.test(handler) && !/console\./.test(handler), "main's write handler rethrows through it and logs nothing itself")
}

console.log('[smoke] === 4c. who may change the list, and what a failed write is ===')
{
  assert(holdsMainKey([{ id: 'd1', owner: true }, { id: 'd2', owner: false }]) === true, 'no row of its own: this is the main key')
  assert(holdsMainKey([]) === true, 'no devices at all: still the main key')
  assert(holdsMainKey([{ id: 'd1', owner: true, is_self: true }]) === false, 'a row of its own, an owner device: NOT the main key')
  assert(holdsMainKey([{ id: 'd1', owner: false, is_self: true }]) === false, 'a row of its own, an approved device: not the main key')
  assert(holdsMainKey(null) === null && holdsMainKey({ error: 'x' }) === null && holdsMainKey('x') === null, 'an answer that is not a list cannot say')

  assert(keyKnowledge({ state: 'pending' }) === 'asking' && offersWrites('asking') === false, 'until the answer comes, NO write control is offered')
  assert(keyKnowledge({ state: 'answered', devices: [] }) === 'main' && offersWrites('main'), 'the main key: everything')
  assert(keyKnowledge({ state: 'answered', devices: [{ is_self: true, owner: true }] }) === 'device' && !offersWrites('device'), 'a device key: nothing that would be refused')
  assert(keyKnowledge({ state: 'failed' }) === 'unknown' && keyKnowledge({ state: 'answered', devices: 'x' }) === 'unknown' && offersWrites('unknown'), 'only a question that could not be answered falls back to offering the form')

  // The shapes the renderer really receives: Electron's wrapper in front of main's error.
  const WRAP = "Error invoking remote method 'daemon:write': Error: "
  const mainKey = writeFailure(`${WRAP}HTTP 401: POST /api/mcp/servers — {"error":"defining an MCP server starts a process on this host; that requires the global token, not a device token"}`)
  assert(mainKey.kind === 'main-key' && mainKey.words.startsWith(MAIN_KEY_NOTE.title) && mainKey.words.includes('Settings → Connection → Advanced'), "Prometheus's own 401 for these routes is the main-key note, with where to enter it")
  assert(!/global token|device token|HTTP 401|remote method/.test(mainKey.words), "in Beacon's words: no status, no IPC wrapper, not the daemon's phrasing")
  const ownerLocal403 = writeFailure(`${WRAP}HTTP 403: POST /api/mcp/servers — {"error":"defining a local or plain-HTTP MCP server starts a process or sends plaintext traffic on this host; that requires the global token, not a device token"}`)
  assert(ownerLocal403.kind === 'main-key' && ownerLocal403.words.startsWith(MAIN_KEY_NOTE.title), 'an owner-device 403 for a local/plain-HTTP server also maps to the main-key note')

  // write_scope wire parsing + remote-HTTPS classification (Prometheus 0.10.3+)
  assert(parseMcpWriteScope({ write_scope: 'all', servers: [] }) === 'all', 'write_scope: all parses')
  assert(parseMcpWriteScope({ write_scope: 'remote_https', servers: [] }) === 'remote_https', 'write_scope: remote_https parses')
  assert(parseMcpWriteScope({ write_scope: 'none', servers: [] }) === 'none', 'write_scope: none parses')
  assert(parseMcpWriteScope({ servers: [] }) === null && parseMcpWriteScope({ write_scope: 'bogus' }) === null && parseMcpWriteScope(null) === null, 'absent or unknown write_scope falls back to null (legacy daemon path)')
  assert(isRemoteHttpsServer({ transport: 'http', url: 'https://mcp.notion.com/mcp' }) === true, 'https:// remote server is classified as remote HTTPS')
  assert(isRemoteHttpsServer({ transport: 'http', url: 'http://127.0.0.1:8123/mcp' }) === false, 'plain http:// server is NOT classified as remote HTTPS')
  assert(isRemoteHttpsServer({ transport: 'stdio' }) === false, 'stdio server is NOT classified as remote HTTPS')
  const revoked = writeFailure(`${WRAP}HTTP 401: POST /api/mcp/servers — {"error":"unauthorized — set Authorization: Bearer <token>"}`)
  assert(revoked.kind === 'key-refused' && !revoked.words.includes('main key'), 'any other 401 is this Beacon\'s key being refused, not "use the main key"')
  const quoted = writeFailure(`${WRAP}HTTP 400: POST /api/mcp/servers — {"error":"the server answered HTTP 401 to the handshake"}`)
  assert(quoted.kind === 'refused' && quoted.words === 'Prometheus did not accept that: the server answered HTTP 401 to the handshake', 'a refusal that merely mentions a 401 is not taken for one')
  const exists = writeFailure(`${WRAP}HTTP 409: POST /api/mcp/servers — {"error":"'notes' already exists — PATCH it instead"}`)
  assert(exists.kind === 'refused' && exists.words === "Prometheus did not accept that: 'notes' already exists — PATCH it instead", `any other refusal is the daemon's reason, alone (${exists.words})`)
  for (const m of ['fetch failed', 'The operation was aborted due to timeout', 'connect ECONNREFUSED', 'TimeoutError: timed out']) {
    const f = writeFailure(`${WRAP}${m}`)
    assert(f.kind === 'no-answer' && /may still be connecting/.test(f.words) && !/try again\.$|Enter the token/.test(f.words), `"${m}" is "no answer": it may have been added, so nobody is told to retype a token`)
  }
  assert(!writeFailure(`${WRAP}fetch failed`).words.includes('remote method'), 'the IPC wrapper never reaches the words')
  const leaky = writeFailure(`${WRAP}HTTP 400: POST /api/mcp/servers — {"error":"header value Bearer tok-test-0001 has control characters"}`, { headers: { Authorization: 'Bearer tok-test-0001' } })
  assert(leaky.kind === 'refused' && !leaky.words.includes('tok-test-0001'), 'a refusal quoting the token is blanked before it is shown')
  assert(writeFailure('HTTP 200: POST /api/mcp/servers — tok-test-0001 rejected', { headers: { Authorization: 'Bearer tok-test-0001' } }).words === 'Prometheus did not accept that: ••• rejected', 'the same for an error that came back inside a 200')
  assert(!/requires the global token/.test(MAIN_KEY_NOTE.body + MAIN_KEY_NOTE.how) && /prometheus\.yaml/.test(MAIN_KEY_NOTE.how), 'the note is in plain words and names the other way in')
}

console.log('[smoke] === 4d. the call sites use these rules ===')
// These only pin that the form, the cards and main GO THROUGH the rules tested above. What the
// app then does is the probe's to show (probe:connectors), not a regex's.
{
  const view = readFileSync(join(process.cwd(), 'src/renderer/src/components/ConnectorsTab.tsx'), 'utf8')
  assert(!/settings\.set\(/.test(view) && !/localStorage|sessionStorage/.test(view) && !/console\.(log|warn|error|info)\(/.test(view), 'the tab writes nothing to settings or browser storage, and logs nothing')
  assert(
    /const wireWriteScope = parseMcpWriteScope\(initial\)/.test(view) &&
      /const canWriteAll = wireWriteScope !== null \? wireWriteScope === 'all' : offersWrites\(key\)/.test(view) &&
      /const canWrite = wireWriteScope !== null \? wireWriteScope === 'all' \|\| wireWriteScope === 'remote_https' : offersWrites\(key\)/.test(view) &&
      /\{canWrite \? \(\s*<AddServerForm[^>]*allowLocal=\{canWriteAll\}/.test(view) &&
      /canWrite=\{canWriteAll \|\| \(canWrite && isRemoteHttpsServer\(s\)\)\}/.test(view),
    'the form and cards honor wire write_scope (unlocking remote https:// for owner devices) and fall back to offersWrites(key) on older daemons'
  )
  assert(/keyKnowledge\(\{ state: 'answered', devices: d \}\)/.test(view) && /keyKnowledge\(\{ state: 'failed' \}\)/.test(view), 'which is fed the real answer, and a failed read as a failed read')
  assert((view.match(/writeFailure\(/g) ?? []).length >= 3 && !/e\.message\.slice/.test(view), 'every failure is shown through writeFailure, with the body that was sent')
  assert(/if \(f\.kind === 'no-answer'\) \{[\s\S]{0,400}reload\(\)/.test(view), 'no answer reloads the list instead of asking for the token again')
  const conn = readFileSync(join(process.cwd(), 'src/main/connection/index.ts'), 'utf8')
  assert(/if \(path\.startsWith\(MCP_SERVERS_PATH\)( \|\| isExtensionProxyPath\(path\))?\) return this\.rest\.writeDaemon\(/.test(conn), "a tool-server write's 401 is not fed to the app-wide key state")
  const restSrc = readFileSync(join(process.cwd(), 'src/main/connection/rest.ts'), 'utf8')
  assert(/path\.startsWith\(MCP_SERVERS_PATH\) \? 40_000 : /.test(restSrc), 'and such a write is given longer than Prometheus gives the server to connect')
}

console.log('[smoke] === 5. registration ===')
const tab = CONFIG_TABS.find((t) => t.id === 'connectors')
assert(!!tab && tab.path === MCP_SERVERS_PATH, 'the Connectors tab is registered on the #332 path')
assert(isAllowedDaemonPath(MCP_SERVERS_PATH), 'the path passes the bridge allowlist')

console.log('[smoke] === 6. curated remote connector gallery catalog ===')
{
  const ids = new Set<string>()
  const catIds = new Set(CONNECTOR_CATEGORIES.map((c) => c.id))
  const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/
  for (const p of CONNECTOR_CATALOG) {
    assert(p.kind === 'url', `preset ${p.id}: remote URL preset only (no unconfined stdio launch)`)
    assert(!ids.has(p.id) && NAME_RE.test(p.id), `preset ${p.id}: unique, valid Prometheus server name`)
    ids.add(p.id)
    assert(catIds.has(p.category), `preset ${p.id}: belongs to a registered category`)
    assert(/^https:\/\//.test(p.docsUrl), `preset ${p.id}: docsUrl is https`)
    const draft = initialPresetDraft(p)
    if (!p.tokenRequired) {
      assert(presetProblem(p, draft) === '', `preset ${p.id}: optional-token URL config validates without a token`)
    }
    draft.token = 'tok-sample-12345'
    assert(presetProblem(p, draft) === '', `preset ${p.id}: URL config validates with a token and headerName`)
    const body = presetServerBody(p, draft)
    assert(typeof body.url === 'string' && !('command' in body), `preset ${p.id}: builds a URL POST body`)
  }
  for (const cat of CONNECTOR_CATEGORIES) {
    assert(CONNECTOR_CATALOG.some((p) => p.category === cat.id), `category ${cat.id} has at least one preset`)
  }
  const ha = CONNECTOR_CATALOG.find((p) => p.id === 'home-assistant')!
  assert(!/LAN IP/i.test(ha.tokenHint ?? '') && /https|tailnet/i.test(ha.tokenHint ?? ''), 'Home Assistant hint recommends https or tailnet, not plain HTTP LAN IP')
  assert(ha.loopbackOnlyHttp === true, 'Home Assistant enforces loopback-only http://')
  assert(isLoopbackHost('127.0.0.1') && isLoopbackHost('localhost') && isLoopbackHost('[::1]') && !isLoopbackHost('192.168.1.50'), 'isLoopbackHost allows only loopback hosts')
  for (const okHa of ['http://127.0.0.1:8123/mcp_server/sse', 'http://localhost:8123/mcp_server/sse', 'http://[::1]:8123/mcp_server/sse', 'https://ha.example.com/mcp_server/sse']) {
    assert(presetProblem(ha, { name: 'home-assistant', url: okHa, token: 'tok-ha-12345' }) === '', `Home Assistant accepts ${okHa}`)
  }
  for (const badHa of ['http://192.168.1.50:8123/mcp_server/sse', 'http://10.0.0.5:8123/mcp_server/sse', `http://${[100, 64, 0, 9].join('.')}:8123/mcp_server/sse`, 'http://ha.example.com/mcp_server/sse']) {
    assert(/https:\/\//i.test(presetProblem(ha, { name: 'home-assistant', url: badHa, token: 'tok-ha-12345' })), `Home Assistant refuses non-loopback plain http (${badHa})`)
  }

  for (const clientAppId of ['gmail', 'google-calendar', 'google-drive', 'google-docs', 'google-sheets', 'google-slides']) {
    const p = CONNECTOR_CATALOG.find((x) => x.id === clientAppId)!
    assert(
      p.authMode === 'oauth-client-app' &&
        p.oauthCapable === true &&
        p.tokenRequired === false &&
        p.url.startsWith('https://') &&
        Array.isArray(p.defaultScopes) &&
        p.defaultScopes.length > 0,
      `${clientAppId}: honestly marked oauth-client-app with https URL and defaultScopes`
    )
    const b = presetServerBody(p, { name: p.id, url: p.url, token: 'ignored-token' })
    assert(!('headers' in b), `${clientAppId}: presetServerBody never sends a static token header`)
  }
  const secretScrub = scrubWriteError(
    'HTTP 400: POST /api/mcp/servers/gmail/oauth/start — refused GOCSPX-secret-val-9999',
    { client_secret: 'GOCSPX-secret-val-9999' }
  )
  assert(!secretScrub.includes('GOCSPX-secret-val-9999'), 'scrubWriteError blanks OAuth client_secret')

  for (const oauthOnlyId of [
    'notion',
    'atlassian',
    'figma',
    'vercel',
    'railway',
    'sentry',
    'todoist',
    'clickup',
    'monday',
    'granola',
    'calendly',
    'dropbox',
    'zapier',
    'posthog',
    'intercom',
    'airtable',
    'neon',
    'canva',
    'webflow'
  ]) {
    const p = CONNECTOR_CATALOG.find((x) => x.id === oauthOnlyId)!
    assert(p.authMode === 'oauth-only' && p.oauthCapable === true && p.tokenRequired === false, `${oauthOnlyId}: honestly marked oauth-only`)
    assert(p.url.startsWith('https://'), `${oauthOnlyId}: remote endpoint is https`)
    const b = presetServerBody(p, { name: p.id, url: p.url, token: 'ignored-token' })
    assert(!('headers' in b), `${oauthOnlyId}: presetServerBody never sends a static token header`)
  }
  for (const bothId of ['github', 'linear', 'cloudflare', 'supabase', 'stripe']) {
    const p = CONNECTOR_CATALOG.find((x) => x.id === bothId)!
    assert(p.authMode === 'oauth-or-token' && p.oauthCapable === true, `${bothId}: supports OAuth sign-in or token`)
    assert(presetOAuthProblem(p, initialPresetDraft(p)) === '' && !('headers' in presetOAuthServerBody(p, initialPresetDraft(p))), `${bothId}: OAuth preset path requires no static token`)
  }

  const parsedOAuth = parseMcpOAuth({ status: 'connected', has_refresh_token: true, issuer: 'https://mcp.notion.com', access_token: 'SECRET_DROP_ME' })
  assert(parsedOAuth?.status === 'connected' && parsedOAuth.hasRefreshToken === true && !JSON.stringify(parsedOAuth).includes('SECRET_DROP_ME'), 'parseMcpOAuth keeps only non-secret status fields')
  const oauthCodeScrub = scrubWriteError('HTTP 400: POST /api/mcp/servers/notion/oauth/complete — bad code_secret_999 state_secret_888', { code: 'code_secret_999', state: 'state_secret_888' })
  assert(!oauthCodeScrub.includes('code_secret_999') && !oauthCodeScrub.includes('state_secret_888'), 'scrubWriteError blanks OAuth code and state')

  assert(filterConnectorCatalog('stripe').some((p) => p.id === 'stripe'), 'search finds presets by name')
  assert(filterConnectorCatalog('payments', 'design').some((p) => p.id === 'stripe'), 'search matches keywords inside category')
  assert(filterConnectorCatalog('stripe', 'developer').length === 0, 'category filter excludes non-matching shelves')

  const github = CONNECTOR_CATALOG.find((p) => p.id === 'github')!
  const ghDraft = initialPresetDraft(github)
  assert(presetProblem(github, ghDraft) !== '', 'tokenRequired preset refuses empty token')
  const matchedByUrl = findInstalledForPreset(github, [
    { id: 'my-gh', name: 'my-gh', transport: 'http', url: 'https://api.githubcopilot.com/mcp', enabled: true, health: 'connected', tools: [], allowedTools: null, unattendedSafeTools: [], headerNames: ['Authorization'] }
  ])
  assert(matchedByUrl?.id === 'my-gh', 'installed detection matches remote preset by normalized URL even under a custom name')
  const ctx7 = CONNECTOR_CATALOG.find((p) => p.id === 'context7')!
  assert(findInstalledForPreset(ctx7, parsed)?.id === 'context7', 'installed detection matches by preset id')
  assert(findPresetForServer({ id: 'my-gh', name: 'my-gh', url: 'https://api.githubcopilot.com/mcp' })?.id === 'github', 'findPresetForServer matches installed server by normalized URL')
  assert(findPresetForServer({ id: 'supabase', name: 'supabase' })?.id === 'supabase', 'findPresetForServer matches installed server by id')

  console.log('[smoke] === 7. third-party brand logos folder + NOTICE ===')
  const logoDir = join(process.cwd(), 'src/renderer/src/assets/connector-logos')
  const notice = readFileSync(join(logoDir, 'NOTICE'), 'utf8')
  const logoComponent = readFileSync(join(process.cwd(), 'src/renderer/src/components/ConnectorLogo.tsx'), 'utf8')
  assert(/excluded from mit/i.test(notice) && /not licensed under the mit license/i.test(notice), 'connector-logos/NOTICE explicitly excludes marks from MIT license')
  assert(/respective owners/i.test(notice) && /nominative identification/i.test(notice), 'connector-logos/NOTICE states ownership and service-identification-only use')
  const svgFiles = readdirSync(logoDir).filter((f) => f.endsWith('.svg')).sort()
  assert(svgFiles.length >= 36, `connector-logos/ contains unmodified official SVG files (${svgFiles.length})`)
  for (const file of svgFiles) {
    const raw = readFileSync(join(logoDir, file), 'utf8')
    const hasBad = /<script|foreignObject|onload|onerror|javascript:|href\s*=\s*["']https?:\/\/|<image/i.test(raw)
    assert(!hasBad, `brand SVG ${file}: no script, foreignObject, handler, embedded image, or external URL`)
    assert(notice.includes(file), `brand SVG ${file}: documented with provenance in NOTICE`)
    assert(logoComponent.includes(`connector-logos/${file}`), `brand SVG ${file}: imported in ConnectorLogo.tsx`)
  }

  console.log('[smoke] === 8. unattended_safe_tools & bot-eligible MCP helpers ===')
  const withBots = parseMcpServers({
    wired: true,
    servers: [
      {
        name: 'gmail',
        source: 'store',
        enabled: true,
        url: 'https://gmail.googleapis.com/mcp',
        health: { state: 'connected', transport: 'http' },
        allowed_tools: ['list_messages', 'send_email'],
        unattended_safe_tools: ['list_messages', 'list_messages'],
        tools: [
          { tool_name: 'list_messages', read_only_hint: true, registered_as: 'mcp__gmail__list_messages' },
          { tool_name: 'get_message', read_only_hint: true, registered_as: 'mcp__gmail__get_message' },
          { tool_name: 'send_email', read_only_hint: false, registered_as: 'mcp__gmail__send_email' },
          { tool_name: 'unannotated_tool', registered_as: 'mcp__gmail__unannotated_tool' }
        ]
      }
    ]
  })
  assert(
    withBots.length === 1 &&
      withBots[0].unattendedSafeTools.join(',') === 'list_messages' &&
      withBots[0].tools[0].registeredAs === 'mcp__gmail__list_messages' &&
      toolUnattendedSafe(withBots[0].unattendedSafeTools, 'list_messages') &&
      !toolUnattendedSafe(withBots[0].unattendedSafeTools, 'send_email'),
    'parseMcpServers parses + deduplicates unattended_safe_tools and registered_as (fail-closed default)'
  )
  assert(
    toggleUnattendedTool(['list_messages'], 'send_email').join(',') === 'list_messages,send_email' &&
      toggleUnattendedTool(['list_messages', 'send_email'], 'list_messages').join(',') === 'send_email',
    'toggleUnattendedTool adds and removes individual raw tool names'
  )
  // enableReadOnlyForBots ONLY adds tools with explicit readOnlyHint===true AND allowed by allowedTools
  const roNext = enableReadOnlyForBots([], withBots[0].tools, withBots[0].allowedTools)
  assert(
    roNext.join(',') === 'list_messages',
    'enableReadOnlyForBots adds only allowed readOnlyHint===true tools (skips disallowed get_message, writes, and unannotated)'
  )
  assert(
    mcpToolRegistryName('gmail', withBots[0].tools[0]) === 'mcp__gmail__list_messages' &&
      mcpToolRegistryName('gmail', { name: 'fallback' }) === 'mcp__gmail__fallback' &&
      splitMcpRegistryName('mcp__gmail__list_messages')?.server === 'gmail' &&
      splitMcpRegistryName('mcp__gmail__list_messages')?.tool === 'list_messages' &&
      splitMcpRegistryName('bash') === null,
    'mcpToolRegistryName and splitMcpRegistryName handle registered_as and fallback cleanly'
  )
}

console.log('')
console.log('[smoke] ===================== RESULT =====================')
console.log(`[smoke] outcome: ${failures === 0 ? 'PASS ✓' : `FAIL ✗ (${failures})`} (parser, allowlist semantics, card copy, add form, address and token, main key, registration)`)
console.log('[smoke] ===================================================')
process.exit(failures === 0 ? 0 : 1)
