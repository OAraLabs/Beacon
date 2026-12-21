/**
 * Home approval card smoke (headless / ELECTRON_RUN_AS_NODE). Pins the logic of the Home Assistant
 * approval card (docs/HA-UI-DATA-CONTRACT.md §3.1): what the wire's `home` object becomes, which
 * buttons are on offer, how a bulk call collapses, and how the server's re-read is worded.
 *
 * Everything here is a made-up home (src/shared/home-fixtures.json). The card renders the daemon's words
 * verbatim and decides nothing itself, with one exception that is a safety floor: an unknown tier is
 * Sensitive, and a call is as strict as its strictest device.
 */
import { readFileSync } from 'node:fs'
import { BODY_BUDGET, notificationPlan, rawToApproval, type RawApprovalPush } from '@shared/approval-push'
import { EXTENSIONS_PATH, HOME_CAPABILITY, hasHomeCapability, homeExtensionName, homeExtensionNames, showHomeCard } from '@shared/home-capability'
import { homeLinkOrNull, isPrivateHost } from '@shared/home-link'
import { answeredView, coerceResolved, droppedHomeApprovals } from '@shared/home-answered'
import {
  COLLAPSE_AFTER,
  RESULT_POLL_MS,
  RESULT_POLL_TRIES,
  coerceActionResult,
  coerceHome,
  coerceTier,
  claimMismatchLine,
  homeActionPath,
  homeCardView,
  isHomeToolName,
  resultLineView,
  resultTone,
  tierPresentation
} from '@shared/home-approval'
// The fixtures are DATA read from disk, never imported: two smokes importing one module make rollup emit a shared
// chunk, and out/main/chunks/ ships (only out/main/*-smoke.js is left out), so test data would ride in the app.
const FIXTURES = JSON.parse(readFileSync(new URL('../../src/shared/home-fixtures.json', import.meta.url), 'utf8'))
const {
  BULK_EIGHT,
  CRITICAL_LOCK,
  HOME_APPROVAL_WIRE,
  MADE_UP_NAMES,
  ORDINARY_LIGHT,
  RESULT_CONFIRMED,
  RESULT_FAILED,
  RESULT_PENDING,
  RESULT_UNCONFIRMED,
  SENSITIVE_RELAXED,
  SENSITIVE_SCENE,
  UNKNOWN_CURRENT
} = FIXTURES as Record<string, any>

/** The count guard (see approval-smoke): a section that stops running must not read as a pass. */
const MIN_CHECKS = 247

let failures = 0
let checks = 0
function assert(cond: boolean, label: string): void {
  checks++
  console.log(`[smoke] ${cond ? 'PASS' : 'FAIL'}  ${label}`)
  if (!cond) failures++
}

const approval = (wire: Record<string, unknown>) => {
  const a = rawToApproval(wire as RawApprovalPush)
  if (!a) throw new Error('fixture did not map')
  return a
}

// ── 1. the tool name ─────────────────────────────────────────────────────────
console.log('[smoke] === 1. which tools are Home control tools ===')
assert(isHomeToolName('mcp__home__ha_control_ordinary'), 'ordinary control tool, any server name')
assert(isHomeToolName('mcp__x__ha_control_sensitive'), 'sensitive control tool')
assert(isHomeToolName('ha_control_ordinary'), 'a bare tool name')
assert(!isHomeToolName('mcp__home__ha_list'), 'ha_list is a read, not a control')
assert(!isHomeToolName('mcp__home__ha_state'), 'ha_state is a read')
assert(!isHomeToolName('mcp__home__ha_control_ordinary_extra'), 'a longer name is not the tool')
assert(!isHomeToolName('bash') && !isHomeToolName(''), 'bash and empty are not Home tools')

// ── 2. tiers ─────────────────────────────────────────────────────────────────
console.log('[smoke] === 2. tiers: unknown is Sensitive, and never colour alone ===')
assert(coerceTier('ordinary') === 'ordinary', 'ordinary')
assert(coerceTier('sensitive') === 'sensitive', 'sensitive')
assert(coerceTier('critical') === 'critical', 'critical')
assert(coerceTier('banana') === 'sensitive', 'an unrecognised tier is Sensitive')
assert(coerceTier(undefined) === 'sensitive' && coerceTier(null) === 'sensitive' && coerceTier(3) === 'sensitive', 'a missing tier is Sensitive')
assert(coerceTier('ORDINARY') === 'sensitive', 'a differently-cased tier is not trusted as Ordinary')
{
  const p = (['ordinary', 'sensitive', 'critical'] as const).map(tierPresentation)
  assert(new Set(p.map((x) => x.word)).size === 3, 'each tier has its own word')
  assert(new Set(p.map((x) => x.glyph)).size === 3, 'each tier has its own glyph')
  assert(p.every((x) => x.word.length > 0 && x.glyph.length > 0), 'every tier has a word and a glyph')
  assert(p[0].word === 'Ordinary' && p[1].word === 'Sensitive' && p[2].word === 'Critical', 'the words are Ordinary / Sensitive / Critical')
}

// ── 3. the wire → HomeApproval ───────────────────────────────────────────────
console.log('[smoke] === 3. coerceHome ===')
{
  const h = coerceHome(ORDINARY_LIGHT.home)
  assert(!!h, 'a well-formed home object maps')
  assert(h?.tier === 'ordinary' && h.devices.length === 1, 'tier and devices carried')
  const d = h!.devices[0]
  assert(d.id === 'dev-hall-light' && d.name === 'Hall light' && d.room === 'Hall', 'id, name, room carried')
  assert(d.current === 'off' && d.requested === 'on, 60%', 'current and requested carried verbatim')
  assert(d.relaxed === false && d.openUrl === null, 'relaxed and open_url → openUrl carried')
  assert(coerceHome(SENSITIVE_SCENE.home)?.tierReason === 'Scenes always ask', 'tier_reason → tierReason carried')
  assert(coerceHome(UNKNOWN_CURRENT.home)?.devices[0].current === null, 'an unreadable current state stays null')
  assert(coerceHome(SENSITIVE_RELAXED.home)?.devices[0].relaxed === true, 'relaxed: true carried')
}
assert(coerceHome(undefined) === undefined && coerceHome(null) === undefined, 'no home → undefined')
assert(coerceHome('x') === undefined && coerceHome([]) === undefined && coerceHome(7) === undefined, 'a non-object home → undefined')
assert(coerceHome({ tier: 'ordinary', devices: [] }) === undefined, 'no devices → undefined (the generic card shows)')
assert(coerceHome({ tier: 'ordinary', devices: 'x' }) === undefined, 'devices not a list → undefined')
assert(coerceHome({ tier: 'ordinary', devices: [{ name: 'Hall light' }] }) === undefined, 'a device without an id is refused')
assert(coerceHome({ tier: 'ordinary', devices: [{ id: 'a' }] }) === undefined, 'a device without a name is refused')
assert(coerceHome({ tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', requested: 'on' }, { id: 'b', name: '' }] }) === undefined, 'one unnamed device among two refuses the whole Home card')
assert(coerceHome({ tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', requested: 'on' }, { id: 'b', name: '   ' }] }) === undefined, 'a whitespace-only device name among two refuses the whole Home card')
assert(coerceHome({ tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', requested: 'on' }, { id: 'b' }] }) === undefined, 'a missing device name among two refuses the whole Home card')
assert(coerceHome({ tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', requested: 'on' }, { name: 'Heater' }] }) === undefined, 'a missing device id among two refuses the whole Home card')
assert(coerceHome({ tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', requested: 'on' }, { id: '   ', name: 'Heater' }] }) === undefined, 'a whitespace-only device id among two refuses the whole Home card')
assert(coerceHome({ tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', requested: 'on' }, null] }) === undefined, 'a null device element among two refuses the whole Home card')
assert(coerceHome({ tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', requested: 'on' }, { id: 'a', name: 'Hall light copy', requested: 'on' }] }) === undefined, 'duplicate device ids refuse the whole Home card')
assert(coerceHome({ tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', requested: 'on' }, { nope: 1 }] }) === undefined, 'a malformed device among two refuses the whole Home card')
{
  const h = coerceHome({ tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', requested: 'on' }] })
  assert(h?.devices.length === 1, 'a single well-formed device maps')
  assert(h?.devices[0].room === null && h.devices[0].current === null && h.devices[0].tier === 'sensitive', 'missing room/current → null, missing device tier → Sensitive')
}
assert(coerceHome({ tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', current: 60, requested: 'on' }] })?.devices[0].current === null, 'a non-string current is unknown, not guessed')
assert(coerceHome({ devices: [{ id: 'a', name: 'Hall light', requested: 'on' }] })?.tier === 'sensitive', 'a call with no tier is Sensitive')

console.log('[smoke] === 3b. rawToApproval carries home ===')
assert(approval(ORDINARY_LIGHT).home?.devices[0].name === 'Hall light', 'the push/REST mapper carries home')
{
  const { home: _omit, ...plain } = ORDINARY_LIGHT
  assert(!('home' in approval(plain)) || approval(plain).home === undefined, 'no home on the wire → no home on the approval (generic card)')
}
assert(approval({ ...ORDINARY_LIGHT, home: 'junk' }).home === undefined, 'a junk home → generic card')
assert(approval(ORDINARY_LIGHT).arguments?.entity_id === 'light.hall', 'arguments still carried beside home')
assert(Object.keys(approval(ORDINARY_LIGHT).extents).length === 2, 'extents still carried beside home')

// ── 4. the card ──────────────────────────────────────────────────────────────
console.log('[smoke] === 4. homeCardView ===')
{
  const v = homeCardView(approval(ORDINARY_LIGHT))
  assert(v.tier === 'ordinary' && v.tierWord === 'Ordinary', 'ordinary badge word')
  assert(v.title === 'Hall light', `single device title is its name (got ${v.title})`)
  assert(v.deviceCount === 1 && v.deviceCountLabel === '1 device', 'single device count is 1 device')
  assert(v.rows.length === 1 && v.rows[0].room === 'Hall', 'one row, with its room')
  assert(v.rows[0].change === 'off → on, 60%', `current → requested (got ${v.rows[0].change})`)
  assert(v.rows[0].currentUnknown === false, 'current is known')
  assert(v.canApprove === true && v.criticalNote === null, 'Approve is on offer')
  assert(v.lasting.length === 2, 'Ordinary with extents: lasting options on offer')
  assert(v.lasting[0][0] === 'until-restart' && v.lasting[1][0] === 'always', 'verbs in the daemon order')
  assert(v.lasting[1][1].includes('permanently, until revoked'), "the option text is the daemon's extent, verbatim")
  assert(v.hiddenCount === 0 && v.moreLabel === null, 'nothing collapsed')
}
{
  const v = homeCardView(approval(SENSITIVE_SCENE))
  assert(v.tier === 'sensitive' && v.tierWord === 'Sensitive', 'sensitive badge')
  assert(v.tierReason === 'Scenes always ask', "the daemon's reason is shown")
  assert(v.lasting.length === 0, 'Sensitive, not relaxed: Approve / Deny only')
  assert(v.canApprove === true, 'Sensitive can be approved once')
  assert(v.rows[0].change === 'current state unknown → activated', `unknown current says so (got ${v.rows[0].change})`)
  assert(v.rows[0].currentUnknown === true, 'currentUnknown flag set')
}
{
  const v = homeCardView(approval(SENSITIVE_RELAXED))
  assert(v.tier === 'sensitive' && v.lasting.length === 1, 'Sensitive with every device relaxed and extents: the lasting option is offered')
}
{
  const a = approval({
    ...SENSITIVE_RELAXED,
    home: {
      tier: 'sensitive',
      devices: [
        { id: 'a', name: 'Evening scene', tier: 'sensitive', relaxed: true, current: null, requested: 'activated' },
        { id: 'b', name: 'Evening scene', tier: 'sensitive', relaxed: false, current: null, requested: 'activated' }
      ]
    }
  })
  assert(homeCardView(a).lasting.length === 0, 'one device not relaxed: no lasting option')
}
{
  const a = approval({ ...ORDINARY_LIGHT, extents: {} })
  assert(homeCardView(a).lasting.length === 0, 'Ordinary but the daemon sent no extents: nothing is invented')
  const b = approval({ ...ORDINARY_LIGHT, once_only: true })
  assert(homeCardView(b).lasting.length === 0, 'once_only removes the lasting options')
}
{
  const a = approval({
    ...ORDINARY_LIGHT,
    home: { tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', tier: 'sensitive', relaxed: false, current: 'off', requested: 'on' }] }
  })
  const v = homeCardView(a)
  assert(v.tier === 'sensitive', 'a call is as strict as its strictest device')
  assert(v.lasting.length === 0, 'so a Sensitive device in an "Ordinary" call offers no lasting option')
}
{
  const v = homeCardView(approval(CRITICAL_LOCK))
  assert(v.tier === 'critical' && v.tierWord === 'Critical', 'critical badge')
  assert(v.canApprove === false, 'Critical: no Approve')
  assert(v.lasting.length === 0, 'Critical: no lasting option, even if the daemon sent extents')
  assert(typeof v.criticalNote === 'string' && v.criticalNote.length > 20, 'Critical: a sentence says why')
  assert(/can.t be controlled|read.only/i.test(v.criticalNote ?? ''), 'the sentence says it is not controllable')
}
{
  const v = homeCardView(approval(UNKNOWN_CURRENT))
  assert(v.rows[0].change === 'current state unknown → on', `unknown current (got ${v.rows[0].change})`)
}
{
  const a = approval({ ...ORDINARY_LIGHT, home: { tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', tier: 'ordinary', current: 'off' }] } })
  const v = homeCardView(a)
  assert(v.rows[0].change === 'off → requested state not stated', `a missing requested state says so (got ${v.rows[0].change})`)
}

console.log('[smoke] === 4b. bulk ===')
assert(COLLAPSE_AFTER === 5, 'collapse past 5')
{
  const v = homeCardView(approval(BULK_EIGHT))
  assert(v.title === '8 devices', `bulk title counts the devices (got ${v.title})`)
  assert(v.rows.length === 5, `collapsed to 5 rows (got ${v.rows.length})`)
  assert(v.hiddenCount === 3 && v.moreLabel === 'and 3 more', `"and 3 more" (got ${v.moreLabel})`)
  assert(v.tier === 'sensitive' && v.tierReason === 'More than 3 devices', 'bulk is Sensitive with its reason')
  const open = homeCardView(approval(BULK_EIGHT), true)
  assert(open.rows.length === 8 && open.hiddenCount === 0 && open.moreLabel === null, 'expanded: every device listed')
  assert(open.rows.map((r) => r.name).join() === v.rows.map((r) => r.name).concat(['Bedroom lamp', 'Bathroom light', 'Garden light']).join(), 'same order, nothing dropped')
  const unreadable = open.rows.find((r) => r.name === 'Bathroom light')
  assert(unreadable?.currentUnknown === true, 'a device whose state could not be read says so inside a bulk list')
  const homeOf = (n: number) => ({
    tier: 'sensitive',
    devices: Array.from({ length: n }, (_, i) => ({ id: `d${i}`, name: 'Hall light', tier: 'ordinary', current: 'on', requested: 'off' }))
  })
  const five = homeCardView(approval({ ...BULK_EIGHT, home: homeOf(5) }))
  assert(five.rows.length === 5 && five.moreLabel === null, 'exactly 5: not collapsed')
  const six = homeCardView(approval({ ...BULK_EIGHT, home: homeOf(6) }))
  assert(six.rows.length === 5 && six.moreLabel === 'and 1 more', 'six: "and 1 more"')
}

// ── 5. the result ────────────────────────────────────────────────────────────
console.log('[smoke] === 5. the server\'s re-read ===')
assert(homeActionPath('home', 'home-ordinary') === '/api/extensions/home/v1/actions/home-ordinary', 'result route')
assert(homeActionPath('ha', 'x') === '/api/extensions/ha/v1/actions/x', 'under whatever name the extension was given')
assert(homeActionPath('home', 'a/b c') === '/api/extensions/home/v1/actions/a%2Fb%20c', 'the id is encoded into the path')
assert(RESULT_POLL_MS === 1000 && RESULT_POLL_TRIES === 20, 'poll about once a second, up to 20 times')
{
  const r = coerceActionResult(RESULT_CONFIRMED)!
  assert(r.state === 'done' && r.results.length === 1, 'a done result maps')
  const l = resultLineView(r.results[0])
  assert(l.glyph === 'check' && l.word === 'Confirmed', 'confirmed: check + word')
  assert(l.text === 'Hall light is on', "the server's sentence, verbatim")
  assert(resultTone(r) === 'success', 'all confirmed → success')
  const w = coerceActionResult(RESULT_UNCONFIRMED)!
  const wl = resultLineView(w.results[0])
  assert(wl.glyph === 'warn' && wl.word === 'Not confirmed', 'unconfirmed: warning glyph + its own word')
  assert(wl.text === 'Home Assistant accepted it, but the light still reports off', "the server's sentence, verbatim")
  assert(wl.glyph !== l.glyph && wl.word !== l.word, 'the warning is visibly distinct from success (glyph and word)')
  assert(resultTone(w) === 'warning', 'unconfirmed → warning')
  const f = coerceActionResult(RESULT_FAILED)!
  assert(resultLineView(f.results[0]).glyph === 'cross' && resultTone(f) === 'error', 'failed: cross, error tone')
  const p = coerceActionResult(RESULT_PENDING)!
  assert(p.state === 'pending' && resultTone(p) === 'pending', 'pending')
}
{
  const mixed = coerceActionResult({
    state: 'done',
    results: [
      { device_id: 'a', name: 'Hall light', result: 'confirmed', message: 'Hall light is on' },
      { device_id: 'b', name: 'Stair light', result: 'unconfirmed', message: 'still off' }
    ]
  })!
  assert(resultTone(mixed) === 'warning', 'one unconfirmed in a bulk call makes the whole warning')
  const worse = coerceActionResult({
    state: 'done',
    results: [
      { device_id: 'a', name: 'Hall light', result: 'failed' },
      { device_id: 'b', name: 'Stair light', result: 'unconfirmed' }
    ]
  })!
  assert(resultTone(worse) === 'error', 'a failure outranks a warning')
  const odd = coerceActionResult({ state: 'done', results: [{ device_id: 'a', name: 'Hall light', result: 'great' }] })!
  assert(resultLineView(odd.results[0]).glyph === 'warn', 'an unrecognised result is never shown as success')
  assert(resultLineView(odd.results[0]).text === 'Hall light: not confirmed', 'with no message, the line says what it knows and nothing more')
}
assert(coerceActionResult(null) === undefined && coerceActionResult('x') === undefined && coerceActionResult([]) === undefined, 'junk result → undefined')
assert(coerceActionResult({ state: 'done', results: 'x' })?.results.length === 0, 'results not a list → empty')
assert(coerceActionResult({ state: 'weird', results: [] })?.state === 'pending', 'an unknown state is still pending, never done')

// ── 5b. a notification can never answer a Home call ──────────────────────────
console.log('[smoke] === 5b. notifications ===')
{
  const one = notificationPlan('mcp__home__ha_control_ordinary', 'Turn on Hall light (60%)')
  assert(one.offersActions === false, 'a Home control call never gets a one-tap Approve in a notification')
  assert(/answer it in Beacon/.test(one.body) && one.body.includes('Turn on Hall light'), 'its body says where to answer, and what is asked')
  assert(one.body.length <= BODY_BUDGET, 'and stays within the notification budget')
  assert(notificationPlan('mcp__x__ha_control_sensitive', 'Run Evening scene', { action: 'turn_on' }).offersActions === false, 'a sensitive one, with arguments, likewise')
  assert(notificationPlan('ha_control_ordinary', 'x'.repeat(400)).body.length <= BODY_BUDGET, 'a long description is still within budget')
  assert(notificationPlan('bash', 'git status').offersActions === true, 'any other tool is unchanged')
  assert(notificationPlan('mcp__home__ha_list', 'List devices').offersActions === true, 'and so is a Home read')
}

// ── 5c. the capability ───────────────────────────────────────────────────────
console.log('[smoke] === 5c. the home capability ===')
assert(HOME_CAPABILITY === 'home/1' && EXTENSIONS_PATH === '/api/extensions', 'capability id and the route it is read from')
{
  const ext = (o: Record<string, unknown>) => ({ extensions: [{ name: 'home', kind: 'home', enabled: true, healthy: true, manifest: { capabilities: ['home/1'], read_paths: ['/v1/status', '/v1/devices', '/v1/activity'] }, ...o }] })
  assert(homeExtensionName(ext({})) === 'home' && hasHomeCapability(ext({})), 'advertised via /api/extensions: yes, with its name')
  assert(homeExtensionName(ext({ name: 'ha' })) === 'ha', 'the name is whatever the operator called it, so every route can be built from it')
  assert(homeExtensionName(ext({ enabled: false })) === null, 'disabled extension: no')
  assert(homeExtensionName(ext({ healthy: false })) === null, 'unhealthy extension: no')
  assert(homeExtensionName(ext({ healthy: undefined })) === null && homeExtensionName(ext({ healthy: 'yes' })) === null, 'healthy not said outright: no')
  assert(homeExtensionName(ext({ name: '' })) === null && homeExtensionName(ext({ name: 7 })) === null, 'no usable name: no (there would be no route)')
  assert(homeExtensionName(ext({ manifest: { capabilities: ['voice/1', 'home/1'], read_paths: ['/v1/devices'] } })) === 'home', 'among others: yes')
  assert(homeExtensionName(ext({ manifest: { schema: 'prometheus-extension-manifest/1', name: 'home', kind: 'home', capabilities: ['home/1'] } })) === null, "home/1 from a Prometheus without the /v1/ read proxy (0.9.25 to 0.9.28 drop read_paths from the manifest): no Home, not a Home that opens empty")
  assert(homeExtensionName(ext({ manifest: { capabilities: ['home/1'], read_paths: ['/v1/status'] } })) === null && homeExtensionName(ext({ manifest: { capabilities: ['home/1'], read_paths: '/v1/devices' } })) === null, 'read_paths without /v1/devices, or not a list: no')
  assert(homeExtensionName(ext({ manifest: { capabilities: ['home/2'], read_paths: ['/v1/devices'] } })) === null, 'a version Beacon does not speak: no')
  assert(homeExtensionName(ext({ manifest: { capabilities: ['home', 'HOME/1'], read_paths: ['/v1/devices'] } })) === null, 'exact match only')
  assert(homeExtensionName(ext({ manifest: { capabilities: 'home/1', read_paths: ['/v1/devices'] } })) === null && homeExtensionName(ext({ manifest: null })) === null, 'no list: no')
  assert(homeExtensionName({ extensions: [{ name: 'gym', enabled: true, healthy: true, manifest: { capabilities: ['gym/1'] } }, ext({ name: 'ha' }).extensions[0]] }) === 'ha', 'found among other extensions')
  assert(homeExtensionName({ capabilities: ['home/1'] }) === null, 'the older GET /api/status list is not read: its routes are gone')
  assert(homeExtensionName({ extensions: [] }) === null && homeExtensionName(null) === null && homeExtensionName('home/1') === null && homeExtensionName([]) === null, 'junk: no')
  // Multiple qualifying home/1 extensions: every qualifying extension is treated as Home, not only the first listed.
  const twoExtsPayload = {
    extensions: [
      ext({ name: 'assistant' }).extensions[0],
      { name: 'gym', enabled: true, healthy: true, manifest: { capabilities: ['gym/1'], read_paths: ['/v1/devices'] } },
      ext({ name: 'home' }).extensions[0],
      ext({ name: 'home' }).extensions[0],
      ext({ name: 'disabled-home', enabled: false }).extensions[0]
    ]
  }
  const bothHome = homeExtensionNames(twoExtsPayload)
  assert(bothHome.length === 2 && bothHome[0] === 'assistant' && bothHome[1] === 'home', `two qualifying home/1 extensions both qualify (got ${JSON.stringify(bothHome)})`)
  assert(hasHomeCapability(twoExtsPayload), 'hasHomeCapability is true when two extensions qualify')
}
{
  const withHome = approval(ORDINARY_LIGHT)
  const without = approval({ ...ORDINARY_LIGHT, home: undefined })
  assert(showHomeCard(withHome, 'home') === true, 'a Home approval on a Prometheus that advertises Home gets the Home card')
  assert(showHomeCard(withHome, null) === false, 'without the capability it gets the generic card, which shows everything the daemon sent')
  assert(showHomeCard(without, 'home') === false, 'and an approval with no home details is generic whatever the capability')
}
{
  // Prometheus's own card (feat/extension-primitives): it names the extension; only the nested preview is the extension's word.
  const { home: _h, ...rest } = ORDINARY_LIGHT as Record<string, unknown>
  const preview = (ORDINARY_LIGHT as Record<string, unknown>).home as Record<string, unknown>
  const card = (o: Record<string, unknown> = {}) => ({
    built_by: 'prometheus', tool: 'mcp__ha__ha_control_ordinary', targets: ['light.hall'], extension: 'ha',
    extension_preview: { untrusted: true, label: 'From the ha extension, not checked by Prometheus', preview },
    preview_matches_call: true, ...o
  })
  const ok = rawToApproval({ ...rest, card: card() } as RawApprovalPush)!
  assert(ok.home !== undefined && ok.extensionClaim?.extension === 'ha' && ok.extensionClaim.matchesCall === true, 'a matching preview is read as Home details, with the extension Prometheus named')
  assert(ok.extensionClaim?.label === 'From the ha extension, not checked by Prometheus', "and Prometheus's label for it is kept, to be shown")
  assert(showHomeCard(ok, 'ha') === true, 'it gets the Home card while that extension is the advertised Home one')
  assert(showHomeCard(ok, 'home') === false && showHomeCard(ok, null) === false, 'but not when another extension is the Home one, or none is')
  const mismatch = rawToApproval({ ...rest, card: card({ preview_matches_call: false }) } as RawApprovalPush)!
  assert(mismatch.home === undefined && mismatch.extensionClaim?.matchesCall === false && !showHomeCard(mismatch, 'ha'), 'a preview that does not match the call is not shown as the call: generic card')
  assert(/described a different change/.test(claimMismatchLine(mismatch.extensionClaim) ?? ''), 'and the generic card says the description differed')
  const missing = rawToApproval({ ...rest, card: card({ preview_matches_call: undefined }) } as RawApprovalPush)!
  assert(missing.home === undefined, 'a preview Prometheus did not say matches is treated as not matching')
  const none = rawToApproval({ ...rest, card: { built_by: 'prometheus', tool: 'mcp__ha__x', targets: [], extension: 'ha' } } as RawApprovalPush)!
  assert(none.home === undefined && none.extensionClaim?.matchesCall === null && claimMismatchLine(none.extensionClaim) === null, 'no preview: generic card, nothing to say about one')
  const truncated = rawToApproval({ ...rest, card: card({ extension_preview: { untrusted: true, label: 'x', preview: { truncated: true } } }) } as RawApprovalPush)!
  assert(truncated.home === undefined, 'a truncated preview has no devices: generic card')
  const notOurs = rawToApproval({ ...rest, card: { ...card(), built_by: 'gym' } } as RawApprovalPush)!
  assert(notOurs.home === undefined && notOurs.extensionClaim === undefined, 'a card Prometheus did not build is ignored entirely')
  const noName = rawToApproval({ ...rest, card: card({ extension: '' }) } as RawApprovalPush)!
  assert(noName.home === undefined && noName.extensionClaim === undefined, 'and so is one naming no extension')
  const gym = rawToApproval({ ...rest, tool_name: 'mcp__gym__promote', card: card({ extension: 'gym', tool: 'mcp__gym__promote' }) } as RawApprovalPush)!
  assert(gym.home !== undefined && showHomeCard(gym, 'ha') === false, "another extension's call stays generic, whatever its preview looks like")
  const both = rawToApproval({ ...ORDINARY_LIGHT, card: card({ extension: 'gym' }) } as RawApprovalPush)!
  assert(both.extensionClaim?.extension === 'gym' && showHomeCard(both, 'home') === false, "when Prometheus sends a card, it decides: an older `home` field beside another extension's card does not make it a Home card")
  assert(showHomeCard(approval(ORDINARY_LIGHT), 'home') === true, 'with no card at all (an older daemon), the `home` field works as before')

  // One unnamed device among two in a Prometheus card refuses the whole Home card (falls back to generic with arguments intact).
  const twoWithUnnamed = rawToApproval({
    ...rest,
    arguments: { entity_id: 'light.hall, switch.heater', action: 'turn_on' },
    card: card({
      targets: ['light.hall', 'switch.heater'],
      extension_preview: {
        untrusted: true,
        label: 'From the ha extension, not checked by Prometheus',
        preview: {
          tier: 'sensitive',
          devices: [
            { id: 'light.hall', name: 'Hall light', tier: 'ordinary', current: 'off', requested: 'on' },
            { id: 'switch.heater', name: '', tier: 'sensitive', current: 'off', requested: 'on' }
          ]
        }
      }
    })
  } as RawApprovalPush)!
  assert(twoWithUnnamed.home === undefined && !showHomeCard(twoWithUnnamed, ['ha']), 'one unnamed device among two falls back to the generic card')
  assert(twoWithUnnamed.arguments?.entity_id === 'light.hall, switch.heater', 'and keeps the call arguments intact for the generic card')

  // Device count matches the call's targets (both single-target and multi-target calls, and direct target count override).
  const twoNamed = rawToApproval({
    ...rest,
    card: card({
      targets: ['light.hall', 'switch.heater'],
      extension_preview: {
        untrusted: true,
        label: 'From the ha extension, not checked by Prometheus',
        preview: {
          tier: 'sensitive',
          devices: [
            { id: 'light.hall', name: 'Hall light', tier: 'ordinary', current: 'off', requested: 'on' },
            { id: 'switch.heater', name: 'Space heater', tier: 'sensitive', current: 'off', requested: 'on' }
          ]
        }
      }
    })
  } as RawApprovalPush)!
  const twoView = homeCardView(twoNamed)
  assert(twoNamed.extensionClaim?.targets?.length === 2, 'Prometheus card targets are carried on extensionClaim')
  assert(twoView.deviceCount === 2 && twoView.deviceCountLabel === '2 devices' && twoView.title === '2 devices', 'device count and title match the two call targets')
  const oneTargetView = homeCardView(ok)
  assert(oneTargetView.deviceCount === 1 && oneTargetView.deviceCountLabel === '1 device' && oneTargetView.title === 'Hall light', 'single-target call shows deviceCount 1 and the device name')
  const countFromCall = homeCardView({
    home: ok.home,
    extensionClaim: { targets: ['light.hall', 'switch.heater'] }
  })
  assert(countFromCall.deviceCount === 2 && countFromCall.title === '2 devices', 'homeCardView uses the call target count even if preview has fewer rows')
  const targetMismatch = rawToApproval({
    ...rest,
    card: card({
      targets: ['light.hall', 'switch.heater'],
      extension_preview: { untrusted: true, label: 'From the ha extension, not checked by Prometheus', preview }
    })
  } as RawApprovalPush)!
  assert(targetMismatch.home === undefined && !showHomeCard(targetMismatch, ['ha']), 'a preview with fewer devices than card.targets is refused (generic card)')
  const previewMoreThanTargets = rawToApproval({
    ...rest,
    card: card({
      targets: ['light.hall'],
      extension_preview: {
        untrusted: true,
        label: 'From the ha extension, not checked by Prometheus',
        preview: {
          tier: 'sensitive',
          devices: [
            { id: 'light.hall', name: 'Hall light', tier: 'ordinary', current: 'off', requested: 'on' },
            { id: 'switch.heater', name: 'Space heater', tier: 'sensitive', current: 'off', requested: 'on' }
          ]
        }
      }
    })
  } as RawApprovalPush)!
  assert(previewMoreThanTargets.home === undefined && !showHomeCard(previewMoreThanTargets, ['ha']), 'a preview with more devices than card.targets is refused (generic card)')
  const emptyTargetsWithPreview = rawToApproval({
    ...rest,
    card: card({ targets: [] })
  } as RawApprovalPush)!
  assert(emptyTargetsWithPreview.home === undefined, 'card.targets: [] with non-empty preview is refused (generic card)')
  for (const badTargets of ['light.hall', null, {}, [''], ['   '], [42], ['light.hall', 'light.hall']]) {
    const bad = rawToApproval({ ...rest, card: card({ targets: badTargets }) } as RawApprovalPush)!
    assert(bad.home === undefined, `malformed or duplicate card.targets (${JSON.stringify(badTargets)}) refuses Home card`)
  }

  // Two qualifying home/1 extensions: BOTH get the Home card; a non-qualifying third extension stays generic.
  const fromFirst = rawToApproval({ ...rest, card: card({ extension: 'assistant' }) } as RawApprovalPush)!
  const fromSecond = rawToApproval({ ...rest, card: card({ extension: 'home' }) } as RawApprovalPush)!
  const fromOther = rawToApproval({ ...rest, card: card({ extension: 'gym' }) } as RawApprovalPush)!
  const twoExts = ['assistant', 'home']
  assert(showHomeCard(fromFirst, twoExts) === true && showHomeCard(fromSecond, twoExts) === true, 'with two qualifying home/1 extensions, calls from BOTH get the Home card')
  assert(showHomeCard(fromSecond, new Set(twoExts)) === true, 'showHomeCard also accepts a ReadonlySet of qualifying extensions')
  assert(showHomeCard(fromOther, twoExts) === false && showHomeCard(fromSecond, []) === false && showHomeCard(fromSecond, '') === false && showHomeCard(approval(ORDINARY_LIGHT), ['']) === false, 'a non-qualifying extension stays generic and empty/blank extension lists show no Home card')
  assert(droppedHomeApprovals([fromFirst, fromSecond, fromOther], [], new Set(), twoExts).length === 2, 'droppedHomeApprovals tracks both qualifying Home extensions and ignores non-Home ones')
}

// ── 5d. a link out is safe ───────────────────────────────────────────────────
console.log('[smoke] === 5d. links to Home Assistant ===')
// The lint refuses a literal tailnet address in source, so the range's own edges are built from their octets.
const ip = (...o: number[]): string => o.join('.')
assert(homeLinkOrNull('https://home.example.test/lovelace') === 'https://home.example.test/lovelace', 'an https link is fine')
assert(homeLinkOrNull('https://home.example.test:8123/?tab=devices') === 'https://home.example.test:8123/?tab=devices', 'with a port and a harmless query')
assert(homeLinkOrNull('  https://home.example.test/x \n') === 'https://home.example.test/x', 'trimmed')
for (const host of [ip(192, 168, 1, 20), ip(10, 0, 0, 5), ip(172, 16, 0, 9), ip(172, 31, 255, 1), ip(127, 0, 0, 1), ip(169, 254, 1, 1), ip(100, 64, 0, 5), ip(100, 127, 255, 254), 'homeassistant.local', 'homeassistant', 'localhost', 'box.example.ts.net', '[::1]', '[fe80::1]', '[fd12:3456::1]']) // precommit:allow-example-host
  assert(homeLinkOrNull(`http://${host}:8123/`) === `http://${host}:8123/`, `plain http is fine for a private or tailnet host: ${host.replace(/\d+\.\d+$/, 'x.x')}`)
for (const host of [ip(203, 0, 113, 9), ip(172, 32, 0, 1), ip(172, 15, 0, 1), ip(100, 128, 0, 1), ip(100, 63, 255, 255), ip(11, 0, 0, 1), ip(192, 169, 0, 1), 'home.example.test', 'example.com', '[2001:db8::1]'])
  assert(homeLinkOrNull(`http://${host}/`) === null, `plain http to a public host is refused: ${host.replace(/\d+\.\d+$/, 'x.x')}`)
assert(isPrivateHost('192.168.0.1') && isPrivateHost('HomeAssistant.LOCAL') && !isPrivateHost('example.com') && !isPrivateHost(''), 'isPrivateHost')
assert(homeLinkOrNull('https://user:pw@home.example.test/') === null && homeLinkOrNull('https://user@home.example.test/') === null, 'a link never carries a name or password')
for (const q of ['token=abc', 'access_token=abc', 'auth=abc', 'api_key=abc', 'apikey=abc', 'password=abc', 'secret=abc', 'key=abc', 'bearer=abc', 'sig=abc', 'session=abc', 'TOKEN=abc', 'tab=devices&token=abc'])
  assert(homeLinkOrNull(`https://home.example.test/?${q}`) === null, `a link never carries a token in its query (${q.split('=')[0]})`)
assert(homeLinkOrNull('https://home.example.test/#access_token=abc') === null && homeLinkOrNull('https://home.example.test/#token=abc') === null, 'nor in its fragment')
assert(homeLinkOrNull('https://home.example.test/#devices') === 'https://home.example.test/#devices', 'a plain fragment is fine')
for (const bad of ['javascript:alert(1)', 'file:///etc/hosts', 'ftp://home.example.test/', 'data:text/html,x', 'beacon://x', '//home.example.test/', 'home.example.test', '', 'https://', 'http://[::1', 7, null, undefined, {}, ['https://home.example.test/']])
  assert(homeLinkOrNull(bad) === null, `not a link: ${JSON.stringify(bad)}`)
assert(homeLinkOrNull('https://home.example.test/' + 'a'.repeat(3000)) === null, 'an enormous link is refused')
assert(coerceHome({ tier: 'ordinary', devices: [{ id: 'a', name: 'Hall light', open_url: 'http://example.com/' }] })!.devices[0].openUrl === null, 'a device link goes through the same rule')

// ── 5e. an approval answered somewhere else ──────────────────────────────────
console.log('[smoke] === 5e. answered elsewhere ===')
{
  const r = coerceResolved({ request_id: 'r1', resolution: 'approved', answered_on: 'Telegram' })!
  assert(r.requestId === 'r1' && r.resolution === 'approved' && r.answeredOn === 'Telegram', 'the resolved frame maps')
  assert(coerceResolved({ request_id: 'r1', resolution: 'weird' })!.resolution === null, 'an unknown resolution is not guessed')
  assert(coerceResolved({ request_id: 'r1' })!.answeredOn === null, 'no answered_on is null')
  assert(coerceResolved({ request_id: 'r1', answered_on: 5 })!.answeredOn === null, 'a non-text answered_on is null')
  assert(coerceResolved({ request_id: 'r1', answered_on: 'x'.repeat(200) })!.answeredOn!.length <= 80, 'a long answered_on is cut')
  assert(coerceResolved({ resolution: 'denied' }) === null && coerceResolved(null) === null && coerceResolved('x') === null, 'no request id, no frame')
  assert(coerceResolved({ request_id: 'r1', answered_on: '  Telegram  ' })!.answeredOn === 'Telegram', 'trimmed')
  assert(answeredView({ resolution: 'approved', answeredOn: 'Telegram' }).title === 'Answered on Telegram', '"Answered on …"')
  assert(answeredView({ resolution: 'approved', answeredOn: 'Telegram' }).detail === 'It was approved.', 'and what the answer was')
  assert(answeredView({ resolution: 'denied', answeredOn: null }).title === 'Answered elsewhere', 'no surface named: "Answered elsewhere"')
  assert(answeredView({ resolution: 'denied', answeredOn: null }).detail === 'It was denied.', 'denied')
  assert(answeredView({ resolution: 'expired', answeredOn: null }).title === 'Expired' && /expired/i.test(answeredView({ resolution: 'expired', answeredOn: null }).detail ?? ''), 'expired is not an answer')
  assert(answeredView({ resolution: null, answeredOn: 'Telegram' }).title === 'Answered on Telegram' && answeredView({ resolution: null, answeredOn: 'Telegram' }).detail === null, 'answered, but not what with: no invented detail')
  assert(answeredView({ resolution: null, answeredOn: null }).title === 'Answered elsewhere', 'nothing known: "Answered elsewhere"')
  const A = approval(ORDINARY_LIGHT)
  const B = approval({ ...ORDINARY_LIGHT, request_id: 'home-two' })
  const G = approval({ request_id: 'generic', tool_name: 'bash', description: 'git status' })
  assert(droppedHomeApprovals([A, G, B], [B], new Set(), 'home').map((x) => x.requestId).join() === 'home-ordinary', 'a Home card that left the list unanswered by this Beacon is reported')
  assert(droppedHomeApprovals([A, G, B], [B], new Set(['home-ordinary']), 'home').length === 0, 'one this Beacon answered is not')
  assert(droppedHomeApprovals([A, G, B], [A, B], new Set(), 'home').length === 0, 'one still waiting is not')
  assert(droppedHomeApprovals([G], [], new Set(), 'home').length === 0, 'an ordinary approval is never reported: only Home cards turn into this')
  assert(droppedHomeApprovals([], [A], new Set(), 'home').length === 0, 'a new one is not a drop')
  assert(droppedHomeApprovals([A, B], [], new Set(), 'home').length === 2, 'both, when the list empties')
  assert(droppedHomeApprovals([A], [], new Set(), null).length === 0, 'none while Home is not advertised: those were shown generic')
  const gymShaped = approval({ ...ORDINARY_LIGHT, request_id: 'gym-1', home: undefined, card: { built_by: 'prometheus', tool: 'mcp__gym__x', targets: ['dev-hall-light'], extension: 'gym', extension_preview: { untrusted: true, label: 'From the gym extension, not checked by Prometheus', preview: ORDINARY_LIGHT.home }, preview_matches_call: true } })
  assert(droppedHomeApprovals([gymShaped], [], new Set(), 'home').length === 0, "another extension's call, shown generic, never becomes a Home \"answered\" card")
}

// ── 6. the fixtures are made up ──────────────────────────────────────────────
console.log('[smoke] === 6. fixtures ===')
{
  const names = new Set<string>()
  for (const wire of Object.values(HOME_APPROVAL_WIRE as Record<string, Record<string, unknown>>)) for (const d of coerceHome(wire.home)?.devices ?? []) names.add(d.name)
  assert(names.size >= 8, `the fixtures cover a spread of devices (${names.size})`)
  assert([...names].every((n) => MADE_UP_NAMES.includes(n)), 'every device name is on the made-up list')
  const all = JSON.stringify([HOME_APPROVAL_WIRE, RESULT_CONFIRMED, RESULT_UNCONFIRMED, RESULT_FAILED])
  assert(!/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/.test(all), 'no IP address in a fixture')
  assert(!/https?:\/\/|\.local\b|\.ts\.net|@/.test(all), 'no host, address or email in a fixture')
}

// ── 7. the wiring: source checks (a smoke cannot paint; approval-card-probe does) ─
console.log('[smoke] === 7. wiring ===')
const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8')
const card = read('../../src/renderer/src/components/HomeApprovalCard.tsx')
const main = read('../../src/renderer/src/components/MainView.tsx')
assert(/approvalKey\(/.test(card), 'the card keeps the A / D keys, through the same predicate')
assert(!/\bfetch\(|XMLHttpRequest|WebSocket/.test(card), 'the card never calls anything itself')
assert(/canApprove/.test(card) && /criticalNote/.test(card), 'the card honours Critical')
assert(/aria-expanded/.test(card), 'the "and N more" control says whether it is open')
assert(/HomeApprovalCard/.test(main) && /\.home\b/.test(main), 'MainView mounts the Home card for an approval that has home')
assert(/useHomeExtensions\(\)/.test(main) && /showHomeCard\(/.test(main), 'MainView shows the Home card only as showHomeCard says, from all qualifying advertised Home extensions')
assert(/HomeAnsweredCard/.test(main) && /droppedHomeApprovals\(/.test(main) && /coerceResolved\(/.test(main), 'MainView turns a Home card answered elsewhere into the answered card')
assert(/answeredShown/.test(main), 'and makes at most one answered card per request, whatever order a frame and a poll arrive in')
{
  const answered = read('../../src/renderer/src/components/HomeAnsweredCard.tsx')
  assert(!/approval-btn-approve|onResolve|Approve once|Deny/.test(answered), 'the answered card has no way to approve or deny')
  assert(/Dismiss/.test(answered), 'it can be dismissed')
  const store = read('../../src/renderer/src/home-capability-store.ts')
  assert(/daemon\s*\.get\(EXTENSIONS_PATH\)/.test(store) && /homeExtensionNames/.test(store), 'the capability is read from /api/extensions, through the bridge')
  assert(/onStatus/.test(store), 'and read again when the connection changes, so it follows the Prometheus Beacon is on')
}
assert(/homeActionPath/.test(read('../../src/renderer/src/components/HomeResultCard.tsx')), 'the result card reads the daemon route through homeActionPath')
assert(/daemon\.get/.test(read('../../src/renderer/src/components/HomeResultCard.tsx')), 'and through the daemon bridge, not a URL')

console.log(`[smoke] ${checks} checks, ${failures} failures`)
if (checks < MIN_CHECKS) {
  console.log(`[smoke] FAIL  only ${checks} checks ran, expected at least ${MIN_CHECKS}`)
  failures++
}
process.exit(failures === 0 ? 0 : 1)
