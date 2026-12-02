/**
 * "What it can touch" smoke (headless / ELECTRON_RUN_AS_NODE). Pins the logic of Integrations → Home
 * (docs/HA-UI-DATA-CONTRACT.md §3.2): the connection line, devices grouped by room with search and a
 * tier filter, what each row offers (Critical is read only, an unclassified device is shown Sensitive,
 * Sensitive can be relaxed to "Ask once"), the "Always allowed" list and its Revoke, and the words
 * each failure is shown in. Made-up home only (src/shared/home-fixtures.json).
 *
 * The screen renders the daemon's words verbatim and decides nothing, except that an unknown tier is
 * Sensitive, and that Beacon never offers a control the contract does not give it.
 */
import { readFileSync } from 'node:fs'
import { isExtensionProxyPath } from '@shared/daemon-api'
import {
  GRANTS_PATH,
  askOnceApplied,
  askOnceConfirmFrom,
  homeControlConfirmPath,
  homeControlIntentPath,
  homeDevicesPath,
  homeStatusPath,
  askOnceConfirmBody,
  askOnceIntentBody,
  askOnceDialog,
  coerceDevices,
  coerceGrants,
  coerceStatus,
  deviceRowView,
  filterDevices,
  groupByRoom,
  grantRowView,
  homeEntryVisible,
  revokeDialog,
  revokePath,
  showHomeFor,
  statusLine,
  statusTone,
  unavailableLine,
  writeFailureLine
} from '@shared/home-devices'
// The fixtures are DATA read from disk, never imported (see home-approval-smoke): a module two smokes share becomes a
// shipped chunk.
const FIXTURES = JSON.parse(readFileSync(new URL('../../src/shared/home-fixtures.json', import.meta.url), 'utf8'))
const {
  DEVICES_LIST,
  GRANTS_LIST,
  MADE_UP_NAMES,
  STATUS_AUTH_FAILED,
  STATUS_CONNECTED,
  STATUS_UNREACHABLE
} = FIXTURES as Record<string, any>

const MIN_CHECKS = 149

let failures = 0
let checks = 0
function assert(cond: boolean, label: string): void {
  checks++
  console.log(`[smoke] ${cond ? 'PASS' : 'FAIL'}  ${label}`)
  if (!cond) failures++
}

const list = coerceDevices(DEVICES_LIST)!
const byName = (n: string) => list.devices.find((d) => d.name === n)!

// ── 1. routes ────────────────────────────────────────────────────────────────
console.log('[smoke] === 1. routes ===')
assert(homeStatusPath('home') === '/api/extensions/home/status', 'status route (Prometheus\'s own, no /v1/)')
assert(homeDevicesPath('home') === '/api/extensions/home/v1/devices', 'devices route (the extension\'s /v1/ read)')
assert(homeStatusPath('ha') === '/api/extensions/ha/status' && homeDevicesPath('ha') === '/api/extensions/ha/v1/devices', 'every route under whatever name the extension was given')
assert(GRANTS_PATH === '/api/approvals/grants', 'grants route is the existing one')
assert(homeControlIntentPath('home') === '/api/extensions/home/control/intent', 'ask-once control intent route')
assert(homeControlConfirmPath('ha') === '/api/extensions/ha/control/confirm', 'ask-once control confirm route')
assert(
  JSON.stringify(askOnceIntentBody('dev-hall-light', true)) === '{"action":"set_ask_once","device_id":"dev-hall-light","enabled":true}' &&
  JSON.stringify(askOnceConfirmBody('int-1', 'abc')) === '{"intent_id":"int-1","plan_sha256":"abc"}',
  'ask-once two-step intent/confirm bodies'
)
assert(revokePath('grant-hall') === '/api/approvals/grants/grant-hall', 'revoke route is the existing one')
assert(revokePath('a/b') === '/api/approvals/grants/a%2Fb', 'the grant id is encoded into the path')

// ── 2. the connection line ───────────────────────────────────────────────────
console.log('[smoke] === 2. the connection line ===')
{
  const s = coerceStatus(STATUS_CONNECTED)!
  assert(s.state === 'connected' && s.deviceCount === 13 && s.openUrl === 'https://home.example.test/', 'connected status maps (the link as it will be opened)')
  assert(statusLine(s) === 'Connected to Home Assistant · 13 devices', `the count is appended when connected (got "${statusLine(s)}")`)
  assert(statusTone(s) === 'ok', 'connected is ok')
  assert(statusLine({ ...s, deviceCount: 1 }) === 'Connected to Home Assistant · 1 device', 'one device is singular')
  assert(statusLine({ ...s, deviceCount: null }) === 'Connected to Home Assistant', 'no count, no count shown')
  const u = coerceStatus(STATUS_UNREACHABLE)!
  assert(statusLine(u) === 'Home Assistant did not answer (timed out after 8 seconds)', "a failure is the daemon's own words, verbatim")
  assert(statusTone(u) === 'error', 'unreachable is an error')
  const a = coerceStatus(STATUS_AUTH_FAILED)!
  assert(a.state === 'auth_failed' && /refused the saved access/.test(statusLine(a)) && a.openUrl === null, 'auth failure says so and has no link')
  assert(statusTone(coerceStatus({ state: 'degraded', detail: 'Slow' })!) === 'warn', 'degraded is a warning')
}
{
  const empty = (state: string) => statusLine(coerceStatus({ state })!)
  assert(empty('unreachable') === 'Home Assistant did not answer', 'no detail: a plain sentence by state (unreachable)')
  assert(empty('auth_failed') === 'Home Assistant refused the saved access', 'no detail: auth_failed')
  assert(empty('not_configured') === 'Home Assistant is not set up on this Prometheus yet', 'no detail: not_configured')
  assert(empty('degraded') === 'Home Assistant is answering with problems', 'no detail: degraded')
  assert(empty('connected') === 'Connected to Home Assistant', 'no detail: connected')
  assert(coerceStatus({ state: 'weird', detail: 'Odd' })?.state === 'unreachable', 'an unknown state is not shown as connected')
  assert(statusTone(coerceStatus({ state: 'weird' })!) === 'error', 'and reads as an error')
}
assert(coerceStatus(null) === undefined && coerceStatus('x') === undefined && coerceStatus([]) === undefined, 'junk status → undefined')
assert(coerceStatus({ state: 'connected', device_count: 'many' })?.deviceCount === null, 'a non-number count is unknown')
assert(coerceStatus({ state: 'connected', open_url: 'javascript:alert(1)' })?.openUrl === null, 'a non-web link is dropped')
assert(coerceStatus({ state: 'connected', open_url: 'file:///etc/passwd' })?.openUrl === null, 'a file link is dropped')
assert(coerceStatus({ state: 'connected', open_url: 'http://homeassistant.local:8123/' })?.openUrl === 'http://homeassistant.local:8123/', 'plain http to a .local name is kept (Q3)')
assert(coerceStatus({ state: 'connected', open_url: 'http://192.168.1.20:8123/' })?.openUrl === 'http://192.168.1.20:8123/', 'and to a private address')
assert(coerceStatus({ state: 'connected', open_url: 'http://203.0.113.9:8123/' })?.openUrl === null, 'but plain http to a public address is dropped')
assert(coerceStatus({ state: 'connected', open_url: 'https://home.example.test/?token=abc' })?.openUrl === null, 'a link carrying a token is dropped')
assert(coerceStatus({ state: 'connected', open_url: 'https://u:p@home.example.test/' })?.openUrl === null, 'and one carrying a password')
assert(coerceDevices({ devices: [{ id: 'a', name: 'Hall light', tier: 'ordinary', open_url: 'http://203.0.113.9/' }] })!.devices[0].openUrl === null, 'a device link goes through the same rule')
assert(coerceDevices({ devices: [{ id: 'a', name: 'Hall light', tier: 'ordinary', open_url: 'https://home.example.test/d?access_token=x' }] })!.devices[0].openUrl === null, 'and a token in it is refused')


// ── 3. when the screen cannot load ───────────────────────────────────────────
console.log('[smoke] === 3. failure words ===')
{
  const nf = unavailableLine(new Error('Error invoking remote method \'daemon:get\': Error: HTTP 404: GET /api/extensions/home/status — {"error":"extension_not_found"}'))
  assert(nf.kind === 'unsupported' && nf.text === 'This Prometheus has no Home Assistant support.', '404 extension_not_found: no Home support')
  const fb = unavailableLine(new Error('HTTP 403: GET /api/extensions/home/status — {"error":"operator_only"}'))
  assert(fb.kind === 'forbidden' && fb.text === 'Only an owner device can see this.', '403 operator_only: owner only')
  const up403 = unavailableLine(new Error('HTTP 403: GET /api/extensions/home/v1/devices — {"detail":"bad token"}'))
  assert(up403.kind === 'error' && /not answering properly/.test(up403.text), "a 403 without Prometheus's code is the extension's, not \"not an owner\"")
  const au = unavailableLine(new Error('HTTP 401: GET /api/extensions/home/status'))
  assert(au.kind === 'error' && /not answering properly/.test(au.text) && !/key/.test(au.text), "a 401 here is the extension refusing Prometheus, never \"this Beacon's key\"")
  const np = unavailableLine(new Error('HTTP 404: GET /api/extensions/home/v1/devices — {"error":"extension_path_not_allowed"}'))
  assert(np.kind === 'error' && /not set up to share/.test(np.text), 'a path the manifest does not allow is a setup problem, not "no Home"')
  const gw = unavailableLine(new Error('HTTP 502: GET /api/extensions/home/status — {"error":"extension_error"}'))
  assert(gw.kind === 'error' && !/\/api\//.test(gw.text) && !/\{/.test(gw.text), 'a 502 is said in words, without the route or the body')
  const ipc400 = unavailableLine(new Error('Error invoking remote method \'daemon:get\': Error: HTTP 400: GET /api/extensions/ha/v1/devices — {"error":"bad_path"}'))
  assert(ipc400.text === "Couldn't read Home.", 'an unhandled status in the IPC-wrapped form is still said without the route or the body')
  const echoed = unavailableLine(new Error('HTTP 500: GET /api/extensions/ha/v1/devices?device=lock.critical_device — {"detail":"boom"}'))
  assert(echoed.text === 'The Home extension on this Prometheus is not answering properly.', 'a code word inside an echoed id or route is not read as the code')
  const up = unavailableLine(new Error('HTTP 502: GET /api/extensions/ha/v1/devices — {"error":"extension_error","upstream_status":401}'))
  assert(up.kind === 'error' && /not answering properly/.test(up.text), "the extension refusing Prometheus's token (502, upstream 401) is the extension's problem")
  const noRead = unavailableLine(new Error('HTTP 404: GET /api/extensions/ha/v1/activity?limit=50 — {"detail":"Not Found","upstream_status":404}'))
  assert(/does not offer this/.test(noRead.text), 'a 404 from one of the extension\'s own reads is that extension not offering it, not "no Home"')
  assert(unavailableLine(new Error('HTTP 503: GET /api/extensions/ha/v1/devices — {"error":"ha_unavailable","detail":"x"}')).text === 'The Home extension cannot reach Home Assistant right now.', 'the extension saying Home Assistant is unreachable is said as that')
  const other = unavailableLine(new Error('fetch failed'))
  assert(other.kind === 'error' && other.text.startsWith("Couldn't read Home: fetch failed"), 'anything else is said, not hidden')
  assert(unavailableLine('x'.repeat(500)).text.length < 200, 'a long error is cut')
  assert(unavailableLine(undefined).text.length > 10, 'even nothing at all gets a sentence')
}

console.log('[smoke] === 3b. a write that did not go through ===')
{
  assert(writeFailureLine(new Error('HTTP 409: POST /api/extensions/home/control/intent — {"error":"critical_device"}'), 'ask-once') === 'That device is read only, so it cannot be changed here.', 'critical_device: read only')
  assert(writeFailureLine(new Error('HTTP 403: POST x — {"error":"operator_only"}'), 'ask-once') === 'Only an owner device can change this.', '403 operator_only: owner only')
  assert(/not set up/.test(writeFailureLine(new Error('HTTP 403: POST x — {"error":"control_not_configured"}'), 'ask-once')), '403 control_not_configured: control is not set up, not "owner only"')
  assert(/no longer offers Home/.test(writeFailureLine(new Error('HTTP 404: POST x — {"error":"extension_not_found"}'), 'ask-once')), '404 extension_not_found: Home went away')
  assert(/took too long/.test(writeFailureLine(new Error('HTTP 410: POST /api/extensions/home/control/confirm — {"detail":"expired"}'), 'ask-once')), 'an expired or changed plan says try again')
  assert(/took too long/.test(writeFailureLine(new Error('HTTP 409: POST x — {"detail":"plan mismatch"}'), 'ask-once')), 'and so does a plan mismatch')
  assert(/took too long/.test(writeFailureLine(new Error('HTTP 409: POST /api/extensions/ha/control/confirm — {"error":"invalid_or_expired_intent","detail":"x"}'), 'ask-once')), "and the extension's own invalid_or_expired_intent")
  assert(/no longer has that device/.test(writeFailureLine(new Error('HTTP 404: POST x — {"error":"device_not_found"}'), 'ask-once')), 'a device Home Assistant no longer has is said as that')
  assert(/cannot reach Home Assistant/.test(writeFailureLine(new Error('HTTP 503: POST x — {"error":"ha_unavailable","detail":"x"}'), 'ask-once')), 'and so is Home Assistant being unreachable')
  assert(!/\/api\/|\{/.test(writeFailureLine(new Error('HTTP 502: POST /api/extensions/home/control/confirm — {"error":"extension_error"}'), 'ask-once')), 'no route or body in the sentence')
  assert(writeFailureLine(new Error("Error invoking remote method 'daemon:write': Error: HTTP 429: POST /api/extensions/ha/control/intent — {\"detail\":\"slow down\"}"), 'ask-once') === "That didn't go through.", 'nor for an unhandled status in the IPC-wrapped form')
  assert(writeFailureLine(new Error("Error invoking remote method 'daemon:write': Error: HTTP 500: DELETE /api/approvals/grants/x — {}")) === "That didn't go through.", 'nor on a revoke')
  assert(writeFailureLine(new Error('HTTP 403: DELETE x')) === 'Only an owner device can change this.', 'revoke 403: owner only')
  assert(writeFailureLine(new Error('HTTP 404: DELETE /api/approvals/grants/x')) === 'That is already gone. The list will refresh.', '404 on a revoke: already gone')
}

console.log('[smoke] === 3c. Ask once confirms only the plan the person confirmed ===')
{
  const ok = askOnceConfirmFrom({ intent_id: 'i1', plan_sha256: 'abc', summary: 'x', expires_at: 1 }, 'dev-a', true)
  assert(ok.ok && JSON.stringify(ok.body) === '{"intent_id":"i1","plan_sha256":"abc"}', 'a plan with no echo is confirmed by its id and hash')
  assert(askOnceConfirmFrom({ intent_id: 'i1', plan_sha256: 'abc', device_id: 'dev-a', enabled: true }, 'dev-a', true).ok, 'an echo that matches is confirmed')
  assert(!askOnceConfirmFrom({ intent_id: 'i1', plan_sha256: 'abc', device_id: 'dev-b' }, 'dev-a', true).ok, 'a plan for another device is not')
  assert(!askOnceConfirmFrom({ intent_id: 'i1', plan_sha256: 'abc', plan: { enabled: false } }, 'dev-a', true).ok, 'nor one that goes the other way')
  assert(!askOnceConfirmFrom({ intent_id: 'i1', plan_sha256: 'abc', action: 'unlock', device_id: 'dev-a' }, 'dev-a', true).ok, 'nor one that says it is another action on the same device')
  assert(!askOnceConfirmFrom({ intent_id: 'i1' }, 'dev-a', true).ok && !askOnceConfirmFrom(null, 'dev-a', true).ok && !askOnceConfirmFrom({ intent_id: '', plan_sha256: 'x' }, 'dev-a', true).ok, 'no id or hash: nothing confirmed')
  assert(askOnceApplied({ status: 'applied' }) && askOnceApplied(null) && askOnceApplied({ ok: true }), 'a 2xx confirm applies unless it says otherwise')
  assert(!askOnceApplied({ status: 'rejected' }) && !askOnceApplied({ status: 'Expired' }) && !askOnceApplied({ ok: false }), 'one that says it did not is a no')
}

// ── 4. devices ───────────────────────────────────────────────────────────────
console.log('[smoke] === 4. coerceDevices ===')
assert(list.devices.length === 13, 'every device maps')
assert(list.updatedAt === 1_790_000_000, 'updated_at → updatedAt')
{
  const h = byName('Hall light')
  assert(h.id === 'dev-hall-light' && h.room === 'Hall' && h.kind === 'Light' && h.state === 'on' && h.tier === 'ordinary', 'a device maps')
  assert(h.openUrl === 'https://home.example.test/device/dev-hall-light', 'open_url → openUrl')
  assert(byName('Spare switch').state === null && byName('Spare switch').room === null && byName('Spare switch').openUrl === null, 'missing state, room and link are null')
  assert(byName('Movie scene').relaxed === true && byName('Evening scene').relaxed === false, 'relaxed carried')
  assert(byName('Spare switch').unclassified === true && byName('Hall light').unclassified === false, 'unclassified from tier_source')
}
assert(coerceDevices(null) === undefined && coerceDevices('x') === undefined && coerceDevices({}) === undefined, 'junk → undefined')
assert(coerceDevices({ devices: [] })?.devices.length === 0, 'an empty list is an empty list, not an error')
{
  const d = coerceDevices({ devices: [{ id: 'a', name: 'Hall light', tier: 'banana' }, { id: 'b' }, { name: 'x' }, 7, { id: 'c', name: 'Study lamp' }] })!
  assert(d.devices.length === 2, 'devices without an id or a name are dropped')
  assert(d.devices[0].tier === 'sensitive' && d.devices[0].unclassified === true, 'an unknown tier is Sensitive, and says it is unclassified')
  assert(d.devices[1].tier === 'sensitive' && d.devices[1].unclassified === true, 'a missing tier is Sensitive and unclassified')
}
assert(coerceDevices({ devices: [{ id: 'a', name: 'Hall light', tier: 'ordinary', tier_source: 'unclassified' }] })!.devices[0].tier === 'sensitive', 'unclassified is Sensitive whatever tier was sent with it')
assert(coerceDevices({ devices: [{ id: 'a', name: 'Hall light', tier: 'ordinary', open_url: 'javascript:1' }] })!.devices[0].openUrl === null, 'a bad device link is dropped')

// ── 5. search, filter, group ─────────────────────────────────────────────────
console.log('[smoke] === 5. search, tier filter, rooms ===')
{
  const all = filterDevices(list.devices, { query: '', tier: 'all' })
  assert(all.length === 13, 'no filter: everything')
  assert(filterDevices(list.devices, { query: 'garage', tier: 'all' }).map((d) => d.name).sort().join() === 'Garage door,Garage light', 'search matches the name, and the room')
  assert(filterDevices(list.devices, { query: '  LIVING ', tier: 'all' }).length === 4, 'search is case-insensitive and trimmed (room match)')
  assert(filterDevices(list.devices, { query: 'zzz', tier: 'all' }).length === 0, 'no match')
  assert(filterDevices(list.devices, { query: '', tier: 'critical' }).map((d) => d.name).sort().join() === 'Front door lock,Garage door,Kitchen blind', 'Critical filter')
  assert(filterDevices(list.devices, { query: '', tier: 'ordinary' }).length === 7, 'Ordinary filter')
  const sens = filterDevices(list.devices, { query: '', tier: 'sensitive' }).map((d) => d.name).sort().join()
  assert(sens === 'Evening scene,Movie scene,Spare switch', `Sensitive filter includes the unclassified device (got ${sens})`)
  assert(filterDevices(list.devices, { query: 'scene', tier: 'sensitive' }).length === 2, 'search and tier combine')
  assert(filterDevices(list.devices, { query: 'scene', tier: 'critical' }).length === 0, 'AND, not OR')
}
{
  const groups = groupByRoom(list.devices)
  assert(groups.map((g) => g.label).join() === 'Bedroom,Garage,Hall,Kitchen,Living room,No room', `rooms alphabetical, "No room" last (got ${groups.map((g) => g.label).join()})`)
  assert(groups[2].devices.map((d) => d.name).join() === 'Front door lock,Hall light,Landing light', 'devices in a room are alphabetical')
  assert(groups.reduce((n, g) => n + g.devices.length, 0) === 13, 'nothing is lost in grouping')
  assert(groupByRoom([]).length === 0, 'no devices, no groups')
}

// ── 6. what each row offers ──────────────────────────────────────────────────
console.log('[smoke] === 6. rows ===')
{
  const hall = deviceRowView(byName('Hall light'))
  assert(hall.tier === 'ordinary' && hall.tierWord === 'Ordinary' && hall.stateText === 'on', 'ordinary row')
  assert(hall.readOnly === false && hall.askOnce === null && hall.note === null, 'an Ordinary row offers nothing to change')
  const lock = deviceRowView(byName('Front door lock'))
  assert(lock.tier === 'critical' && lock.tierWord === 'Critical' && lock.readOnly === true, 'Critical row is read only')
  assert(lock.askOnce === null, 'and offers no Ask once')
  const evening = deviceRowView(byName('Evening scene'))
  assert(evening.tier === 'sensitive' && evening.askOnce === 'offer' && evening.readOnly === false, 'a Sensitive row can be relaxed')
  const movie = deviceRowView(byName('Movie scene'))
  assert(movie.askOnce === 'on', 'a relaxed Sensitive row says Ask once is on, and offers to undo it')
  const spare = deviceRowView(byName('Spare switch'))
  assert(spare.tier === 'sensitive' && spare.tierWord === 'Sensitive', 'unclassified is shown Sensitive')
  assert(spare.note === 'Not classified yet, so treated as Sensitive.', 'with a note saying so')
  assert(spare.stateText === 'state unknown', 'an unreadable state says so')
  assert(spare.openUrl === null, 'no link when the daemon sent none')
  assert(evening.note === null, 'a classified device has no note')
  const r = deviceRowView({ ...byName('Hall light'), relaxed: true })
  assert(r.askOnce === null, 'Ask once means nothing on an Ordinary device, so none is offered')
  const cr = deviceRowView({ ...byName('Front door lock'), relaxed: true })
  assert(cr.askOnce === null && cr.readOnly === true, 'a Critical device is never relaxable, even if the daemon says relaxed')
  assert(hall.openUrl === 'https://home.example.test/device/dev-hall-light', 'every row with a link carries it')
}
{
  const on = askOnceDialog(byName('Evening scene'), true)
  assert(on.title.includes('Evening scene'), 'the confirmation names the device')
  assert(on.body.includes('Evening scene') && /Always allow/.test(on.body), 'and says what changes: Always allow is offered')
  assert(/nothing is allowed until you choose/i.test(on.body), 'and that it grants nothing by itself')
  assert(on.confirmLabel === 'Turn on Ask once', 'confirm button says what it does')
  const off = askOnceDialog(byName('Movie scene'), false)
  assert(off.title.includes('Movie scene') && /Ask every time/.test(off.title), 'undoing it names the device too')
  assert(/stays until you revoke/i.test(off.body), 'and says an existing grant is not removed by it')
  assert(off.confirmLabel === 'Ask every time', 'its confirm button')
}

// ── 7. the "Always allowed" list ─────────────────────────────────────────────
console.log('[smoke] === 7. Always allowed ===')
{
  const rows = coerceGrants(GRANTS_LIST)
  assert(rows.length === 4, `only Home grants are listed (got ${rows.length}); the file grant is not`)
  assert(!rows.some((r) => r.id === 'grant-file'), 'a non-Home grant never appears here')
  const hall = grantRowView(rows.find((r) => r.id === 'grant-hall')!)
  assert(hall.describes === 'ha_control_ordinary on exactly Hall light — permanently, until revoked', "the daemon's own description, verbatim")
  assert(hall.devicesLabel === 'Hall light · Hall' && hall.tierWord === 'Ordinary', 'it names the device and room, and the tier')
  assert(hall.canRevoke === true, 'Revoke is offered')
  const all = grantRowView(rows.find((r) => r.id === 'grant-ordinary-all')!)
  assert(all.devicesLabel === 'Every Ordinary device', 'a tier-wide grant says so in words')
  const movie = grantRowView(rows.find((r) => r.id === 'grant-movie')!)
  assert(movie.tierWord === 'Sensitive' && movie.devicesLabel === 'Movie scene · Living room', 'a Sensitive grant')
  const old = grantRowView(rows.find((r) => r.id === 'grant-old')!)
  assert(old.devicesLabel === null && old.describes.includes('Garage light'), 'an older daemon with no home details: the description alone')
  assert(rows.every((r) => grantRowView(r).describes.length > 0), 'no row is ever blank')
  const d = revokeDialog(rows.find((r) => r.id === 'grant-hall')!)
  assert(d.title.includes('Hall light'), 'the revoke confirmation names the device')
  assert(d.body.includes('permanently, until revoked') && /ask you again/i.test(d.body), "and the daemon's description, and what happens next")
  assert(d.confirmLabel === 'Revoke', 'confirm button')
  const t = revokeDialog(rows.find((r) => r.id === 'grant-ordinary-all')!)
  assert(/Every Ordinary device/.test(t.title), 'a tier-wide revoke names the tier, not one device')
  const o = revokeDialog(rows.find((r) => r.id === 'grant-old')!)
  assert(o.title.length > 8 && o.body.includes('Garage light'), 'an older row still gets a confirmation that says what it is')
}
assert(coerceGrants(null).length === 0 && coerceGrants('x').length === 0 && coerceGrants({}).length === 0, 'junk grants → none')
assert(coerceGrants([{ tool: 'mcp__home__ha_control_ordinary', describes: 'x' }]).length === 1, 'a grant without an id is still shown')
assert(grantRowView(coerceGrants([{ tool: 'mcp__home__ha_control_ordinary', describes: 'x' }])[0]).canRevoke === false, 'but cannot be revoked from here')
assert(coerceGrants([{ id: 'g', tool: 'mcp__home__ha_control_ordinary' }])[0].describes === 'mcp__home__ha_control_ordinary', 'no description: the tool name, never blank')
assert(coerceGrants([{ id: 'g', tool: 'mcp__home__ha_list' }]).length === 0, 'a read tool is not a Home control grant')
assert(coerceGrants([{ id: 'g', tool: 'mcp__home__ha_control_ordinary', home: { tier: 'banana', devices: 'x' } }])[0].devices === null, 'a bad home object on a grant is ignored')

// ── 8. the fixtures are made up ──────────────────────────────────────────────
console.log('[smoke] === 8. fixtures ===')
{
  assert(list.devices.every((d) => MADE_UP_NAMES.includes(d.name)), 'every device name is on the made-up list')
  const rooms = new Set(list.devices.map((d) => d.room))
  assert([...rooms].every((r) => r === null || ['Hall', 'Living room', 'Kitchen', 'Garage', 'Bedroom'].includes(r)), 'every room is a made-up one')
  const all = JSON.stringify([DEVICES_LIST, GRANTS_LIST, STATUS_CONNECTED, STATUS_UNREACHABLE, STATUS_AUTH_FAILED])
  assert(!/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/.test(all), 'no IP address')
  assert(!/https?:\/\/(?![\w.-]*\.example\.test)|\.ts\.net|\.local\b|@/.test(all), 'no host but example.test, and no email')
  assert(new Set(list.devices.map((d) => d.tier)).size === 3, 'the fixtures cover all three tiers')
}

// ── 9. wiring: source checks (a smoke cannot paint; home-touch-probe does) ───
console.log('[smoke] === 9. wiring ===')
const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8')
const panel = read('../../src/renderer/src/components/HomePanel.tsx')
const integ = read('../../src/renderer/src/components/IntegrationsPanel.tsx')
assert(!/\bfetch\(|XMLHttpRequest|WebSocket/.test(panel), 'the screen never calls anything itself')
assert(!/homeassistant|home-assistant/i.test(panel.replace(/Home Assistant/g, '')), 'no Home Assistant address or client in the screen')
{
  const writes = panel.match(/daemon\.write\(/g) ?? []
  assert(writes.length === 3, `three writes (control intent, control confirm, revoke); found ${writes.length}`)
  assert(/daemon\.write\(homeControlIntentPath\(ext\)/.test(panel) && /daemon\.write\(homeControlConfirmPath\(ext\)/.test(panel) && /daemon\.write\(revokePath\(/.test(panel), 'and each goes through its route builder')
  assert(/askOnceConfirmFrom\(/.test(panel) && /askOnceApplied\(/.test(panel), 'Ask once confirms only the plan the person confirmed, and checks it applied')
}
assert(!/device_control|turn_on|turn_off/.test(panel), 'no direct device control from the screen')
assert(/daemon\.get\(/.test(panel), 'reads go through the daemon bridge')
assert(/useDialogFocus/.test(panel), 'its dialogs keep focus (p4.2)')
assert(/role="dialog"/.test(panel) && /aria-modal/.test(panel), 'its dialogs are dialogs')
assert(/Read only/.test(panel), 'Critical rows say Read only')
assert(/Revoke/.test(panel) && /Always allowed/.test(panel), 'the Always allowed list and Revoke are on the screen')
assert(/target="_blank"/.test(panel) && /Open in Home Assistant/.test(panel), 'Open in Home Assistant is a link that opens outside Beacon')
assert(/rel="noopener noreferrer"/.test(panel), 'and cannot reach back into the window that opened it')
assert(/HomeTierBadge/.test(panel), 'tiers are the shared chip: a word and a glyph')
assert(/<input[^>]*type="search"|aria-label="Search devices"/.test(panel), 'the search box is labelled')
assert(/aria-pressed|role="radio"|role="tab"/.test(panel), 'the tier filter says which one is on')
assert(!/<input[^>]*type="checkbox"|role="switch"/.test(panel), 'no on/off switch for a device anywhere')
assert(/HomePanel/.test(integ) && /useDeviceRole/.test(integ), 'Integrations mounts Home, and asks the role')
assert(showHomeFor('owner') === true, 'an owner sees Home')
assert(showHomeFor(null) === true, 'a Beacon that cannot tell the role sees it, as everywhere else')
assert(showHomeFor('limited') === false, 'an approved (limited) device does not')
assert(showHomeFor(undefined) === false, 'and nothing shows before the role is known')
// The Home entry also needs the Prometheus to advertise Home (@shared/home-capability): nobody sees a Home row that opens on an error.
assert(homeEntryVisible('owner', true) === true, 'an owner on a Prometheus that advertises Home sees the entry')
assert(homeEntryVisible(null, true) === true, 'so does a Beacon that cannot tell its role')
assert(homeEntryVisible('owner', false) === false, 'an owner on a Prometheus that does not advertise Home does not')
assert(homeEntryVisible(null, false) === false, 'nor a Beacon that cannot tell, without the capability')
assert(homeEntryVisible('limited', true) === false && homeEntryVisible(undefined, true) === false, 'and a limited device, or one whose role is not yet known, never does')
{
  // Ask once (the one per-device setting Beacon changes) is the owner's, in the UI as well as on the server. Three locks:
  // the store gives no extension to a limited device, the screen renders nothing (so no Ask once button) without one, and
  // Integrations mounts the screen only where homeEntryVisible says.
  const store = read('../../src/renderer/src/home-capability-store.ts')
  assert(/const nowLimited = s\.role === 'limited'/.test(store) && /if \(limited\) return set\(null\)/.test(store) && /if \(!b \|\| limited \|\| inflight/.test(store), 'a limited device is given no Home extension, so nothing of Home is asked or shown')
  assert(/const asked = generation/.test(store) && (store.match(/asked === generation && set\(/g) ?? []).length === 2, 'and an answer that arrives after a switch of Prometheus or role is dropped, never applied to the new one')
  assert(/const ext = useHomeExtension\(\)/.test(panel) && /const capable = ext !== null/.test(panel) && /if \(!capable\) return null/.test(panel), 'the Home screen, and its Ask once buttons, render nothing without one')
  assert(/selected === HOME_ID && showHome \? <HomePanel \/>/.test(integ), 'and Integrations mounts it only where homeEntryVisible says')
  assert((panel.match(/Ask once…|Ask every time…/g) ?? []).length === 2 && !/HomePanel|askOnce/.test(read('../../src/renderer/src/components/MainView.tsx').replace(/HomeApprovalCard|HomeResultCard|HomeAnsweredCard/g, '')), 'Ask once is offered on the Home screen only')
}
{
  // An extension's 401 is not about this Beacon's key (Prometheus passes the extension's own status through).
  assert(isExtensionProxyPath('/api/extensions/home/status') && isExtensionProxyPath('/api/extensions/ha/v1/devices?x=1') && isExtensionProxyPath('/api/extensions/home/control/confirm'), 'routes under an extension are proxied')
  assert(!isExtensionProxyPath('/api/extensions') && !isExtensionProxyPath('/api/extensions/') && !isExtensionProxyPath('/api/extensions?x=1') && !isExtensionProxyPath('/api/status'), "the list itself, and Prometheus's own routes, are not")
  const conn = read('../../src/main/connection/index.ts')
  assert(/if \(isExtensionProxyPath\(path\)\) return this\.rest\.getDaemon\(path\)/.test(conn) && /if \(path\.startsWith\(MCP_SERVERS_PATH\) \|\| isExtensionProxyPath\(path\)\) return this\.rest\.writeDaemon\(path, body, method\)/.test(conn), "so neither a read nor a write there can flip the app-wide key warning")
}
assert(/useHomeCapability\(\)/.test(integ) && /homeEntryVisible\(role, /.test(integ), 'Integrations shows the row only as homeEntryVisible says, from the advertised capability')
assert(/refreshHomeCapability\(\)/.test(integ), 'and asks again when the page opens, in case the capability has just appeared')
assert(/homeEntryVisible/.test(integ) && !/showHomeFor\(role\)/.test(integ), 'the role alone no longer decides')


console.log(`[smoke] ${checks} checks, ${failures} failures`)
if (checks < MIN_CHECKS) {
  console.log(`[smoke] FAIL  only ${checks} checks ran, expected at least ${MIN_CHECKS}`)
  failures++
}
process.exit(failures === 0 ? 0 : 1)
