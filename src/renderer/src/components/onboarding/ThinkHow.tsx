import { useEffect, useState } from 'react'
import { formatMemoryGB } from '@shared/mac-check'
import type { LocalDetectedOption } from '@shared/model-setup'
import { COPY, fill } from '@shared/onboarding-strings'

interface Props {
  onContinue: () => void
  onUseLocal: () => void
  onBack: () => void
}

/** A2: "How should your assistant think?" Cloud AI is Recommended and pre-selected on every Mac.
 *  Beacon also probes setup-mode Prometheus for any ready local AI app already running on this Mac
 *  (Ollama, LM Studio, llama.cpp); when one is found, "Privately on this Mac" unlocks for 1-click setup. */
export function ThinkHow({ onContinue, onUseLocal, onBack }: Props): React.JSX.Element {
  const t = COPY.main.a2
  const [memory, setMemory] = useState<number | null>(null)
  const [localOptions, setLocalOptions] = useState<LocalDetectedOption[]>([])
  const [probing, setProbing] = useState(true)
  const [choice, setChoice] = useState<'cloud' | 'private'>('cloud')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    void window.beacon?.pathA
      .check()
      .then((r) => alive && setMemory(r.memoryBytes))
      .catch(() => undefined)
    const modelApi = window.beacon?.model
    if (!modelApi) {
      setProbing(false)
    } else {
      void modelApi
        .detectLocal()
        .then((res) => {
          if (!alive) return
          setLocalOptions(Array.isArray(res?.options) ? res.options : [])
          setProbing(false)
        })
        .catch(() => {
          if (alive) setProbing(false)
        })
    }
    return () => {
      alive = false
    }
  }, [])

  const hasLocal = localOptions.length > 0
  const activeLocal = localOptions[Math.min(selectedIndex, Math.max(0, localOptions.length - 1))] ?? null

  const proceed = async (): Promise<void> => {
    if (busy) return
    if (choice === 'private' && activeLocal) {
      setBusy(true)
      try {
        const res = await window.beacon?.model.selectLocal({
          provider: activeLocal.provider,
          baseUrl: activeLocal.baseUrl,
          model: activeLocal.model
        })
        if (res?.ok) {
          onUseLocal()
          return
        }
      } finally {
        setBusy(false)
      }
      return
    }
    onContinue()
  }

  return (
    <>
      <h1>{t.title}</h1>
      <div className="onb-choices" role="radiogroup" aria-label={t.choicesLabel}>
        <button
          type="button"
          role="radio"
          aria-checked={choice === 'cloud'}
          tabIndex={choice === 'cloud' ? 0 : -1}
          className={`onb-choice${choice === 'cloud' ? ' on' : ''}`}
          data-choice="cloud"
          onClick={() => setChoice('cloud')}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void proceed()
            else if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && hasLocal) setChoice('private')
          }}
        >
          <span className="onb-choice-title">{t.cloud.title}</span>
          <span className="onb-tag">{COPY.main.common.recommended}</span>
          <span className="onb-choice-detail">{t.cloud.detail}</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={choice === 'private'}
          aria-disabled={!hasLocal}
          tabIndex={hasLocal ? (choice === 'private' ? 0 : -1) : -1}
          className={`onb-choice${choice === 'private' ? ' on' : ''}`}
          data-choice="private"
          onClick={() => {
            if (hasLocal) setChoice('private')
          }}
          onKeyDown={(e) => {
            if (!hasLocal) return
            if (e.key === 'Enter') void proceed()
            else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') setChoice('cloud')
          }}
        >
          <span className="onb-choice-title">{t.private.title}</span>
          {hasLocal ? <span className="onb-tag">{t.private.detectedTag}</span> : null}
          <span className="onb-choice-detail">
            {hasLocal && activeLocal
              ? fill(t.private.detailFound, { app: activeLocal.appLabel })
              : probing
                ? t.private.checking
                : t.private.noneFound}
          </span>
        </button>
      </div>
      {hasLocal && choice === 'private' ? (
        <div style={{ marginTop: 10 }}>
          {localOptions.length > 1 ? (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--c-text-dim)' }}>
              <span>{t.private.pickLabel}</span>
              <select
                value={String(selectedIndex)}
                onChange={(e) => setSelectedIndex(Number(e.target.value))}
                style={{
                  fontSize: 12,
                  padding: '6px 9px',
                  borderRadius: 6,
                  border: '1px solid var(--c-line)',
                  background: 'var(--c-inset)',
                  color: 'var(--c-text)',
                  fontFamily: 'inherit'
                }}
              >
                {localOptions.map((opt, idx) => (
                  <option key={`${opt.provider}:${opt.baseUrl}:${opt.model}`} value={String(idx)}>
                    {opt.appLabel} · {opt.model}
                  </option>
                ))}
              </select>
            </label>
          ) : activeLocal ? (
            <p className="setup-sub onb-quiet" style={{ marginTop: 0 }}>
              {activeLocal.appLabel} · {activeLocal.model}
            </p>
          ) : null}
        </div>
      ) : null}
      {memory !== null && memory > 0 ? <p className="setup-sub onb-quiet">{fill(t.memory, { memory: formatMemoryGB(memory) })}</p> : null}
      <div className="onb-nav">
        <button className="setup-test" onClick={onBack}>
          {COPY.main.common.back}
        </button>
        <button className="setup-connect onb-primary" disabled={busy} onClick={() => void proceed()}>
          {COPY.main.common.continue}
        </button>
      </div>
    </>
  )
}
