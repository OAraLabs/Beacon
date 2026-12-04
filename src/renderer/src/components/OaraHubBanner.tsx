import { useRef, useState, type DragEvent } from 'react'
import {
  bytesToHex,
  importSkillErrorCopy,
  OARA_HUB_URL,
  parseImportedSkill,
  SKILL_DRAFT_IMPORT_PATH,
  skillDraftImportBody,
  verifySkillChecksum,
  type ParsedImportedSkill
} from '@shared/oara-hub'
import { fmtBytes } from '@shared/daemon-api'
import { Icon } from './Icon'
import { WikiPageBody } from './WikiPageBody'

// OAra Hub discovery banner + local Markdown skill importer.
// Zero background network: "Browse OAra Hub" opens https://oara.ai/hub/ in the user's browser,
// and importing a `.md` skill reads the local file in the renderer, computes its SHA-256 via
// WebCrypto, optionally checks it against a pasted Hub hash, and stages it into Prometheus's
// two-tier SkillDraftStore (POST /api/learning/skill-drafts) only on explicit user action.

interface LoadedSkill {
  parsed: ParsedImportedSkill
  sha256: string
}

export function OaraHubBanner({
  area,
  importOpen,
  onToggleImport
}: {
  area: 'skills' | 'connectors'
  importOpen?: boolean
  onToggleImport?: () => void
}) {
  const copy =
    area === 'skills'
      ? 'Audited Markdown skills & starter packs — Prometheus never phones home.'
      : 'Version-pinned MCP connectors & starter packs — Prometheus never phones home.'
  return (
    <div className="hub-banner" data-testid={`oara-hub-banner-${area}`}>
      <div className="hub-banner-copy">
        <span className="hub-banner-title">OAra Hub</span>
        <span className="hub-banner-sub">{copy}</span>
      </div>
      <div className="hub-banner-actions">
        {area === 'skills' && onToggleImport ? (
          <button
            type="button"
            className={`hub-btn${importOpen ? ' is-active' : ''}`}
            data-testid="hub-import-toggle"
            aria-expanded={!!importOpen}
            onClick={onToggleImport}
          >
            {importOpen ? 'Hide importer' : 'Import .md skill…'}
          </button>
        ) : null}
        <a
          href={OARA_HUB_URL}
          target="_blank"
          rel="noreferrer"
          className="hub-link-btn"
          data-testid="hub-browse-link"
          title={`Open ${OARA_HUB_URL} in your browser`}
        >
          <span>Browse OAra Hub</span>
          <Icon name="popout" size={11} />
        </a>
      </div>
    </div>
  )
}

export function SkillImportCard({
  onStaged,
  onClose
}: {
  onStaged?: () => void
  onClose?: () => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [loaded, setLoaded] = useState<LoadedSkill | null>(null)
  const [parseErr, setParseErr] = useState<string | null>(null)
  const [expectedHash, setExpectedHash] = useState('')
  const [previewMode, setPreviewMode] = useState<'rendered' | 'source'>('rendered')
  const [busy, setBusy] = useState(false)
  const [stagedNote, setStagedNote] = useState<string | null>(null)
  const [stageErr, setStageErr] = useState<{ text: string; daemonTooOld: boolean; manualPath: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const inspectFile = async (file: File): Promise<void> => {
    setParseErr(null)
    setStagedNote(null)
    setStageErr(null)
    setCopied(false)
    try {
      const buf = await file.arrayBuffer()
      const text = new TextDecoder('utf-8', { fatal: false }).decode(buf)
      const res = parseImportedSkill(file.name, text, buf.byteLength)
      if (!res.ok) {
        setLoaded(null)
        setParseErr(res.error)
        return
      }
      const digest = await crypto.subtle.digest('SHA-256', buf)
      const sha256 = bytesToHex(new Uint8Array(digest))
      setLoaded({ parsed: res.skill, sha256 })
      setExpectedHash(res.skill.declaredSha256 ?? '')
      setPreviewMode('rendered')
    } catch {
      setLoaded(null)
      setParseErr('Could not read that file locally.')
    }
  }

  const onDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (file) void inspectFile(file)
  }

  const checksumState = loaded ? verifySkillChecksum(loaded.sha256, expectedHash) : 'unverified'
  const stageDisabled = !loaded || busy || checksumState === 'mismatch' || checksumState === 'invalid'

  const stage = async (): Promise<void> => {
    if (!loaded || stageDisabled) return
    const b = window.beacon
    if (!b) return
    setBusy(true)
    setStageErr(null)
    setStagedNote(null)
    try {
      const body = skillDraftImportBody(loaded.parsed, loaded.sha256)
      await b.daemon.write(SKILL_DRAFT_IMPORT_PATH, body, 'POST')
      setStagedNote(`Staged "${loaded.parsed.name}" as a pending draft for review.`)
      onStaged?.()
    } catch (e) {
      setStageErr(importSkillErrorCopy(e, loaded.parsed.name))
    } finally {
      setBusy(false)
    }
  }

  const copyHash = (): void => {
    if (!loaded) return
    void navigator.clipboard?.writeText(loaded.sha256).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    }).catch(() => undefined)
  }

  return (
    <section className="hub-import-card" data-testid="skill-import-card" aria-label="Import local Markdown skill">
      <div className="hub-import-head">
        <span className="hub-import-title">Import local Markdown skill</span>
        {onClose ? (
          <button type="button" className="hub-btn" onClick={onClose} aria-label="Close skill importer">
            Close
          </button>
        ) : null}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".md,.markdown,text/markdown"
        style={{ display: 'none' }}
        data-testid="skill-import-input"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void inspectFile(f)
          e.target.value = ''
        }}
      />

      <div
        className={`hub-dropzone${dragging ? ' is-drag' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <span className="hub-dropzone-text">
          Drop a downloaded <code className="hub-code">.md</code> skill file here, or choose one from disk. Verified locally before staging.
        </span>
        <button type="button" className="hub-btn" onClick={() => fileRef.current?.click()}>
          Choose .md file…
        </button>
      </div>

      {parseErr ? (
        <div className="hub-alert is-err" role="alert" data-testid="skill-import-error">
          {parseErr}
        </div>
      ) : null}

      {loaded ? (
        <div className="hub-review" data-testid="skill-import-review">
          <div className="hub-review-meta">
            <div className="hub-review-name-row">
              <strong className="hub-review-name">{loaded.parsed.name}</strong>
              {loaded.parsed.version ? <span className="hub-tag">v{loaded.parsed.version}</span> : null}
              <span className="hub-tag">{loaded.parsed.filename}</span>
              <span className="hub-tag">{fmtBytes(loaded.parsed.byteLength)}</span>
            </div>
            {loaded.parsed.description ? <div className="hub-review-desc">{loaded.parsed.description}</div> : null}
          </div>

          <div className="hub-hash-box">
            <div className="hub-hash-row">
              <span className="hub-hash-label">SHA-256</span>
              <code className="hub-hash-val" data-testid="skill-import-sha256">
                {loaded.sha256}
              </code>
              <button type="button" className="hub-btn" onClick={copyHash}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="hub-verify-row">
              <input
                type="text"
                value={expectedHash}
                onChange={(e) => setExpectedHash(e.target.value)}
                placeholder="Optional: paste SHA-256 from oara.ai/hub to verify"
                className="hub-verify-input"
                aria-label="Expected OAra Hub SHA-256 checksum"
                data-testid="skill-import-expected-hash"
                spellCheck={false}
              />
              {checksumState === 'match' ? (
                <span className="hub-verify-badge is-ok" data-testid="skill-hash-status">
                  Checksum matches
                </span>
              ) : checksumState === 'mismatch' ? (
                <span className="hub-verify-badge is-err" data-testid="skill-hash-status">
                  Checksum mismatch
                </span>
              ) : checksumState === 'invalid' ? (
                <span className="hub-verify-badge is-warn" data-testid="skill-hash-status">
                  Need 64-char hex
                </span>
              ) : (
                <span className="hub-verify-badge" data-testid="skill-hash-status">
                  Not compared
                </span>
              )}
            </div>
          </div>

          <div className="hub-preview-head">
            <span className="hub-hash-label">Inspect instructions</span>
            <div className="hub-seg" role="group" aria-label="Imported skill preview mode">
              <button
                type="button"
                className={`hub-seg-btn${previewMode === 'rendered' ? ' is-active' : ''}`}
                aria-pressed={previewMode === 'rendered'}
                onClick={() => setPreviewMode('rendered')}
              >
                Rendered
              </button>
              <button
                type="button"
                className={`hub-seg-btn${previewMode === 'source' ? ' is-active' : ''}`}
                aria-pressed={previewMode === 'source'}
                onClick={() => setPreviewMode('source')}
              >
                Source
              </button>
            </div>
          </div>

          <div className="hub-preview-body">
            {previewMode === 'rendered' ? (
              <WikiPageBody content={loaded.parsed.raw} />
            ) : (
              <pre className="hub-preview-pre">{loaded.parsed.raw}</pre>
            )}
          </div>

          <div className="hub-stage-row">
            <button
              type="button"
              className="hub-stage-btn"
              data-testid="skill-import-stage"
              disabled={stageDisabled}
              onClick={() => void stage()}
            >
              {busy ? 'Staging…' : 'Stage as Draft'}
            </button>
            <span className="hub-stage-hint">
              Stages into Prometheus&apos;s SkillDraftStore for review — never auto-activates.
            </span>
          </div>

          {stagedNote ? (
            <div className="hub-alert is-ok" role="status" data-testid="skill-import-success">
              {stagedNote}
            </div>
          ) : null}

          {stageErr ? (
            <div className={`hub-alert ${stageErr.daemonTooOld ? 'is-warn' : 'is-err'}`} role="alert" data-testid="skill-import-stage-error">
              <div>{stageErr.text}</div>
              {stageErr.daemonTooOld ? (
                <div className="hub-fallback-row">
                  <code className="hub-code">{stageErr.manualPath}</code>
                  <button
                    type="button"
                    className="hub-btn"
                    onClick={() => void navigator.clipboard?.writeText(loaded.parsed.raw).catch(() => undefined)}
                  >
                    Copy Markdown
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
