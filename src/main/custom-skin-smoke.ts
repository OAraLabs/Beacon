/**
 * Headless smoke for Custom Skins & Apple/iOS/Minimal/Terminal chrome (@shared/custom-skin):
 *   1. Strict JSON validation: accepts clean #RRGGBB + closed enums, rejects CSS injection / bad hex / bad enums / >8 KiB.
 *   2. WCAG 2.1 contrast auto-repair: even deliberately low-contrast LLM palettes clear >= 4.5:1 on every derived text token.
 *   3. Built-in curated starter skins (iOS Light, iOS Dark, Minimal Light, Phosphor CRT) validate & clear WCAG >= 4.5:1.
 *   4. Saved library upsert/dedup/cap/remove helpers work cleanly.
 *   5. Static wiring invariants: no auto-apply in BeaconSkinCard, MessageRenderer gates on lang === 'beacon-skin',
 *      apply-theme clears every CUSTOM_SKIN_CSS_VARS on clearCustomSkin and setThemeChoice.
 */
import { readFileSync } from 'node:fs'
import {
  BUILTIN_CUSTOM_SKINS,
  CUSTOM_SKIN_CSS_VARS,
  MAX_CUSTOM_SKIN_JSON_BYTES,
  MAX_SAVED_CUSTOM_SKINS,
  contrastRatio,
  customSkinsEqual,
  customSkinToSnapshot,
  normalizeUserSkinForSave,
  parseCustomSkinJson,
  parseSavedCustomSkins,
  removeSavedCustomSkin,
  upsertSavedCustomSkin,
  validateCustomSkin
} from '@shared/custom-skin'
import { mixHex } from '@shared/omarchy-theme'
import { FONT_PRESETS } from '@shared/typography'

let checks = 0
let failures = 0
function assert(cond: boolean, label: string): void {
  checks++
  console.log(`[custom-skin-smoke] ${cond ? 'PASS' : 'FAIL'}  ${label}`)
  if (!cond) failures++
}

const EXPECTED = 10
process.on('exit', () => {
  if (checks !== EXPECTED) {
    console.error(`[custom-skin-smoke] FAIL — ran ${checks}, expected ${EXPECTED}`)
    process.exitCode = 1
  } else if (failures > 0) {
    console.error(`[custom-skin-smoke] FAIL — ${failures}/${checks} failed`)
    process.exitCode = 1
  } else {
    console.log(`[custom-skin-smoke] OK — ${checks} checks passed`)
  }
})

// 1. Valid parsing & defaults
const validIos = parseCustomSkinJson(
  JSON.stringify({
    name: 'My iOS Skin',
    epithet: 'Clean personal style · light',
    chrome: 'ios',
    background: '#f2f2f7',
    surface: '#ffffff',
    foreground: '#1c1c1e',
    accent: '#007aff'
  })
)
assert(
  validIos !== null &&
    validIos.id === 'my-ios-skin' &&
    validIos.chrome === 'ios' &&
    validIos.font === 'system' &&
    validIos.radius === 'round' &&
    validIos.background === '#f2f2f7',
  'parseCustomSkinJson validates clean iOS spec and applies smart defaults for font & radius'
)

// 2. Rejects CSS injection, invalid hex, invalid enums, and oversized JSON
const badInputs: unknown[] = [
  null,
  'not-json',
  {},
  { name: '', background: '#000000', foreground: '#ffffff', accent: '#007aff' },
  { name: 'CSS inject', background: '#000000; background: url(https://evil)', foreground: '#ffffff', accent: '#007aff' },
  { name: 'RGB inject', background: 'rgb(0,0,0)', foreground: '#ffffff', accent: '#007aff' },
  { name: 'Short hex', background: '#fff', foreground: '#000', accent: '#07f' },
  { name: 'Bad chrome', chrome: 'glassmorphism', background: '#000000', foreground: '#ffffff', accent: '#007aff' },
  { name: 'Numeric chrome', chrome: 123, background: '#000000', foreground: '#ffffff', accent: '#007aff' },
  { name: 'Bad font', font: 'Comic Sans', background: '#000000', foreground: '#ffffff', accent: '#007aff' },
  { name: 'Numeric font', font: 42, background: '#000000', foreground: '#ffffff', accent: '#007aff' },
  { name: 'Bad radius', radius: '999px', background: '#000000', foreground: '#ffffff', accent: '#007aff' },
  { name: 'Numeric radius', radius: 9, background: '#000000', foreground: '#ffffff', accent: '#007aff' },
  { name: 'Bad surface', background: '#000000', surface: 'var(--evil)', foreground: '#ffffff', accent: '#007aff' }
]
const oversized = JSON.stringify({
  name: 'Big',
  epithet: 'x'.repeat(MAX_CUSTOM_SKIN_JSON_BYTES + 100),
  background: '#000000',
  foreground: '#ffffff',
  accent: '#007aff'
})
assert(
  badInputs.every((b) => validateCustomSkin(b) === null) && parseCustomSkinJson(oversized) === null,
  'validateCustomSkin & parseCustomSkinJson reject CSS injection, bad hex, unknown enums, and oversized payloads'
)

// 3. Control-character stripping on name/epithet
const ctrl = validateCustomSkin({
  name: 'Warm\n\tKyoto\x00Matcha',
  epithet: 'Calm\r\n tea · light',
  background: '#f5f6f0',
  foreground: '#212b22',
  accent: '#4d7c4f'
})
assert(
  ctrl !== null && !/[\r\n\t\x00]/.test(ctrl.name) && !/[\r\n\t\x00]/.test(ctrl.epithet ?? ''),
  'validateCustomSkin strips control characters from name and epithet'
)

// 4. WCAG 2.1 contrast auto-repair on deliberately low-contrast LLM palettes
const awfulPalettes = [
  { name: 'Low dark', background: '#222222', surface: '#2a2a2a', foreground: '#383838', accent: '#2f2f40' },
  { name: 'Low light', background: '#ffffff', surface: '#f7f7f7', foreground: '#dcdcdc', accent: '#ffee44' },
  { name: 'Mid grey', background: '#767676', surface: '#7e7e7e', foreground: '#808080', accent: '#7a7a7a' }
]
const textTokens = ['--ink', '--ink-soft', '--ink2', '--ink3', '--ink4', '--ink5', '--sang-text', '--lapis-text', '--online-text', '--idle-text', '--c-err-text'] as const
let contrastOk = true
for (const raw of awfulPalettes) {
  const spec = validateCustomSkin(raw)
  if (!spec) {
    contrastOk = false
    break
  }
  const snap = customSkinToSnapshot(spec)
  for (const tok of textTokens) {
    const fg = snap.vars[tok]
    if (contrastRatio(fg, snap.vars['--paper']) < 4.5 || contrastRatio(fg, snap.vars['--node']) < 4.5) {
      contrastOk = false
    }
  }
  if (contrastRatio(snap.vars['--on-sang'], snap.vars['--sang']) < 4.5) {
    contrastOk = false
  }
}
assert(
  contrastOk,
  'customSkinToSnapshot mathematically repairs deliberately awful palettes so every text token clears >= 4.5:1'
)

// 5. All built-in curated skins (iOS Light, iOS Dark, Minimal Light, Phosphor CRT) validate & pass WCAG >= 4.5:1
let builtinsOk = BUILTIN_CUSTOM_SKINS.length === 4 && BUILTIN_CUSTOM_SKINS.some((s) => s.id === 'ios-light') && BUILTIN_CUSTOM_SKINS.some((s) => s.id === 'ios-dark')
for (const spec of BUILTIN_CUSTOM_SKINS) {
  const round = parseCustomSkinJson(JSON.stringify(spec))
  if (!round) {
    builtinsOk = false
    break
  }
  const snap = customSkinToSnapshot(round)
  for (const name of CUSTOM_SKIN_CSS_VARS) {
    if (!snap.vars[name]) builtinsOk = false
  }
  const sangSoftBg = mixHex(snap.vars['--paper'], snap.vars['--sang'], snap.isDark ? 0.16 : 0.12)
  for (const tok of textTokens) {
    if (contrastRatio(snap.vars[tok], snap.vars['--paper']) < 4.5 || contrastRatio(snap.vars[tok], snap.vars['--node']) < 4.5) {
      builtinsOk = false
    }
  }
  if (contrastRatio(snap.vars['--c-err-text'], sangSoftBg) < 4.5) builtinsOk = false
  if (contrastRatio(snap.vars['--on-sang'], snap.vars['--sang']) < 4.5) builtinsOk = false
}
assert(
  builtinsOk,
  'all built-in starter custom skins (including iOS Light & iOS Dark) populate every CSS var and clear >= 4.5:1 contrast'
)

// 6. Saved library upsert, dedup, cap, parse, and remove
let lib: ReturnType<typeof parseSavedCustomSkins> = []
for (let i = 0; i < MAX_SAVED_CUSTOM_SKINS + 5; i++) {
  const s = validateCustomSkin({
    id: `skin-${i}`,
    name: `Skin ${i}`,
    background: '#101216',
    foreground: '#f0f0f0',
    accent: '#3b82f6'
  })!
  lib = upsertSavedCustomSkin(lib, s)
}
const reparsed = parseSavedCustomSkins(JSON.stringify([...lib, { bad: true }]))
const removed = removeSavedCustomSkin(reparsed, reparsed[0].id)
const tweakedIos = validateCustomSkin({ ...BUILTIN_CUSTOM_SKINS[0], accent: '#10b981' })!
const savedTweaked = normalizeUserSkinForSave(tweakedIos)
assert(
  lib.length === MAX_SAVED_CUSTOM_SKINS &&
    reparsed.length === MAX_SAVED_CUSTOM_SKINS &&
    removed.length === MAX_SAVED_CUSTOM_SKINS - 1 &&
    parseSavedCustomSkins('not-json').length === 0 &&
    savedTweaked.id === 'ios-light-custom' &&
    !customSkinsEqual(BUILTIN_CUSTOM_SKINS[0], tweakedIos),
  'saved custom skin library enforces cap, deduplicates, suffixes tweaked built-in collisions, and removes cleanly'
)

// 7. System UI typography preset is registered
assert(
  FONT_PRESETS.includes('system'),
  'system (SF Pro / Native OS) typography preset is registered in FONT_PRESETS'
)

// 8. Static security & wiring invariants: MessageRenderer + BeaconSkinCard never auto-apply
const rendererSrc = readFileSync('src/renderer/src/components/MessageRenderer.tsx', 'utf8')
const cardSrc = readFileSync('src/renderer/src/components/BeaconSkinCard.tsx', 'utf8')
const effectBodies = cardSrc.match(/useEffect\(\(\)\s*=>\s*\{[\s\S]*?\},\s*\[[^\]]*\]\)/g) ?? []
assert(
  rendererSrc.includes("lang === 'beacon-skin'") &&
    rendererSrc.includes('<BeaconSkinCard spec={parsedSkin} />') &&
    cardSrc.includes('onClick={onApply}') &&
    effectBodies.every((body) => !body.includes('applyCustomSkin') && !body.includes('saveCustomSkin')),
  'MessageRenderer renders BeaconSkinCard for ```beacon-skin fences and never auto-applies without explicit click'
)

// 9. apply-theme strips every CUSTOM_SKIN_CSS_VARS on clearCustomSkin & setThemeChoice
const applierSrc = readFileSync('src/renderer/src/theme/apply-theme.ts', 'utf8')
assert(
  applierSrc.includes('for (const name of CUSTOM_SKIN_CSS_VARS)') &&
    applierSrc.includes("root.removeAttribute('data-chrome')") &&
    applierSrc.includes("root.removeAttribute('data-radius')") &&
    applierSrc.includes('clearCustomSkinDom()') &&
    applierSrc.includes('await loadAndApplyFont()') &&
    applierSrc.includes('if (activeCustomSkin) return'),
  'apply-theme clears all custom skin inline vars/attributes, awaits font on boot, and guards omarchy onChange'
)

// 10. Styles define all 3 non-Codex chrome presets + system font + radius scales + iOS user bubble alias rebinding
const tokensSrc = readFileSync('src/renderer/src/theme/tokens.css', 'utf8')
const stylesSrc = readFileSync('src/renderer/src/styles.css', 'utf8')
assert(
  tokensSrc.includes("[data-font='system']") &&
    tokensSrc.includes("[data-radius='round']") &&
    stylesSrc.includes("[data-chrome='ios'] .msg-user .msg-body .md-body") &&
    stylesSrc.includes('--c-text: var(--on-sang);') &&
    stylesSrc.includes("[data-chrome='minimal']") &&
    stylesSrc.includes("[data-chrome='terminal']"),
  'tokens.css and styles.css define system typography, radius scales, iOS bubble contrast rebinding, and chrome surfaces'
)
