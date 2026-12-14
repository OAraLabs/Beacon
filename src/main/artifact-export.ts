import { BrowserWindow, type WebContents } from 'electron'
import { debuggingAllowedHere } from './build-flavor'
import { builtinSpellcheck } from '@shared/spellcheck'
import { artifactRenderUrl, parseArtifactRenderUrl } from '@shared/artifacts'
import type { ArtifactPrintJob } from '@shared/ipc'
import { adoptShellWindow, loadShellPage, shellPreload } from './shell-windows'

const EXPORT_TIMEOUT_MS = 15_000

const pendingJobs = new WeakMap<WebContents, ArtifactPrintJob>()
const readyResolvers = new WeakMap<WebContents, () => void>()

/** Consume the one-shot print payload assigned to a hidden `#artifact-print` window. */
export function takeArtifactPrintJob(sender: WebContents): ArtifactPrintJob | null {
  const job = pendingJobs.get(sender) ?? null
  pendingJobs.delete(sender)
  return job
}

/** Resolve the paint-ready barrier for a hidden `#artifact-print` window. */
export function markArtifactPrintReady(sender: WebContents): void {
  const resolve = readyResolvers.get(sender)
  if (resolve) {
    readyResolvers.delete(sender)
    resolve()
  }
}

/**
 * Render an artifact (`beacon-artifact://render/...`) or a Markdown document into a vector PDF
 * inside a short-lived, adopted hidden Beacon shell window (`#artifact-print`), then destroy it.
 * HTML artifacts remain isolated inside `<iframe sandbox="allow-scripts">` — never top-level.
 */
export async function renderArtifactPdf(
  source:
    | { kind: 'artifact'; id: string; renderKind: 'html' | 'svg'; title: string; versionId?: string }
    | { kind: 'markdown'; title: string; markdown: string }
): Promise<Buffer> {
  let job: ArtifactPrintJob
  if (source.kind === 'artifact') {
    const url = artifactRenderUrl(source.id, source.renderKind, source.versionId)
    const parsed = parseArtifactRenderUrl(url)
    if (!parsed || (parsed.kind !== 'html' && parsed.kind !== 'svg')) {
      throw new Error('invalid artifact render reference')
    }
    job = { kind: 'artifact', url, renderKind: source.renderKind, title: source.title }
  } else {
    job = { kind: 'markdown', title: source.title, markdown: source.markdown }
  }

  const win = new BrowserWindow({
    width: 1080,
    height: 800,
    show: false,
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
  adoptShellWindow(win)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  try {
    pendingJobs.set(win.webContents, job)

    await new Promise<void>((resolve, reject) => {
      let settled = false
      const done = (err?: Error): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        readyResolvers.delete(win.webContents)
        if (err) reject(err)
        else resolve()
      }
      const timer = setTimeout(() => done(new Error('PDF export timed out')), EXPORT_TIMEOUT_MS)
      readyResolvers.set(win.webContents, () => setTimeout(() => done(), 180))
      win.webContents.once('did-fail-load', (_e, code, desc) => {
        done(new Error(`failed to load print surface (${code}: ${desc})`))
      })
      void loadShellPage(win, 'artifact-print').catch((err) => {
        done(err instanceof Error ? err : new Error(String(err)))
      })
    })

    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true
    })
    return Buffer.from(pdf)
  } finally {
    pendingJobs.delete(win.webContents)
    readyResolvers.delete(win.webContents)
    if (!win.isDestroyed()) win.destroy()
  }
}
