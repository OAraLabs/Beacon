// Screen Lasso — ~1 ms local voice command & Micro-Soul intent grammar.
//
// PURE: zero React, zero Electron, zero network/LLM calls. Runs synchronously on a
// voice-dictated transcript inside the #lasso overlay so spoken commands like
// "copy screenshot", "record skill", "cancel", or "give me a response telling her
// I'll follow up Thursday" immediately resolve to the right local action or Micro-Soul
// card without an extra model round-trip.
//
// Security note: this parser only selects WHICH local action or Micro-Soul card the
// user's explicit Enter / click will invoke. Every model-bound handoff still passes
// through LassoOverlay's hosted-model check, main's LASSO_GUARD_CHECK, and for `act`,
// autoSend=false + Prometheus's SecurityGate approval flow.

import type { LassoPreset } from './lasso'

export type LassoVoiceIntent =
  | { kind: 'copy'; label: string }
  | { kind: 'record'; label: string }
  | { kind: 'cancel'; label: string }
  | { kind: 'preset'; presetId: string; presetLabel: string; note: string; label: string }
  | { kind: 'act'; goal: string; label: string }
  | { kind: 'ask'; note: string; label: string }

/**
 * Strip Unicode Cf format chars (soft hyphen, ZW*, bidi, BOM) and non-whitespace Cc control chars
 * while preserving diacritics, kana dakuten, and math superscripts in user-facing notes/goals.
 */
function cleanSpokenText(raw: string): string {
  const s = String(raw ?? '')
  let out = ''
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0
    if ((cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) && ch !== '\t' && ch !== '\n' && ch !== '\r') {
      continue
    }
    if (/\p{Cf}/u.test(ch)) {
      continue
    }
    out += ch
  }
  return out.replace(/\s+/g, ' ').trim()
}

/** Polite conversational prefixes stripped before matching a voice command. */
const LEAD_IN_RE =
  /^(?:(?:hey|ok|okay|please|just|now|go\s+ahead(?:\s+and)?|can\s+you|could\s+you|would\s+you|will\s+you)\b[\s,.:;-]*)+/i

function stripLeadIn(text: string): string {
  return text.replace(LEAD_IN_RE, '').trim()
}

function normalizePhrase(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{Mn}|\p{Cf}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const COPY_EXACT = new Set([
  'copy',
  'copy that',
  'copy it',
  'copy this',
  'copy screenshot',
  'copy screen',
  'copy image',
  'copy selection',
  'copy to clipboard',
  'screenshot',
  'grab screenshot',
  'take screenshot'
])

const RECORD_EXACT = new Set([
  'record',
  'record this',
  'record screen',
  'record region',
  'record skill',
  'record a skill',
  'start recording',
  'start skill recording'
])

const CANCEL_EXACT = new Set([
  'cancel',
  'never mind',
  'nevermind',
  'abort',
  'dismiss',
  'close',
  'close lasso',
  'forget it'
])

/** Leading phrases that map to the built-in Reply Micro-Soul card. */
const REPLY_PREFIX_RE =
  /^(?:(?:draft|write|give\s+me|send|make|compose)\s+(?:a\s+|an\s+|me\s+a\s+)?(?:quick\s+)?(?:reply|response)(?:\s+back)?|(?:reply|respond)(?:\s+back)?(?:\s+to\s+(?:this|them|her|him|the\s+email|the\s+message))?)(?:\b[\s,.:;-]*(?:(?:saying|stating|that|with)\b[\s,.:;-]*)?|$)/i

/** Leading phrases that map to the built-in Extract / OCR Micro-Soul card. */
const EXTRACT_PREFIX_RE =
  /^(?:extract(?:\s+(?:the\s+)?text|\s+this)?|ocr(?:\s+this)?|pull\s+(?:the\s+)?text|grab\s+(?:the\s+)?text|read\s+(?:the\s+)?text|copy\s+(?:the\s+)?text|transcribe(?:\s+this)?)(?:\b[\s,.:;-]*|$)/i

/** Leading phrases that map to Box-to-Act (computer use — always autoSend=false).
 *  Excludes persona phrasing like "Act as a copy editor" / "Act like a lawyer". */
const ACT_PREFIX_RE =
  /^(?:box\s+to\s+act|run\s+on\s+screen|do\s+this\s+on\s+screen|automate(?:\s+this)?|act\s+on\s+this|act(?!\s+(?:as|like)\b))(?:\b[\s,.:;-]*(?:(?:to|and)\b[\s,.:;-]*)?|$)/i

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function findPresetByIdOrLabel(presets: readonly LassoPreset[], id: string, labelFallback: string): LassoPreset | null {
  const byId = presets.find((p) => p.id === id)
  if (byId) return byId
  const target = labelFallback.toLowerCase()
  return presets.find((p) => p.label.trim().toLowerCase() === target) ?? null
}

/**
 * Match a custom (non-ask) preset by explicit spoken label prefix, longest label first:
 * e.g. "Sales Rebuttal: push for Tuesday" or "use Sales Rebuttal to set up a call".
 */
function matchCustomPresetPrefix(
  stripped: string,
  presets: readonly LassoPreset[]
): { preset: LassoPreset; note: string } | null {
  const withoutUse = stripped.replace(/^(?:use|run|apply)\s+(?:the\s+)?/i, '').trim()
  const candidates = presets
    .filter((p) => p.kind !== 'ask' && p.label.trim().length >= 3)
    .slice()
    .sort((a, b) => b.label.trim().length - a.label.trim().length)

  for (const preset of candidates) {
    const labelClean = cleanSpokenText(preset.label)
    if (labelClean.length < 3) continue
    // Require a whitespace/punctuation/end boundary after the label so symbol-ending labels
    // like "C++" or "Fix (JS)" match "C++ explain this" and never false-match "C++foo".
    const re = new RegExp(
      `^${escapeRegex(labelClean)}(?=$|[\\s,.:;-])(?:[\\s,.:;-]*(?:(?:card|preset|to|for|with)(?=$|[\\s,.:;-])[\\s,.:;-]*)?)`,
      'i'
    )
    for (const candidateText of [stripped, withoutUse]) {
      const m = candidateText.match(re)
      if (m) {
        const note = candidateText.slice(m[0].length).trim()
        return { preset, note }
      }
    }
  }
  return null
}

/**
 * Resolve a spoken Screen Lasso transcript into a local action or Micro-Soul card in <1 ms.
 * Returns `null` when the transcript is empty.
 */
export function parseLassoVoiceCommand(
  transcript: string,
  presets: readonly LassoPreset[]
): LassoVoiceIntent | null {
  const cleaned = cleanSpokenText(transcript)
  if (!cleaned) return null

  const stripped = stripLeadIn(cleaned)
  const norm = normalizePhrase(stripped)
  if (!norm) {
    return { kind: 'ask', note: cleaned, label: 'Ask' }
  }

  // 1. Direct zero-LLM local actions (exact short phrases only)
  if (COPY_EXACT.has(norm)) {
    return { kind: 'copy', label: 'Copy' }
  }
  if (RECORD_EXACT.has(norm)) {
    return { kind: 'record', label: 'Record' }
  }
  if (CANCEL_EXACT.has(norm)) {
    return { kind: 'cancel', label: 'Cancel' }
  }

  // 2. Custom Micro-Soul card named explicitly at the start (checked before generic built-ins
  //    so a custom card like "Reply Formal" beats generic "Reply").
  const customPresets = presets.filter((p) => !p.builtin)
  const customHit = matchCustomPresetPrefix(stripped, customPresets)
  if (customHit) {
    return {
      kind: 'preset',
      presetId: customHit.preset.id,
      presetLabel: customHit.preset.label,
      note: customHit.note,
      label: customHit.preset.label
    }
  }

  // 3. Built-in Reply card
  const replyPreset = findPresetByIdOrLabel(presets, 'reply', 'Reply')
  if (replyPreset) {
    const m = stripped.match(REPLY_PREFIX_RE)
    if (m) {
      const note = stripped.slice(m[0].length).trim()
      return {
        kind: 'preset',
        presetId: replyPreset.id,
        presetLabel: replyPreset.label,
        note,
        label: replyPreset.label
      }
    }
  }

  // 4. Built-in Extract / OCR card
  const extractPreset = findPresetByIdOrLabel(presets, 'extract', 'Extract')
  if (extractPreset) {
    const m = stripped.match(EXTRACT_PREFIX_RE)
    if (m) {
      const note = stripped.slice(m[0].length).trim()
      return {
        kind: 'preset',
        presetId: extractPreset.id,
        presetLabel: extractPreset.label,
        note,
        label: extractPreset.label
      }
    }
  }

  // 5. Box-to-Act (always routes to mode='act' with autoSend=false + SecurityGate)
  const actMatch = stripped.match(ACT_PREFIX_RE)
  if (actMatch) {
    const goal = stripped.slice(actMatch[0].length).trim()
    return {
      kind: 'act',
      goal,
      label: 'Act'
    }
  }

  // 6. Any other built-in preset matched by its exact label (e.g. "Explain", "Summarize")
  const builtinHit = matchCustomPresetPrefix(stripped, presets.filter((p) => p.builtin && p.id !== 'ask'))
  if (builtinHit) {
    return {
      kind: 'preset',
      presetId: builtinHit.preset.id,
      presetLabel: builtinHit.preset.label,
      note: builtinHit.note,
      label: builtinHit.preset.label
    }
  }

  // 7. Default fallback: Ask with the original spoken note
  return {
    kind: 'ask',
    note: cleaned,
    label: 'Ask'
  }
}
