// The Voice panel's local choices: what this Beacon does with voice for ONE Prometheus (the way the skin is kept per
// Prometheus, @shared/theme-instance). The daemon's own voice settings (voice, speed, silence sensitivity, engines) are
// the daemon's and live in @shared/speech-route; these three never leave this computer:
//
//   - hands-free:      whether the Voice (hands-free) control is offered at all
//   - push-to-talk:    a key that, held while Beacon is in front, records one spoken turn and sends it on release
//   - device fallback: when the voice box is down, this computer's own voice reads the reply
//
// Pure: no DOM, no Electron. smoke:voice-prefs walks every rule here.

export const VOICE_HANDS_FREE_KEY = 'voice:hands-free'
export const VOICE_PTT_KEY = 'voice:ptt-key'
export const VOICE_DEVICE_FALLBACK_KEY = 'voice:device-fallback'

/** Hands-free is offered unless it was turned off: it is the voice control people already have. */
export function parseHandsFree(raw: string | null | undefined): boolean {
  return raw !== 'off'
}

/** The device's own voice is off unless it was turned on: a voice that is not the one chosen should be a choice. */
export function parseDeviceFallback(raw: string | null | undefined): boolean {
  return raw === 'on'
}

export const onOff = (v: boolean): string => (v ? 'on' : 'off')

/** The keys push-to-talk may use, by KeyboardEvent.code. None of them types a character, so holding one in the
 *  composer never puts anything in the draft. Off is ''. */
export const PTT_KEYS: readonly { code: string; label: string }[] = [
  { code: '', label: 'Off' },
  { code: 'AltRight', label: 'Right Option' },
  { code: 'ControlRight', label: 'Right Control' },
  { code: 'F5', label: 'F5' },
  { code: 'F6', label: 'F6' },
  { code: 'F7', label: 'F7' },
  { code: 'F8', label: 'F8' },
  { code: 'F9', label: 'F9' },
  { code: 'F10', label: 'F10' },
  { code: 'F13', label: 'F13' },
  { code: 'F14', label: 'F14' },
  { code: 'F15', label: 'F15' }
]

/** A stored key, or '' (off) for anything not on the list: a stale or garbage value must not arm a key. */
export function parsePttKey(raw: string | null | undefined): string {
  return typeof raw === 'string' && PTT_KEYS.some((k) => k.code === raw) ? raw : ''
}

export function pttKeyLabel(code: string): string {
  return PTT_KEYS.find((k) => k.code === code)?.label ?? 'Off'
}

// ── push-to-talk: the rules of one press ──────────────────────────────────────────────────────

/** idle: nothing held. held: the key is down and a recording is wanted. chord: the key was used with another key
 *  (Right Option + a letter types a character on a Mac), so this press records nothing. */
export type PttPhase = 'idle' | 'held' | 'chord'

export type PttEvent =
  /** `mods`: another modifier was held as the key went down (⌘F5 is a shortcut, not a press). The key's own modifier
   *  (Right Option sets altKey) does not count; see pressModifiers. */
  | { kind: 'down'; code: string; repeat: boolean; mods?: boolean }
  | { kind: 'up'; code: string }
  /** The window lost focus: a key released elsewhere never sends its keyup here. */
  | { kind: 'blur' }

/** What the shell must do. start: open the mic. send: stop and send the turn. cancel: stop and throw it away. */
export type PttEffect = 'start' | 'send' | 'cancel' | null

export function pttReduce(phase: PttPhase, key: string, e: PttEvent): { phase: PttPhase; effect: PttEffect } {
  if (!key) return { phase: 'idle', effect: phase === 'held' ? 'cancel' : null }
  switch (e.kind) {
    case 'blur':
      return { phase: 'idle', effect: phase === 'held' ? 'cancel' : null }
    case 'down':
      if (e.code === key) {
        if (e.repeat || phase !== 'idle') return { phase, effect: null } // auto-repeat while held
        if (e.mods) return { phase: 'chord', effect: null } // part of a shortcut: the mic never opens
        return { phase: 'held', effect: 'start' }
      }
      // Another key while ours is held: a chord, not a press. The recording is thrown away, never sent.
      if (phase === 'held') return { phase: 'chord', effect: 'cancel' }
      return { phase, effect: null }
    case 'up':
      if (e.code !== key) return { phase, effect: null }
      return { phase: 'idle', effect: phase === 'held' ? 'send' : null }
  }
}

/** Whether a keydown of the push-to-talk key came with another modifier held, leaving out the key's own. */
export function pressModifiers(e: { code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): boolean {
  return e.metaKey || e.shiftKey || (e.ctrlKey && !e.code.startsWith('Control')) || (e.altKey && !e.code.startsWith('Alt'))
}

/** A modifier key is also half of every Option+letter character: the mic waits this long before opening, so typing one
 *  (a chord, thrown away) never lights it. A function key opens it at once. */
export function pttOpenDelayMs(code: string): number {
  return code.startsWith('Alt') || code.startsWith('Control') ? 150 : 0
}

/** Shorter than this is a tap, not speech: the turn is not sent (the same floor hands-free uses). */
export const PTT_MIN_MS = 300

// ── the device's own voice, when the voice box is down ────────────────────────────────────────

/** Whether a turn whose reply was not spoken should be read by this computer's own voice. */
export function shouldUseDeviceVoice(opts: { fallbackOn: boolean; synthAvailable: boolean; ttsUnavailable: boolean }): boolean {
  return opts.fallbackOn && opts.synthAvailable && opts.ttsUnavailable
}

/** How long to wait for the reply's text once the turn is done and nothing was spoken. The agent may still be
 *  writing; a reply that takes longer is in the chat, and the notice says so. */
export const DEVICE_VOICE_WAIT_MS = 120_000

export const DEVICE_VOICE_NOTICE = 'The voice box is not answering, so this computer’s own voice read the reply.'
export const DEVICE_VOICE_LATE_NOTICE = 'The voice box is not answering, and the reply took too long to read aloud — it is in the chat.'
