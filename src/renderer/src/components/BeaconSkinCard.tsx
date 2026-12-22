import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import {
  CUSTOM_SKIN_CHROME_LABEL,
  CUSTOM_SKIN_RADIUS_LABEL,
  customSkinsEqual,
  customSkinToSnapshot,
  normalizeUserSkinForSave,
  type CustomSkinSpec
} from '@shared/custom-skin'
import { FONT_PRESET_META } from '@shared/typography'
import { applyCustomSkin, clearCustomSkin, currentCustomSkin, onCustomSkinChange, saveCustomSkin } from '../theme/apply-theme'

/**
 * Interactive in-chat preview card for ```beacon-skin JSON blocks produced by Prometheus.
 * Never auto-applies on render — the user explicitly clicks "Apply skin" (or "Save") and can
 * always revert back to their Codex plate in one click.
 */
export function BeaconSkinCard({ spec }: { spec: CustomSkinSpec }) {
  const [active, setActive] = useState<CustomSkinSpec | null>(() => currentCustomSkin())
  const [savedNotice, setSavedNotice] = useState(false)

  useEffect(() => {
    setActive(currentCustomSkin())
    return onCustomSkinChange(setActive)
  }, [])

  const snap = useMemo(() => customSkinToSnapshot(spec), [spec])
  const normalizedSpec = useMemo(() => normalizeUserSkinForSave(spec), [spec])
  const isActive = customSkinsEqual(active, spec) || customSkinsEqual(active, normalizedSpec)
  const fontLabel = FONT_PRESET_META.find((f) => f.id === spec.font)?.label ?? spec.font

  const onApply = (): void => {
    void applyCustomSkin(spec, { save: true }).then(() => {
      setSavedNotice(true)
    })
  }

  const onSaveOnly = (): void => {
    void saveCustomSkin(spec).then(() => {
      setSavedNotice(true)
    })
  }

  const onRevert = (): void => {
    void clearCustomSkin()
  }

  return (
    <div className="custom-skin-card" data-testid="beacon-skin-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>{spec.name}</span>
          {spec.epithet ? <span style={{ fontSize: 12, color: 'var(--ink2)' }}>{spec.epithet}</span> : null}
        </div>
        <span className="custom-skin-swatches" aria-hidden="true">
          <span className="custom-skin-swatch" style={{ background: snap.vars['--paper'] }} title="Background" />
          <span className="custom-skin-swatch" style={{ background: snap.vars['--node'] }} title="Surface" />
          <span className="custom-skin-swatch" style={{ background: snap.vars['--ink'] }} title="Text" />
          <span className="custom-skin-swatch" style={{ background: snap.vars['--sang'] }} title="Accent" />
        </span>
      </div>

      {/* Live miniature Beacon preview scoped strictly to this box */}
      <div
        className="custom-skin-preview"
        data-theme={snap.isDark ? 'dark' : 'light'}
        data-chrome={spec.chrome !== 'codex' ? spec.chrome : undefined}
        data-font={spec.font}
        data-radius={spec.radius}
        style={snap.vars as CSSProperties}
      >
        <div className="custom-skin-preview-bar">
          <span style={{ fontSize: 11, fontWeight: 600, fontFamily: 'var(--font-display)' }}>Workspace</span>
          <span className="custom-skin-preview-pills">
            <span className="custom-skin-preview-pill is-active">Artifacts</span>
            <span className="custom-skin-preview-pill">Board</span>
            <span className="custom-skin-preview-pill">Files</span>
          </span>
        </div>
        <div className="custom-skin-preview-bubbles">
          <span className="custom-skin-preview-user">Make Beacon feel clean &amp; minimal</span>
          <span className="custom-skin-preview-ai">Preview ready — WCAG contrast verified.</span>
        </div>
      </div>

      <div className="custom-skin-meta">
        <span>{CUSTOM_SKIN_CHROME_LABEL[spec.chrome]}</span>
        <span>·</span>
        <span>{fontLabel}</span>
        <span>·</span>
        <span>{CUSTOM_SKIN_RADIUS_LABEL[spec.radius]}</span>
        <span>·</span>
        <span>{snap.isDark ? 'Dark' : 'Light'}</span>
      </div>

      <div className="custom-skin-actions">
        <button
          type="button"
          className={`custom-skin-btn ${isActive ? 'is-active' : 'is-primary'}`}
          onClick={onApply}
          data-testid="beacon-skin-apply"
        >
          {isActive ? 'Active ✓' : 'Apply skin'}
        </button>
        {!isActive ? (
          <button type="button" className="custom-skin-btn" onClick={onSaveOnly} data-testid="beacon-skin-save">
            {savedNotice ? 'Saved to Appearance ✓' : 'Save'}
          </button>
        ) : null}
        {active ? (
          <button type="button" className="custom-skin-btn" onClick={onRevert} data-testid="beacon-skin-revert">
            Return to Codex
          </button>
        ) : null}
      </div>
    </div>
  )
}
