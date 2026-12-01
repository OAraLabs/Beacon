import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import {
  SOUL_MAX_BYTES,
  SOUL_PATH,
  parseSoul,
  parseSoulSaved,
  soulBaseRev,
  soulConflictSentence,
  soulOutgoing,
  soulUsesCrlf,
  soulDraftProblem,
  soulEdited,
  soulFaithful,
  soulEmptyLine,
  soulFromError,
  soulPutBody,
  soulSaveRefusal,
  soulSaveSentence,
  soulSavedSentence,
  soulSentence,
  soulShown,
  soulSize,
  soulUtf8Bytes,
  type SoulAnswer,
  type SoulDocument
} from '@shared/soul'

/**
 * Soul: the persona (SOUL.md) Prometheus puts into every prompt.
 * It asks for itself, so a statement the daemon makes about the file (missing, a link, too large,
 * unreadable, no such route) is shown as a plain sentence and not swallowed as "no data".
 * The text is shown as TEXT, never as markup: these are the agent's own instructions.
 *
 * Editing (Prometheus PR 986): offered only when the read carried a `rev`, which is how a Prometheus
 * that can save the persona says so; the tab is owner-only, and the daemon refuses anyone else. Edit
 * (or Create persona, when there is none), then Save asks once more before replacing the file. A save
 * names the rev it started from, so a change made elsewhere meanwhile is refused, never overwritten:
 * the draft stays and the current version is shown beside it.
 */

type Edit = {
  draft: string
  /** The rev this draft replaces ("" to create). */
  baseRev: string
  confirming: boolean
  saving: boolean
  error: string | null
  /** After a conflict: the version saved elsewhere, to read before saving over it. */
  latest: SoulDocument | null
  /** The file used CRLF line endings: the draft is sent with them, not the text field's LF. */
  crlf: boolean
}

const btn: CSSProperties = { fontSize: 12, padding: '4px 10px', borderRadius: 6, border: '1px solid var(--c-line)', background: 'var(--c-base)', color: 'var(--c-text)', cursor: 'pointer' }
const primary: CSSProperties = { ...btn, borderColor: 'var(--c-arc)', background: 'var(--c-inset)' }
/** A button that can be disabled carries the look of it: dimmed, no pointer. */
const btnOf = (disabled: boolean, base: CSSProperties = btn): CSSProperties => ({ ...base, opacity: disabled ? 0.5 : 1, cursor: disabled ? 'default' : 'pointer' })
const pre: CSSProperties = { margin: 0, padding: 12, borderRadius: 8, border: '1px solid var(--c-line)', background: 'var(--c-base)', color: 'var(--c-text)', fontFamily: 'var(--font-mono, ui-monospace, Menlo, monospace)', fontSize: 12, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' }

export function SoulTab() {
  const [answer, setAnswer] = useState<SoulAnswer | null>(null)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /** Set when a save found no write route after all: editing is withdrawn for this visit. */
  const [writeGone, setWriteGone] = useState(false)
  const load = useCallback((): (() => void) => {
    let alive = true
    const b = window.beacon
    if (!b) {
      setAnswer({ kind: 'failed' })
      return () => undefined
    }
    void b.daemon.get(SOUL_PATH).then(
      (body) => alive && setAnswer(parseSoul(body)),
      (e) => alive && setAnswer(soulFromError(e))
    )
    return () => {
      alive = false
    }
  }, [])
  useEffect(() => load(), [load])

  // A document is edited only once its text is known to be the file byte for byte (see soulFaithful): a file with bytes
  // that are not UTF-8 arrives with replacement characters, and saving it would write them over the original.
  const [faithful, setFaithful] = useState<boolean | null>(null)
  useEffect(() => {
    setFaithful(null)
    if (answer?.kind !== 'document' || answer.document.rev === null) return
    let alive = true
    void soulFaithful(answer.document).then(
      (ok) => alive && setFaithful(ok),
      () => alive && setFaithful(false)
    )
    return () => {
      alive = false
    }
  }, [answer])
  const baseRev = answer && !writeGone ? soulBaseRev(answer) : null
  const notText = answer?.kind === 'document' && baseRev !== null && faithful === false
  const editable = baseRev !== null && (answer?.kind !== 'document' || faithful === true)

  const start = (): void => {
    if (!answer || baseRev === null) return
    setNotice(null)
    const original = answer.kind === 'document' ? answer.document.content : ''
    setEdit({ draft: original, baseRev, confirming: false, saving: false, error: null, latest: null, crlf: soulUsesCrlf(original) })
  }

  const save = async (): Promise<void> => {
    const b = window.beacon
    if (!b || !edit) return
    setEdit({ ...edit, saving: true, error: null })
    try {
      const saved = parseSoulSaved(await b.daemon.write(SOUL_PATH, soulPutBody(soulOutgoing(edit.draft, edit.crlf), edit.baseRev), 'PUT'))
      setEdit(null)
      setNotice(saved ? soulSavedSentence(saved) : 'Saved. It applies after Prometheus restarts.')
      setAnswer(null)
      load()
    } catch (e) {
      const refusal = soulSaveRefusal(e)
      if (refusal.kind === 'unsupported') {
        setWriteGone(true)
        setEdit(null)
        setNotice(soulSaveSentence(refusal))
        return
      }
      if (refusal.kind === 'conflict') {
        // Read what is there now, so the person sees it before saving over it. The next save may name the new rev ONLY
        // when Beacon has that version to show (or knows the file is gone); if the read fails, the old rev stays, so the
        // next save is refused again and reads again, rather than replacing a version nobody has seen.
        let latest: SoulDocument | null = null
        let nextRev = edit.baseRev
        let read: 'shown' | 'gone' | 'unread' = 'unread'
        try {
          const now = parseSoul(await b.daemon.get(SOUL_PATH))
          if (now.kind === 'document' && now.document.rev !== null) {
            latest = now.document
            nextRev = now.document.rev
            read = 'shown'
          }
        } catch (err) {
          const now = soulFromError(err)
          if (now.kind === 'noPersona' && now.rev === '') {
            nextRev = ''
            read = 'gone'
          }
        }
        setEdit({ ...edit, saving: false, confirming: false, error: soulConflictSentence(read), latest, baseRev: nextRev })
        return
      }
      setEdit({ ...edit, saving: false, confirming: false, error: soulSaveSentence(refusal) })
    }
  }

  if (!answer) return <div style={{ color: 'var(--c-text-dim)', fontSize: 13 }}>Loading…</div>

  if (edit) {
    const outgoing = soulOutgoing(edit.draft, edit.crlf)
    const problem = soulDraftProblem(outgoing)
    const bytes = soulUtf8Bytes(outgoing)
    const creating = edit.baseRev === ''
    return (
      <div data-testid="soul-editor" style={{ maxWidth: 760 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 6 }}>
          <span style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: 'var(--track-caps)', color: 'var(--c-text-faint)' }}>
            {creating ? 'New persona' : 'Editing the persona'}
          </span>
          <span data-testid="soul-draft-size" style={{ fontSize: 11, color: problem ? 'var(--c-err)' : 'var(--c-text-dim)' }}>
            {soulSize(bytes)} of {soulSize(SOUL_MAX_BYTES, true)}
          </span>
        </div>
        <textarea
          data-testid="soul-draft"
          value={edit.draft}
          disabled={edit.saving}
          spellCheck={false}
          onChange={(e) => setEdit({ ...edit, draft: e.target.value, confirming: false })}
          placeholder="Who the assistant is and how it should work: Prometheus puts this into every prompt."
          style={{ ...pre, width: '100%', minHeight: 320, resize: 'vertical', boxSizing: 'border-box' }}
        />
        {problem ? <div style={{ fontSize: 12, color: 'var(--c-err)', marginTop: 6 }}>{problem}</div> : null}
        {edit.error ? (
          <div data-testid="soul-save-error" role="alert" style={{ fontSize: 12, color: 'var(--c-err)', marginTop: 8, lineHeight: 1.5 }}>
            {edit.error}
          </div>
        ) : null}
        {edit.latest ? (
          <details open style={{ marginTop: 8 }}>
            <summary style={{ fontSize: 12, color: 'var(--c-text-dim)', cursor: 'pointer' }}>
              The current version ({soulSize(edit.latest.bytes)}, {soulEdited(edit.latest.modifiedAt).toLowerCase()})
            </summary>
            <pre data-testid="soul-latest" style={{ ...pre, marginTop: 6, maxHeight: 240, overflow: 'auto' }}>
              {soulShown(edit.latest).text}
            </pre>
          </details>
        ) : null}
        {edit.confirming ? (
          <div data-testid="soul-confirm" style={{ marginTop: 10, padding: 10, borderRadius: 8, border: '1px solid var(--c-line)', background: 'var(--c-inset)', fontSize: 12, lineHeight: 1.5 }}>
            {creating
              ? 'Create the persona? Prometheus puts it into every prompt, from its next restart.'
              : 'Replace the persona? Prometheus puts it into every prompt, from its next restart. The current version is kept as a backup beside it.'}
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button data-testid="soul-confirm-save" style={btnOf(edit.saving, primary)} disabled={edit.saving} onClick={() => void save()}>
                {edit.saving ? 'Saving…' : creating ? 'Create' : 'Replace'}
              </button>
              <button style={btnOf(edit.saving)} disabled={edit.saving} onClick={() => setEdit({ ...edit, confirming: false })}>
                Keep editing
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button data-testid="soul-save" style={btnOf(problem !== null || edit.saving, primary)} disabled={problem !== null || edit.saving} onClick={() => setEdit({ ...edit, confirming: true, error: edit.latest ? edit.error : null })}>
              Save…
            </button>
            <button data-testid="soul-cancel" style={btnOf(edit.saving)} disabled={edit.saving} onClick={() => setEdit(null)}>
              Cancel
            </button>
          </div>
        )}
      </div>
    )
  }

  const sentence = soulSentence(answer)
  const noticeLine = notice ? (
    <div data-testid="soul-notice" role="status" style={{ fontSize: 12, color: 'var(--c-text)', marginBottom: 10, lineHeight: 1.5 }}>
      {notice}
    </div>
  ) : null
  if (answer.kind !== 'document') {
    return (
      <div data-testid="soul-statement" style={{ maxWidth: 560, color: 'var(--c-text-dim)', fontSize: 13, lineHeight: 1.5 }}>
        {noticeLine}
        {sentence}
        {answer.kind === 'noPersona' && editable ? (
          <div style={{ marginTop: 8 }}>
            <button data-testid="soul-create" style={primary} onClick={start}>
              Create persona
            </button>
          </div>
        ) : null}
        {answer.kind === 'failed' ? (
          <div style={{ marginTop: 8 }}>
            <button
              onClick={() => {
                setAnswer(null)
                load()
              }}
              style={btn}
            >
              Try again
            </button>
          </div>
        ) : null}
      </div>
    )
  }
  const d = answer.document
  const empty = soulEmptyLine(d)
  const shown = soulShown(d)
  return (
    <div data-testid="soul" style={{ maxWidth: 760 }}>
      {noticeLine}
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 4 }}>
        <span style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: 'var(--track-caps)', color: 'var(--c-text-faint)' }}>Persona</span>
        <span data-testid="soul-size" style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>
          {soulSize(d.bytes)}
        </span>
        {editable ? (
          <button data-testid="soul-edit" style={{ ...btn, marginLeft: 'auto' }} onClick={start}>
            Edit
          </button>
        ) : null}
      </div>
      <div data-testid="soul-edited" style={{ fontSize: 12, color: 'var(--c-text-dim)', marginBottom: 10 }}>
        {soulEdited(d.modifiedAt)}. This is the file Prometheus puts into every prompt.
      </div>
      {empty ? (
        <div data-testid="soul-empty" style={{ fontSize: 13, fontStyle: 'italic', color: 'var(--c-text-faint)' }}>
          {empty}
        </div>
      ) : (
        <>
          <pre data-testid="soul-text" style={pre}>
            {shown.text}
          </pre>
          {shown.note ? <div style={{ fontSize: 12, color: 'var(--c-text-dim)', marginTop: 6 }}>{shown.note}</div> : null}
        </>
      )}
      {editable || (baseRev !== null && faithful === null) ? null : (
        <div data-testid="soul-readonly" style={{ fontSize: 12, fontStyle: 'italic', color: 'var(--c-text-faint)', marginTop: 10 }}>
          {notText
            ? "Read-only here. The persona file holds bytes that aren't UTF-8 text, or mixed line endings, so saving it from Beacon would change them. Edit it by hand."
            : "Read-only. This Prometheus can't change its persona from Beacon."}
        </div>
      )}
    </div>
  )
}
