import {
  SYSTEM_CHOICE,
  SYSTEM_EPITHET,
  SYSTEM_LABEL,
  THEME_EPITHET,
  THEME_LABEL,
  THEMES,
  type Theme,
  type ThemeChoice
} from '@shared/theme'
import { FONT_PRESET_META, type FontPreset } from '@shared/typography'
import { ARTIFACT_CDN_SETTING_KEY } from '@shared/artifact-runtime'
import {
  BUILTIN_CUSTOM_SKINS,
  CUSTOM_SKIN_CHROME_LABEL,
  customSkinsEqual,
  customSkinToSnapshot,
  type CustomSkinSpec
} from '@shared/custom-skin'
import { useEffect, useState } from 'react'
import {
  applyCustomSkin,
  clearCustomSkin,
  currentCustomSkin,
  currentFontPreset,
  currentThemeChoice,
  deleteSavedCustomSkin,
  listSavedCustomSkins,
  onCustomSkinChange,
  onFontPresetChange,
  setFontPreset,
  setThemeChoice
} from '../theme/apply-theme'

// Config → Skin. The handoff is explicit: "the skin label belongs in Config, not the header of
// every session", so the plate moved off the thread header and this is where it landed. Screen 4
// describes it as a grid of plates, each a three-band swatch with its roman label and epithet —
// each tile carries its own `data-theme`, so it previews that plate's real tokens through the
// cascade with no hardcoded colour anywhere (which is what keeps check-tokens.mjs happy).
//
// SYSTEMA (audit #6) is a tenth card, not a plate: it follows the OS appearance and resolves to
// NOX or LVX live. Its card carries NO data-theme of its own — its bands preview the plate worn
// right now, re-read on every OS flip, because a fixed-tone preview would lie half the day.
// The checked state tracks the CHOICE (from apply-theme's module state), not the DOM's data-theme:
// data-theme only ever carries the resolved plate, so reading it would show NOX as worn while the
// user is on SYSTEMA.

export function SkinTab() {
  const [choice, setLocal] = useState<ThemeChoice>(() => currentThemeChoice() ?? THEMES[0])
  const [worn, setWorn] = useState<Theme>(() => (document.documentElement.getAttribute('data-theme') as Theme) ?? THEMES[0])
  const [font, setFontLocal] = useState<FontPreset>(() => currentFontPreset())
  const [activeCustom, setActiveCustom] = useState<CustomSkinSpec | null>(() => currentCustomSkin())
  const [savedSkins, setSavedSkins] = useState<CustomSkinSpec[]>([])
  const [allowArtifactCdn, setAllowArtifactCdn] = useState(false)

  useEffect(() => {
    setLocal(currentThemeChoice() ?? THEMES[0])
    setWorn((document.documentElement.getAttribute('data-theme') as Theme) ?? THEMES[0])
    setFontLocal(currentFontPreset())
    setActiveCustom(currentCustomSkin())
    void listSavedCustomSkins().then(setSavedSkins).catch(() => undefined)
    void window.beacon?.settings
      .get(ARTIFACT_CDN_SETTING_KEY)
      .then((v) => setAllowArtifactCdn(v === '1'))
      .catch(() => undefined)
    const offFont = onFontPresetChange(setFontLocal)
    const offCustom = onCustomSkinChange((spec) => {
      setActiveCustom(spec)
      setFontLocal(currentFontPreset())
      void listSavedCustomSkins().then(setSavedSkins).catch(() => undefined)
    })
    return () => {
      offFont()
      offCustom()
    }
  }, [])

  // While SYSTEMA is worn, an OS flip changes the resolved plate — apply-theme re-skins the document,
  // and this keeps the preview card honest without the tab re-deciding anything.
  useEffect(() => {
    if (choice !== SYSTEM_CHOICE) return
    const off = window.beacon?.systemTheme.onChange(() => {
      setWorn((document.documentElement.getAttribute('data-theme') as Theme) ?? THEMES[0])
    })
    return off
  }, [choice])

  const pick = (c: ThemeChoice): void => {
    setLocal(c)
    // Read the worn plate back from the pick: `worn` drives SYSTEMA's preview, and only an OS flip
    // updated it, so right after picking SYSTEMA the preview showed the plate worn before it.
    void setThemeChoice(c).then(setWorn)
  }

  const pickCustom = (spec: CustomSkinSpec): void => {
    void applyCustomSkin(spec)
  }

  const removeSaved = (id: string): void => {
    void deleteSavedCustomSkin(id).then(setSavedSkins)
  }

  const pickFont = (f: FontPreset): void => {
    setFontLocal(f)
    void setFontPreset(f)
  }
  const userSavedSkins = savedSkins.filter((s) => !BUILTIN_CUSTOM_SKINS.some((b) => customSkinsEqual(b, s)))
  return (
    <div className="skin-tab">
      <p className="skin-tab-lede">
        Nine plates, plus SYSTEMA to follow the OS. NOX and LVX are the references — the plates
        SYSTEMA resolves between — and the rest re-pitch the accents. Layout, spacing and the
        meaning of the status colours are identical in every one; only the pigment changes.
      </p>
      <div className="skin-grid" role="radiogroup" aria-label="Skin">
        <button
          className={`skin-card${!activeCustom && choice === SYSTEM_CHOICE ? ' is-active' : ''}`}
          role="radio"
          aria-checked={!activeCustom && choice === SYSTEM_CHOICE}
          onClick={() => pick(SYSTEM_CHOICE)}
          title={choice === SYSTEM_CHOICE ? `${SYSTEM_LABEL} — wearing ${THEME_LABEL[worn]} right now` : SYSTEM_EPITHET}
        >
          <span className="skin-card-bands" aria-hidden data-theme={worn}>
            <span className="skin-band-paper" />
            <span className="skin-band-geo" />
            <span className="skin-band-accent" />
          </span>
          <span className="skin-card-name">{SYSTEM_LABEL}</span>
          <span className="skin-card-epithet">{SYSTEM_EPITHET}</span>
        </button>
        {THEMES.map((t) => (
          <button
            key={t}
            className={`skin-card${!activeCustom && choice === t ? ' is-active' : ''}`}
            data-theme={t}
            role="radio"
            aria-checked={!activeCustom && choice === t}
            onClick={() => pick(t)}
          >
            <span className="skin-card-bands" aria-hidden>
              <span className="skin-band-paper" />
              <span className="skin-band-geo" />
              <span className="skin-band-accent" />
            </span>
            <span className="skin-card-name">{THEME_LABEL[t]}</span>
            <span className="skin-card-epithet">{THEME_EPITHET[t]}</span>
          </button>
        ))}
      </div>

      <section className="font-picker-section" aria-labelledby="custom-skins-heading" data-testid="custom-skins-section">
        <div className="font-picker-head">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h3 id="custom-skins-heading" className="font-picker-title">Custom Skins &amp; Clean Presets</h3>
            {activeCustom ? (
              <button
                type="button"
                className="custom-skin-btn"
                onClick={() => void clearCustomSkin()}
                data-testid="custom-skin-reset-codex"
              >
                Return to Codex ({activeCustom.name})
              </button>
            ) : null}
          </div>
          <p className="skin-tab-lede">
            Minimalist Apple / iOS and workstation styles, plus any custom skin you ask Prometheus to design in chat (e.g. “make Beacon look like iOS dark mode with emerald accents”). Every custom skin is strictly color-validated and WCAG contrast-repaired.
          </p>
        </div>

        <div className="custom-skin-grid" role="radiogroup" aria-label="Curated clean skins">
          {BUILTIN_CUSTOM_SKINS.map((spec) => {
            const snap = customSkinToSnapshot(spec)
            const isSelected = customSkinsEqual(activeCustom, spec)
            return (
              <button
                key={spec.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                className={`custom-skin-tile${isSelected ? ' is-active' : ''}`}
                onClick={() => pickCustom(spec)}
                data-testid={`custom-skin-tile-${spec.id}`}
              >
                <span className="custom-skin-tile-bands" aria-hidden="true">
                  <span className="custom-skin-tile-band" style={{ background: snap.vars['--paper'] }} />
                  <span className="custom-skin-tile-band" style={{ background: snap.vars['--node'] }} />
                  <span className="custom-skin-tile-band" style={{ background: snap.vars['--sang'] }} />
                </span>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{spec.name}</span>
                <span style={{ fontSize: 11, color: 'var(--ink2)' }}>
                  {spec.epithet ?? CUSTOM_SKIN_CHROME_LABEL[spec.chrome]}
                </span>
              </button>
            )
          })}
        </div>
        {userSavedSkins.length > 0 ? (
          <div className="custom-skin-grid" role="list" aria-label="Saved custom skins" style={{ marginTop: 10 }}>
            {userSavedSkins.map((spec) => {
              const snap = customSkinToSnapshot(spec)
              const isSelected = customSkinsEqual(activeCustom, spec)
              return (
                <div
                  key={spec.id}
                  role="listitem"
                  className={`custom-skin-tile${isSelected ? ' is-active' : ''}`}
                  style={{ cursor: 'default' }}
                  data-testid={`saved-custom-skin-${spec.id}`}
                >
                  <span className="custom-skin-tile-bands" aria-hidden="true">
                    <span className="custom-skin-tile-band" style={{ background: snap.vars['--paper'] }} />
                    <span className="custom-skin-tile-band" style={{ background: snap.vars['--node'] }} />
                    <span className="custom-skin-tile-band" style={{ background: snap.vars['--sang'] }} />
                  </span>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{spec.name}</span>
                  <span style={{ fontSize: 11, color: 'var(--ink2)' }}>
                    {spec.epithet ?? CUSTOM_SKIN_CHROME_LABEL[spec.chrome]}
                  </span>
                  <div className="custom-skin-actions" style={{ marginTop: 2 }}>
                    <button
                      type="button"
                      className={`custom-skin-btn${isSelected ? ' is-active' : ''}`}
                      aria-pressed={isSelected}
                      onClick={() => pickCustom(spec)}
                    >
                      {isSelected ? 'Active ✓' : 'Wear'}
                    </button>
                    <button
                      type="button"
                      className="custom-skin-btn"
                      onClick={() => removeSaved(spec.id)}
                      aria-label={`Delete custom skin ${spec.name}`}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        ) : null}
      </section>

      <section className="font-picker-section" aria-labelledby="font-picker-heading">
        <div className="font-picker-head">
          <h3 id="font-picker-heading" className="font-picker-title">Typography</h3>
          <p className="skin-tab-lede">
            Choose how Beacon sets interface chrome and reply prose. Display headings and code telemetry stay consistent across every choice.
          </p>
        </div>
        <div className="font-grid" role="radiogroup" aria-label="Typography" data-testid="font-picker">
          {FONT_PRESET_META.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`font-card${font === preset.id ? ' is-active' : ''}`}
              data-font={preset.id}
              data-testid={`font-card-${preset.id}`}
              role="radio"
              aria-checked={font === preset.id}
              onClick={() => pickFont(preset.id)}
            >
              <span className="font-card-head">
                <span className="font-card-name">{preset.label}</span>
                <span className="font-card-pair">{preset.pair}</span>
              </span>
              <span className="font-card-sample">{preset.sample}</span>
              <span className="font-card-epithet">{preset.epithet}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="font-picker-section" aria-labelledby="artifacts-sandbox-heading">
        <div className="font-picker-head">
          <h3 id="artifacts-sandbox-heading" className="font-picker-title">Interactive Artifacts</h3>
          <p className="skin-tab-lede">
            Rendered HTML artifacts always persist state locally on Prometheus via <code>window.oara.state</code> inside an opaque-origin sandbox with zero network access. Enable external CDNs only if you want artifacts to load libraries like Tailwind, Chart.js, or Three.js from curated HTTPS hosts (<code>connect-src</code> remains blocked).
          </p>
        </div>
        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12.5,
            color: 'var(--c-text)',
            cursor: 'pointer'
          }}
          data-testid="artifact-cdn-toggle"
        >
          <input
            type="checkbox"
            checked={allowArtifactCdn}
            onChange={(e) => {
              const checked = e.target.checked
              setAllowArtifactCdn(checked)
              void window.beacon?.settings.set(ARTIFACT_CDN_SETTING_KEY, checked ? '1' : '0').catch(() => undefined)
            }}
          />
          Allow external CDN libraries in rendered HTML artifacts (jsdelivr, unpkg, cdnjs, tailwindcss, esm.sh)
        </label>
      </section>
    </div>
  )
}
