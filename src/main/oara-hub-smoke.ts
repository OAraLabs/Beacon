/**
 * OAra Hub discovery & local Markdown skill import smoke (headless / ELECTRON_RUN_AS_NODE).
 * Pins the pure parser/checksum/error contract AND the zero-phone-home wiring invariant:
 * Beacon never calls fetch() for oara.ai/hub; browsing opens the system browser, and local
 * `.md` imports compute SHA-256 locally before staging into Prometheus's SkillDraftStore.
 * FAIL-LOUD: at least MIN_CHECKS must run.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isAllowedDaemonPath } from '@shared/daemon-api'
import {
  bytesToHex,
  importSkillErrorCopy,
  isMarkdownSkillFile,
  OARA_HUB_URL,
  parseImportedSkill,
  parsePastedSkill,
  SKILL_DRAFT_IMPORT_PATH,
  SKILL_IMPORT_MAX_BYTES,
  skillDraftImportBody,
  verifySkillChecksum
} from '@shared/oara-hub'

const MIN_CHECKS = 22
let checks = 0
let failures = 0

function check(cond: boolean, name: string): void {
  checks++
  console.log(`  ${cond ? '✓' : '✗'} ${name}`)
  if (!cond) failures++
}

process.on('exit', () => {
  if (failures === 0 && checks < MIN_CHECKS) {
    console.error(`oara-hub smoke: FAIL ✗ (only ${checks} of at least ${MIN_CHECKS} checks ran)`)
    process.exitCode = 1
  } else if (failures > 0) {
    console.error(`oara-hub smoke: FAIL ✗ (${failures} of ${checks})`)
    process.exitCode = 1
  } else {
    console.log(`oara-hub smoke: PASS ✓ (${checks} checks)`)
  }
})

console.log('1. constants & path safety')
check(OARA_HUB_URL === 'https://oara.ai/hub/', 'OAra Hub URL is pinned to https://oara.ai/hub/')
check(isAllowedDaemonPath(SKILL_DRAFT_IMPORT_PATH) && SKILL_DRAFT_IMPORT_PATH === '/api/learning/skill-drafts', 'import stages through the existing SkillDraftStore route')
check(isMarkdownSkillFile('audit.md') && isMarkdownSkillFile('SKILL.MARKDOWN') && !isMarkdownSkillFile('script.sh') && !isMarkdownSkillFile('notes.md.txt'), 'filename check accepts only .md / .markdown')
check(bytesToHex(new Uint8Array([0x00, 0x0a, 0xff, 0x42])) === '000aff42', 'bytesToHex encodes lowercase zero-padded hex')

console.log('2. local Markdown skill parser')
const sampleMd = `---
name: release-checklist
description: Verify tests, notices, and clean diff before tagging a release.
version: 1.2.0
author: OAra Labs
---

# Release Checklist

1. Run full verify.
2. Inspect diff.
`
const ok = parseImportedSkill('release-checklist.md', sampleMd)
check(ok.ok && ok.skill.name === 'release-checklist' && ok.skill.version === '1.2.0' && ok.skill.author === 'OAra Labs', 'parses frontmatter metadata cleanly')
check(ok.ok && ok.skill.description.includes('Verify tests'), 'extracts frontmatter description')

const headingFallback = parseImportedSkill('notes.md', '# Obsidian Sync Helper\n\nSync notes cleanly.')
check(headingFallback.ok && headingFallback.skill.name === 'obsidian-sync-helper', 'falls back to first Markdown heading when frontmatter has no name')

const badExt = parseImportedSkill('run.py', 'print(1)')
check(!badExt.ok && /Markdown/.test(badExt.error), 'refuses non-Markdown files')

const empty = parseImportedSkill('empty.md', '   \n\t ')
check(!empty.ok && /empty/i.test(empty.error), 'refuses empty files')

const binary = parseImportedSkill('weird.md', 'hello\0world')
check(!binary.ok && /NUL/.test(binary.error), 'refuses binary NUL bytes')

const huge = parseImportedSkill('huge.md', '# x', SKILL_IMPORT_MAX_BYTES + 1)
check(!huge.ok && /capped/i.test(huge.error), 'enforces 128 KB size cap')

console.log('3. SHA-256 verification')
const HASH = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)
check(verifySkillChecksum(HASH, '') === 'unverified', 'blank input is unverified (optional)')
check(verifySkillChecksum(HASH, `  SHA256:${HASH.toUpperCase()}  `) === 'match', 'matches case-insensitively and strips sha256: prefix + whitespace')
check(verifySkillChecksum(HASH, OTHER) === 'mismatch', 'detects hash mismatch loudly')
check(verifySkillChecksum(HASH, 'not-a-hash') === 'invalid', 'flags non-64-hex input as invalid')

console.log('4. staging body & honest error copy')
if (ok.ok) {
  const payload = skillDraftImportBody(ok.skill, HASH)
  check(payload.source === 'hub_import' && payload.content === sampleMd && payload.provenance.sha256 === HASH, 'import payload carries raw markdown, hub_import source, and SHA-256 provenance')
}
const err404 = importSkillErrorCopy(new Error('HTTP 404: POST /api/learning/skill-drafts — {"detail":"Not Found"}'), 'release-checklist')
check(err404.daemonTooOld && err404.manualPath === '~/.prometheus/skills/release-checklist/SKILL.md' && /POST \/api\/learning\/skill-drafts/.test(err404.text), '404 explains the missing route and gives the exact local skills path')
const err405 = importSkillErrorCopy(new Error('HTTP 405: POST /api/learning/skill-drafts — Method Not Allowed'), 'release-checklist')
check(err405.daemonTooOld, '405 is treated identically as an older daemon without import POST')
const err403 = importSkillErrorCopy(new Error('HTTP 403: POST /api/learning/skill-drafts — forbidden'), 'release-checklist')
check(!err403.daemonTooOld && /owner/i.test(err403.text), '403 surfaces owner-only note')

console.log('5. wiring & zero-phone-home invariant')
const bannerSrc = readFileSync(join(process.cwd(), 'src/renderer/src/components/OaraHubBanner.tsx'), 'utf8')
const skillsSrc = readFileSync(join(process.cwd(), 'src/renderer/src/components/SkillsPanel.tsx'), 'utf8')
const configSrc = readFileSync(join(process.cwd(), 'src/renderer/src/components/ConfigPanel.tsx'), 'utf8')
const connSrc = readFileSync(join(process.cwd(), 'src/renderer/src/components/ConnectorsTab.tsx'), 'utf8')

check(!/\bfetch\s*\(/.test(bannerSrc) && !/XMLHttpRequest|WebSocket/.test(bannerSrc), 'OaraHubBanner never phones home (zero fetch/XHR/WS)')
check(/crypto\.subtle\.digest\('SHA-256'/.test(bannerSrc) && /OARA_HUB_URL/.test(bannerSrc), 'OaraHubBanner computes SHA-256 locally and links to OARA_HUB_URL')
check(/checksumState === 'mismatch'/.test(bannerSrc) && /disabled=\{stageDisabled\}/.test(bannerSrc), 'staging is blocked on checksum mismatch')
const pasted = parsePastedSkill(sampleMd)
check(pasted.ok && pasted.skill.name === 'release-checklist' && pasted.skill.filename === 'pasted-skill.md', 'parsePastedSkill parses raw pasted markdown without requiring a file on disk')
check(/\bmultiple\b/.test(bannerSrc) && /Paste Markdown/.test(bannerSrc), 'importer supports multi-file Pack drops and Paste Markdown')
check(/<OaraHubBanner\b/.test(skillsSrc) && /<SkillImportCard\b/.test(skillsSrc), 'Workspace → Skills mounts OAra Hub banner and local importer')
check(/<OaraHubBanner\b/.test(configSrc) && /<SkillImportCard\b/.test(configSrc), 'Config → Skills mounts OAra Hub banner and local importer')
check(/<OaraHubBanner\s+area="connectors"/.test(connSrc), 'Config → Connectors mounts OAra Hub banner')
