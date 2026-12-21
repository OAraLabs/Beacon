/**
 * User-selectable typography presets for Beacon (`Config → Appearance`).
 * Default is `'editorial'` (Optima / Ysabeau chrome + Iowan Old Style / Literata prose),
 * while `'classic'` preserves Beacon's original EB Garamond serif feel for users who prefer it.
 */

export const FONT_PRESETS = ['editorial', 'classic', 'sans', 'system', 'mono'] as const
export type FontPreset = (typeof FONT_PRESETS)[number]

export const DEFAULT_FONT_PRESET: FontPreset = 'editorial'
export const FONT_PRESET_KEY = 'ui:font:v1'

export interface FontPresetMeta {
  id: FontPreset
  label: string
  pair: string
  epithet: string
  sample: string
}

export const FONT_PRESET_META: readonly FontPresetMeta[] = [
  {
    id: 'editorial',
    label: 'Editorial',
    pair: 'Optima · Iowan',
    epithet: 'Humanist chrome with book-serif replies (default)',
    sample: 'Verify every plan before execution.'
  },
  {
    id: 'classic',
    label: 'Classic Beacon',
    pair: 'EB Garamond',
    epithet: 'Original Beacon serif across chrome and replies',
    sample: 'Verify every plan before execution.'
  },
  {
    id: 'sans',
    label: 'Modern Sans',
    pair: 'Inter',
    epithet: 'Clean geometric sans across chrome and replies',
    sample: 'Verify every plan before execution.'
  },
  {
    id: 'system',
    label: 'System UI',
    pair: 'SF Pro · Native',
    epithet: 'Clean native Apple / OS typography across chrome and replies',
    sample: 'Verify every plan before execution.'
  },
  {
    id: 'mono',
    label: 'Studio Mono',
    pair: 'Optima · IBM Plex Mono',
    epithet: 'Humanist chrome with monospaced reply prose',
    sample: 'Verify every plan before execution.'
  }
]

/** Coerce any persisted value to a known FontPreset, defaulting cleanly to `'editorial'`. */
export function coerceFontPreset(raw: unknown): FontPreset {
  if (typeof raw === 'string' && (FONT_PRESETS as readonly string[]).includes(raw)) {
    return raw as FontPreset
  }
  return DEFAULT_FONT_PRESET
}
