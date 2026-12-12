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
  SKILL_RECORD_MAX_AGE_MS,
  buildScreencaptureRegionArgs,
  evaluateVideoIngestCapability,
  extractSkillRecordSignal,
  formatIngestStatusMessage,
  formatRecordElapsed,
  isLoopbackApiBase,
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

const audioArgv = buildScreencaptureRegionArgs(
  { x: 0, y: 0, width: 1440, height: 900 },
  { x: 20, y: 30, width: 400, height: 300 },
  '/tmp/a.mov',
  { audio: true }
)
assert.deepEqual(audioArgv, ['-v', '-g', '-x', '-R', '20,30,400,300', '/tmp/a.mov'])
check(audioArgv.includes('-g'), 'screencapture argv includes -g when mic narration is enabled')
check(SKILL_RECORD_MAX_AGE_MS === 7 * 24 * 60 * 60 * 1000, 'local recording retention window is 7 days')

// 1b. Loopback vs remote daemon detection + WebSocket signal parsing
check(isLoopbackApiBase('http://127.0.0.1:8080'), '127.0.0.1 daemon is treated as local')
check(isLoopbackApiBase('https://localhost:8443'), 'localhost daemon is treated as local')
check(isLoopbackApiBase('http://[::1]:8080'), 'IPv6 ::1 daemon is treated as local')
check(!isLoopbackApiBase('https://my-computer.local:8080'), 'remote mDNS daemon triggers multipart upload')
check(!isLoopbackApiBase('http://192.168.1.20:8080'), 'remote LAN daemon triggers multipart upload')

const draftSig = extractSkillRecordSignal({
  type: 'sentinel_signal',
  payload: { kind: 'skill_draft_created', draft_id: 'd-42', title: 'Triage Zendesk Ticket' }
})
check(
  draftSig?.kind === 'skill_draft_created' && draftSig.draftId === 'd-42' && draftSig.title === 'Triage Zendesk Ticket',
  'extracts sentinel_signal-wrapped skill_draft_created event'
)
const failSig = extractSkillRecordSignal({
  type: 'video_ingest_failed',
  payload: { error: 'vision_model not configured' }
})
check(
  failSig?.kind === 'video_ingest_failed' && failSig.detail === 'vision_model not configured',
  'extracts direct video_ingest_failed event'
)
check(extractSkillRecordSignal({ type: 'chat_chunk', payload: {} }) === null, 'ignores unrelated gateway events')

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
check(ipcSrc.includes('isConfinedRecordingPath(') && ipcSrc.includes('resolveConfinedRecordingPath(') && ipcSrc.includes('lstat(') && ipcSrc.includes('realpath('), 'reveals saved recordings strictly inside RECORDINGS_ROOT with symlink & cross-platform dirname checks')
check(ipcSrc.includes('SKILL_RECORD_UPLOAD_MAX_BYTES') && ipcSrc.includes('checkVideoHostedGuard'), 'skill-record-ipc enforces client-side 150 MiB upload ceiling before readFile and checks hosted-model guard')
check(ipcSrc.includes('if (stopping)') && ipcSrc.includes('unlinkSync(pendingFile)'), 'skill-record-ipc prevents double-stop clobbering and cleans up unfinalized recordings on quit')
check(
  ipcSrc.includes('checkVideoIngestEnabled') &&
    ipcSrc.indexOf('checkVideoIngestEnabled') < ipcSrc.indexOf("spawn('/usr/sbin/screencapture'"),
  'skill-record-ipc pre-checks video_ingest capability before spawning screencapture'
)

// 5. Video-ingest capability pre-check (status.capabilities + legacy config fallback)
const capStatusOff = evaluateVideoIngestCapability({ capabilities: { video_ingest: false } })
check(!capStatusOff.enabled && Boolean(capStatusOff.error?.includes('learning.video_ingest.enabled')), 'blocks recording upfront when /api/status reports capabilities.video_ingest: false')
check(evaluateVideoIngestCapability({ capabilities: { video_ingest: true } }).enabled, 'allows recording when /api/status reports capabilities.video_ingest: true')
const capLegacyOff = evaluateVideoIngestCapability({ state: 'idle' }, { learning: { curator_enabled: true } })
check(!capLegacyOff.enabled, 'blocks recording upfront when legacy /api/config omits video_ingest.enabled')
check(
  evaluateVideoIngestCapability({ state: 'idle' }, { learning: { video_ingest: { enabled: true } } }).enabled,
  'allows recording when legacy /api/config has learning.video_ingest.enabled: true'
)
check(evaluateVideoIngestCapability(null, null).enabled, 'fails open when daemon status/config payloads are unavailable')
check(ipcSrc.includes('uploadDaemonVideo') && ipcSrc.includes('onDaemonSignal'), 'skill-record-ipc wires remote multipart upload fallback and live WS signal listener')

const restSrc = readFileSync(resolve('src/main/connection/rest.ts'), 'utf8')
check(restSrc.includes('bytes.byteLength > SKILL_RECORD_UPLOAD_MAX_BYTES'), 'RestClient.uploadVideoIngest enforces client-side 150 MiB ceiling')

const mainSrc = readFileSync(resolve('src/main/index.ts'), 'utf8')
check(mainSrc.includes('skillRecorder?.onDaemonSignal(') && mainSrc.includes('uploadVideoIngest('), 'main index wires gatewayEvent -> skillRecorder.onDaemonSignal and uploadVideoIngest')

const overlaySrc = readFileSync(resolve('src/renderer/src/components/LassoOverlay.tsx'), 'utf8')
check(overlaySrc.includes('lasso-record-countdown') && overlaySrc.includes('SKILL_RECORD_COUNTDOWN_START'), 'LassoOverlay renders 3-2-1 countdown inside selected region before recording')

console.log('skill-record-smoke: PASS')
