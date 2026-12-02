/**
 * voice-prefs-smoke — the Voice panel's local choices (@shared/voice-prefs) and where they are kept.
 *
 *   1. parse rules: a stale or garbage value never arms a key or turns a voice on.
 *   2. pttReduce: one press of push-to-talk — repeat ignored, a chord throws the recording away, focus loss cancels.
 *   3. scope: the three keys are kept per Prometheus, the way the skin is (@shared/daemon-profiles).
 *   4. the device's own voice: only when it is on, the computer has a voice, and the box is down.
 *
 * Run: npm run smoke:voice-prefs
 */
import { readFileSync } from 'node:fs'
import {
  VOICE_DEVICE_FALLBACK_KEY,
  VOICE_HANDS_FREE_KEY,
  VOICE_PTT_KEY,
  PTT_KEYS,
  parseDeviceFallback,
  parseHandsFree,
  parsePttKey,
  pttKeyLabel,
  pttReduce,
  pressModifiers,
  pttOpenDelayMs,
  shouldUseDeviceVoice,
  onOff,
  type PttPhase
} from '@shared/voice-prefs'
import { classifiedScope } from '@shared/daemon-profiles'

let failures = 0
let checks = 0
function check(cond: boolean, label: string, detail?: string): void {
  checks++
  if (cond) console.log(`[smoke] PASS ${label}`)
  else {
    failures++
    console.error(`[smoke] FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

console.log('\n[smoke] === 1. parse rules ===')
check(parseHandsFree(null) && parseHandsFree('on') && !parseHandsFree('off') && parseHandsFree('garbage'), 'hands-free is offered unless it was turned off')
check(!parseDeviceFallback(null) && parseDeviceFallback('on') && !parseDeviceFallback('off') && !parseDeviceFallback('yes'), 'the device voice is off unless it was turned on')
check(parsePttKey(null) === '' && parsePttKey('KeyA') === '' && parsePttKey('Space') === '' && parsePttKey('F8') === 'F8' && parsePttKey('AltRight') === 'AltRight', 'only a key on the list arms push-to-talk; a letter or Space never does')
check(PTT_KEYS[0].code === '' && PTT_KEYS.every((k) => !/^(Key|Digit|Space|Enter|Tab|Backspace)/.test(k.code)), 'no push-to-talk key types a character')
check(pttKeyLabel('AltRight') === 'Right Option' && pttKeyLabel('nope') === 'Off' && onOff(true) === 'on' && onOff(false) === 'off', 'labels and the stored words')

console.log('\n[smoke] === 2. one press ===')
{
  const run = (events: Parameters<typeof pttReduce>[2][], key = 'F8'): { phase: PttPhase; effects: string[] } => {
    let phase: PttPhase = 'idle'
    const effects: string[] = []
    for (const e of events) {
      const r = pttReduce(phase, key, e)
      phase = r.phase
      if (r.effect) effects.push(r.effect)
    }
    return { phase, effects }
  }
  const press = run([{ kind: 'down', code: 'F8', repeat: false }, { kind: 'down', code: 'F8', repeat: true }, { kind: 'down', code: 'F8', repeat: true }, { kind: 'up', code: 'F8' }])
  check(press.effects.join() === 'start,send' && press.phase === 'idle', 'hold and release: one start, one send, auto-repeat ignored', press.effects.join())
  const chord = run([{ kind: 'down', code: 'AltRight', repeat: false }, { kind: 'down', code: 'KeyE', repeat: false }, { kind: 'up', code: 'KeyE' }, { kind: 'up', code: 'AltRight' }], 'AltRight')
  check(chord.effects.join() === 'start,cancel' && chord.phase === 'idle', 'Right Option + a letter is a chord: the recording is thrown away, never sent', chord.effects.join())
  const blur = run([{ kind: 'down', code: 'F8', repeat: false }, { kind: 'blur' }, { kind: 'up', code: 'F8' }])
  check(blur.effects.join() === 'start,cancel', 'losing focus mid-press cancels; the late keyup sends nothing', blur.effects.join())
  const other = run([{ kind: 'down', code: 'KeyA', repeat: false }, { kind: 'up', code: 'KeyA' }])
  check(other.effects.length === 0, 'other keys alone do nothing')
  check(pttReduce('held', '', { kind: 'up', code: 'F8' }).effect === 'cancel' && pttReduce('idle', '', { kind: 'down', code: 'F8', repeat: false }).effect === null, 'push-to-talk turned off mid-press cancels; off does nothing')
  const shortcut = run([{ kind: 'down', code: 'F5', repeat: false, mods: true }, { kind: 'up', code: 'F5' }], 'F5')
  check(shortcut.effects.length === 0, '⌘F5 is a shortcut: the mic never opens and nothing is sent', shortcut.effects.join())
  const k = (code: string, m: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>): boolean => pressModifiers({ code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...m })
  check(k('F5', { metaKey: true }) && k('F7', { ctrlKey: true }) && !k('AltRight', { altKey: true }) && !k('ControlRight', { ctrlKey: true }) && k('AltRight', { metaKey: true }) && !k('F8', {}), 'a modifier held with the key makes a shortcut, except the key’s own')
  check(pttOpenDelayMs('AltRight') > 0 && pttOpenDelayMs('ControlRight') > 0 && pttOpenDelayMs('F8') === 0, 'a modifier key waits before the mic opens, so typing Option+letter never lights it')
  const stray = run([{ kind: 'up', code: 'F8' }])
  check(stray.effects.length === 0, 'a keyup with no press (it started in another app) sends nothing')
}

console.log('\n[smoke] === 3. kept per Prometheus ===')
for (const k of [VOICE_HANDS_FREE_KEY, VOICE_PTT_KEY, VOICE_DEVICE_FALLBACK_KEY]) check(classifiedScope(k) === 'prometheus', `${k} is kept per Prometheus, like the skin`)
check(classifiedScope('voice:route') === 'beacon', 'the route flag stays this Beacon’s (which path voice takes on this Mac)')

console.log('\n[smoke] === 4. the device’s own voice ===')
check(shouldUseDeviceVoice({ fallbackOn: true, synthAvailable: true, ttsUnavailable: true }), 'on, a voice, a down box → the device reads the reply')
check(!shouldUseDeviceVoice({ fallbackOn: false, synthAvailable: true, ttsUnavailable: true }) && !shouldUseDeviceVoice({ fallbackOn: true, synthAvailable: false, ttsUnavailable: true }) && !shouldUseDeviceVoice({ fallbackOn: true, synthAvailable: true, ttsUnavailable: false }), 'off, no voice, or a box that answered → it does not')
{
  const mv = readFileSync('src/renderer/src/components/MainView.tsx', 'utf8')
  check(mv.includes('deviceFallbackRef.current = parseDeviceFallback(') && mv.includes("d.tts_unavailable === true"), 'the main window reads the choice and the turn’s box-down flag')
  const turn = mv.slice(mv.indexOf('const speakTurn = useCallback('), mv.indexOf('// ── Hands-free mode'))
  check(turn.includes('lastReply += f.content') && turn.includes('if (f.messageId !== replyMessageId)') && /\} finally \{\s*unsubChat\(\)/.test(turn) && turn.includes("f.kind === 'done' || f.kind === 'error'") && turn.includes("if (ev.type === 'transcript') armed = true"), 'the device voice reads the last message’s deltas, settles on done or error, only for this turn (armed by its transcript), and always lets go of the chat listener')
  const ptt = mv.slice(mv.indexOf('// ── Push-to-talk'), mv.indexOf('const forget = useCallback('))
  check(ptt.includes('const opened = pttOpenedRef.current') && ptt.includes('opened === 0 || Date.now() - opened < PTT_MIN_MS'), 'a release before the mic opened, or soon after, sends nothing (timed from the open, not the keydown)')
  check(ptt.indexOf('pttTurnRef.current = true') < ptt.indexOf('const cap = await pending'), 'push-to-talk is busy from the release on, so a quick second press cannot open a second capture')
  check(mv.includes('const voiceOffered = (handsFreeReady && handsFreeAllowed)'), 'hands-free turned off hides the Voice control (a running session can still be stopped)')
  check(/window\.addEventListener\('blur', onBlur\)/.test(mv) && mv.includes('pttReduce(pttPhaseRef.current, pttKey'), 'push-to-talk listens for the key and for focus loss through the reducer')
}

console.log(`\n[smoke] ${checks - failures}/${checks} passed`)
if (failures > 0) process.exit(1)
