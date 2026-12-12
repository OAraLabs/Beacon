/**
 * skill-record-smoke — headless verification of Phase 2 Skill Recording (@shared/skill-record)
 * and its main-process security/privacy invariants (src/main/skill-record-ipc.ts):
 *   1. macOS screencapture argv construction (multi-monitor global coords, min-size clamping, no shell);
 *   2. video source validation (URLs, allowed extensions, control-char/unsupported rejection);
 *   3. elapsed time & filename formatting;
 *   4. source-level assertions on skill-record-ipc.ts (handleFromShell only, zero shell:true,
 *      0700 dir / 0600 file perms, CACHEDIR.TAG + .nobackup + .no-upload markers).
 */
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  CACHEDIR_TAG_TEXT,
  RECORD_PILL_H,
  RECORD_PILL_W,
  buildScreencaptureRegionArgs,
  formatIngestStatusMessage,
  formatRecordElapsed,
  placeRecordPillOutside,
  skillRecordingFilename,
  validateVideoSource
} from '@shared/skill-record'

function check(cond: unknown, msg: string): void {
  assert.ok(cond, msg)
  console.log(`  ✓ ${msg}`)
}

console.log('skill-record-smoke:')

// 1. Screencapture argv (multi-monitor offset + rounding)
const argv = buildScreencaptureRegionArgs(
  { x: 1440, y: 0, width: 1920, height: 1080 },
  { x: 100.4, y: 50.6, width: 640.2, height: 400.8 },
  '/tmp/test.mov'
)
assert.deepEqual(argv, ['-v', '-x', '-R', '1540,51,640,401', '/tmp/test.mov'])
check(argv[3] === '1540,51,640,401', 'screencapture argv translates selection into global desktop coords')

const tinyArgv = buildScreencaptureRegionArgs({ x: 0, y: 0, width: 1440, height: 900 }, { x: 10, y: 10, width: 4, height: 4 }, '/tmp/t.mov')
check(tinyArgv[3] === '10,10,16,16', 'screencapture argv enforces minimum 16x16 region')

// 2. Video source validation
const urlOk = validateVideoSource('https://example.com/walkthrough.mp4')
check(urlOk.ok && urlOk.kind === 'url', 'accepts valid https video URL')

const movOk = validateVideoSource('/Users/demo/Desktop/flow.MOV')
check(movOk.ok && movOk.kind === 'file', 'accepts local .mov video file (case-insensitive)')

check(!validateVideoSource('').ok, 'rejects empty source')
check(!validateVideoSource('/etc/passwd').ok, 'rejects non-video file paths')
check(!validateVideoSource('https://example.com/v.mp4\nrm -rf /').ok, 'rejects newline control chars')
check(!validateVideoSource('file:///tmp/a.mp4').ok, 'rejects file:// URLs')

// 3. Formatting helpers
check(formatRecordElapsed(1000, 65000) === '1:04', 'formats elapsed recording mm:ss')
check(/^skill-recording-\d{8}-\d{6}\.mov$/.test(skillRecordingFilename(Date.UTC(2026, 11, 2, 23, 15, 0))), 'mints sortable .mov filename')
check(CACHEDIR_TAG_TEXT.startsWith('Signature: 8a477f597d28d172789f06886806bc55'), 'CACHEDIR.TAG uses standard signature')
check(formatIngestStatusMessage({ note: 'queued draft' }) === 'queued draft', 'surfaces daemon note cleanly')

// 3b. Floating Recording Pill placement outside recorded region
const wa = { x: 0, y: 25, width: 1440, height: 875 }
const disp = { x: 0, y: 0, width: 1440, height: 900 }
const pillBelow = placeRecordPillOutside(disp, { x: 200, y: 100, width: 400, height: 300 }, RECORD_PILL_W, RECORD_PILL_H, wa)
check(pillBelow.y >= 412, 'recording pill parks below selection when space is available')

const pillAbove = placeRecordPillOutside(disp, { x: 200, y: 500, width: 400, height: 390 }, RECORD_PILL_W, RECORD_PILL_H, wa)
check(pillAbove.y + RECORD_PILL_H <= 500, 'recording pill flips above selection near bottom edge')

// 4. Main-process security & privacy invariants on skill-record-ipc.ts
const ipcSrc = readFileSync(resolve('src/main/skill-record-ipc.ts'), 'utf8')
check(!/\bipcMain\.(handle|on)\b/.test(ipcSrc), 'skill-record-ipc uses handleFromShell exclusively (no raw ipcMain)')
check(!/shell:\s*true/.test(ipcSrc), 'screencapture never spawns through a shell')
check(ipcSrc.includes("spawn('/usr/sbin/screencapture'"), 'spawns macOS /usr/sbin/screencapture directly')
check(ipcSrc.includes('0o700') && ipcSrc.includes('0o600'), 'recordings directory uses 0700 and files use 0600 permissions')
check(ipcSrc.includes('CACHEDIR.TAG') && ipcSrc.includes('.nobackup') && ipcSrc.includes('.no-upload'), 'writes backup-exclusion and no-upload markers')
check(ipcSrc.includes('adoptShellWindow(win)') && ipcSrc.includes("setWindowOpenHandler(() => ({ action: 'deny' }))"), 'floating recording pill window is adopted and denies window.open')
check(ipcSrc.includes('sandbox: true') && ipcSrc.includes('contextIsolation: true') && ipcSrc.includes('nodeIntegration: false'), 'floating recording pill runs sandboxed with contextIsolation')
check(ipcSrc.includes('isConfinedRecordingPath(') && ipcSrc.includes('shell.showItemInFolder('), 'reveals saved recordings strictly inside RECORDINGS_ROOT')

const overlaySrc = readFileSync(resolve('src/renderer/src/components/LassoOverlay.tsx'), 'utf8')
check(overlaySrc.includes('lasso-record-countdown') && overlaySrc.includes('SKILL_RECORD_COUNTDOWN_START'), 'LassoOverlay renders 3-2-1 countdown inside selected region before recording')

console.log('skill-record-smoke: PASS')
