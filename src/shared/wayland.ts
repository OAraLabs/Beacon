// Native Wayland / Hyprland switch decision (pure, tested by omarchy-smoke).
// On Linux Wayland sessions (Hyprland/Omarchy, GNOME Wayland, Sway, KDE Wayland),
// Electron defaults to XWayland unless `--ozone-platform-hint=auto` is passed, which
// causes blurry fractional scaling. This helper returns the switch only when running
// on Linux under Wayland and the caller did not already pass an explicit ozone switch.

export type SwitchTuple = readonly [name: string, value?: string]

export function isWaylandSession(platform: string, env: Record<string, string | undefined>): boolean {
  if (platform !== 'linux') return false
  if ((env.WAYLAND_DISPLAY ?? '').trim().length > 0) return true
  return (env.XDG_SESSION_TYPE ?? '').trim().toLowerCase() === 'wayland'
}

export function waylandSwitches(
  platform: string,
  env: Record<string, string | undefined>,
  hasSwitch: (name: string) => boolean
): SwitchTuple[] {
  if (!isWaylandSession(platform, env)) return []
  if (hasSwitch('ozone-platform') || hasSwitch('ozone-platform-hint')) return []
  return [['ozone-platform-hint', 'auto']]
}
