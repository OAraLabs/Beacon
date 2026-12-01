/**
 * Headless smoke for the beacon-desktop PR 181 review follow-up: a pending approval stays VISIBLE however
 * notifications are set, and silencing approval notifications takes a second click.
 *
 * Proves the models (@shared/approval-signal, silencesApprovals in @shared/notification-prefs), then
 * that main and Settings are wired to them. Source is read with comments STRIPPED: a comment naming
 * a call is not the call (beacon-desktop PR 181's own smokes matched prose before this).
 *
 * WHAT THIS CANNOT PROVE: that a tray actually repaints, or that Windows shows the overlay. The
 * Settings half is driven in the built app by scripts/approval-silence-probe.mjs.
 *
 *   npm run build && npm run smoke:approval-signal
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ambientApprovalSignal } from '@shared/approval-signal'
import { DEFAULT_NOTIFY_PREFS, silencesApprovals, type NotifyPrefs } from '@shared/notification-prefs'
import { stripComments } from './browser-invariant'

let failures = 0
let checks = 0
function assert(cond: boolean, what: string, detail = ''): void {
  checks++
  console.log(`[smoke] ${cond ? 'PASS' : 'FAIL'}  ${what}${detail && !cond ? `\n        ${detail}` : ''}`)
  if (!cond) failures++
}
const MIN_CHECKS = 28
process.on('exit', (code) => {
  if (checks < MIN_CHECKS) console.log(`[smoke] FAIL  only ${checks} of ${MIN_CHECKS} checks ran`)
  console.log(`\n[smoke] outcome: ${failures === 0 && checks >= MIN_CHECKS && code === 0 ? 'PASS ✓' : `FAIL ✗ (${failures})`}`)
  if (failures || checks < MIN_CHECKS) process.exitCode = 1
})

console.log('[smoke] === the indicator follows the pending count, and nothing else ===')
{
  const none = ambientApprovalSignal(0)
  assert(!none.attention && none.overlayDescription === null, 'nothing pending → plain glyph, no overlay')
  const one = ambientApprovalSignal(1)
  assert(one.attention && one.overlayDescription === '1 approval waiting', `one pending → attention glyph, "1 approval waiting" (got ${JSON.stringify(one)})`)
  const three = ambientApprovalSignal(3)
  assert(three.attention && three.overlayDescription === '3 approvals waiting', `three pending → "3 approvals waiting" (got ${JSON.stringify(three)})`)
  for (const junk of [Number.NaN, -1, 0.4])
    assert(!ambientApprovalSignal(junk).attention, `a junk count (${junk}) shows nothing — same clamp as the badge`)
  assert(ambientApprovalSignal.length === 1, `the indicator takes ONE input, the count (arity ${ambientApprovalSignal.length}): no parameter through which a mute could reach it`)
}

console.log('\n[smoke] === which changes silence approvals (and so need a second click) ===')
{
  const on: NotifyPrefs = { ...DEFAULT_NOTIFY_PREFS }
  const flip = (p: NotifyPrefs, k: keyof NotifyPrefs): NotifyPrefs => ({ ...p, [k]: !p[k] })
  assert(silencesApprovals(on, flip(on, 'approval')), 'turning Approvals off silences them')
  assert(silencesApprovals(on, flip(on, 'muted')), 'muting everything while Approvals is on silences them')
  const noApproval: NotifyPrefs = { ...on, approval: false }
  assert(!silencesApprovals(noApproval, flip(noApproval, 'muted')), 'muting when Approvals is already off silences nothing new — no confirm')
  const muted: NotifyPrefs = { ...on, muted: true }
  assert(!silencesApprovals(muted, flip(muted, 'approval')), 'turning Approvals off while already muted silences nothing new — no confirm')
  for (const k of ['reply', 'task', 'error'] as const) assert(!silencesApprovals(on, flip(on, k)), `turning ${k} off does not touch approvals — no confirm`)
  assert(!silencesApprovals(noApproval, flip(noApproval, 'approval')), 'turning Approvals back ON never asks')
  assert(!silencesApprovals(muted, flip(muted, 'muted')), 'unmuting never asks')
}

console.log('\n[smoke] === main wears the indicator from the count, never from the prefs ===')
{
  const main = stripComments(readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8'))
  assert(/win\.on\('show', \(\) => updateApprovalAmbient\(\)\)/.test(main) && /win\.on\('restore', \(\) => updateApprovalAmbient\(\)\)/.test(main), 'every show and restore of the window puts the waiting-approval overlay back (Windows drops it with a hidden button)')
  const start = main.indexOf('function updateApprovalAmbient')
  const body = start > -1 ? main.slice(start, main.indexOf('\n}\n', start) + 2) : ''
  assert(body.length > 0, 'main has updateApprovalAmbient()')
  assert(/ambientApprovalSignal\(pendingApprovals\)/.test(body), 'it derives the indicator from the pending count')
  assert(/tray\.setImage\(buildTrayIcon\(/.test(body), 'it repaints the tray glyph')
  assert(/process\.platform === 'win32'/.test(body) && /setOverlayIcon\(/.test(body), 'and sets the taskbar overlay on Windows')
  assert(!/notifyPrefs|notifyAllowed|NOTIFY_PREFS/.test(body), 'and reads NO notification preference — muting stops interruptions, never the indicator')
  // updateTray's BODY only, up to its closing brace: a fixed-width slice ran into the next function and
  // matched updateApprovalAmbient's own declaration, which passed with the call removed.
  const uStart = main.indexOf('function updateTray')
  const update = uStart > -1 ? main.slice(uStart, main.indexOf('\n}\n', uStart) + 2) : ''
  assert(/^\s*updateApprovalAmbient\(\)\s*$/m.test(update), 'updateTray() — the one funnel every approval-count change flows through — calls it')
  assert(/new Tray\(buildTrayIcon\(ambientApprovalSignal\(pendingApprovals\)\.attention\)\)/.test(main), 'a tray created while approvals are pending starts with the attention glyph')
}

console.log('\n[smoke] === Settings asks before silencing approvals ===')
{
  const ui = stripComments(readFileSync(join(process.cwd(), 'src/renderer/src/components/ConnectionSettings.tsx'), 'utf8'))
  const toggle = ui.slice(ui.indexOf('const toggleKind'), ui.indexOf('const toggleKind') + 700)
  assert(/silencesApprovals\(prefs, next\)/.test(toggle), 'toggleKind asks the model whether this change silences approvals')
  const askIdx = toggle.indexOf('silencesApprovals(prefs, next)')
  const saveIdx = toggle.indexOf('setPrefs(next)')
  assert(askIdx > -1 && saveIdx > askIdx, 'and asks BEFORE anything is saved')
  assert(/data-confirm="silence-approvals"/.test(ui), 'a confirm step renders (data-confirm="silence-approvals")')
  assert(/tray icon/i.test(ui.slice(ui.indexOf('data-confirm="silence-approvals"'), ui.indexOf('data-confirm="silence-approvals"') + 2000)), 'and it says the tray icon will still show a waiting approval')
}
