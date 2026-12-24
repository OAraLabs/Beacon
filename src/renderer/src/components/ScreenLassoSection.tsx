import { useEffect, useState, type CSSProperties } from 'react'
import {
  LASSO_ACCELERATOR_OPTIONS,
  LASSO_BAR_MAX_PINNED,
  LASSO_DELIVERY_OPTIONS,
  LASSO_MAX_PRESETS,
  LASSO_STARTER_TEMPLATES,
  defaultLassoPrefs,
  hasPresetInstructions,
  resolveCardDelivery,
  summarizePreset,
  type LassoCardDelivery,
  type LassoMicroSoul,
  type LassoPrefs,
  type LassoPreset,
  type LassoReplyDelivery
} from '@shared/lasso'
import { LASSO_MAX_PRIVATE_APPS, LASSO_MAX_PRIVATE_ENTRY_LEN, parsePrivateApps } from '@shared/lasso-privacy'

const sectionBox: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  paddingTop: 12,
  borderTop: '1px solid var(--c-line)'
}

const headingStyle: CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  letterSpacing: '0.14em',
  textTransform: 'uppercase',
  color: 'var(--c-text-faint)'
}

const rowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap'
}

const fieldLabelStyle: CSSProperties = {
  fontSize: 11,
  color: 'var(--c-text-dim)',
  display: 'block',
  marginBottom: 3
}

const inputStyle: CSSProperties = {
  padding: '6px 9px',
  borderRadius: 'var(--r-2)',
  border: '1px solid var(--c-line)',
  background: 'var(--c-inset)',
  color: 'var(--c-text)',
  font: 'inherit',
  fontSize: 12
}

const textareaStyle: CSSProperties = {
  ...inputStyle,
  width: '100%',
  minHeight: 46,
  resize: 'vertical',
  boxSizing: 'border-box'
}

const smallBtn = (primary = false, disabled = false): CSSProperties => ({
  padding: '4px 9px',
  borderRadius: 'var(--r-2)',
  border: `1px solid ${primary ? 'var(--sang)' : 'var(--c-line)'}`,
  background: primary ? 'var(--sang)' : 'var(--c-inset)',
  color: disabled ? 'var(--c-text-faint)' : primary ? 'var(--on-sang)' : 'var(--c-text)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  font: 'inherit',
  fontSize: 11
})

const presetRow: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  padding: '9px 10px',
  borderRadius: 'var(--r-2)',
  background: 'var(--c-base)',
  border: '1px solid var(--c-line)'
}

const pillBadge: CSSProperties = {
  fontSize: 10,
  padding: '1px 6px',
  borderRadius: 'var(--r-1)',
  background: 'var(--c-inset)',
  color: 'var(--c-text-dim)',
  fontFamily: 'var(--font-mono)'
}

interface DraftCardForm {
  label: string
  category: string
  persona: string
  outcome: string
  rules: string
  context: string
  prompt: string
  autoSend: boolean
  delivery: LassoCardDelivery
}

const EMPTY_DRAFT: DraftCardForm = {
  label: '',
  category: 'Email',
  persona: '',
  outcome: '',
  rules: 'Output reply-ready text only — concise, natural, no preamble.',
  context: '',
  prompt: '',
  autoSend: true,
  delivery: 'inherit'
}

function deliveryShortLabel(delivery: LassoReplyDelivery): string {
  if (delivery === 'silent-copy') return 'silent auto-copy'
  if (delivery === 'quick-capture-copy') return 'stream + auto-copy'
  return 'Quick Capture'
}

function buildSoulObject(form: Pick<DraftCardForm, 'persona' | 'outcome' | 'rules' | 'context'>): LassoMicroSoul | undefined {
  const persona = form.persona.trim().slice(0, 240)
  const outcome = form.outcome.trim().slice(0, 600)
  const rules = form.rules.trim().slice(0, 600)
  const context = form.context.trim().slice(0, 800)
  if (!persona && !outcome && !rules && !context) return undefined
  return {
    ...(persona ? { persona } : {}),
    ...(outcome ? { outcome } : {}),
    ...(rules ? { rules } : {}),
    ...(context ? { context } : {})
  }
}

export function ScreenLassoSection() {
  const [prefs, setPrefs] = useState<LassoPrefs | null>(null)
  const [registered, setRegistered] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState<DraftCardForm>(EMPTY_DRAFT)
  const [privateInput, setPrivateInput] = useState('')
  const [note, setNote] = useState('')

  useEffect(() => {
    const b = window.beacon
    if (!b) return
    void b.lasso
      .getPrefs()
      .then((snap) => {
        setPrefs(snap.prefs)
        setRegistered(snap.shortcutRegistered)
      })
      .catch(() => undefined)
  }, [])

  const persist = async (next: LassoPrefs): Promise<void> => {
    const b = window.beacon
    if (!b) return
    setSaving(true)
    setNote('')
    try {
      const snap = await b.lasso.setPrefs(next)
      setPrefs(snap.prefs)
      setRegistered(snap.shortcutRegistered)
    } catch {
      setNote('Could not save Screen Lasso preferences.')
    } finally {
      setSaving(false)
    }
  }

  if (!prefs) return null

  const pinnedCount = prefs.presets.filter((p) => p.pinned).length
  const activeDeliveryMeta =
    LASSO_DELIVERY_OPTIONS.find((o) => o.value === prefs.defaultDelivery) ?? LASSO_DELIVERY_OPTIONS[0]

  const updatePreset = (id: string, patch: Partial<LassoPreset>): void => {
    const nextPresets = prefs.presets.map((p) => (p.id === id ? { ...p, ...patch } : p))
    void persist({ ...prefs, presets: nextPresets })
  }

  const updatePresetSoul = (id: string, soulPatch: Partial<LassoMicroSoul>): void => {
    const nextPresets = prefs.presets.map((p) => {
      if (p.id !== id) return p
      const merged: LassoMicroSoul = { ...(p.soul ?? {}), ...soulPatch }
      const cleaned = buildSoulObject({
        persona: merged.persona ?? '',
        outcome: merged.outcome ?? '',
        rules: merged.rules ?? '',
        context: merged.context ?? ''
      })
      return { ...p, soul: cleaned }
    })
    void persist({ ...prefs, presets: nextPresets })
  }

  const removePreset = (id: string): void => {
    const nextPresets = prefs.presets.filter((p) => p.id !== id)
    if (nextPresets.length === 0) return
    if (editingId === id) setEditingId(null)
    void persist({ ...prefs, presets: nextPresets })
  }

  const addCustomCard = (): void => {
    const label = draft.label.trim().slice(0, 28)
    const soul = buildSoulObject(draft)
    const prompt = draft.prompt.trim().slice(0, 1200)
    const candidate = { kind: 'prompt' as const, prompt, soul }
    if (!label || !hasPresetInstructions(candidate)) {
      setNote('Give the card a short label and at least a Micro-Soul role, outcome, or prompt.')
      return
    }
    const id = `card-${Date.now().toString(36)}`
    const next: LassoPreset = {
      id,
      label,
      kind: 'prompt',
      category: draft.category.trim().slice(0, 24) || undefined,
      prompt,
      ...(soul ? { soul } : {}),
      delivery: draft.delivery,
      autoSend: draft.autoSend,
      pinned: pinnedCount < LASSO_BAR_MAX_PINNED
    }
    setDraft(EMPTY_DRAFT)
    setAdding(false)
    void persist({ ...prefs, presets: [...prefs.presets, next] })
  }

  const addFromTemplate = (tpl: (typeof LASSO_STARTER_TEMPLATES)[number]): void => {
    if (prefs.presets.length >= LASSO_MAX_PRESETS) {
      setNote(`Deck limit reached (${LASSO_MAX_PRESETS} cards). Remove a card to add another.`)
      return
    }
    const id = `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
    const next: LassoPreset = {
      ...tpl,
      id,
      ...(tpl.soul ? { soul: { ...tpl.soul } } : {}),
      pinned: pinnedCount < LASSO_BAR_MAX_PINNED
    }
    setEditingId(id)
    void persist({ ...prefs, presets: [...prefs.presets, next] })
  }

  return (
    <div style={sectionBox} data-testid="screen-lasso-settings">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={headingStyle}>Screen Lasso &amp; Micro-Soul Deck</span>
        <button style={smallBtn(false, saving)} disabled={saving} onClick={() => void window.beacon?.lasso.start()}>
          Try now
        </button>
      </div>
      <div style={{ fontSize: 12, color: 'var(--c-text-dim)', lineHeight: 1.45 }}>
        Click any highlighted window to copy or select it, or draw a box over an email, form, or error to run a Micro-Soul card, act behind approvals, or record a skill. Only the cropped selection is sent to Prometheus.
      </div>

      {/* Global Shortcut */}
      <div style={rowStyle}>
        <label htmlFor="lasso-shortcut" style={{ fontSize: 12, color: 'var(--c-text)', minWidth: 130 }}>
          Global shortcut
        </label>
        <select
          id="lasso-shortcut"
          style={{ ...inputStyle, minWidth: 220 }}
          value={prefs.accelerator}
          disabled={saving}
          onChange={(e) => void persist({ ...prefs, accelerator: e.target.value })}
        >
          {LASSO_ACCELERATOR_OPTIONS.map((opt) => (
            <option key={opt.value || 'off'} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {prefs.accelerator ? (
          <span style={{ fontSize: 11, color: registered ? 'var(--c-ok)' : 'var(--c-amber-text)' }}>
            {registered ? '· active' : '· held by another app'}
          </span>
        ) : null}
      </div>

      {/* Default Reply Delivery */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={rowStyle}>
          <label htmlFor="lasso-delivery" style={{ fontSize: 12, color: 'var(--c-text)', minWidth: 130 }}>
            Default reply mode
          </label>
          <select
            id="lasso-delivery"
            style={{ ...inputStyle, minWidth: 250 }}
            value={prefs.defaultDelivery}
            disabled={saving}
            onChange={(e) =>
              void persist({ ...prefs, defaultDelivery: e.target.value as LassoReplyDelivery })
            }
          >
            {LASSO_DELIVERY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div style={{ fontSize: 11, color: 'var(--c-text-faint)', paddingLeft: 138 }}>
          {activeDeliveryMeta.hint}
        </div>
      </div>

      {/* Window Highlight, Pinned Top-Bar Icon & Copy Notification Toggles */}
      <div style={rowStyle}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-text)' }}>
          <input
            type="checkbox"
            checked={prefs.trayLeftClickLasso}
            disabled={saving}
            onChange={(e) => void persist({ ...prefs, trayLeftClickLasso: e.target.checked })}
          />
          Left-click Armilla menu-bar icon starts Screen Lasso directly (otherwise opens icon popover)
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-text)' }}>
          <input
            type="checkbox"
            checked={prefs.windowHighlight}
            disabled={saving}
            onChange={(e) => void persist({ ...prefs, windowHighlight: e.target.checked })}
          />
          Hover-highlight windows (click to select · ⌘-click to copy)
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-text)' }}>
          <input
            type="checkbox"
            checked={prefs.notifyOnCopy}
            disabled={saving}
            onChange={(e) => void persist({ ...prefs, notifyOnCopy: e.target.checked })}
          />
          Notify when copied
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-text)' }}>
          <input
            type="checkbox"
            checked={prefs.recordMicAudio}
            disabled={saving}
            onChange={(e) => void persist({ ...prefs, recordMicAudio: e.target.checked })}
          />
          Record mic narration with SkillForge (macOS)
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-text)' }}>
          <input
            type="checkbox"
            checked={prefs.revealRecordingOnStop}
            disabled={saving}
            onChange={(e) => void persist({ ...prefs, revealRecordingOnStop: e.target.checked })}
          />
          Reveal saved recording in Finder when done
        </label>
        <label
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-text)' }}
          data-testid="lasso-allow-hosted-toggle"
        >
          <input
            type="checkbox"
            checked={prefs.allowHostedCaptures}
            disabled={saving}
            onChange={(e) => void persist({ ...prefs, allowHostedCaptures: e.target.checked })}
          />
          Send screen captures to hosted models
        </label>
      </div>
      <div style={{ fontSize: 11, color: 'var(--c-text-faint)', lineHeight: 1.4 }}>
        Local models always work. When off (default), Screen Lasso refuses to send screenshots whenever Prometheus&apos;s active model is hosted — Copy and Save PNG still stay local.
      </div>

      {/* Private Apps & Sites Denylist ("Never send to AI") */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="lasso-private-apps-section">
        <span style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>
          Never send to AI (private apps &amp; window titles — macOS window-overlap guard; password managers are always blocked automatically; SkillForge recording checks at recording start only, not mid-recording):
        </span>
        <div style={rowStyle}>
          <input
            type="text"
            value={privateInput}
            maxLength={LASSO_MAX_PRIVATE_ENTRY_LEN}
            onChange={(e) => setPrivateInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && privateInput.trim()) {
                e.preventDefault()
                const nextList = parsePrivateApps([...prefs.privateApps, privateInput])
                setPrivateInput('')
                void persist({ ...prefs, privateApps: nextList })
              }
            }}
            placeholder="e.g. Chase, Signal, Schwab"
            style={{ ...inputStyle, minWidth: 210 }}
            disabled={saving || prefs.privateApps.length >= LASSO_MAX_PRIVATE_APPS}
          />
          <button
            type="button"
            style={smallBtn(false, saving || !privateInput.trim() || prefs.privateApps.length >= LASSO_MAX_PRIVATE_APPS)}
            disabled={saving || !privateInput.trim() || prefs.privateApps.length >= LASSO_MAX_PRIVATE_APPS}
            onClick={() => {
              const nextList = parsePrivateApps([...prefs.privateApps, privateInput])
              setPrivateInput('')
              void persist({ ...prefs, privateApps: nextList })
            }}
          >
            + Add private rule
          </button>
        </div>
        {prefs.privateApps.length > 0 ? (
          <div style={rowStyle}>
            {prefs.privateApps.map((entry) => (
              <span key={entry} style={{ ...pillBadge, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                {entry}
                <button
                  type="button"
                  aria-label={`Remove ${entry}`}
                  disabled={saving}
                  onClick={() =>
                    void persist({
                      ...prefs,
                      privateApps: prefs.privateApps.filter((x) => x !== entry)
                    })
                  }
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'inherit',
                    cursor: 'pointer',
                    padding: 0,
                    fontSize: 11,
                    lineHeight: 1
                  }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {/* Starter Micro-Soul Templates */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>
          Add a starter Micro-Soul card (1-click clone &amp; customize):
        </span>
        <div style={rowStyle}>
          {LASSO_STARTER_TEMPLATES.map((tpl) => {
            const disabled = saving || prefs.presets.length >= LASSO_MAX_PRESETS
            return (
              <button
                key={tpl.label}
                style={smallBtn(false, disabled)}
                disabled={disabled}
                title={tpl.soul?.outcome}
                onClick={() => addFromTemplate(tpl)}
              >
                + {tpl.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Card Deck List */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 12, color: 'var(--c-text)' }}>
            Micro-Soul Card Deck ({prefs.presets.length}/{LASSO_MAX_PRESETS} cards · {pinnedCount}/{LASSO_BAR_MAX_PINNED} pinned to bar)
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            {prefs.presets.length < LASSO_MAX_PRESETS ? (
              <button style={smallBtn(false, saving)} disabled={saving} onClick={() => setAdding((v) => !v)}>
                {adding ? 'Cancel' : '+ New card'}
              </button>
            ) : null}
            <button
              style={smallBtn(false, saving)}
              disabled={saving}
              onClick={() => void persist({ ...defaultLassoPrefs(), privateApps: prefs.privateApps })}
            >
              Reset
            </button>
          </div>
        </div>

        {adding ? (
          <div style={presetRow}>
            <div style={rowStyle}>
              <input
                style={{ ...inputStyle, flex: 1, minWidth: 130 }}
                placeholder="Card label (e.g. Meeting Setter)"
                value={draft.label}
                maxLength={28}
                onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
              />
              <input
                style={{ ...inputStyle, width: 110 }}
                placeholder="Category"
                value={draft.category}
                maxLength={24}
                onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))}
              />
              <select
                style={inputStyle}
                value={draft.delivery}
                onChange={(e) => setDraft((d) => ({ ...d, delivery: e.target.value as LassoCardDelivery }))}
                aria-label="Card reply mode"
              >
                <option value="inherit">Follow default</option>
                <option value="silent-copy">Auto-copy silently</option>
                <option value="quick-capture-copy">Quick Capture + copy</option>
                <option value="quick-capture">Quick Capture only</option>
              </select>
            </div>
            <div>
              <label style={fieldLabelStyle}>Micro-Soul / Role</label>
              <input
                style={{ ...inputStyle, width: '100%', boxSizing: 'border-box' }}
                placeholder="e.g. Executive email triage & meeting-setter assistant"
                value={draft.persona}
                onChange={(e) => setDraft((d) => ({ ...d, persona: e.target.value }))}
              />
            </div>
            <div>
              <label style={fieldLabelStyle}>Goal / Desired Outcome</label>
              <textarea
                style={textareaStyle}
                placeholder="e.g. Write a warm rebuttal to this email that handles objections and steers toward booking a 15-min call."
                value={draft.outcome}
                onChange={(e) => setDraft((d) => ({ ...d, outcome: e.target.value }))}
              />
            </div>
            <div>
              <label style={fieldLabelStyle}>Tone &amp; Output Rules</label>
              <input
                style={{ ...inputStyle, width: '100%', boxSizing: 'border-box' }}
                placeholder="e.g. Reply-ready text only, 3-5 sentences, no preamble"
                value={draft.rules}
                onChange={(e) => setDraft((d) => ({ ...d, rules: e.target.value }))}
              />
            </div>
            <div>
              <label style={fieldLabelStyle}>Personal Context (optional — booking link, sign-off, pricing rules)</label>
              <textarea
                style={textareaStyle}
                placeholder="e.g. Calendar link: https://cal.example/15m · Sign off as Alex"
                value={draft.context}
                onChange={(e) => setDraft((d) => ({ ...d, context: e.target.value }))}
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--c-text-dim)' }}>
                <input
                  type="checkbox"
                  checked={draft.autoSend}
                  onChange={(e) => setDraft((d) => ({ ...d, autoSend: e.target.checked }))}
                />
                Run immediately on click
              </label>
              <button style={smallBtn(true, saving)} disabled={saving} onClick={addCustomCard}>
                Save card
              </button>
            </div>
          </div>
        ) : null}

        {prefs.presets.map((preset) => {
          const isEditing = editingId === preset.id
          const canPin = preset.pinned || pinnedCount < LASSO_BAR_MAX_PINNED
          const effDelivery = resolveCardDelivery(preset, prefs)
          return (
            <div key={preset.id} style={presetRow}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>{preset.label}</span>
                {preset.category ? <span style={pillBadge}>{preset.category}</span> : null}
                <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                  {preset.kind === 'ask' ? 'inline question' : deliveryShortLabel(effDelivery)}
                </span>
                <span style={{ flex: 1 }} />
                <button
                  style={smallBtn(preset.pinned, saving || !canPin)}
                  disabled={saving || !canPin}
                  onClick={() => updatePreset(preset.id, { pinned: !preset.pinned })}
                  title={preset.pinned ? 'Move into Deck ⋯ popover' : 'Pin to floating action bar'}
                >
                  {preset.pinned ? 'Pinned' : 'Pin'}
                </button>
                {preset.kind === 'prompt' ? (
                  <button
                    style={smallBtn(false, saving)}
                    disabled={saving}
                    onClick={() => setEditingId(isEditing ? null : preset.id)}
                  >
                    {isEditing ? 'Done' : 'Edit'}
                  </button>
                ) : null}
                {!preset.builtin ? (
                  <button style={smallBtn(false, saving)} disabled={saving} onClick={() => removePreset(preset.id)}>
                    Delete
                  </button>
                ) : null}
              </div>

              {!isEditing ? (
                <div style={{ fontSize: 11, color: 'var(--c-text-dim)', lineHeight: 1.35 }}>
                  {summarizePreset(preset)}
                </div>
              ) : null}

              {isEditing && preset.kind === 'prompt' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7, paddingTop: 4 }}>
                  <div style={rowStyle}>
                    <input
                      style={{ ...inputStyle, flex: 1, minWidth: 120 }}
                      value={preset.label}
                      maxLength={28}
                      placeholder="Card label"
                      onChange={(e) => updatePreset(preset.id, { label: e.target.value })}
                    />
                    <input
                      style={{ ...inputStyle, width: 110 }}
                      value={preset.category ?? ''}
                      maxLength={24}
                      placeholder="Category"
                      onChange={(e) => updatePreset(preset.id, { category: e.target.value })}
                    />
                    <select
                      style={inputStyle}
                      value={preset.delivery ?? 'inherit'}
                      onChange={(e) =>
                        updatePreset(preset.id, { delivery: e.target.value as LassoCardDelivery })
                      }
                      aria-label="Reply delivery override"
                    >
                      <option value="inherit">Follow default ({deliveryShortLabel(prefs.defaultDelivery)})</option>
                      <option value="silent-copy">Auto-copy silently</option>
                      <option value="quick-capture-copy">Quick Capture + copy</option>
                      <option value="quick-capture">Quick Capture only</option>
                    </select>
                  </div>
                  <div>
                    <label style={fieldLabelStyle}>Micro-Soul / Role</label>
                    <input
                      style={{ ...inputStyle, width: '100%', boxSizing: 'border-box' }}
                      value={preset.soul?.persona ?? ''}
                      placeholder="Who should this card act as?"
                      onChange={(e) => updatePresetSoul(preset.id, { persona: e.target.value })}
                    />
                  </div>
                  <div>
                    <label style={fieldLabelStyle}>Goal / Desired Outcome</label>
                    <textarea
                      style={textareaStyle}
                      value={preset.soul?.outcome ?? ''}
                      placeholder="What outcome should this card produce?"
                      onChange={(e) => updatePresetSoul(preset.id, { outcome: e.target.value })}
                    />
                  </div>
                  <div>
                    <label style={fieldLabelStyle}>Tone &amp; Output Rules</label>
                    <input
                      style={{ ...inputStyle, width: '100%', boxSizing: 'border-box' }}
                      value={preset.soul?.rules ?? ''}
                      placeholder="Length, tone, reply-ready formatting…"
                      onChange={(e) => updatePresetSoul(preset.id, { rules: e.target.value })}
                    />
                  </div>
                  <div>
                    <label style={fieldLabelStyle}>Personal Context (optional — booking link, sign-off, rules)</label>
                    <textarea
                      style={textareaStyle}
                      value={preset.soul?.context ?? ''}
                      placeholder="Optional context always attached to this card…"
                      onChange={(e) => updatePresetSoul(preset.id, { context: e.target.value })}
                    />
                  </div>
                  {preset.prompt ? (
                    <div>
                      <label style={fieldLabelStyle}>Additional Prompt Instructions</label>
                      <textarea
                        style={textareaStyle}
                        value={preset.prompt}
                        onChange={(e) => updatePreset(preset.id, { prompt: e.target.value })}
                      />
                    </div>
                  ) : null}
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--c-text-dim)' }}>
                    <input
                      type="checkbox"
                      checked={preset.autoSend}
                      onChange={(e) => updatePreset(preset.id, { autoSend: e.target.checked })}
                    />
                    Run immediately on click (uncheck to review in Quick Capture first)
                  </label>
                </div>
              ) : null}
            </div>
          )
        })}
      </div>

      {note ? <div style={{ fontSize: 11, color: 'var(--c-warn-text)' }}>{note}</div> : null}
    </div>
  )
}
