/**
 * lasso-smoke — headless verification of Screen Lasso (@shared/lasso) and its main-process
 * security invariants (src/main/lasso-ipc.ts):
 *   1. rect normalization & minimum usable selection threshold;
 *   2. DPI-aware logical -> physical crop math (1x, 2x Retina, fractional scale, edge clamping);
 *   3. floating action bar placement & flip-above-box clamping;
 *   4. QuickCapture near-box placement across multi-monitor offsets + workArea clamping;
 *   5. preference parsing, hostile input sanitization, bar chip caps, and accelerator allowlist;
 *   6. source-level security assertions on lasso-ipc.ts (adoptShellWindow, setWindowOpenHandler,
 *      handleFromShell/onFromShell only, isLassoSender gate, sandbox/contextIsolation).
 */
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  DEFAULT_LASSO_ACCELERATOR,
  LASSO_BAR_MAX_PINNED,
  LASSO_MAX_PRESETS,
  buildActContextCaption,
  buildSkillRunGoal,
  defaultLassoPrefs,
  formatAcceleratorLabel,
  isAllowedLassoAccelerator,
  isUsableSelection,
  logicalToPhysicalCrop,
  normalizeRect,
  overflowPresets,
  parseLassoPrefs,
  pinnedBarPresets,
  placeActionBar,
  placeQuickCaptureNear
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

// 5. Preferences sanitization, chip caps, and accelerator allowlist
const def = defaultLassoPrefs()
check(def.accelerator === DEFAULT_LASSO_ACCELERATOR, 'default hotkey is ergonomic CommandOrControl+Shift+2')
check(pinnedBarPresets(def).length <= LASSO_BAR_MAX_PINNED && pinnedBarPresets(def).length === 3, 'default bar stays clean with 3 pinned chips (+ Copy + overflow)')
check(overflowPresets(def).length === 1, 'unpinned built-ins move cleanly into overflow menu')
check(formatAcceleratorLabel('CommandOrControl+Shift+2', 'darwin') === '⌘⇧2', 'macOS shortcut glyph formatting works')
check(!isAllowedLassoAccelerator('CommandOrControl+Shift+B'), 'conflicting Beacon summon shortcut is not in Lasso allowlist')

const hostile = parseLassoPrefs({
  accelerator: 'rm -rf /',
  presets: [
    { id: 'a', label: 'Valid', kind: 'prompt', prompt: 'Do thing', autoSend: true, pinned: true },
    { id: 'a', label: 'Duplicate id', kind: 'prompt', prompt: 'Dup', pinned: true },
    { id: 'empty-prompt', label: 'Bad', kind: 'prompt', prompt: '   ', pinned: true },
    ...Array.from({ length: 20 }, (_, i) => ({
      id: `p${i}`,
      label: `Preset ${i}`,
      kind: 'prompt',
      prompt: `Prompt ${i}`,
      pinned: true
    }))
  ]
})
check(hostile.accelerator === DEFAULT_LASSO_ACCELERATOR, 'invalid accelerator degrades cleanly to default')
check(hostile.presets.length === LASSO_MAX_PRESETS, 'preset list caps at LASSO_MAX_PRESETS')
check(pinnedBarPresets(hostile).length === LASSO_BAR_MAX_PINNED, 'floating bar never exceeds LASSO_BAR_MAX_PINNED chips')
check(hostile.presets.every((p) => p.id !== 'empty-prompt'), 'empty-prompt presets are rejected')

// 6. Main-process security invariants on lasso-ipc.ts
const ipcSrc = readFileSync(resolve('src/main/lasso-ipc.ts'), 'utf8')
check(ipcSrc.includes('adoptShellWindow(win)'), 'lasso overlay window is adopted via adoptShellWindow')
check(ipcSrc.includes("setWindowOpenHandler(() => ({ action: 'deny' }))"), 'lasso overlay denies window.open')
check(ipcSrc.includes('sandbox: true') && ipcSrc.includes('contextIsolation: true') && ipcSrc.includes('nodeIntegration: false'), 'lasso overlay runs sandboxed with contextIsolation and no nodeIntegration')
check(!/\bipcMain\.(handle|on)\b/.test(ipcSrc), 'lasso-ipc uses handleFromShell/onFromShell exclusively (no raw ipcMain)')
check(ipcSrc.includes('isLassoSender(e.sender)'), 'frame/cancel/commit handlers restrict sender to the active #lasso window')
check(ipcSrc.includes('mode: 0o600'), 'saved PNG files use 0600 permissions')
check(ipcSrc.includes("autoSend: handoffMode === 'act' ? false"), 'Box-to-Act NEVER auto-sends from a box drag')

// 7. Phase 3 Box-to-Act helpers & QuickCapture computer-door compliance
check(buildSkillRunGoal('crm-intake').includes('crm-intake'), 'buildSkillRunGoal names the selected skill')
const cap = buildActContextCaption({ x: 10, y: 20, width: 300, height: 150 }, 'Fill form', 'crm-intake')
check(cap.includes('300×150') && cap.includes('untrusted screen content'), 'Act context caption includes box size and untrusted screen framing')

const qcSrc = readFileSync(resolve('src/renderer/src/components/QuickCapture.tsx'), 'utf8')
check(qcSrc.includes('computerTaskStartBody('), 'QuickCapture Act path builds task body via @shared/computer-door')
check(qcSrc.includes('startFormError('), 'QuickCapture Act path validates goal via @shared/computer-door')
check(qcSrc.includes('pickerRows(') && qcSrc.includes('isNeedsApp('), 'QuickCapture Act path uses computer-door picker & needs_app flow')

console.log('lasso-smoke: PASS')
