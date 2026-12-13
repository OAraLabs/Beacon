import { app } from 'electron'
import { existsSync, readFileSync, watch, type FSWatcher } from 'fs'
import { dirname } from 'path'
import { homedir } from 'os'
import {
  omarchyColorsPath,
  omarchyPaletteToSnapshot,
  parseOmarchyColorsToml,
  type OmarchyThemeSnapshot
} from '@shared/omarchy-theme'
import { waylandSwitches } from '@shared/wayland'

/** Apply Linux Wayland ozone switches before `app.whenReady()` so HiDPI compositors
 *  (Omarchy/Hyprland, Sway, GNOME Wayland) render natively instead of via blurry XWayland. */
export function applyWaylandSwitches(): void {
  for (const [name, value] of waylandSwitches(process.platform, process.env, (sw) => app.commandLine.hasSwitch(sw))) {
    if (value !== undefined) app.commandLine.appendSwitch(name, value)
    else app.commandLine.appendSwitch(name)
  }
}

/** Read Omarchy's active `colors.toml` on Linux, or null when not on Omarchy / unreadable. */
export function readOmarchyTheme(
  platform: string = process.platform,
  env: Record<string, string | undefined> = process.env,
  home: string = homedir()
): OmarchyThemeSnapshot | null {
  const path = omarchyColorsPath(platform, env, home)
  if (!path || !existsSync(path)) return null
  try {
    const raw = readFileSync(path, 'utf8')
    const palette = parseOmarchyColorsToml(raw)
    return palette ? omarchyPaletteToSnapshot(palette) : null
  } catch {
    return null
  }
}

/** Watch Omarchy's active theme folder on Linux and invoke `onChange` whenever `colors.toml`
 *  changes (including atomic symlink swaps performed by `omarchy-theme-set`). No-op on macOS/Windows. */
export function watchOmarchyTheme(onChange: (snapshot: OmarchyThemeSnapshot | null) => void): () => void {
  const colorsPath = omarchyColorsPath(process.platform, process.env, homedir())
  if (!colorsPath) return () => {}

  const themeDir = dirname(colorsPath)
  const currentDir = dirname(themeDir)
  const watchers: FSWatcher[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastJson = JSON.stringify(readOmarchyTheme())

  const emitIfChanged = (): void => {
    const next = readOmarchyTheme()
    const nextJson = JSON.stringify(next)
    if (nextJson === lastJson) return
    lastJson = nextJson
    onChange(next)
  }

  const schedule = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      emitIfChanged()
    }, 100)
  }

  for (const dir of [currentDir, themeDir]) {
    if (!existsSync(dir)) continue
    try {
      const w = watch(dir, { persistent: false }, schedule)
      w.on('error', () => {
        /* directory replaced or removed mid-switch — next tick recovers */
      })
      watchers.push(w)
    } catch {
      /* optional integration — never fail startup */
    }
  }

  return () => {
    if (timer) clearTimeout(timer)
    for (const w of watchers) {
      try {
        w.close()
      } catch {
        /* ignore */
      }
    }
  }
}
