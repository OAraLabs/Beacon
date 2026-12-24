import {
  BrowserWindow,
  ClipboardItem,
  Notification,
  clipboard,
  dialog,
  globalShortcut,
  nativeImage,
  screen,
  type WebContents
} from 'electron'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { screenshotFilename } from '@shared/capture'
import { IPC } from '@shared/ipc'
import {
  LASSO_SETTINGS_KEY,
  classifyLassoDestination,
  clipWindowToDisplay,
  formatLassoPrompt,
  isAllowedLassoDelivery,
  isUsableSelection,
  lassoHostedBlockedReason,
  logicalToPhysicalCrop,
  parseLassoPrefs,
  placeQuickCaptureNear,
  type LassoBounds,
  type LassoCommitRequest,
  type LassoCommitResult,
  type LassoCopyReplyRequest,
  type LassoCopyReplyResult,
  type LassoDestination,
  type LassoDisplayFrame,
  type LassoGuardCheckResult,
  type LassoHandoff,
  type LassoPrefs,
  type LassoPrefsSnapshot,
  type LassoRect,
  type LassoReplyDelivery,
  type LassoStartMode,
  type LassoStartOptions,
  type LassoWindowTarget,
  type RawDesktopWindow
} from '@shared/lasso'
import { findPrivateWindowOverlap, formatPrivateBlockMessage } from '@shared/lasso-privacy'
import { builtinSpellcheck } from '@shared/spellcheck'
import { debuggingAllowedHere } from './build-flavor'
import { fitToWire, grabDisplayImage } from './screenshot-ipc'
import { adoptShellWindow, handleFromShell, loadShellPage, onFromShell, shellPreload } from './shell-windows'

export interface LassoDeps {
  /** Read persisted setting JSON from Beacon's settings KV. */
  getSetting: (key: string) => unknown
  /** Write persisted setting JSON to Beacon's settings KV. */
  setSetting: (key: string, value: unknown) => void
  /** Hide transient popovers (HUD, QuickCapture) right before taking the freeze-frame. */
  hideTransientWindows: () => void
  /** Deliver a cropped screenshot + prompt handoff into QuickCapture (visible or background silent-copy). */
  deliverToQuickCapture: (handoff: LassoHandoff, pos: { x: number; y: number }) => void
  /** Open Beacon's main window on Settings scrolled to Screen Lasso. */
  openSettingsAtLasso: () => void
  /** Open Beacon's main window on a session (e.g., when clicking a "Reply copied" notification). */
  openSession?: (sessionId?: string) => void
  /** Reveal QuickCapture if a silent-copy handoff hits an error so errors never fail invisibly. */
  revealQuickCapture?: () => void
  /** Start region video recording for SkillForge / video-ingest (Phase 2). */
  startSkillRecording?: (displayBounds: LassoBounds, rect: LassoRect) => Promise<{ ok: boolean; error?: string }>
  /** True while a skill recording is running (pressing hotkey again stops it). */
  isRecordingSkill?: () => boolean
  /** Stop the active skill recording and submit to Prometheus. */
  stopSkillRecording?: () => Promise<{ ok: boolean; error?: string }>
  /** Refresh tray menu / accelerator display when the hotkey changes. */
  onPrefsChanged?: (prefs: LassoPrefs) => void
  /** Resolve the connected Prometheus daemon's active model/provider (fail-closed to hosted). */
  getActiveDestination?: () => Promise<LassoDestination>
}

export interface LassoController {
  start: (opts?: LassoStartOptions) => Promise<{ ok: boolean; error?: string }>
  getPrefs: () => LassoPrefsSnapshot
  setPinTrayIcon: (pinned: boolean) => LassoPrefsSnapshot
  checkHostedCaptureAllowed: () => Promise<LassoGuardCheckResult>
  refreshShortcut: () => boolean
  dispose: () => void
}

interface ActiveLassoSession {
  frameId: string
  image: Electron.NativeImage
  display: Electron.Display
  dataUrl: string
  imageWidth: number
  imageHeight: number
  mode: LassoStartMode
  seedGoal?: string
  skillName?: string
  destination: LassoDestination
  windows: LassoWindowTarget[]
  windowsChecked: boolean
}

const QUICK_CAPTURE_W = 620
const QUICK_CAPTURE_H = 380

const ALLOWED_COMMIT_ACTIONS = new Set(['copy', 'save', 'record', 'handoff'])
const TRANSIENT_BEACON_TITLES = ['Beacon Screen Lasso', 'Beacon Quick Capture', 'Beacon HUD']

interface DisplayWindowListResult {
  ok: boolean
  supported: boolean
  windows: LassoWindowTarget[]
}

/**
 * Stock macOS CoreGraphics front-to-back on-screen window list via JXA (no native addon, no shell).
 * - Includes floating/panel/popup layers (0..105) and window alpha so password-manager popups and
 *   translucent overlays are classified accurately.
 * - Skips menu bar chrome & status bar icons (layer 24/25 with small height <= 48px) so a
 *   password manager icon in the menu bar never blocks whole-screen lassos, while keeping real
 *   popups (height > 48px).
 * - Drops ONLY Beacon's own transient overlay/popover windows (own PID AND transient title),
 *   keeping Beacon's normal windows for hover-highlight and opaque cover over windows behind it.
 */
function buildMacosWindowListJxa(selfPid: number): string {
  return [
    'ObjC.import("CoreGraphics");',
    'ObjC.import("Foundation");',
    `const selfPid = ${Math.floor(selfPid)};`,
    `const transientTitles = new Set(${JSON.stringify(TRANSIENT_BEACON_TITLES)});`,
    'const list = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0);',
    'const arr = ObjC.deepUnwrap(ObjC.castRefToObject(list)) || [];',
    'const out = [];',
    'for (const w of arr) {',
    '  const ownerPid = Number(w.kCGWindowOwnerPID || 0);',
    '  const title = String(w.kCGWindowName || "");',
    '  if (ownerPid === selfPid && transientTitles.has(title)) continue;',
    '  const layer = Number(w.kCGWindowLayer || 0);',
    '  if (layer < 0 || layer > 105) continue;',
    '  const alpha = w.kCGWindowAlpha === undefined ? 1 : Number(w.kCGWindowAlpha);',
    '  if (!Number.isFinite(alpha) || alpha <= 0) continue;',
    '  const b = w.kCGWindowBounds;',
    '  if (!b || b.Width < 24 || b.Height < 24) continue;',
    '  if ((layer === 24 || layer === 25) && b.Height <= 48) continue;',
    '  out.push({ id: Number(w.kCGWindowNumber || 0), app: String(w.kCGWindowOwnerName || ""), title, x: Math.round(b.X), y: Math.round(b.Y), width: Math.round(b.Width), height: Math.round(b.Height), alpha, layer });',
    '}',
    'JSON.stringify(out.slice(0, 200));'
  ].join('\n')
}

function listDisplayWindows(displayBounds: LassoBounds): Promise<DisplayWindowListResult> {
  if (process.platform !== 'darwin') {
    return Promise.resolve({ ok: true, supported: false, windows: [] })
  }
  return new Promise((resolve) => {
    execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', buildMacosWindowListJxa(process.pid)],
      { timeout: 1500, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({ ok: false, supported: true, windows: [] })
          return
        }
        try {
          const parsed = JSON.parse(stdout.trim())
          if (!Array.isArray(parsed)) {
            resolve({ ok: false, supported: true, windows: [] })
            return
          }
          const targets: LassoWindowTarget[] = []
          for (const item of parsed as RawDesktopWindow[]) {
            if (!item || typeof item !== 'object') continue
            const clipped = clipWindowToDisplay(item, displayBounds)
            if (clipped) targets.push(clipped)
          }
          resolve({ ok: true, supported: true, windows: targets })
        } catch {
          resolve({ ok: false, supported: true, windows: [] })
        }
      }
    )
  })
}

function showLassoNotice(title: string, body: string, onClick?: () => void): void {
  try {
    if (!Notification.isSupported()) return
    const n = new Notification({ title, body, silent: true })
    if (onClick) n.on('click', onClick)
    n.show()
  } catch {
    // Notifications are best-effort only.
  }
}

export function registerLassoHandlers(deps: LassoDeps): LassoController {
  let overlayWindow: BrowserWindow | null = null
  let active: ActiveLassoSession | null = null
  let busy = false
  let committing = false
  let registeredAccel = ''
  let prefs: LassoPrefs = parseLassoPrefs(deps.getSetting(LASSO_SETTINGS_KEY))

  async function checkHostedCaptureAllowed(): Promise<LassoGuardCheckResult> {
    const destination = deps.getActiveDestination
      ? await deps.getActiveDestination().catch(() => classifyLassoDestination(null))
      : classifyLassoDestination(null)
    const blocked = lassoHostedBlockedReason(destination, prefs.allowHostedCaptures)
    return blocked ? { allowed: false, destination, error: blocked } : { allowed: true, destination }
  }

  function isLassoSender(sender: WebContents): boolean {
    return overlayWindow !== null && !overlayWindow.isDestroyed() && sender.id === overlayWindow.webContents.id
  }

  function clearSessionAndClose(): void {
    active = null
    const win = overlayWindow
    overlayWindow = null
    if (win && !win.isDestroyed()) {
      win.destroy()
    }
  }

  function refreshShortcut(): boolean {
    if (registeredAccel) {
      try {
        globalShortcut.unregister(registeredAccel)
      } catch {
        // Ignore if app is shutting down or already unregistered.
      }
      registeredAccel = ''
    }
    if (!prefs.accelerator) return false
    try {
      const ok = globalShortcut.register(prefs.accelerator, () => {
        void start()
      })
      if (ok) {
        registeredAccel = prefs.accelerator
      } else {
        console.warn(`[lasso] shortcut ${prefs.accelerator} unavailable (held by another app)`)
      }
      return ok
    } catch (err) {
      console.warn('[lasso] shortcut registration failed:', (err as Error).message)
      return false
    }
  }

  function snapshot(): LassoPrefsSnapshot {
    return {
      prefs: {
        accelerator: prefs.accelerator,
        windowHighlight: prefs.windowHighlight,
        defaultDelivery: prefs.defaultDelivery,
        notifyOnCopy: prefs.notifyOnCopy,
        pinTrayIcon: prefs.pinTrayIcon,
        trayLeftClickLasso: prefs.trayLeftClickLasso,
        recordMicAudio: prefs.recordMicAudio,
        revealRecordingOnStop: prefs.revealRecordingOnStop,
        allowHostedCaptures: prefs.allowHostedCaptures,
        privateApps: [...prefs.privateApps],
        presets: prefs.presets.map((p) => ({ ...p, ...(p.soul ? { soul: { ...p.soul } } : {}) }))
      },
      shortcutRegistered: prefs.accelerator.length > 0 && registeredAccel === prefs.accelerator
    }
  }

  async function start(opts?: LassoStartOptions): Promise<{ ok: boolean; error?: string }> {
    if (deps.isRecordingSkill?.()) {
      return (await deps.stopSkillRecording?.()) ?? { ok: true }
    }
    if (busy) return { ok: false, error: 'Screen Lasso is already starting' }
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      clearSessionAndClose()
      return { ok: true }
    }

    const mode: LassoStartMode = opts?.mode === 'record' ? 'record' : opts?.mode === 'act' ? 'act' : 'default'
    const seedGoal = typeof opts?.seedGoal === 'string' ? opts.seedGoal.trim().slice(0, 400) : undefined
    const skillName = typeof opts?.skillName === 'string' ? opts.skillName.trim().slice(0, 80) : undefined
    busy = true
    try {
      deps.hideTransientWindows()
      // Give the OS compositor a brief beat so the hidden HUD / QuickCapture isn't in the frame.
      await new Promise((r) => setTimeout(r, 90))

      const cursor = screen.getCursorScreenPoint()
      const display = screen.getDisplayNearestPoint(cursor)
      const resolveDest = (): Promise<LassoDestination> =>
        deps.getActiveDestination
          ? deps.getActiveDestination().catch(() => classifyLassoDestination(null))
          : Promise.resolve(classifyLassoDestination(null))
      // Grab pixels first, then enumerate on-screen windows immediately after so any window
      // that appeared right as the screenshot completed is reflected in the privacy check.
      const [grabbed, destination] = await Promise.all([
        grabDisplayImage(display),
        resolveDest()
      ])
      if (!grabbed.ok) {
        return { ok: false, error: grabbed.error }
      }
      const winList = await listDisplayWindows(display.bounds)

      const { width: imageWidth, height: imageHeight } = grabbed.image.getSize()
      const frameId = randomUUID()
      // JPEG data URL for fast fullscreen frozen backdrop; main keeps lossless NativeImage for crop.
      const backdropBytes = grabbed.image.toJPEG(92)
      const dataUrl = `data:image/jpeg;base64,${backdropBytes.toString('base64')}`

      active = {
        frameId,
        image: grabbed.image,
        display,
        dataUrl,
        imageWidth,
        imageHeight,
        mode,
        seedGoal,
        skillName,
        destination,
        windows: winList.windows,
        windowsChecked: winList.ok
      }

      const b = display.bounds
      const win = new BrowserWindow({
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        show: false,
        frame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        enableLargerThanScreen: true,
        skipTaskbar: true,
        alwaysOnTop: true,
        hasShadow: false,
        title: 'Beacon Screen Lasso',
        backgroundColor: '#0b0d12',
        webPreferences: {
          devTools: debuggingAllowedHere(),
          preload: shellPreload(),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          spellcheck: builtinSpellcheck(process.platform)
        }
      })

      overlayWindow = win
      adoptShellWindow(win)
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      win.setAlwaysOnTop(true, 'screen-saver')
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })

      win.on('closed', () => {
        if (overlayWindow === win) {
          overlayWindow = null
          active = null
        }
      })

      await loadShellPage(win, 'lasso')
      if (!win.isDestroyed()) {
        win.setBounds(b, false)
        win.show()
        win.focus()
      }
      return { ok: true }
    } catch (err) {
      clearSessionAndClose()
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      busy = false
    }
  }

  // ── IPC handlers (every handler goes through handleFromShell / onFromShell) ──

  handleFromShell(IPC.LASSO_START, async (_e, opts?: LassoStartOptions) => start(opts))

  handleFromShell(IPC.LASSO_FRAME, (e): LassoDisplayFrame | null => {
    if (!isLassoSender(e.sender) || !active) return null
    return {
      frameId: active.frameId,
      dataUrl: active.dataUrl,
      displayBounds: { ...active.display.bounds },
      imageWidth: active.imageWidth,
      imageHeight: active.imageHeight,
      scaleFactor: active.display.scaleFactor || 1,
      prefs: snapshot().prefs,
      mode: active.mode,
      seedGoal: active.seedGoal,
      skillName: active.skillName,
      destination: { ...active.destination },
      windows: prefs.windowHighlight
        ? active.windows.filter((w) => (w.layer ?? 0) === 0).map((w) => ({ ...w, rect: { ...w.rect } }))
        : []
    }
  })

  onFromShell(IPC.LASSO_CANCEL, (e) => {
    if (!isLassoSender(e.sender)) return
    clearSessionAndClose()
  })

  onFromShell(IPC.LASSO_OPEN_SETTINGS, (e) => {
    if (!isLassoSender(e.sender)) return
    clearSessionAndClose()
    deps.openSettingsAtLasso()
  })

  handleFromShell(IPC.LASSO_COMMIT, async (e, req: LassoCommitRequest): Promise<LassoCommitResult> => {
    if (!isLassoSender(e.sender)) return { ok: false, error: 'only the Screen Lasso overlay can commit a selection' }
    if (committing) return { ok: false, error: 'capture commit already in progress' }
    const session = active
    if (!session || !req || req.frameId !== session.frameId) {
      clearSessionAndClose()
      return { ok: false, error: 'capture session expired' }
    }
    if (!isUsableSelection(req.rect)) {
      return { ok: false, error: 'selection too small' }
    }
    // Explicit action allowlist — unknown actions must NEVER fall through to QuickCapture.
    if (typeof req.action !== 'string' || !ALLOWED_COMMIT_ACTIONS.has(req.action)) {
      return { ok: false, error: 'unsupported capture action' }
    }

    committing = true
    try {
      // Hardcoded password-manager vault floor + user "Never send to AI" denylist:
      // blocks AI handoff and SkillForge recording whenever selection exposes a vault
      // or private window (or when macOS window enumeration failed — fail closed).
      // Copy and Save PNG stay local and never leave the machine.
      if (req.action === 'handoff') {
        if (!session.windowsChecked) {
          return {
            ok: false,
            error:
              'Blocked: could not verify on-screen windows for the password-manager / private-app guard — Copy and Save PNG still stay local.'
          }
        }
        const privateHit = findPrivateWindowOverlap(req.rect, session.windows, prefs.privateApps)
        if (privateHit) {
          return { ok: false, error: formatPrivateBlockMessage(privateHit) }
        }
      }

      if (req.action === 'record') {
        const displayBounds = { ...session.display.bounds }
        // Re-query live windows right before recording starts (closes countdown TOCTOU).
        const liveWins = await listDisplayWindows(displayBounds)
        if (active !== session) {
          return { ok: false, error: 'capture session expired' }
        }
        if (!liveWins.ok) {
          return {
            ok: false,
            error:
              'Blocked: could not verify on-screen windows before recording — Copy and Save PNG still stay local.'
          }
        }
        const privateHit = findPrivateWindowOverlap(req.rect, liveWins.windows, prefs.privateApps)
        if (privateHit) {
          return { ok: false, error: formatPrivateBlockMessage(privateHit) }
        }
        clearSessionAndClose()
        if (!deps.startSkillRecording) {
          return { ok: false, error: 'skill recording is not available' }
        }
        const res = await deps.startSkillRecording(displayBounds, req.rect)
        return res.ok ? { ok: true } : { ok: false, error: res.error ?? 'could not start recording' }
      }

      // Hosted-model hard gate: BEFORE cropping or dismissing the overlay, verify the connected
      // daemon's active model (fail-closed on probe errors) when this action would send a
      // screenshot to a model (handoff). Copy and Save stay local and never send pixels.
      let handoffDestination: LassoDestination | undefined
      if (req.action === 'handoff') {
        const guard = await checkHostedCaptureAllowed()
        // Re-check session after await so Esc / cancel during probe aborts cleanly (no silent send).
        if (active !== session) {
          return { ok: false, error: 'capture session expired' }
        }
        handoffDestination = guard.destination
        if (!guard.allowed) {
          return { ok: false, error: guard.error ?? 'screen captures to hosted models are blocked' }
        }
      }

      const cropBox = logicalToPhysicalCrop(
        req.rect,
        session.display.bounds.width,
        session.display.bounds.height,
        session.imageWidth,
        session.imageHeight
      )
      if (cropBox.width < 2 || cropBox.height < 2) {
        return { ok: false, error: 'selection crop is empty' }
      }

      let cropped = session.image.crop(cropBox)
      // If the overlay composited inline annotations (arrows, shapes, blur, text), decode and
      // re-validate the annotated PNG buffer (bounded to 24 MB decoded) from the #lasso window.
      if (typeof req.annotatedPngBase64 === 'string' && req.annotatedPngBase64.length > 0 && req.annotatedPngBase64.length <= 32 * 1024 * 1024) {
        try {
          const buf = Buffer.from(req.annotatedPngBase64, 'base64')
          if (buf.length > 8 && buf.length <= 24 * 1024 * 1024) {
            const decoded = nativeImage.createFromBuffer(buf)
            const sz = decoded.getSize()
            if (!decoded.isEmpty() && sz.width >= 2 && sz.height >= 2) {
              cropped = decoded
            }
          }
        } catch {
          // Fall back to unannotated native crop if decode fails.
        }
      }
      const displayBounds = { ...session.display.bounds }
      const workArea = { ...session.display.workArea }
      // Dismiss overlay and release full-display NativeImage immediately.
      clearSessionAndClose()

      if (req.action === 'copy') {
        const png = cropped.toPNG()
        await clipboard.write([
          new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })
        ])
        if (prefs.notifyOnCopy) {
          const label = typeof req.windowLabel === 'string' && req.windowLabel.trim() ? req.windowLabel.trim().slice(0, 48) : ''
          showLassoNotice(label ? `Copied ${label}` : 'Screenshot copied', 'Ready to paste (⌘V)')
        }
        return { ok: true }
      }

      if (req.action === 'save') {
        const defaultName = screenshotFilename(Date.now(), 'image/png')
        const { canceled, filePath } = await dialog.showSaveDialog({
          title: 'Save Screen Selection',
          defaultPath: join(homedir(), 'Desktop', defaultName),
          filters: [{ name: 'PNG Image', extensions: ['png'] }]
        })
        if (canceled || !filePath) return { ok: true }
        await writeFile(filePath, cropped.toPNG(), { mode: 0o600 })
        return { ok: true, savedPath: filePath }
      }

      // Handoff to QuickCapture (visible near the selection, or background silent-copy).
      const wire = fitToWire(cropped)
      if (!wire.ok) return { ok: false, error: wire.error }
      const handoffMode: 'chat' | 'act' = req.mode === 'act' ? 'act' : 'chat'
      // Hard invariant: Box-to-Act NEVER auto-executes from a box drag. The operator always
      // reviews Goal + Text + Target App and then approves each action through SecurityGate.
      const autoSend = handoffMode === 'act' ? false : req.autoSend === true
      const delivery: LassoReplyDelivery =
        handoffMode === 'act' || !autoSend
          ? 'quick-capture'
          : isAllowedLassoDelivery(req.delivery)
            ? req.delivery
            : prefs.defaultDelivery

      const handoff: LassoHandoff = {
        id: randomUUID(),
        base64: wire.base64,
        mimeType: wire.mimeType,
        width: wire.width,
        height: wire.height,
        filename: screenshotFilename(Date.now(), wire.mimeType),
        prompt: formatLassoPrompt(req.prompt),
        autoSend,
        label: (req.label || (handoffMode === 'act' ? 'Act' : 'Ask')).slice(0, 32),
        mode: handoffMode,
        region: { ...req.rect },
        skillName: typeof req.skillName === 'string' && req.skillName.trim() ? req.skillName.trim().slice(0, 80) : undefined,
        delivery,
        notifyOnCopy: prefs.notifyOnCopy,
        destination: handoffDestination ?? session.destination
      }
      const pos = placeQuickCaptureNear(displayBounds, req.rect, QUICK_CAPTURE_W, QUICK_CAPTURE_H, workArea)
      if (handoff.mode === 'chat' && handoff.autoSend && handoff.delivery === 'silent-copy' && prefs.notifyOnCopy) {
        showLassoNotice(`${handoff.label} — drafting…`, 'Will copy to your clipboard when ready')
      }
      deps.deliverToQuickCapture(handoff, pos)
      return { ok: true }
    } finally {
      committing = false
    }
  })

  handleFromShell(IPC.LASSO_PREFS_GET, (): LassoPrefsSnapshot => snapshot())

  handleFromShell(IPC.LASSO_PREFS_SET, (_e, nextRaw: LassoPrefs): LassoPrefsSnapshot => {
    prefs = parseLassoPrefs(nextRaw)
    deps.setSetting(LASSO_SETTINGS_KEY, prefs)
    refreshShortcut()
    deps.onPrefsChanged?.(prefs)
    return snapshot()
  })

  handleFromShell(IPC.LASSO_GUARD_CHECK, async (): Promise<LassoGuardCheckResult> => checkHostedCaptureAllowed())

  handleFromShell(IPC.LASSO_COPY_REPLY, async (_e, req: LassoCopyReplyRequest): Promise<LassoCopyReplyResult> => {
    if (!req || typeof req !== 'object') return { ok: false, error: 'invalid request' }
    const label = typeof req.label === 'string' && req.label.trim() ? req.label.trim().slice(0, 40) : 'Screen Lasso'
    const sessionId = typeof req.sessionId === 'string' && req.sessionId.trim() ? req.sessionId.trim() : undefined

    if (typeof req.error === 'string' && req.error.trim()) {
      console.warn(`[lasso] ${label} failed:`, req.error.trim().slice(0, 200))
      deps.revealQuickCapture?.()
      if (req.notify !== false && prefs.notifyOnCopy) {
        showLassoNotice(`${label} couldn't finish`, req.error.trim().slice(0, 140), () => deps.openSession?.(sessionId))
      }
      return { ok: true }
    }

    const text = typeof req.text === 'string' ? req.text.trim() : ''
    if (!text) return { ok: false, error: 'empty reply' }
    await clipboard.writeText(text)
    console.log(`[lasso] ${label} copied to clipboard (${text.length} chars)`)
    if (req.notify !== false && prefs.notifyOnCopy) {
      const preview = text.replace(/\s+/g, ' ').slice(0, 96)
      const suffix = text.length > 96 ? '…' : ''
      showLassoNotice(`${label} copied — press ⌘V`, `${preview}${suffix}`, () => deps.openSession?.(sessionId))
    }
    return { ok: true }
  })

  return {
    start,
    getPrefs: snapshot,
    checkHostedCaptureAllowed,
    setPinTrayIcon: (pinned: boolean): LassoPrefsSnapshot => {
      prefs = parseLassoPrefs({ ...prefs, pinTrayIcon: pinned })
      deps.setSetting(LASSO_SETTINGS_KEY, prefs)
      deps.onPrefsChanged?.(prefs)
      return snapshot()
    },
    refreshShortcut,
    dispose: () => {
      clearSessionAndClose()
      if (registeredAccel) {
        try {
          globalShortcut.unregister(registeredAccel)
        } catch {
          // ignore
        }
        registeredAccel = ''
      }
    }
  }
}
