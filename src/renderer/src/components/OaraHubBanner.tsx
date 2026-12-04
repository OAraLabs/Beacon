import { useRef, useState, type DragEvent } from 'react'
import {
  bytesToHex,
  importSkillErrorCopy,
  OARA_HUB_URL,
  parseImportedSkill,
  parsePastedSkill,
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
// and importing `.md` skills (single file, multi-file Pack drop, or raw pasted Markdown) computes
// SHA-256 locally via WebCrypto, optionally checks against a pasted Hub hash, and stages into
// Prometheus's two-tier SkillDraftStore (POST /api/learning/skill-drafts) only on explicit action.

interface LoadedSkill {
  id: string
  parsed: ParsedImportedSkill
  sha256: string
  expectedHash: string
  staged: boolean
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
  const [inputMode, setInputMode] = useState<'files' | 'paste'>('files')
  const [pasteText, setPasteText] = useState('')
  const [dragging, setDragging] = useState(false)
  const [items, setItems] = useState<LoadedSkill[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [parseErr, setParseErr] = useState<string | null>(null)
  const [previewMode, setPreviewMode] = useState<'rendered' | 'source'>('rendered')
  const [busy, setBusy] = useState(false)
  const [stagedNote, setStagedNote] = useState<string | null>(null)
  const [stageErr, setStageErr] = useState<{ text: string; daemonTooOld: boolean; manualPath: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const loaded = items.find((x) => x.id === selectedId) ?? items[0] ?? null

  const inspectFiles = async (fileList: FileList | File[]): Promise<void> => {
    const files = Array.from(fileList)
    if (files.length === 0) return
    setParseErr(null)
    setStagedNote(null)
    setStageErr(null)
    setCopied(false)

    const next: LoadedSkill[] = []
    const errors: string[] = []
    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      try {
        const buf = await file.arrayBuffer()
        const text = new TextDecoder('utf-8', { fatal: false }).decode(buf)
        const res = parseImportedSkill(file.name, text, buf.byteLength)
        if (!res.ok) {
          errors.push(`${file.name}: ${res.error}`)
          continue
        }
        const digest = await crypto.subtle.digest('SHA-256', buf)
        const sha256 = bytesToHex(new Uint8Array(digest))
        next.push({
          id: `${file.name}:${sha256.slice(0, 12)}:${i}`,
          parsed: res.skill,
          sha256,
          expectedHash: res.skill.declaredSha256 ?? '',
          staged: false
        })
      } catch {
        errors.push(`${file.name}: Could not read that file locally.`)
      }
    }

    if (next.length > 0) {
      setItems(next)
      setSelectedId(next[0].id)
      setPreviewMode('rendered')
    } else {
      setItems([])
      setSelectedId(null)
    }
    if (errors.length > 0) {
      setParseErr(errors.join(' · '))
    }
  }

  const inspectPasted = async (): Promise<void> => {
    setParseErr(null)
    setStagedNote(null)
    setStageErr(null)
    setCopied(false)
    const res = parsePastedSkill(pasteText)
    if (!res.ok) {
      setItems([])
      setSelectedId(null)
      setParseErr(res.error)
      return
    }
    const bytes = new TextEncoder().encode(pasteText)
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    const sha256 = bytesToHex(new Uint8Array(digest))
    const entry: LoadedSkill = {
      id: `pasted:${sha256.slice(0, 12)}`,
      parsed: res.skill,
      sha256,
      expectedHash: res.skill.declaredSha256 ?? '',
      staged: false
    }
    setItems([entry])
    setSelectedId(entry.id)
    setPreviewMode('rendered')
  }

  const onDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    setDragging(false)
    if (e.dataTransfer.files?.length) void inspectFiles(e.dataTransfer.files)
  }

  const updateExpectedHash = (id: string, val: string): void => {
    setItems((prev) => prev.map((x) => (x.id === id ? { ...x, expectedHash: val } : x)))
  }

  const checksumState = loaded ? verifySkillChecksum(loaded.sha256, loaded.expectedHash) : 'unverified'
  const anyChecksumBlocked = items.some((x) => {
    const st = verifySkillChecksum(x.sha256, x.expectedHash)
    return st === 'mismatch' || st === 'invalid'
  })
  const pendingItems = items.filter((x) => !x.staged)
  const stageDisabled = pendingItems.length === 0 || busy || anyChecksumBlocked

  const stageItems = async (): Promise<void> => {
    if (stageDisabled) return
    const b = window.beacon
    if (!b) return
    setBusy(true)
    setStageErr(null)
    setStagedNote(null)
    let okCount = 0
    for (const item of pendingItems) {
      try {
        const body = skillDraftImportBody(item.parsed, item.sha256)
        await b.daemon.write(SKILL_DRAFT_IMPORT_PATH, body, 'POST')
        okCount++
        setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, staged: true } : x)))
      } catch (e) {
        setStageErr(importSkillErrorCopy(e, item.parsed.name))
        break
      }
    }
    if (okCount > 0) {
      setStagedNote(
        okCount === 1
          ? `Staged "${pendingItems[0].parsed.name}" as a pending draft for review.`
          : `Staged ${okCount} skills as pending drafts for review.`
      )
      onStaged?.()
    }
    setBusy(false)
  }

  const copyHash = (): void => {
    if (!loaded) return
    void navigator.clipboard
      ?.writeText(loaded.sha256)
      .then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1800)
      })
      .catch(() => undefined)
  }

  return (
    <section className="hub-import-card" data-testid="skill-import-card" aria-label="Import local Markdown skill">
      <div className="hub-import-head">
        <span className="hub-import-title">Import Markdown skill</span>
        <div className="hub-banner-actions">
          <div className="hub-seg" role="tablist" aria-label="Skill import input method">
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === 'files'}
              className={`hub-seg-btn${inputMode === 'files' ? ' is-active' : ''}`}
              data-testid="hub-mode-files"
              onClick={() => setInputMode('files')}
            >
              Files
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === 'paste'}
              className={`hub-seg-btn${inputMode === 'paste' ? ' is-active' : ''}`}
              data-testid="hub-mode-paste"
              onClick={() => setInputMode('paste')}
            >
              Paste Markdown
            </button>
          </div>
          {onClose ? (
            <button type="button" className="hub-btn" onClick={onClose} aria-label="Close skill importer">
              Close
            </button>
          ) : null}
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        multiple
        accept=".md,.markdown,text/markdown"
        style={{ display: 'none' }}
        data-testid="skill-import-input"
        onChange={(e) => {
          if (e.target.files?.length) void inspectFiles(e.target.files)
          e.target.value = ''
        }}
      />

      {inputMode === 'files' ? (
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
            Drop one or more <code className="hub-code">.md</code> skill files (or a whole Pack), or choose from disk. Verified locally before staging.
          </span>
          <button type="button" className="hub-btn" onClick={() => fileRef.current?.click()}>
            Choose .md file(s)…
          </button>
        </div>
      ) : (
        <div className="hub-paste-box">
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={'---\nname: my-skill\ndescription: Paste raw SKILL.md Markdown from OAra Hub or GitHub…\n---\n\n# My Skill'}
            className="hub-paste-area"
            rows={5}
            aria-label="Paste raw Markdown skill content"
            data-testid="skill-paste-input"
            spellCheck={false}
          />
          <div className="hub-stage-row">
            <button
              type="button"
              className="hub-btn"
              data-testid="skill-paste-inspect"
              disabled={!pasteText.trim()}
              onClick={() => void inspectPasted()}
            >
              Inspect pasted skill
            </button>
            <span className="hub-stage-hint">Computes SHA-256 locally and previews instructions before staging.</span>
          </div>
        </div>
      )}

      {parseErr ? (
        <div className="hub-alert is-err" role="alert" data-testid="skill-import-error">
          {parseErr}
        </div>
      ) : null}

      {items.length > 1 ? (
        <div className="hub-file-pills" role="tablist" aria-label="Loaded skill files" data-testid="skill-import-batch-list">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={loaded?.id === item.id}
              className={`hub-file-pill${loaded?.id === item.id ? ' is-active' : ''}${item.staged ? ' is-staged' : ''}`}
              onClick={() => setSelectedId(item.id)}
            >
              <span>{item.parsed.name}</span>
              {item.staged ? <span className="hub-pill-check">✓</span> : null}
            </button>
          ))}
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
              {loaded.staged ? <span className="hub-verify-badge is-ok">Staged</span> : null}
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
                value={loaded.expectedHash}
                onChange={(e) => updateExpectedHash(loaded.id, e.target.value)}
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
              onClick={() => void stageItems()}
            >
              {busy
                ? 'Staging…'
                : pendingItems.length === 0
                  ? 'Staged'
                  : pendingItems.length === 1
                    ? 'Stage as Draft'
                    : `Stage all ${pendingItems.length} as Drafts`}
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
