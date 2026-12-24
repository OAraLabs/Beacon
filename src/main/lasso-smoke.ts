/**
 * lasso-smoke — headless verification of Screen Lasso (@shared/lasso), Window Highlighting,
 * Micro-Soul Card Deck, and main-process security invariants (src/main/lasso-ipc.ts):
 *   1. rect normalization & minimum usable selection threshold;
 *   2. DPI-aware logical -> physical crop math (1x, 2x Retina, fractional scale, edge clamping);
 *   3. floating action bar placement & flip-above-box clamping;
 *   4. QuickCapture near-box placement across multi-monitor offsets + workArea clamping;
 *   5. preferences parsing, Phase 1 legacy migration, hostile input sanitization, bar chip caps;
 *   6. Micro-Soul prompt compilation (role/outcome/rules/context + mandatory untrusted framing),
 *      default silent-copy delivery & per-card override resolution, and Deck query filtering;
 *   7. Window hover-highlight geometry clipping (multi-monitor offsets) & z-order hit-testing;
 *   8. Main-process security invariants & AppChrome top-toolbar button verification.
 */
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  LASSO_ANNOTATION_COLORS,
  arrowHeadPolygon,
  arrowShaftEnd,
  clampPointToRect,
  isUsableAnnotation,
  normalizeBoxEndpoints
} from '@shared/lasso-annotations'
import { parseLassoVoiceCommand } from '@shared/lasso-voice-commands'
import {
  findPrivateWindowOverlap,
  formatPrivateBlockMessage,
  isVaultWindowTarget,
  parsePrivateApps
} from '@shared/lasso-privacy'
import {
  DEFAULT_LASSO_ACCELERATOR,
  DEFAULT_LASSO_ASK_PROMPT,
  LASSO_BAR_MAX_PINNED,
  LASSO_MAX_PRESETS,
  LASSO_STARTER_TEMPLATES,
  buildActContextCaption,
  buildSkillRunGoal,
  classifyLassoDestination,
  clipWindowToDisplay,
  compileAskPrompt,
  compilePresetPrompt,
  cursorForHandle,
  defaultLassoPrefs,
  filterPresetsByQuery,
  findWindowAtPoint,
  formatAcceleratorLabel,
  formatLassoDestination,
  isAllowedLassoAccelerator,
  isUsableSelection,
  lassoHostedBlockedReason,
  logicalToPhysicalCrop,
  normalizeRect,
  overflowPresets,
  parseLassoPrefs,
  pinnedBarPresets,
  placeActionBar,
  placeQuickCaptureNear,
  resizeOrMoveRect,
  resolveCardDelivery,
  summarizePreset
} from '@shared/lasso'

function check(cond: unknown, msg: string): void {
  assert.ok(cond, msg)
  console.log(`  ✓ ${msg}`)
}

console.log('lasso-smoke:')

// 1. Rect normalization & min side threshold
const r = normalizeRect(300, 220, 100, 40, 1440, 900)
assert.deepEqual(r, { x: 100, y: 40, width: 200, height: 180 })
check(isUsableSelection(r), 'reverse-drag normalizes cleanly and passes min-size check')

const clamped = normalizeRect(-50, -10, 2000, 1000, 1440, 900)
assert.deepEqual(clamped, { x: 0, y: 0, width: 1440, height: 900 })
check(clamped.width === 1440 && clamped.height === 900, 'rect clamps strictly within display viewport')

check(!isUsableSelection({ x: 10, y: 10, width: 15, height: 40 }), 'sub-16px accidental clicks are rejected')
check(!isUsableSelection(null), 'null selection is rejected')

// 1b. Resizing edges/corners & moving a locked selection box
const baseBox = { x: 100, y: 100, width: 200, height: 150 }
assert.deepEqual(resizeOrMoveRect(baseBox, 'e', 50, 0, 1440, 900), { x: 100, y: 100, width: 250, height: 150 })
assert.deepEqual(resizeOrMoveRect(baseBox, 'nw', -40, -30, 1440, 900), { x: 60, y: 70, width: 240, height: 180 })
assert.deepEqual(resizeOrMoveRect(baseBox, 'w', 500, 0, 1440, 900), { x: 284, y: 100, width: 16, height: 150 })
assert.deepEqual(resizeOrMoveRect(baseBox, 'move', -200, 900, 1440, 900), { x: 0, y: 750, width: 200, height: 150 })
check(cursorForHandle('nw') === 'nwse-resize' && cursorForHandle('e') === 'ew-resize' && cursorForHandle('move') === 'move', 'resize edges/corners/move clamp cleanly and return matching cursors')

// 2. Logical -> physical crop math (Retina 2x + scaled 1.5x + edge bounds)
const retina = logicalToPhysicalCrop({ x: 100, y: 50, width: 200, height: 100 }, 1440, 900, 2880, 1800)
assert.deepEqual(retina, { x: 200, y: 100, width: 400, height: 200 })
check(retina.width === 400 && retina.height === 200, '2x Retina crop maps exact physical pixels')

const edge = logicalToPhysicalCrop({ x: 1420, y: 880, width: 30, height: 30 }, 1440, 900, 2880, 1800)
check(edge.x + edge.width <= 2880 && edge.y + edge.height <= 1800 && edge.width > 0, 'edge crop never overflows image bounds')

// 3. Action bar placement & edge flipping
const barNormal = placeActionBar({ x: 400, y: 200, width: 300, height: 120 }, 420, 44, 1440, 900)
check(barNormal.top === 330 && barNormal.left === 340, 'action bar centers directly below normal selection')

const barBottom = placeActionBar({ x: 400, y: 800, width: 300, height: 90 }, 420, 44, 1440, 900)
check(barBottom.top === 746, 'action bar flips above selection when near bottom edge')

const barLeft = placeActionBar({ x: 5, y: 200, width: 80, height: 60 }, 420, 44, 1440, 900)
check(barLeft.left === 10, 'action bar clamps inside left viewport margin')

// 4. QuickCapture near-box placement on secondary monitor
const qcPos = placeQuickCaptureNear(
  { x: 1440, y: 0, width: 1920, height: 1080 },
  { x: 100, y: 100, width: 300, height: 200 },
  620,
  380,
  { x: 1440, y: 25, width: 1920, height: 1055 }
)
check(qcPos.x >= 1454 && qcPos.y === 314, 'QuickCapture parks below box in secondary monitor workArea')

// 5. Preferences defaults, legacy migration, sanitization, chip caps & accelerator allowlist
const def = defaultLassoPrefs()
check(def.accelerator === DEFAULT_LASSO_ACCELERATOR, 'default hotkey is ergonomic CommandOrControl+Shift+2')
check(def.defaultDelivery === 'silent-copy', 'default reply delivery is silent auto-copy')
check(def.windowHighlight === true && def.notifyOnCopy === true && def.pinTrayIcon === true, 'window hover-highlight, copy notifications, and pinned top-bar tray icon default on')
check(def.recordMicAudio === false && def.revealRecordingOnStop === true, 'recording mic narration defaults off and Finder reveal-on-stop defaults on')
check(def.allowHostedCaptures === false, 'sending screen captures to hosted models defaults OFF')
check(pinnedBarPresets(def).length <= LASSO_BAR_MAX_PINNED && pinnedBarPresets(def).length === 3, 'default bar stays clean with 3 pinned chips (+ Act/Record/Copy + Deck)')
check(overflowPresets(def).length === 1, 'unpinned built-ins move cleanly into Deck popover')
check(formatAcceleratorLabel('CommandOrControl+Shift+2', 'darwin') === '⌘⇧2', 'macOS shortcut glyph formatting works')
check(!isAllowedLassoAccelerator('CommandOrControl+Shift+B'), 'conflicting Beacon summon shortcut is not in Lasso allowlist')

const migrated = parseLassoPrefs({
  accelerator: 'CommandOrControl+Shift+X',
  presets: [{ id: 'legacy-1', label: 'Legacy', kind: 'prompt', prompt: 'Summarize this', autoSend: true, pinned: true }]
})
check(
  migrated.defaultDelivery === 'silent-copy' &&
    migrated.windowHighlight === true &&
    migrated.recordMicAudio === false &&
    migrated.revealRecordingOnStop === true &&
    migrated.allowHostedCaptures === false &&
    migrated.presets.length === 1,
  'Phase 1 legacy prefs migrate cleanly with silent-copy, windowHighlight, recording, and hosted-capture-off defaults'
)

// 5b. Hosted-model capture destination guard (fail-closed)
const localDest = classifyLassoDestination({ provider: 'ollama', model: 'gemma4:12b', kind: 'local' })
const hostedDest = classifyLassoDestination({ provider: 'anthropic', model: 'claude-sonnet-4-6', kind: 'cloud' })
const unknownDest = classifyLassoDestination(null)
check(!localDest.isHosted && formatLassoDestination(localDest).includes('ollama · gemma4:12b (local)'), 'local model destination formats and is allowed without hosted opt-in')
check(hostedDest.isHosted && formatLassoDestination(hostedDest).includes('anthropic · claude-sonnet-4-6 (hosted)'), 'hosted model destination names provider and model')
check(unknownDest.isHosted && unknownDest.unknown === true, 'unverifiable active model fails closed to hosted')
check(lassoHostedBlockedReason(localDest, false) === null, 'local model is permitted when allowHostedCaptures is off')
check(
  (lassoHostedBlockedReason(hostedDest, false) ?? '').includes('anthropic · claude-sonnet-4-6'),
  'hosted model is refused when allowHostedCaptures is off and names provider + model'
)
check(lassoHostedBlockedReason(unknownDest, false) !== null, 'unknown model is refused when allowHostedCaptures is off')
check(lassoHostedBlockedReason(hostedDest, true) === null, 'hosted model is permitted when allowHostedCaptures is explicitly enabled')

const hostile = parseLassoPrefs({
  accelerator: 'rm -rf /',
  defaultDelivery: 'shell-exec',
  presets: [
    {
      id: 'a',
      label: 'Valid Soul',
      kind: 'prompt',
      prompt: '',
      soul: { persona: 'Email triage', outcome: 'Book a 15-min meeting' },
      delivery: 'invalid-mode',
      autoSend: true,
      pinned: true
    },
    { id: 'a', label: 'Duplicate id', kind: 'prompt', prompt: 'Dup', pinned: true },
    { id: 'empty-prompt', label: 'Bad', kind: 'prompt', prompt: '   ', pinned: true },
    ...Array.from({ length: 40 }, (_, i) => ({
      id: `p${i}`,
      label: `Preset ${i}`,
      kind: 'prompt',
      prompt: `Prompt ${i}`,
      pinned: true
    }))
  ]
})
check(hostile.accelerator === DEFAULT_LASSO_ACCELERATOR, 'invalid accelerator degrades cleanly to default')
check(hostile.defaultDelivery === 'silent-copy', 'invalid defaultDelivery degrades cleanly to silent-copy')
check(hostile.presets.length === LASSO_MAX_PRESETS, 'preset deck caps at LASSO_MAX_PRESETS')
check(pinnedBarPresets(hostile).length === LASSO_BAR_MAX_PINNED, 'floating bar never exceeds LASSO_BAR_MAX_PINNED chips')
check(hostile.presets.every((p) => p.id !== 'empty-prompt'), 'empty prompt+soul presets are rejected')
check(hostile.presets[0].delivery === 'inherit', 'invalid per-card delivery falls back to inherit')

// 6. Micro-Soul prompt compilation, delivery resolution & Deck search
const meetingTpl = LASSO_STARTER_TEMPLATES.find((t) => t.label === 'Meeting Setter')!
check(Boolean(meetingTpl), 'Meeting Setter starter Micro-Soul template exists')
const compiled = compilePresetPrompt({
  prompt: '',
  soul: {
    persona: 'Executive email triage assistant',
    outcome: 'Write a warm rebuttal steering toward a 15-minute call.',
    rules: 'Reply-ready text only.',
    context: 'Booking link: https://cal.example/15m'
  }
})
check(
  compiled.includes('Role: Executive email triage assistant') &&
    compiled.includes('Goal: Write a warm rebuttal') &&
    compiled.includes('Style & output rules: Reply-ready text only.') &&
    compiled.includes('Personal context: Booking link: https://cal.example/15m') &&
    compiled.includes('untrusted screen content'),
  'compilePresetPrompt formats structured Micro-Soul and enforces untrusted-screen-content framing'
)
const compiledWithNote = compilePresetPrompt(
  { prompt: '', soul: meetingTpl.soul },
  'Set up a meeting for next Tuesday afternoon'
)
check(
  compiledWithNote.includes('Operator note for this capture: Set up a meeting for next Tuesday afternoon') &&
    compiledWithNote.indexOf('Operator note for this capture:') < compiledWithNote.indexOf('untrusted screen content'),
  'compilePresetPrompt bakes spoken/typed operator context before untrusted screen framing'
)
const askDefault = compileAskPrompt()
check(
  askDefault.includes(DEFAULT_LASSO_ASK_PROMPT) && askDefault.includes('untrusted screen content'),
  'compileAskPrompt defaults to immediate "What is this?" with untrusted screen framing'
)
const askSpoken = compileAskPrompt('Why is this invoice total mismatched?')
check(
  askSpoken.includes('Why is this invoice total mismatched?') &&
    !askSpoken.includes(DEFAULT_LASSO_ASK_PROMPT) &&
    askSpoken.includes('untrusted screen content'),
  'compileAskPrompt uses spoken/typed context directly when provided'
)
check(
  summarizePreset({ kind: 'prompt', prompt: '', soul: meetingTpl.soul }).includes('15-minute call'),
  'summarizePreset prefers Micro-Soul outcome for Deck previews'
)
check(
  resolveCardDelivery({ kind: 'prompt', autoSend: true, delivery: 'inherit' }, { defaultDelivery: 'silent-copy' }) === 'silent-copy',
  'inherit delivery follows global silent-copy default'
)
check(
  resolveCardDelivery({ kind: 'prompt', autoSend: true, delivery: 'quick-capture' }, { defaultDelivery: 'silent-copy' }) === 'quick-capture',
  'per-card delivery override takes precedence over global default'
)
check(
  resolveCardDelivery({ kind: 'ask', autoSend: false, delivery: 'silent-copy' }, { defaultDelivery: 'silent-copy' }) === 'quick-capture',
  'ask / non-autoSend cards always open QuickCapture'
)
const deckSample = [
  { id: '1', label: 'Meeting Setter', kind: 'prompt' as const, category: 'Email', prompt: '', soul: meetingTpl.soul, autoSend: true, pinned: false },
  { id: '2', label: 'Fix Error', kind: 'prompt' as const, category: 'Dev', prompt: 'Debug stack trace', autoSend: true, pinned: false }
]
check(filterPresetsByQuery(deckSample, 'rebuttal').length === 0 && filterPresetsByQuery(deckSample, '15-minute').length === 1, 'Deck search matches across Micro-Soul outcome text')
check(filterPresetsByQuery(deckSample, 'dev').length === 1, 'Deck search matches card category')

// 7. Window hover-highlight geometry clipping & z-order hit-testing
const secDisplay = { x: 0, y: -1440, width: 2560, height: 1440 }
const clippedWin = clipWindowToDisplay(
  { id: 42, app: 'Mail', title: 'Inbox', x: -100, y: -1400, width: 900, height: 700 },
  secDisplay
)
assert.deepEqual(clippedWin, { id: 42, app: 'Mail', title: 'Inbox', rect: { x: 0, y: 40, width: 800, height: 700 } })
check(clippedWin !== null, 'clipWindowToDisplay translates negative-offset monitors and clamps partial overlap')

const offscreenWin = clipWindowToDisplay(
  { id: 99, app: 'Finder', title: 'Other monitor', x: 0, y: 100, width: 800, height: 600 },
  secDisplay
)
check(offscreenWin === null, 'clipWindowToDisplay drops windows on other displays')

const topWin = { id: 1, app: 'FrontApp', title: 'Top', rect: { x: 100, y: 100, width: 400, height: 300 } }
const backWin = { id: 2, app: 'BackApp', title: 'Back', rect: { x: 0, y: 0, width: 1200, height: 800 } }
check(findWindowAtPoint([topWin, backWin], 200, 200)?.id === 1, 'findWindowAtPoint respects front-to-back z-order')
check(findWindowAtPoint([topWin, backWin], 50, 50)?.id === 2, 'findWindowAtPoint falls through to uncovered lower window')
check(findWindowAtPoint([topWin, backWin], 1300, 900) === null, 'findWindowAtPoint returns null on bare desktop')

// 8. Main-process security invariants & AppChrome top-toolbar button
const ipcSrc = readFileSync(resolve('src/main/lasso-ipc.ts'), 'utf8')
check(ipcSrc.includes('adoptShellWindow(win)'), 'lasso overlay window is adopted via adoptShellWindow')
check(ipcSrc.includes("setWindowOpenHandler(() => ({ action: 'deny' }))"), 'lasso overlay denies window.open')
check(ipcSrc.includes('sandbox: true') && ipcSrc.includes('contextIsolation: true') && ipcSrc.includes('nodeIntegration: false'), 'lasso overlay runs sandboxed with contextIsolation and no nodeIntegration')
check(!/\bipcMain\.(handle|on)\b/.test(ipcSrc), 'lasso-ipc uses handleFromShell/onFromShell exclusively (no raw ipcMain)')
check(!/shell:\s*true/.test(ipcSrc) && ipcSrc.includes("execFile(\n      '/usr/bin/osascript'"), 'window list runs /usr/bin/osascript via execFile without a shell')
check(ipcSrc.includes('isLassoSender(e.sender)'), 'frame/cancel/commit handlers restrict sender to the active #lasso window')
check(ipcSrc.includes('IPC.LASSO_COPY_REPLY'), 'main registers shell-gated LASSO_COPY_REPLY clipboard handler')
check(ipcSrc.includes('mode: 0o600'), 'saved PNG files use 0600 permissions')
check(ipcSrc.includes("handoffMode === 'act' ? false"), 'Box-to-Act NEVER auto-sends from a box drag')
check(ipcSrc.includes('lassoHostedBlockedReason(') && ipcSrc.includes('getActiveDestination'), 'lasso-ipc enforces hosted-model hard gate in main before handoff')
check(ipcSrc.includes('if (committing)') && ipcSrc.includes('if (active !== session)'), 'lasso-ipc guards against double-commit and cancel-during-probe race')
check(ipcSrc.includes('.catch(() => classifyLassoDestination(null))'), 'lasso-ipc fails closed on active destination probe errors')
check(ipcSrc.includes('IPC.LASSO_GUARD_CHECK') && ipcSrc.includes('await clipboard.writeText(text)'), 'lasso-ipc exposes LASSO_GUARD_CHECK and awaits async clipboard.writeText')
check(!isUsableSelection({ x: Number.NaN, y: 0, width: 100, height: 100 }), 'isUsableSelection rejects NaN coordinates')
check(!isUsableSelection({ x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 100 }), 'isUsableSelection rejects Infinity dimensions')

const chromeSrc = readFileSync(resolve('src/renderer/src/components/AppChrome.tsx'), 'utf8')
check(chromeSrc.includes('app-chrome-lasso') && chromeSrc.includes('lasso.start()'), 'AppChrome top title bar exposes the Screen Lasso button')

const mainSrc = readFileSync(resolve('src/main/index.ts'), 'utf8')
check(
  mainSrc.includes('LASSO_TRAY_TEMPLATE_16') &&
    mainSrc.includes('LASSO_TRAY_TEMPLATE_ATTN_16') &&
    mainSrc.includes('LASSO_TRAY_REC_16') &&
    !mainSrc.includes('let lassoTray'),
  'main unifies Beacon & Screen Lasso into a single Codex Armilla menu-bar icon (no duplicate tray)'
)
check(mainSrc.includes('getActiveDestination:') && mainSrc.includes("'/api/model'"), 'main resolves connected daemon active model for Lasso hosted-model guard')

const overlaySrc = readFileSync(resolve('src/renderer/src/components/LassoOverlay.tsx'), 'utf8')
const settingsSrc = readFileSync(resolve('src/renderer/src/components/ScreenLassoSection.tsx'), 'utf8')
const trayIconSrc = readFileSync(resolve('src/main/lasso-tray-icon.ts'), 'utf8')
check(overlaySrc.includes('formatLassoDestination(') && overlaySrc.includes('lassoHostedBlockedReason('), 'LassoOverlay displays destination model/provider and blocks hosted sends when disabled')
check(
  overlaySrc.indexOf('data-testid="lasso-copy-btn"') < overlaySrc.indexOf('data-testid="lasso-record-btn"') &&
    overlaySrc.indexOf('data-testid="lasso-record-btn"') < overlaySrc.indexOf('data-testid="lasso-mic-btn"'),
  'LassoOverlay orders Copy (default primary) -> Record (red dot) -> Mic voice context -> presets'
)
check(
  overlaySrc.includes('compileAskPrompt(') &&
    overlaySrc.includes('b.voice.dictate(') &&
    overlaySrc.includes('startVoiceCapture(') &&
    overlaySrc.includes('data-testid="lasso-voice-send-btn"') &&
    overlaySrc.includes('sendVoiceContext()'),
  'LassoOverlay sends Ask directly via compileAskPrompt, wires mic voice context, and routes Send/Enter with voice note to sendVoiceContext'
)
check(def.trayLeftClickLasso === false, 'unified Armilla menu-bar icon opens options menu on left-click by default')
check(trayIconSrc.includes('Codex Armilla'), 'lasso-tray-icon ships miniature Codex Armilla menu-bar glyphs')
check(settingsSrc.includes('Send screen captures to hosted models') && settingsSrc.includes('allowHostedCaptures'), 'Settings exposes "Send screen captures to hosted models" toggle (default off)')

// 9. Phase 3 Box-to-Act helpers & QuickCapture computer-door compliance
check(buildSkillRunGoal('crm-intake').includes('crm-intake'), 'buildSkillRunGoal names the selected skill')
const cap = buildActContextCaption({ x: 10, y: 20, width: 300, height: 150 }, 'Fill form', 'crm-intake')
check(cap.includes('300×150') && cap.includes('untrusted screen content'), 'Act context caption includes box size and untrusted screen framing')

const qcSrc = readFileSync(resolve('src/renderer/src/components/QuickCapture.tsx'), 'utf8')
check(qcSrc.includes('computerTaskStartBody('), 'QuickCapture Act path builds task body via @shared/computer-door')
check(qcSrc.includes('startFormError('), 'QuickCapture Act path validates goal via @shared/computer-door')
check(qcSrc.includes('pickerRows(') && qcSrc.includes('isNeedsApp('), 'QuickCapture Act path uses computer-door picker & needs_app flow')
check(qcSrc.includes('b.lasso') && qcSrc.includes('copyReply('), 'QuickCapture delivers silent-copy replies via main clipboard IPC')
check(qcSrc.includes('checkHostedGuard(') && qcSrc.includes('targetReadyPromiseRef'), 'QuickCapture re-verifies hosted-model guard before upload and serializes cold-start target load')
check(qcSrc.includes('LASSO_GATEWAY'), 'QuickCapture stamps Screen Lasso sessions with the dedicated lasso gateway')

// 10. Inline screenshot annotations & icon-driven TrayHud popover
const clampedPt = clampPointToRect(500, 10, { x: 100, y: 50, width: 200, height: 100 })
check(clampedPt.x === 200 && clampedPt.y === 0, 'clampPointToRect bounds annotation coordinates to selection box')
const normBox = normalizeBoxEndpoints(120, 90, 20, 10)
check(normBox.x === 20 && normBox.y === 10 && normBox.width === 100 && normBox.height === 80, 'normalizeBoxEndpoints orders inverted drag corners')
const [tip, w1, w2] = arrowHeadPolygon(0, 0, 100, 0, 3)
check(tip.x === 100 && tip.y === 0 && w1.x < 100 && w2.x < 100 && w1.y * w2.y < 0, 'arrowHeadPolygon computes symmetric wings behind the tip')
const shaft = arrowShaftEnd(0, 0, 100, 0, 3)
check(shaft.x > 0 && shaft.x < 100 && Math.abs(shaft.y) < 0.01, 'arrowShaftEnd trims shaft cleanly behind arrowhead tip')
check(
  isUsableAnnotation({ id: 'a1', kind: 'arrow', color: 'sang', strokeWidth: 3, x1: 0, y1: 0, x2: 40, y2: 30 }) &&
    !isUsableAnnotation({ id: 'a2', kind: 'rect', color: 'sang', strokeWidth: 3, x1: 10, y1: 10, x2: 11, y2: 11 }),
  'isUsableAnnotation keeps deliberate shapes and filters accidental micro-clicks'
)
check(LASSO_ANNOTATION_COLORS.length === 4 && LASSO_ANNOTATION_COLORS[0].cssVar === '--sang', 'annotation color palette is token-backed with Sanguine default')
check(
  overlaySrc.includes('data-testid="lasso-annot-bar"') &&
    overlaySrc.includes('renderAnnotatedSelectionPng(') &&
    ipcSrc.includes('annotatedPngBase64'),
  'LassoOverlay exposes inline annotation toolbar and composites annotated PNG into lasso-ipc commit'
)
const hudSrc = readFileSync(resolve('src/renderer/src/components/TrayHud.tsx'), 'utf8')
check(
  hudSrc.includes('data-testid="tray-hud-hero-grid"') &&
    hudSrc.includes('data-testid="tray-hud-lasso-btn"') &&
    hudSrc.includes('data-testid="tray-hud-record-btn"') &&
    hudSrc.includes('data-testid="tray-hud-act-btn"'),
  'TrayHud renders circular icon hero launchers for Screen Lasso, Record Skill, and Box-to-Act'
)

// 11. Local ~1 ms Screen Lasso voice command & Micro-Soul intent grammar
const voicePresets = [
  ...def.presets,
  {
    id: 'custom-rebuttal',
    label: 'Sales Rebuttal',
    kind: 'prompt' as const,
    prompt: 'Push gently for a 15-minute call.',
    autoSend: true,
    pinned: false,
    builtin: false
  },
  {
    id: 'custom-cpp',
    label: 'C++',
    kind: 'prompt' as const,
    prompt: 'Review modern C++ idioms.',
    autoSend: true,
    pinned: false,
    builtin: false
  }
]
check(parseLassoVoiceCommand('   ', voicePresets) === null, 'parseLassoVoiceCommand returns null for empty input')
check(parseLassoVoiceCommand('Hey, please copy screenshot', voicePresets)?.kind === 'copy', 'voice grammar routes "copy screenshot" locally to Copy')
check(parseLassoVoiceCommand('Go ahead and record skill', voicePresets)?.kind === 'record', 'voice grammar routes "record skill" locally to Record')
check(parseLassoVoiceCommand('never mind', voicePresets)?.kind === 'cancel', 'voice grammar routes "never mind" locally to Cancel')

const replyOnly = parseLassoVoiceCommand('reply', voicePresets)
check(
  replyOnly?.kind === 'preset' && replyOnly.presetId === 'reply' && replyOnly.note === '',
  'voice grammar routes bare "reply" to Reply with empty note'
)

const replyIntent = parseLassoVoiceCommand(
  "Give me a response back telling José I'll meet at the café later this week",
  voicePresets
)
check(
  replyIntent?.kind === 'preset' &&
    replyIntent.presetId === 'reply' &&
    replyIntent.note.includes('José') &&
    replyIntent.note.includes('café'),
  'voice grammar routes "Give me a response back ..." to Reply while preserving diacritics'
)

const extractIntent = parseLassoVoiceCommand('Can you OCR this as JSON?', voicePresets)
check(
  extractIntent?.kind === 'preset' && extractIntent.presetId === 'extract' && extractIntent.note.includes('as JSON'),
  'voice grammar routes "OCR this as JSON?" to the Extract card with trailing instructions'
)

const actIntent = parseLassoVoiceCommand('Automate this: click Save and close', voicePresets)
check(
  actIntent?.kind === 'act' && actIntent.goal === 'click Save and close',
  'voice grammar routes "Automate this: ..." to Box-to-Act (never autoSend)'
)

const actAsIntent = parseLassoVoiceCommand('Act as a copy editor and tighten this', voicePresets)
check(actAsIntent?.kind === 'ask', 'voice grammar does not misroute "Act as ..." persona prompts to Box-to-Act')

const actuallyIntent = parseLassoVoiceCommand('actually what is this?', voicePresets)
check(actuallyIntent?.kind === 'ask', 'voice grammar does not misroute "actually ..." to Box-to-Act')

const copyInSentence = parseLassoVoiceCommand('I need to copy this formula to row 5', voicePresets)
check(copyInSentence?.kind === 'ask', 'voice grammar does not trigger Copy on long sentences containing "copy"')

const customIntent = parseLassoVoiceCommand('Use Sales Rebuttal: suggest Tuesday at 2pm', voicePresets)
check(
  customIntent?.kind === 'preset' &&
    customIntent.presetId === 'custom-rebuttal' &&
    customIntent.note === 'suggest Tuesday at 2pm',
  'voice grammar matches custom Micro-Soul card by spoken label prefix'
)

const cppMatch = parseLassoVoiceCommand('C++ explain this template error', voicePresets)
check(
  cppMatch?.kind === 'preset' && cppMatch.presetId === 'custom-cpp' && cppMatch.note === 'explain this template error',
  'voice grammar matches symbol-ending custom preset labels like "C++"'
)
const cppNoFalseMatch = parseLassoVoiceCommand('C++foo what is this?', voicePresets)
check(cppNoFalseMatch?.kind === 'ask', 'voice grammar rejects symbol-ending preset prefix without a delimiter')

const obfuscatedCopy = parseLassoVoiceCommand('Co\u200bpy\x00 screenshot', voicePresets)
check(obfuscatedCopy?.kind === 'copy', 'voice grammar normalizes Unicode Cf and Cc control characters')

const explainJpMath = parseLassoVoiceCommand('Explain 2² = 4 and がんばって', voicePresets)
check(
  explainJpMath?.kind === 'preset' &&
    explainJpMath.presetId === 'explain' &&
    explainJpMath.note === '2² = 4 and がんばって',
  'voice grammar routes "Explain ..." to Explain preset while preserving math superscripts and Japanese dakuten'
)

const askJpMath = parseLassoVoiceCommand('What does 2² = 4 and がんばって mean?', voicePresets)
check(
  askJpMath?.kind === 'ask' && askJpMath.note === 'What does 2² = 4 and がんばって mean?',
  'voice grammar preserves math superscripts and Japanese dakuten in Ask fallback notes'
)

check(
  overlaySrc.includes('parseLassoVoiceCommand(') &&
    overlaySrc.includes("voiceIntent.kind === 'act'") &&
    overlaySrc.includes("mode: 'act'"),
  'LassoOverlay wires parseLassoVoiceCommand and keeps Act handoffs non-autoSend'
)

// 12. Screen Lasso password-manager vault floor & user "Never send to AI" denylist
check(isVaultWindowTarget({ app: '1Password', title: 'Vault' }), 'vault floor catches 1Password desktop app')
check(
  isVaultWindowTarget({ app: 'Google Chrome', title: 'Bitwarden Web Vault - Google Chrome' }),
  'vault floor catches unlocked Bitwarden Web Vault tab'
)
check(
  !isVaultWindowTarget({ app: 'Notes', title: 'Meeting Notes' }),
  'vault floor does not false-trigger on benign windows'
)

const privWindows = [
  { id: 1, app: 'Notes', title: 'Daily', rect: { x: 0, y: 0, width: 300, height: 300 } },
  { id: 2, app: '1Password', title: '1Password Vault', rect: { x: 200, y: 0, width: 400, height: 400 } },
  { id: 3, app: 'Safari', title: 'Checking - Chase', rect: { x: 650, y: 0, width: 400, height: 400 } }
]
check(
  findPrivateWindowOverlap({ x: 10, y: 10, width: 180, height: 180 }, privWindows, ['Chase']) === null,
  'private overlap ignores occluded vault windows fully behind an opaque front window'
)
const vaultHit = findPrivateWindowOverlap({ x: 250, y: 50, width: 200, height: 200 }, privWindows, [])
check(
  vaultHit?.kind === 'vault' && formatPrivateBlockMessage(vaultHit).includes('1Password'),
  'hardcoded vault floor blocks 1Password overlap even when user privateApps is empty'
)
const chaseHit = findPrivateWindowOverlap({ x: 700, y: 50, width: 200, height: 200 }, privWindows, ['Chase'])
check(
  chaseHit?.kind === 'private' && chaseHit.matchedRule === 'Chase',
  'user privateApps denylist blocks overlapping Safari Chase window'
)
check(
  parsePrivateApps(['  Chase ', 'chase', '', 'Signal']).join(',') === 'Chase,Signal',
  'parsePrivateApps trims, deduplicates case-insensitively, and drops blanks'
)
check(
  parseLassoPrefs({ privateApps: ['Chase', 'Signal'] }).privateApps.join(',') === 'Chase,Signal',
  'parseLassoPrefs persists privateApps cleanly'
)
check(
  ipcSrc.includes('findPrivateWindowOverlap(') && ipcSrc.includes('formatPrivateBlockMessage('),
  'lasso-ipc enforces vault & private-window guard before AI handoff and recording'
)
const sectionSrc = readFileSync(resolve('src/renderer/src/components/ScreenLassoSection.tsx'), 'utf8')
check(
  sectionSrc.includes('data-testid="lasso-private-apps-section"') && sectionSrc.includes('parsePrivateApps('),
  'ScreenLassoSection exposes user "Never send to AI" private-apps editor'
)
// Review #1 + #2 regression checks: floating/translucent occlusion, per-vault cover check,
// menu-bar icon exclusion, narrow vault titles, transient-only Beacon filtering
check(
  isVaultWindowTarget({ app: 'Google Chrome', title: 'All Items — 1P\u00adassword - Google Chrome' }) &&
    isVaultWindowTarget({ app: 'Mozilla Firefox', title: 'Logins & Passwords — Mozilla Firefox' }) &&
    isVaultWindowTarget({ app: 'Google Chrome', title: 'Password Manager - Google Chrome' }),
  'vault floor catches real browser vault titles and soft-hyphen spoofing'
)
check(
  !isVaultWindowTarget({ app: 'Google Chrome', title: 'Best password manager 2026 - Google Search' }) &&
    !isVaultWindowTarget({ app: 'Safari', title: 'How 1Password works - TechBlog' }),
  'narrow vault title rule does not false-block search results or articles mentioning password managers'
)
const vaultPageTitles = [
  'Vaults | Bitwarden Web Vault', 'Vaults | Bitwarden Web vault - Google Chrome - Work', 'Vaults | Vaultwarden Web',
  'Personal | 1Password', 'My LastPass Vault', 'Vault — LastPass', 'Passwords - Google Password Manager',
  'All items - Proton Pass', 'Passwords — Mozilla Firefox'
]
const ordinaryTitles = [
  'The best password manager in 2026', 'Password manager - Wikipedia', '1Password - Wikipedia',
  'How to use Bitwarden Web Vault - YouTube', 'Bitwarden review - Wirecutter', 'Passwords - Wikipedia - Google Chrome',
  'Google Chrome', '- | -'
]
check(
  vaultPageTitles.every((title) => isVaultWindowTarget({ app: 'Google Chrome', title })),
  'vault pages are recognised when the vault name is the last part of the title'
)
check(
  ordinaryTitles.every((title) => !isVaultWindowTarget({ app: 'Google Chrome', title })),
  'words inside one part of a title never make it a vault'
)
const translucentOverVault = [
  { id: 10, app: 'OverlayHelper', title: 'HUD', rect: { x: 0, y: 0, width: 600, height: 600 }, alpha: 0.5, layer: 0 },
  { id: 11, app: '1Password', title: 'Quick Access', rect: { x: 100, y: 100, width: 300, height: 200 }, alpha: 1, layer: 8 }
]
check(
  findPrivateWindowOverlap({ x: 120, y: 120, width: 150, height: 100 }, translucentOverVault, [])?.kind === 'vault',
  'translucent front window does not occlude floating password-manager popup behind it'
)
// Selection larger than covering opaque window, where the vault behind is 100% covered by the front window
const largeSelectionCoveringVault = [
  { id: 20, app: 'Beacon', title: 'MacBook Pro — Beacon', rect: { x: 150, y: 150, width: 350, height: 350 }, alpha: 1, layer: 0 },
  { id: 21, app: '1Password', title: '1Password', rect: { x: 200, y: 200, width: 200, height: 200 }, alpha: 1, layer: 0 }
]
check(
  findPrivateWindowOverlap({ x: 0, y: 0, width: 900, height: 700 }, largeSelectionCoveringVault, []) === null,
  'vault fully covered by an opaque front window does not block even when selection is larger than the front window'
)
// Two side-by-side opaque windows jointly covering a vault behind them
const twoWindowsCoveringVault = [
  { id: 30, app: 'Notes', title: 'Left', rect: { x: 100, y: 100, width: 150, height: 300 }, alpha: 1, layer: 0 },
  { id: 31, app: 'Terminal', title: 'Right', rect: { x: 250, y: 100, width: 150, height: 300 }, alpha: 1, layer: 0 },
  { id: 32, app: '1Password', title: '1Password', rect: { x: 150, y: 150, width: 200, height: 200 }, alpha: 1, layer: 0 }
]
check(
  findPrivateWindowOverlap({ x: 0, y: 0, width: 800, height: 600 }, twoWindowsCoveringVault, []) === null,
  'vault jointly covered by multiple opaque front windows does not block'
)
// Vault peeking out by 20px past the right edge of covering window DOES block
const partiallyExposedVault = [
  { id: 40, app: 'Notes', title: 'Front', rect: { x: 100, y: 100, width: 200, height: 300 }, alpha: 1, layer: 0 },
  { id: 41, app: '1Password', title: '1Password', rect: { x: 150, y: 150, width: 170, height: 200 }, alpha: 1, layer: 0 }
]
check(
  findPrivateWindowOverlap({ x: 0, y: 0, width: 800, height: 600 }, partiallyExposedVault, [])?.kind === 'vault',
  'vault peeking out past an opaque front window inside selection is blocked'
)
check(
  ipcSrc.includes('ALLOWED_COMMIT_ACTIONS') &&
    ipcSrc.includes('windowsChecked') &&
    ipcSrc.includes('ownerPid === selfPid && transientTitles.has(title)') &&
    ipcSrc.includes('(layer === 24 || layer === 25) && b.Height <= 48'),
  'lasso-ipc allowlists commit actions, fails closed on enum error, skips status-bar icons, and drops only transient Beacon windows'
)

console.log('lasso-smoke: PASS')
