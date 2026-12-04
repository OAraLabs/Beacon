/**
 * OAra Hub discovery & local Markdown skill import (pure, zero Node/Electron imports).
 *
 * Security & zero-phone-home invariant:
 * - Neither Beacon nor Prometheus fetches from oara.ai/hub in the background.
 * - "Browse OAra Hub" opens https://oara.ai/hub/ in the user's system browser.
 * - Importing a downloaded `.md` skill reads the file locally, computes its SHA-256 fingerprint
 *   in the renderer, optionally verifies it against a user-pasted Hub checksum, and stages it
 *   into Prometheus's two-tier SkillDraftStore (POST /api/learning/skill-drafts) only after
 *   explicit user confirmation.
 */

import { splitFrontmatter } from './wiki'
import { httpStatusFromError } from './daemon-api'

export const OARA_HUB_URL = 'https://oara.ai/hub/'
export const SKILL_DRAFT_IMPORT_PATH = '/api/learning/skill-drafts'
export const SKILL_IMPORT_MAX_BYTES = 128 * 1024

const MD_SKILL_EXT = /\.(?:md|markdown)$/i
const SHA256_HEX = /^[0-9a-f]{64}$/i

export interface ParsedImportedSkill {
  filename: string
  name: string
  description: string
  version: string | null
  author: string | null
  declaredSha256: string | null
  byteLength: number
  raw: string
  body: string
}

export type ParseSkillResult =
  | { ok: true; skill: ParsedImportedSkill }
  | { ok: false; error: string }

export type ChecksumState = 'unverified' | 'match' | 'mismatch' | 'invalid'

/** True when a filename is a Markdown skill file (.md or .markdown). */
export function isMarkdownSkillFile(filename: string): boolean {
  return MD_SKILL_EXT.test(filename.trim())
}

/** Encode a byte array as lowercase hex (for crypto.subtle.digest SHA-256 output). */
export function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

function slugifyName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\.(?:md|markdown)$/i, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
}

function firstHeading(md: string): string {
  for (const line of md.split(/\r?\n/)) {
    const m = /^#\s+(.+?)\s*$/.exec(line)
    if (m) return m[1]
  }
  return ''
}

function fieldValue(fields: readonly [string, string][], key: string): string | null {
  const hit = fields.find(([k]) => k.toLowerCase() === key.toLowerCase())
  const val = hit?.[1]?.trim()
  return val ? val : null
}

/** Validate and extract metadata from a locally opened Markdown skill file. Pure. */
export function parseImportedSkill(
  filename: string,
  rawText: string,
  byteLength: number = new TextEncoder().encode(rawText).byteLength
): ParseSkillResult {
  const cleanName = filename.trim()
  if (!cleanName || !isMarkdownSkillFile(cleanName)) {
    return { ok: false, error: 'Only Markdown skill files (.md or .markdown) can be imported.' }
  }
  if (byteLength === 0 || !rawText.trim()) {
    return { ok: false, error: 'This file is empty.' }
  }
  if (byteLength > SKILL_IMPORT_MAX_BYTES) {
    return {
      ok: false,
      error: `Skill files are capped at ${Math.round(SKILL_IMPORT_MAX_BYTES / 1024)} KB (got ${Math.ceil(byteLength / 1024)} KB).`
    }
  }
  if (rawText.includes('\0')) {
    return { ok: false, error: 'This file contains binary NUL bytes — only plain UTF-8 Markdown is accepted.' }
  }

  const { frontmatter, body } = splitFrontmatter(rawText)
  const fields = frontmatter?.fields ?? []
  const fmName = fieldValue(fields, 'name')
  const description = fieldValue(fields, 'description') ?? ''
  const version = fieldValue(fields, 'version')
  const author = fieldValue(fields, 'author')
  const declaredSha256 = fieldValue(fields, 'sha256')
  const derivedName = slugifyName(fmName ?? (firstHeading(body) || cleanName)) || 'imported-skill'

  return {
    ok: true,
    skill: {
      filename: cleanName,
      name: derivedName,
      description,
      version,
      author,
      declaredSha256,
      byteLength,
      raw: rawText,
      body
    }
  }
}

/** Validate raw Markdown pasted straight into the importer (no file save required). Pure. */
export function parsePastedSkill(rawText: string): ParseSkillResult {
  return parseImportedSkill('pasted-skill.md', rawText)
}

/** Normalize and compare a user-pasted OAra Hub SHA-256 checksum against the locally computed hash. */
export function verifySkillChecksum(actualHex: string, expectedInput: string): ChecksumState {
  const cleaned = expectedInput.trim().replace(/^sha256:\s*/i, '').replace(/\s+/g, '')
  if (!cleaned) return 'unverified'
  if (!SHA256_HEX.test(cleaned)) return 'invalid'
  return cleaned.toLowerCase() === actualHex.trim().toLowerCase() ? 'match' : 'mismatch'
}

/** Request payload for staging a locally verified skill into Prometheus's SkillDraftStore. */
export function skillDraftImportBody(
  skill: ParsedImportedSkill,
  sha256: string
): { content: string; source: 'hub_import'; provenance: { filename: string; name: string; sha256: string } } {
  return {
    content: skill.raw,
    source: 'hub_import',
    provenance: {
      filename: skill.filename,
      name: skill.name,
      sha256
    }
  }
}

/** Plain-English error message when staging a skill draft fails (including older daemons without POST /api/learning/skill-drafts). */
export function importSkillErrorCopy(err: unknown, skillName: string): { text: string; daemonTooOld: boolean; manualPath: string } {
  const manualPath = `~/.prometheus/skills/${slugifyName(skillName) || 'imported-skill'}/SKILL.md`
  const status = httpStatusFromError(err)
  if (status === 404 || status === 405) {
    return {
      daemonTooOld: true,
      manualPath,
      text: `This Prometheus doesn't accept skill imports over HTTP yet (POST ${SKILL_DRAFT_IMPORT_PATH}). Save the verified file to ${manualPath} on your Prometheus machine, or update Prometheus when the route lands.`
    }
  }
  if (status === 401 || status === 403) {
    return {
      daemonTooOld: false,
      manualPath,
      text: 'Only the owner of this Prometheus can stage imported skills.'
    }
  }
  if (status === 413) {
    return {
      daemonTooOld: false,
      manualPath,
      text: 'Prometheus rejected this skill file as too large.'
    }
  }
  if (status === 422) {
    return {
      daemonTooOld: false,
      manualPath,
      text: 'Prometheus rejected this skill format — check its YAML frontmatter and Markdown structure.'
    }
  }
  return {
    daemonTooOld: false,
    manualPath,
    text: "Beacon couldn't stage this skill draft just now. Check the connection to Prometheus and try again."
  }
}
