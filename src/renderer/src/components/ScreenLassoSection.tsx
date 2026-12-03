import { useEffect, useState, type CSSProperties } from 'react'
import {
  LASSO_ACCELERATOR_OPTIONS,
  LASSO_BAR_MAX_PINNED,
  LASSO_MAX_PRESETS,
  defaultLassoPrefs,
  type LassoPrefs,
  type LassoPreset
} from '@shared/lasso'

const sectionBox: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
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

const inputStyle: CSSProperties = {
  padding: '6px 9px',
  borderRadius: 'var(--r-2)',
  border: '1px solid var(--c-line)',
  background: 'var(--c-inset)',
  color: 'var(--c-text)',
  font: 'inherit',
  fontSize: 12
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
  padding: '8px 10px',
  borderRadius: 'var(--r-2)',
  background: 'var(--c-base)',
  border: '1px solid var(--c-line)'
}

export function ScreenLassoSection() {
  const [prefs, setPrefs] = useState<LassoPrefs | null>(null)
  const [registered, setRegistered] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [newLabel, setNewLabel] = useState('')
  const [newPrompt, setNewPrompt] = useState('')
  const [newAutoSend, setNewAutoSend] = useState(true)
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

  const updatePreset = (id: string, patch: Partial<LassoPreset>): void => {
    const nextPresets = prefs.presets.map((p) => (p.id === id ? { ...p, ...patch } : p))
    void persist({ ...prefs, presets: nextPresets })
  }

  const removePreset = (id: string): void => {
    const nextPresets = prefs.presets.filter((p) => p.id !== id)
    if (nextPresets.length === 0) return
    if (editingId === id) setEditingId(null)
    void persist({ ...prefs, presets: nextPresets })
  }

  const addCustomPreset = (): void => {
    const label = newLabel.trim().slice(0, 24)
    const prompt = newPrompt.trim().slice(0, 1200)
    if (!label || !prompt) {
      setNote('Give the action a short label and a prompt.')
      return
    }
    const id = `custom-${Date.now().toString(36)}`
    const next: LassoPreset = {
      id,
      label,
      kind: 'prompt',
      prompt,
      autoSend: newAutoSend,
      pinned: pinnedCount < LASSO_BAR_MAX_PINNED
    }
    setNewLabel('')
    setNewPrompt('')
    setNewAutoSend(true)
    setAdding(false)
    void persist({ ...prefs, presets: [...prefs.presets, next] })
  }

  return (
    <div style={sectionBox} data-testid="screen-lasso-settings">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={headingStyle}>Screen Lasso</span>
        <button style={smallBtn(false, saving)} disabled={saving} onClick={() => void window.beacon?.lasso.start()}>
          Try now
        </button>
      </div>
      <div style={{ fontSize: 12, color: 'var(--c-text-dim)', lineHeight: 1.45 }}>
        Draw a box over any part of your screen to ask, draft a reply, extract info, or copy. Only the cropped box is sent to Prometheus.
      </div>

      <div style={rowStyle}>
        <label htmlFor="lasso-shortcut" style={{ fontSize: 12, color: 'var(--c-text)' }}>
          Global shortcut
        </label>
        <select
          id="lasso-shortcut"
          style={{ ...inputStyle, minWidth: 210 }}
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

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 12, color: 'var(--c-text)' }}>
            Action chips ({pinnedCount}/{LASSO_BAR_MAX_PINNED} pinned to bar)
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            {prefs.presets.length < LASSO_MAX_PRESETS ? (
              <button style={smallBtn(false, saving)} disabled={saving} onClick={() => setAdding((v) => !v)}>
                {adding ? 'Cancel' : '+ Add action'}
              </button>
            ) : null}
            <button style={smallBtn(false, saving)} disabled={saving} onClick={() => void persist(defaultLassoPrefs())}>
              Reset
            </button>
          </div>
        </div>

        {adding ? (
          <div style={presetRow}>
            <div style={rowStyle}>
              <input
                style={{ ...inputStyle, flex: 1, minWidth: 120 }}
                placeholder="Label (e.g. Translate)"
                value={newLabel}
                maxLength={24}
                onChange={(e) => setNewLabel(e.target.value)}
              />
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--c-text-dim)' }}>
                <input type="checkbox" checked={newAutoSend} onChange={(e) => setNewAutoSend(e.target.checked)} />
                Send immediately
              </label>
            </div>
            <textarea
              style={{ ...inputStyle, width: '100%', minHeight: 54, resize: 'vertical', boxSizing: 'border-box' }}
              placeholder="Prompt template (e.g. Translate the text in this screenshot into clear English.)"
              value={newPrompt}
              onChange={(e) => setNewPrompt(e.target.value)}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
              <button style={smallBtn(true, saving)} disabled={saving} onClick={addCustomPreset}>
                Save action
              </button>
            </div>
          </div>
        ) : null}

        {prefs.presets.map((preset) => {
          const isEditing = editingId === preset.id
          const canPin = preset.pinned || pinnedCount < LASSO_BAR_MAX_PINNED
          return (
            <div key={preset.id} style={presetRow}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>{preset.label}</span>
                <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
                  {preset.kind === 'ask' ? 'inline question' : preset.autoSend ? 'auto-send' : 'draft in Quick Capture'}
                </span>
                <span style={{ flex: 1 }} />
                <button
                  style={smallBtn(preset.pinned, saving || !canPin)}
                  disabled={saving || !canPin}
                  onClick={() => updatePreset(preset.id, { pinned: !preset.pinned })}
                  title={preset.pinned ? 'Move to ⋯ menu' : 'Pin to floating bar'}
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
              {isEditing && preset.kind === 'prompt' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={rowStyle}>
                    <input
                      style={{ ...inputStyle, flex: 1 }}
                      value={preset.label}
                      maxLength={24}
                      onChange={(e) => updatePreset(preset.id, { label: e.target.value })}
                    />
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--c-text-dim)' }}>
                      <input
                        type="checkbox"
                        checked={preset.autoSend}
                        onChange={(e) => updatePreset(preset.id, { autoSend: e.target.checked })}
                      />
                      Send immediately
                    </label>
                  </div>
                  <textarea
                    style={{ ...inputStyle, width: '100%', minHeight: 54, resize: 'vertical', boxSizing: 'border-box' }}
                    value={preset.prompt}
                    onChange={(e) => updatePreset(preset.id, { prompt: e.target.value })}
                  />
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
