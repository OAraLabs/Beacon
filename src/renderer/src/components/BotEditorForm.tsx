import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { isAuthError } from '@shared/daemon-api'
import {
  BOTS_LIST_PATH,
  BOT_PROFILE_SUGGESTIONS,
  INTERNET_FACING_ALLOWED_PROFILES,
  botDetailPath,
  buildBotPayload,
  parseBotConfirmChallenge,
  parseBotErrorMessage,
  parseBotSummary,
  validateBotFormDraft,
  type BotConfirmChallengeDTO,
  type BotDeployment,
  type BotFormDraft,
  type BotFormRoutine,
  type BotMemoryMode,
  type BotSummaryDTO
} from '@shared/bots'

// Owner-only Create / Edit declarative Bot manifest form (WP-X.48 Phase 3 Sprint 2).
// Writes POST /api/bots or PUT /api/bots/{id}. On power-widening edits, Prometheus answers
// HTTP 409 with confirm_token + reasons; this form displays every reason verbatim and
// requires an explicit confirmation click bound to that exact pending payload.

const cardStyle: CSSProperties = {
  background: 'var(--c-surface)',
  border: '1px solid var(--c-border)',
  borderRadius: 10,
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 14
}

const sectionTitleStyle: CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: 'var(--c-text-faint)',
  margin: 0
}

const labelStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  fontSize: 12,
  color: 'var(--c-text-dim)'
}

const monoStyle: CSSProperties = {
  fontFamily: 'var(--font-mono)',
  fontSize: 12
}

function fieldStyle(disabled: boolean, mono = false): CSSProperties {
  return {
    padding: '6px 9px',
    borderRadius: 6,
    border: '1px solid var(--c-border)',
    background: disabled ? 'var(--c-bg)' : 'var(--c-raise)',
    color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
    fontFamily: mono ? 'var(--font-mono)' : 'inherit',
    fontSize: 12,
    width: '100%',
    boxSizing: 'border-box',
    cursor: disabled ? 'not-allowed' : 'text'
  }
}

function selectStyle(disabled: boolean): CSSProperties {
  return {
    padding: '6px 9px',
    borderRadius: 6,
    border: '1px solid var(--c-border)',
    background: disabled ? 'var(--c-bg)' : 'var(--c-raise)',
    color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
    font: 'inherit',
    fontSize: 12,
    width: '100%',
    boxSizing: 'border-box',
    cursor: disabled ? 'not-allowed' : 'pointer'
  }
}

function btnStyle(disabled: boolean, variant: 'default' | 'primary' | 'danger' = 'default'): CSSProperties {
  if (disabled) {
    return {
      fontSize: 12,
      fontWeight: 500,
      padding: '6px 12px',
      borderRadius: 6,
      border: '1px solid var(--c-border)',
      background: 'var(--c-surface)',
      color: 'var(--c-text-faint)',
      cursor: 'not-allowed',
      font: 'inherit'
    }
  }
  if (variant === 'danger') {
    return {
      fontSize: 12,
      fontWeight: 500,
      padding: '6px 12px',
      borderRadius: 6,
      border: '1px solid var(--c-err)',
      background: 'var(--c-err-soft)',
      color: 'var(--c-err)',
      cursor: 'pointer',
      font: 'inherit'
    }
  }
  if (variant === 'primary') {
    return {
      fontSize: 12,
      fontWeight: 600,
      padding: '6px 12px',
      borderRadius: 6,
      border: '1px solid var(--c-accent)',
      background: 'var(--c-accent-soft)',
      color: 'var(--c-accent)',
      cursor: 'pointer',
      font: 'inherit'
    }
  }
  return {
    fontSize: 12,
    fontWeight: 500,
    padding: '6px 12px',
    borderRadius: 6,
    border: '1px solid var(--c-border-strong)',
    background: 'var(--c-raise)',
    color: 'var(--c-text)',
    cursor: 'pointer',
    font: 'inherit'
  }
}

interface PendingWideningConfirm {
  botId: string
  payload: Record<string, unknown>
  challenge: BotConfirmChallengeDTO
}

export function BotEditorForm({
  mode,
  initialDraft,
  onSaved,
  onCancel,
  onAuthError
}: {
  mode: 'create' | 'edit'
  initialDraft: BotFormDraft
  onSaved: (bot: BotSummaryDTO, notice: string) => void
  onCancel: () => void
  onAuthError: () => void
}) {
  const [draft, setDraft] = useState<BotFormDraft>(initialDraft)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pendingConfirm, setPendingConfirm] = useState<PendingWideningConfirm | null>(null)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const patch = useCallback((next: Partial<BotFormDraft>) => {
    setDraft((prev) => ({ ...prev, ...next }))
    // Any form edit invalidates a prior server confirm_token (tokens bind the canonical payload digest).
    setPendingConfirm(null)
    setError(null)
  }, [])

  const onExposureChange = useCallback((exposure: 'internal' | 'internet-facing') => {
    setDraft((prev) => {
      const nextMemory: BotMemoryMode = exposure === 'internet-facing' ? 'isolated' : prev.memory
      const nextProfile =
        exposure === 'internet-facing' &&
        !(INTERNET_FACING_ALLOWED_PROFILES as readonly string[]).includes(prev.profile.trim())
          ? 'minimal'
          : prev.profile
      return { ...prev, exposure, memory: nextMemory, profile: nextProfile }
    })
    setPendingConfirm(null)
    setError(null)
  }, [])

  const addRoutine = useCallback(() => {
    setDraft((prev) => {
      const used = new Set(prev.routines.map((r) => r.id.trim()))
      let idx = prev.routines.length + 1
      while (used.has(`routine-${idx}`)) idx++
      return {
        ...prev,
        routines: [...prev.routines, { id: `routine-${idx}`, schedule: '0 9 * * *', prompt: '', enabled: true }]
      }
    })
    setPendingConfirm(null)
    setError(null)
  }, [])

  const updateRoutine = useCallback((idx: number, next: Partial<BotFormRoutine>) => {
    setDraft((prev) => ({
      ...prev,
      routines: prev.routines.map((r, i) => (i === idx ? { ...r, ...next } : r))
    }))
    setPendingConfirm(null)
    setError(null)
  }, [])

  const removeRoutine = useCallback((idx: number) => {
    setDraft((prev) => ({
      ...prev,
      routines: prev.routines.filter((_, i) => i !== idx)
    }))
    setPendingConfirm(null)
    setError(null)
  }, [])

  const submit = useCallback(
    async (confirmed?: PendingWideningConfirm) => {
      const soulOpts = { initialSoulText: initialDraft.soulText }
      if (!confirmed) {
        const validationErr = validateBotFormDraft(draft, mode, soulOpts)
        if (validationErr) {
          setError(validationErr)
          return
        }
      }
      setSaving(true)
      setError(null)
      const targetId = confirmed ? confirmed.botId : draft.id.trim().toLowerCase()
      const basePayload = confirmed ? confirmed.payload : buildBotPayload(draft, mode, soulOpts)
      const body = confirmed
        ? {
            ...basePayload,
            confirm: true,
            ...(confirmed.challenge.confirm_token ? { confirm_token: confirmed.challenge.confirm_token } : {})
          }
        : basePayload

      try {
        const raw = (await window.beacon.daemon.write(
          mode === 'create' ? BOTS_LIST_PATH : botDetailPath(targetId),
          body,
          mode === 'create' ? 'POST' : 'PUT'
        )) as { bot?: unknown; widening_confirmed?: string[] } | null
        if (!aliveRef.current) return
        const saved = parseBotSummary(raw?.bot)
        if (!saved) throw new Error('Unexpected response while saving bot manifest')
        setPendingConfirm(null)
        const msg =
          mode === 'create'
            ? `Created bot ${saved.id}.`
            : confirmed
              ? `Updated bot ${saved.id} (power widening confirmed).`
              : `Updated bot ${saved.id}.`
        onSaved(saved, msg)
      } catch (err) {
        if (!aliveRef.current) return
        if (isAuthError(err)) {
          onAuthError()
          return
        }
        const challenge = mode === 'edit' ? parseBotConfirmChallenge(err) : null
        if (challenge) {
          setPendingConfirm({ botId: targetId, payload: basePayload, challenge })
          return
        }
        setPendingConfirm(null)
        setError(parseBotErrorMessage(err))
      } finally {
        if (aliveRef.current) setSaving(false)
      }
    },
    [draft, initialDraft.soulText, mode, onAuthError, onSaved]
  )

  const internetFacing = draft.exposure === 'internet-facing'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
            {mode === 'create' ? 'New bot' : `Edit bot: ${initialDraft.id}`}
          </h3>
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
            Validated by Prometheus and written atomically (0600) inside the bot&apos;s own folder.
          </div>
        </div>
        <button type="button" disabled={saving} style={btnStyle(saving)} onClick={onCancel}>
          Cancel
        </button>
      </div>

      {error && (
        <div
          role="alert"
          style={{
            padding: '9px 12px',
            borderRadius: 8,
            border: '1px solid var(--c-err)',
            background: 'var(--c-err-soft)',
            color: 'var(--c-err)',
            fontSize: 12
          }}
        >
          {error}
        </div>
      )}

      {pendingConfirm && (
        <div
          role="alert"
          data-testid="bot-widening-confirm"
          style={{
            padding: 14,
            borderRadius: 10,
            border: '1px solid var(--c-amber)',
            background: 'var(--c-amber-soft)',
            color: 'var(--c-text)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-amber)' }}>
            Confirm power-widening changes for {pendingConfirm.botId}
          </div>
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
            Prometheus requires explicit confirmation because this edit widens the bot&apos;s capabilities,
            limits, or instructions:
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {pendingConfirm.challenge.reasons.map((reason, idx) => (
              <li key={`${idx}-${reason}`}>{reason}</li>
            ))}
          </ul>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              disabled={saving}
              style={btnStyle(saving, 'danger')}
              onClick={() => void submit(pendingConfirm)}
            >
              {saving ? 'Applying…' : 'Confirm & apply changes'}
            </button>
            <button
              type="button"
              disabled={saving}
              style={btnStyle(saving)}
              onClick={() => setPendingConfirm(null)}
            >
              Go back
            </button>
          </div>
        </div>
      )}

      <section style={cardStyle}>
        <h4 style={sectionTitleStyle}>Identity &amp; organization</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
          <label style={labelStyle}>
            <span>Bot ID (slug)</span>
            <input
              type="text"
              value={draft.id}
              disabled={mode === 'edit' || saving}
              placeholder="e.g. curator"
              style={fieldStyle(mode === 'edit' || saving, true)}
              onChange={(e) => patch({ id: e.target.value })}
            />
          </label>
          <label style={labelStyle}>
            <span>Display name</span>
            <input
              type="text"
              value={draft.name}
              disabled={saving}
              placeholder="e.g. Daily Curator"
              style={fieldStyle(saving)}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </label>
          <label style={labelStyle}>
            <span>Group (optional, display only)</span>
            <input
              type="text"
              value={draft.group}
              disabled={saving}
              placeholder="e.g. Research"
              style={fieldStyle(saving)}
              onChange={(e) => patch({ group: e.target.value })}
            />
          </label>
          <label style={labelStyle}>
            <span>Tags (comma-separated, display only)</span>
            <input
              type="text"
              value={draft.tagsText}
              disabled={saving}
              placeholder="e.g. digest, daily"
              style={fieldStyle(saving)}
              onChange={(e) => patch({ tagsText: e.target.value })}
            />
          </label>
        </div>
        <div style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
          Group and tags organize your roster visually only and have no security or permission effect.
        </div>
      </section>

      <section style={cardStyle}>
        <h4 style={sectionTitleStyle}>Persona (SOUL.md)</h4>
        <label style={labelStyle}>
          <span>Instructions / soul text</span>
          <textarea
            rows={4}
            value={draft.soulText}
            disabled={saving}
            placeholder={
              mode === 'edit' && !initialDraft.soulText.trim()
                ? 'Leave blank to keep the existing SOUL.md file unchanged, or enter new persona instructions…'
                : "Describe this bot's role, tone, and boundaries…"
            }
            style={{ ...fieldStyle(saving), resize: 'vertical', lineHeight: 1.5 }}
            onChange={(e) => patch({ soulText: e.target.value })}
          />
        </label>
      </section>

      <section style={cardStyle}>
        <h4 style={sectionTitleStyle}>Isolation &amp; security posture</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
          <label style={labelStyle}>
            <span>Deployment</span>
            <select
              value={draft.deployment}
              disabled={saving}
              style={selectStyle(saving)}
              onChange={(e) => patch({ deployment: (e.target.value === 'heavy' ? 'heavy' : 'light') as BotDeployment })}
            >
              <option value="light">Light · shared daemon</option>
              <option value="heavy">Heavy · dedicated</option>
            </select>
          </label>

          <label style={labelStyle}>
            <span>Exposure</span>
            <select
              value={draft.exposure}
              disabled={saving}
              style={selectStyle(saving)}
              onChange={(e) => onExposureChange(e.target.value === 'internet-facing' ? 'internet-facing' : 'internal')}
            >
              <option value="internal">Internal</option>
              <option value="internet-facing">Internet-facing</option>
            </select>
          </label>

          <label style={labelStyle}>
            <span>Memory access</span>
            <select
              value={internetFacing ? 'isolated' : draft.memory}
              disabled={saving || internetFacing}
              style={selectStyle(saving || internetFacing)}
              onChange={(e) => patch({ memory: (e.target.value === 'read_main' ? 'read_main' : 'isolated') as BotMemoryMode })}
            >
              <option value="isolated">Isolated (bot workspace only)</option>
              <option value="read_main">Read main memory (read-only)</option>
            </select>
          </label>

          <label style={labelStyle}>
            <span>Profile</span>
            <input
              type="text"
              list="bot-profile-options"
              value={draft.profile}
              disabled={saving}
              style={fieldStyle(saving, true)}
              onChange={(e) => patch({ profile: e.target.value })}
            />
            <datalist id="bot-profile-options">
              {(internetFacing ? INTERNET_FACING_ALLOWED_PROFILES : BOT_PROFILE_SUGGESTIONS).map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </label>
        </div>
        {internetFacing && (
          <div style={{ fontSize: 11, color: 'var(--c-amber)' }}>
            Internet-facing bots always use isolated memory and a restricted profile ({INTERNET_FACING_ALLOWED_PROFILES.join(', ')}).
          </div>
        )}
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--c-text)' }}>
          <input
            type="checkbox"
            checked={draft.enabled}
            disabled={saving}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
          <span>Enabled (allows manual runs and scheduled routines)</span>
        </label>
      </section>

      <section style={cardStyle}>
        <h4 style={sectionTitleStyle}>Model &amp; caps</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
          <label style={labelStyle}>
            <span>Backend</span>
            <input
              type="text"
              value={draft.modelBackend}
              disabled={saving}
              placeholder="local / anthropic / openai"
              style={fieldStyle(saving, true)}
              onChange={(e) => patch({ modelBackend: e.target.value })}
            />
          </label>
          <label style={labelStyle}>
            <span>Plan</span>
            <input
              type="text"
              value={draft.modelPlan}
              disabled={saving}
              placeholder="local / api"
              style={fieldStyle(saving, true)}
              onChange={(e) => patch({ modelPlan: e.target.value })}
            />
          </label>
          <label style={labelStyle}>
            <span>Model (optional)</span>
            <input
              type="text"
              value={draft.modelName}
              disabled={saving}
              placeholder="default for backend"
              style={fieldStyle(saving, true)}
              onChange={(e) => patch({ modelName: e.target.value })}
            />
          </label>
          <label style={labelStyle}>
            <span>Daily spend cap (USD)</span>
            <input
              type="number"
              min="0"
              step="0.25"
              value={draft.spendDailyUsd}
              disabled={saving}
              style={fieldStyle(saving, true)}
              onChange={(e) => patch({ spendDailyUsd: e.target.value })}
            />
          </label>
          <label style={labelStyle}>
            <span>Max turns / run</span>
            <input
              type="number"
              min="1"
              step="1"
              value={draft.maxTurnsPerRun}
              disabled={saving}
              style={fieldStyle(saving, true)}
              onChange={(e) => patch({ maxTurnsPerRun: e.target.value })}
            />
          </label>
        </div>
        <div style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
          Interactive-only plans are refused by Prometheus for bot manifests and scheduled routines.
        </div>
      </section>

      <section style={cardStyle}>
        <h4 style={sectionTitleStyle}>Tools &amp; additive extra-critical rules</h4>
        <label style={labelStyle}>
          <span>Allowed tools (comma-separated; leave blank for profile default)</span>
          <input
            type="text"
            value={draft.allowedToolsText}
            disabled={saving}
            placeholder="e.g. read_file, web_fetch"
            style={fieldStyle(saving, true)}
            onChange={(e) => patch({ allowedToolsText: e.target.value })}
          />
        </label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          <label style={labelStyle}>
            <span>Extra-critical tools</span>
            <input
              type="text"
              value={draft.extraCriticalToolsText}
              disabled={saving}
              placeholder="e.g. web_post"
              style={fieldStyle(saving, true)}
              onChange={(e) => patch({ extraCriticalToolsText: e.target.value })}
            />
          </label>
          <label style={labelStyle}>
            <span>Extra-critical commands</span>
            <input
              type="text"
              value={draft.extraCriticalCommandsText}
              disabled={saving}
              placeholder="e.g. curl, rm"
              style={fieldStyle(saving, true)}
              onChange={(e) => patch({ extraCriticalCommandsText: e.target.value })}
            />
          </label>
          <label style={labelStyle}>
            <span>Extra-critical paths</span>
            <input
              type="text"
              value={draft.extraCriticalPathsText}
              disabled={saving}
              placeholder="e.g. /etc"
              style={fieldStyle(saving, true)}
              onChange={(e) => patch({ extraCriticalPathsText: e.target.value })}
            />
          </label>
        </div>
      </section>

      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <h4 style={sectionTitleStyle}>Scheduled routines ({draft.routines.length})</h4>
          <button type="button" disabled={saving} style={btnStyle(saving)} onClick={addRoutine}>
            + Add routine
          </button>
        </div>
        {draft.routines.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)' }}>
            No routines configured. Routines are scheduled by Prometheus under this bot&apos;s guard and caps.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {draft.routines.map((r, idx) => (
              <div
                key={idx}
                style={{
                  padding: 10,
                  borderRadius: 8,
                  background: 'var(--c-raise)',
                  border: '1px solid var(--c-border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8
                }}
              >
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto auto', gap: 8, alignItems: 'end' }}>
                  <label style={labelStyle}>
                    <span>Routine ID</span>
                    <input
                      type="text"
                      value={r.id}
                      disabled={saving}
                      style={fieldStyle(saving, true)}
                      onChange={(e) => updateRoutine(idx, { id: e.target.value })}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>Cron schedule</span>
                    <input
                      type="text"
                      value={r.schedule}
                      disabled={saving}
                      placeholder="0 9 * * *"
                      style={fieldStyle(saving, true)}
                      onChange={(e) => updateRoutine(idx, { schedule: e.target.value })}
                    />
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, paddingBottom: 6 }}>
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      disabled={saving}
                      onChange={(e) => updateRoutine(idx, { enabled: e.target.checked })}
                    />
                    <span>Enabled</span>
                  </label>
                  <button
                    type="button"
                    disabled={saving}
                    style={btnStyle(saving, 'danger')}
                    onClick={() => removeRoutine(idx)}
                  >
                    Remove
                  </button>
                </div>
                <label style={labelStyle}>
                  <span>Prompt</span>
                  <textarea
                    rows={2}
                    value={r.prompt}
                    disabled={saving}
                    placeholder="What should this routine do when triggered?"
                    style={{ ...fieldStyle(saving), resize: 'vertical' }}
                    onChange={(e) => updateRoutine(idx, { prompt: e.target.value })}
                  />
                </label>
              </div>
            ))}
          </div>
        )}
      </section>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" disabled={saving} style={btnStyle(saving)} onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          disabled={saving}
          style={btnStyle(saving, 'primary')}
          onClick={() => void submit()}
        >
          {saving ? 'Saving…' : mode === 'create' ? 'Create bot' : 'Save changes'}
        </button>
      </div>
      <div style={{ ...monoStyle, fontSize: 11, color: 'var(--c-text-faint)' }}>
        Power-widening edits require a second confirmation step after Prometheus reviews the diff.
      </div>
    </div>
  )
}
