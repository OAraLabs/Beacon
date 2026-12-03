import { BrowserWindow, ClipboardItem, clipboard, dialog, globalShortcut, screen, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { screenshotFilename } from '@shared/capture'
import { IPC } from '@shared/ipc'
import {
  LASSO_SETTINGS_KEY,
  formatLassoPrompt,
  isUsableSelection,
  logicalToPhysicalCrop,
  parseLassoPrefs,
  placeQuickCaptureNear,
  type LassoBounds,
  type LassoCommitRequest,
  type LassoCommitResult,
  type LassoDisplayFrame,
  type LassoHandoff,
  type LassoPrefs,
  type LassoPrefsSnapshot,
  type LassoRect,
  type LassoStartMode,
  type LassoStartOptions
} from '@shared/lasso'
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
  /** Deliver a cropped screenshot + prompt handoff into QuickCapture near the selection. */
  deliverToQuickCapture: (handoff: LassoHandoff, pos: { x: number; y: number }) => void
  /** Open Beacon's main window on Settings scrolled to Screen Lasso. */
  openSettingsAtLasso: () => void
  /** Start region video recording for SkillForge / video-ingest (Phase 2). */
  startSkillRecording?: (displayBounds: LassoBounds, rect: LassoRect) => Promise<{ ok: boolean; error?: string }>
  /** True while a skill recording is running (pressing hotkey again stops it). */
  isRecordingSkill?: () => boolean
  /** Stop the active skill recording and submit to Prometheus. */
  stopSkillRecording?: () => Promise<{ ok: boolean; error?: string }>
  /** Refresh tray menu / accelerator display when the hotkey changes. */
  onPrefsChanged?: (prefs: LassoPrefs) => void
}

export interface LassoController {
  start: (opts?: LassoStartOptions) => Promise<{ ok: boolean; error?: string }>
  getPrefs: () => LassoPrefsSnapshot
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
}

const QUICK_CAPTURE_W = 620
const QUICK_CAPTURE_H = 380

export function registerLassoHandlers(deps: LassoDeps): LassoController {
  let overlayWindow: BrowserWindow | null = null
  let active: ActiveLassoSession | null = null
  let busy = false
  let registeredAccel = ''
  let prefs: LassoPrefs = parseLassoPrefs(deps.getSetting(LASSO_SETTINGS_KEY))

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
      prefs: { accelerator: prefs.accelerator, presets: prefs.presets.map((p) => ({ ...p })) },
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
      const grabbed = await grabDisplayImage(display)
      if (!grabbed.ok) {
        return { ok: false, error: grabbed.error }
      }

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
        skillName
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
      skillName: active.skillName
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
    const session = active
    if (!session || !req || req.frameId !== session.frameId) {
      clearSessionAndClose()
      return { ok: false, error: 'capture session expired' }
    }
    if (!isUsableSelection(req.rect)) {
      return { ok: false, error: 'selection too small' }
    }

    if (req.action === 'record') {
      const displayBounds = { ...session.display.bounds }
      clearSessionAndClose()
      if (!deps.startSkillRecording) {
        return { ok: false, error: 'skill recording is not available' }
      }
      const res = await deps.startSkillRecording(displayBounds, req.rect)
      return res.ok ? { ok: true } : { ok: false, error: res.error ?? 'could not start recording' }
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

    const cropped = session.image.crop(cropBox)
    const displayBounds = { ...session.display.bounds }
    const workArea = { ...session.display.workArea }
    // Dismiss overlay and release full-display NativeImage immediately.
    clearSessionAndClose()

    if (req.action === 'copy') {
      const png = cropped.toPNG()
      await clipboard.write([
        new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })
      ])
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

    // Handoff to QuickCapture positioned right near the user's selection.
    const wire = fitToWire(cropped)
    if (!wire.ok) return { ok: false, error: wire.error }
    const handoffMode: 'chat' | 'act' = req.mode === 'act' ? 'act' : 'chat'
    // Hard invariant: Box-to-Act NEVER auto-executes from a box drag. The operator always
    // reviews Goal + Text + Target App and then approves each action through SecurityGate.
    const handoff: LassoHandoff = {
      id: randomUUID(),
      base64: wire.base64,
      mimeType: wire.mimeType,
      width: wire.width,
      height: wire.height,
      filename: screenshotFilename(Date.now(), wire.mimeType),
      prompt: formatLassoPrompt(req.prompt),
      autoSend: handoffMode === 'act' ? false : req.autoSend === true,
      label: (req.label || (handoffMode === 'act' ? 'Act' : 'Ask')).slice(0, 32),
      mode: handoffMode,
      region: { ...req.rect },
      skillName: typeof req.skillName === 'string' && req.skillName.trim() ? req.skillName.trim().slice(0, 80) : undefined
    }
    const pos = placeQuickCaptureNear(displayBounds, req.rect, QUICK_CAPTURE_W, QUICK_CAPTURE_H, workArea)
    deps.deliverToQuickCapture(handoff, pos)
    return { ok: true }
  })

  handleFromShell(IPC.LASSO_PREFS_GET, (): LassoPrefsSnapshot => snapshot())

  handleFromShell(IPC.LASSO_PREFS_SET, (_e, nextRaw: LassoPrefs): LassoPrefsSnapshot => {
    prefs = parseLassoPrefs(nextRaw)
    deps.setSetting(LASSO_SETTINGS_KEY, prefs)
    refreshShortcut()
    deps.onPrefsChanged?.(prefs)
    return snapshot()
  })

  return {
    start,
    getPrefs: snapshot,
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
