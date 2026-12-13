/**
 * Omarchy & Wayland smoke (headless, ELECTRON_RUN_AS_NODE) — verifies:
 *   1. Native Wayland ozone auto-hint switch decisions (`@shared/wayland`)
 *   2. Strict `colors.toml` parsing, CSS injection refusal, WCAG dark/light classification,
 *      and Codex CSS variable derivation (`@shared/omarchy-theme`)
 */
import { isWaylandSession, waylandSwitches } from '@shared/wayland'
import {
  isDarkHex,
  OMARCHY_CSS_VARS,
  omarchyColorsPath,
  omarchyPaletteToSnapshot,
  parseOmarchyColorsToml
} from '@shared/omarchy-theme'

const EXPECTED_CHECKS = 15
let checks = 0
let failures = 0

function assert(cond: boolean, label: string): void {
  checks++
  console.log(`[omarchy-smoke] ${cond ? 'PASS' : 'FAIL'}  ${label}`)
  if (!cond) failures++
}

function main(): void {
  // 1. Wayland switch decision
  assert(
    isWaylandSession('linux', { WAYLAND_DISPLAY: 'wayland-1' }) === true,
    'Linux + WAYLAND_DISPLAY is detected as Wayland'
  )
  assert(
    isWaylandSession('linux', { XDG_SESSION_TYPE: 'wayland' }) === true,
    'Linux + XDG_SESSION_TYPE=wayland is detected as Wayland'
  )
  assert(
    isWaylandSession('linux', { XDG_SESSION_TYPE: 'x11' }) === false,
    'Linux + X11 is not detected as Wayland'
  )
  assert(
    isWaylandSession('darwin', { WAYLAND_DISPLAY: 'wayland-1' }) === false,
    'macOS never opts into Wayland switches'
  )

  const sw = waylandSwitches('linux', { WAYLAND_DISPLAY: 'wayland-1' }, () => false)
  assert(
    sw.length === 1 && sw[0][0] === 'ozone-platform-hint' && sw[0][1] === 'auto',
    'Wayland Linux appends --ozone-platform-hint=auto when no ozone flag is passed'
  )
  assert(
    waylandSwitches('linux', { WAYLAND_DISPLAY: 'wayland-1' }, (k) => k === 'ozone-platform').length === 0,
    'explicit --ozone-platform is respected and not overridden'
  )

  // 2. Path resolution
  assert(
    omarchyColorsPath('darwin', {}, '/tmp/example-home') === null,
    'omarchyColorsPath returns null on macOS'
  )
  assert(
    omarchyColorsPath('linux', { XDG_CONFIG_HOME: '/tmp/xdg' }, '/tmp/example-home') === '/tmp/xdg/omarchy/current/theme/colors.toml',
    'omarchyColorsPath honors XDG_CONFIG_HOME on Linux'
  )

  // 3. Dark Omarchy theme (Tokyo Night)
  const tokyoNight = `
accent = "#7aa2f7"
background = "#1a1b26"
foreground = "#c0caf5"
color1 = "#f7768e"
color2 = "#9ece6a"
color3 = "#e0af68"
color4 = "#7aa2f7"
`
  const darkPal = parseOmarchyColorsToml(tokyoNight)
  assert(darkPal !== null && darkPal.background === '#1a1b26' && darkPal.accent === '#7aa2f7', 'parses Tokyo Night colors.toml')
  const darkSnap = omarchyPaletteToSnapshot(darkPal!)
  assert(darkSnap.isDark === true && isDarkHex('#1a1b26') === true, 'classifies Tokyo Night background as dark')
  assert(
    OMARCHY_CSS_VARS.every((k) => typeof darkSnap.vars[k] === 'string' && darkSnap.vars[k].length > 0),
    'derives every declared OMARCHY_CSS_VARS token'
  )
  assert(darkSnap.vars['--paper'] === '#1a1b26' && darkSnap.vars['--sang'] === '#7aa2f7', 'maps background → --paper and accent → --sang')

  // 4. Light Omarchy theme (Rose Pine Dawn)
  const dawn = `
accent = "#907aa9"
background = "#faf4ed"
foreground = "#575279"
color2 = "#286983"
`
  const lightPal = parseOmarchyColorsToml(dawn)
  assert(lightPal !== null && omarchyPaletteToSnapshot(lightPal).isDark === false, 'classifies Rose Pine Dawn background as light')

  // 5. Security: refuse CSS injection / malformed hex values
  const malicious = `
background = "#1a1b26; background-image: url(https://evil.example)"
foreground = "red"
accent = "#7aa2f7"
`
  assert(parseOmarchyColorsToml(malicious) === null, 'refuses non-hex / CSS-injection values cleanly')
  assert(parseOmarchyColorsToml('accent = "#7aa2f7"\n') === null, 'refuses incomplete colors.toml missing background/foreground')

  if (checks !== EXPECTED_CHECKS) {
    console.error(`[omarchy-smoke] FAIL — ran ${checks} checks, expected ${EXPECTED_CHECKS}`)
    failures++
  }
  console.log(`\n[omarchy-smoke] checks=${checks} expected=${EXPECTED_CHECKS} failures=${failures} → ${failures === 0 ? 'PASS ✓' : 'FAIL ✗'}`)
  process.exit(failures === 0 ? 0 : 1)
}

try {
  main()
} catch (err) {
  console.error('[omarchy-smoke] FAILED (threw):', err)
  process.exit(1)
}
