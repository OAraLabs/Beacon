/**
 * Toolsets smoke (headless / ELECTRON_RUN_AS_NODE): the chat header's Tools chip, against GET
 * /api/sessions/{id}/toolsets recorded from Prometheus main e1e22684 (Prometheus PR 988) through its own test client
 * (scripts/fixtures/session-toolsets.json): a session with MCP servers, a device held to a profile (as the
 * operator and as that device see it), another device's session, and a daemon with no agent loop.
 * FAIL-LOUD: at least MIN_CHECKS must run.
 */
import { readFileSync } from 'node:fs'
import { isAllowedDaemonPath } from '@shared/daemon-api'
import {
  groupCount,
  groupLine,
  parseToolsets,
  toolsetsChipLabel,
  toolsetsCount,
  toolsetsFromError,
  toolsetsOffReasons,
  toolsetsPath,
  toolsetsRestricted,
  toolsetsSentence,
  toolsetsSummary,
  type Toolsets
} from '@shared/toolsets'

const MIN_CHECKS = 31
let checks = 0
let failures = 0
function check(cond: boolean, name: string): void {
  checks++
  console.log(`  ${cond ? '✓' : '✗'} ${name}`)
  if (!cond) failures++
}
process.on('exit', () => {
  if (failures === 0 && checks < MIN_CHECKS) {
    console.error(`toolsets smoke: FAIL ✗ (only ${checks} of at least ${MIN_CHECKS} checks ran)`)
    process.exitCode = 1
  } else if (failures > 0) {
    console.error(`toolsets smoke: FAIL ✗ (${failures} of ${checks})`)
    process.exitCode = 1
  } else console.log(`toolsets smoke: PASS ✓ (${checks} checks)`)
})

const fx = JSON.parse(readFileSync(new URL('../../scripts/fixtures/session-toolsets.json', import.meta.url), 'utf8')) as {
  cases: { case: string; status: number; response: unknown }[]
}
const c = (prefix: string): { status: number; response: unknown } => {
  const x = fx.cases.find((k) => k.case.startsWith(prefix))
  if (!x) throw new Error(`fixture case missing: ${prefix}`)
  return x
}
const err = (prefix: string, viaIpc = true): Error => {
  const x = c(prefix)
  return new Error(`${viaIpc ? "Error invoking remote method 'daemon:get': Error: " : ''}HTTP ${x.status}: GET ${toolsetsPath('desktop:abc')} — ${JSON.stringify(x.response)}`)
}
const ok = (prefix: string): Toolsets => {
  const a = parseToolsets(c(prefix).response)
  if (a.kind !== 'toolsets') throw new Error(`not toolsets: ${prefix}`)
  return a.toolsets
}

console.log('1. the path')
check(toolsetsPath('desktop:a b') === '/api/sessions/desktop%3Aa%20b/toolsets' && isAllowedDaemonPath(toolsetsPath('desktop:x')), 'the session id is encoded, and the path is one the bridge allows')

console.log('2. a session with MCP servers (operator)')
const op = ok('operator, own session')
const ids = op.groups.map((g) => g.id)
check(ids.slice(0, 14).join() === 'files,shell,tasks,cron,web,memory,messaging,media,agents,planning,skills,coding,symbiote,system', 'first-party groups, in the daemon\'s order')
check(ids.includes('mcp:notes') && op.groups.find((g) => g.id === 'mcp:notes')?.source === 'mcp', 'each MCP server is a group of its own')
const files = op.groups.find((g) => g.id === 'files')!
check(files.enabled && files.reason === null && groupLine(files) === '6 tools', 'an on group: how many tools, no reason')
const coding = op.groups.find((g) => g.id === 'coding')!
check(!coding.enabled && groupLine(coding) === 'code intelligence is off on this daemon (lsp.enabled)', "an off group: the daemon's reason, verbatim")
check(groupLine(op.groups.find((g) => g.id === 'mcp:github')!) === 'server failed to connect' && groupLine(op.groups.find((g) => g.id === 'mcp:paused')!) === 'server is turned off', 'an MCP server that is not up says why, in the daemon\'s words')
const notes = op.groups.find((g) => g.id === 'mcp:notes')!
check(notes.tools.length === 1 && notes.tools[0].readOnly && notes.tools[0].enabled, 'a tool carries its read-only declaration')
const n = toolsetsCount(op)
check(n.total === 18 && n.on === 14, `the chip counts groups on of listed (${n.on}/${n.total}; the recorded answer has 14 of 18)`)
check(toolsetsSentence({ kind: 'toolsets', toolsets: op }) === null, 'groups to show: no sentence')
{
  const sum = toolsetsSummary(op)
  const listed = op.groups.reduce((k, g) => k + g.tools.length, 0)
  const avail = op.groups.filter((g) => g.enabled).reduce((k, g) => k + g.tools.filter((x) => x.enabled).length, 0)
  check(sum.groupsOff === 4 && sum.toolsTotal === listed && sum.toolsOn === avail && sum.restricted, `the summary counts groups off and tools available (${sum.groupsOff} off, ${sum.toolsOn} of ${sum.toolsTotal})`)
  check(toolsetsChipLabel(op) === (avail < listed ? `Tools: 4 groups off · ${avail} of ${listed} available` : `Tools: 4 groups off · ${avail} available`), `the chip says groups and tools, never a bare "14/18" (${toolsetsChipLabel(op)})`)
  check(toolsetsRestricted({ kind: 'toolsets', toolsets: op }), 'a group off: the chip shows')
  check(toolsetsOffReasons(op).split('\n').length === 4 && toolsetsOffReasons(op).includes('code intelligence is off on this daemon (lsp.enabled)'), "the chip's tooltip lists each off group with its reason")
  const allOn: Toolsets = { sessionId: 's', groups: op.groups.filter((g) => g.enabled && g.tools.every((x) => x.enabled)) }
  check(allOn.groups.length > 0 && !toolsetsRestricted({ kind: 'toolsets', toolsets: allOn }), 'everything on: the chip hides')
  check(!toolsetsRestricted(null) && !toolsetsRestricted({ kind: 'daemonTooOld' }) && !toolsetsRestricted({ kind: 'failed' }), 'no list (loading, too old, failed): the chip hides; the ⋯ menu still opens the panel')
  const oneToolOff: Toolsets = { sessionId: 's', groups: [{ id: 'a', label: 'A', enabled: true, source: 'default', reason: null, tools: [{ name: 'x', readOnly: false, enabled: true }, { name: 'y', readOnly: false, enabled: false }] }] }
  check(toolsetsRestricted({ kind: 'toolsets', toolsets: oneToolOff }) && toolsetsChipLabel(oneToolOff) === 'Tools: 1 of 2 available', 'a single tool off inside an on group still shows the chip, without a groups clause')
  check(groupCount(files) === '6 tools' && coding.tools.length === 0 && groupCount(coding) === '' && groupCount(oneToolOff.groups[0]) === '1 of 2 tools', 'each group shows its tool count; an off group that lists none shows no "0 tools"')
  const heldShell = ok("held device's session, read by the operator").groups.find((g) => g.id === 'shell')!
  check(!heldShell.enabled && groupCount(heldShell) === '1 tool', 'an off group that lists its tools still counts them')
}
const rawTools = (c('operator, own session').response as { groups: { tools: Record<string, unknown>[] }[] }).groups.flatMap((g) => g.tools)
check(rawTools.length > 0 && rawTools.every((t) => Object.keys(t).sort().join() === 'enabled,name,read_only'), 'the daemon sends a tool as its name and two flags, nothing else')

console.log('3. a device held to a profile')
const held = ok("held device's session, read by the operator")
const shell = held.groups.find((g) => g.id === 'shell')!
check(!shell.enabled && /held to profile 'research'/.test(groupLine(shell)), 'the operator is told which profile leaves a group out')
const own = ok("held device's session, read by that device")
check(/held to a profile that leaves these tools out/.test(groupLine(own.groups.find((g) => g.id === 'shell')!)) && !/'research'/.test(JSON.stringify(own.groups.map((g) => g.reason))), 'the device itself is not told the profile\'s name')
check(held.groups.find((g) => g.id === 'memory')!.enabled, 'what the profile allows stays on')
check(shell.tools.length === 1 && shell.tools.every((t) => !t.enabled), 'an off group still lists its tools, each marked off')

console.log('4. what is not a list')
check(toolsetsFromError(err("another device's session")).kind === 'unknownSession', '404 unknown session: not this device\'s chat')
check(toolsetsFromError(err('no agent loop')).kind === 'noAgent', '503 unavailable: no agent loop')
check(toolsetsFromError(err('no agent loop', false)).kind === 'noAgent', 'the same without the bridge\'s prefix')
check(toolsetsFromError(new Error('HTTP 404: GET /api/sessions/x/toolsets — {"detail":"Not Found"}')).kind === 'daemonTooOld', "FastAPI's own 404: a Prometheus that predates the route")
check(toolsetsFromError(new Error('HTTP 404: GET /api/sessions/x/toolsets — {"error":"nope"}')).kind === 'failed', 'a 404 that is neither: an error, not a statement')
check(toolsetsFromError(new Error('HTTP 401: GET /api/sessions/x/toolsets — {}')).kind === 'refused' && toolsetsFromError(new Error('HTTP 403: GET /api/sessions/x/toolsets — {}')).kind === 'refused', '401, or a 403 that is not operator_only: refused')
check(toolsetsFromError(new Error('HTTP 403: GET /api/sessions/x/toolsets — {"error":"operator_only","detail":"this device may chat and manage its own sessions and device; everything else belongs to the owner"}')).kind === 'daemonTooOld', "403 operator_only: an approved device asking a Prometheus that predates the route (where it exists, it is open to such a device)")
check(toolsetsFromError(new Error('socket hang up')).kind === 'failed', 'no answer: failed')
check(/next update/.test(toolsetsSentence({ kind: 'daemonTooOld' }) ?? '') && /No agent is running/.test(toolsetsSentence({ kind: 'noAgent' }) ?? ''), 'each says so in words')
check(parseToolsets({ groups: 'x' }).kind === 'failed' && parseToolsets(null).kind === 'failed', 'a body that is not the daemon\'s is a failure')
const junk = parseToolsets({ session_id: 's', groups: [{ id: 'a', label: 'A', enabled: true, tools: [{ name: 't', enabled: true }, { enabled: true }] }, { id: 'b' }, null] })
check(junk.kind === 'toolsets' && junk.toolsets.groups.length === 1 && junk.toolsets.groups[0].tools.length === 1, 'a malformed group or tool is dropped, not guessed')

console.log('5. wiring')
const chip = readFileSync(new URL('../../src/renderer/src/components/ToolsetsChip.tsx', import.meta.url), 'utf8')
const shellSrc = readFileSync(new URL('../../src/renderer/src/components/ChatShell.tsx', import.meta.url), 'utf8')
check(/<ToolsetsChip\s+sessionId=\{sessionId\}/.test(shellSrc) && /open=\{toolsOpen\}/.test(shellSrc), 'the chat header mounts the chip, its panel state held by the chat')
check(/data-testid="menu-tools"[\s\S]{0,120}setToolsOpen\(true\)/.test(shellSrc), "the chat's ⋯ menu opens the Tools panel")
check(/if \(!restricted && !open\) return null/.test(chip), 'the chip hides unless something is held back or its panel is open')
check(/e\.key !== 'Escape'/.test(chip) && /e\.stopPropagation\(\)/.test(chip), 'Esc closes the menu and stops there')
check(/ticket === latest\.current/.test(chip), 'only the newest read lands')
check(/g\.tools\.length === 0 \? \(\s*<div className="model-switcher-opt"/.test(chip), 'a group with no tools is a plain row, not a control that never opens')
check(/daemon\.get\(toolsetsPath\(sessionId\)\)/.test(chip) && !/daemon\.write/.test(chip), 'one read, no write: the chip shows, it does not change')
check(!/dangerouslySetInnerHTML|innerHTML/.test(chip), 'reasons and names are shown as text')
