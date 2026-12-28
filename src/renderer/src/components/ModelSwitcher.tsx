import { Fragment, useEffect, useRef, useState, type ReactElement } from 'react'
import {
  backendHealthBadge,
  composerModelLabel,
  currentOption,
  groupByVendor,
  groupOptions,
  optionUnavailableReason,
  vendorHeadingsHelp,
  type ModelOption
} from '@shared/composer-controls'
import { authTitleSuffix } from '@shared/model-auth'
import { paidBadge, paidBy, planNamesByService, PROVIDER_KEYS_PATH } from '@shared/model-paid'
import { canTakeOtherModel, modelChoicesFill, modelNameProblem, MODEL_CHOICES_COPY as MC } from '@shared/model-choices'
import { Icon } from './Icon'
import { ServiceBadge } from './ServiceBadge'

// Per-session model switcher (Composer-controls sprint). UI over the live model REST
// (Prometheus #71): the current effective model for the session + a dropdown of the catalog;
// selecting drives POST/DELETE upstream. Rendered in BOTH the top bar and the composer, bound to
// ONE state in ChatShell — changing either updates both. When the catalog is unavailable it
// degrades to a read-only label (the honest fallback), never a broken dropdown.

export function ModelSwitcher({
  variant,
  models,
  currentKey,
  defaultKey = 'local',
  onSelect,
  error,
  fallbackLabel,
  onAddModel
}: {
  variant: 'topbar' | 'composer'
  models: ModelOption[]
  currentKey: string | null
  /** The catalog's default key — tells a backend row from a cloud row (Prometheus PR 390). */
  defaultKey?: string
  onSelect: (key: string) => void
  /** Catalog/current fetch failed — show read-only + a quiet offline hint. */
  error?: boolean
  /** Read-only label when there's no catalog (e.g. the process model from /api/status). */
  fallbackLabel?: string
  /** "Other model…" on each cloud provider (@shared/model-choices): Prometheus adds the name to that provider's list and
   *  this chat switches to it. Resolves to null when done, or the sentence to show. Absent (an approved device): no row. */
  onAddModel?: (preset: string, vendor: string, name: string) => Promise<string | null>
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  /** The provider whose "Other model…" field is open, what is typed in it, and what went wrong. */
  const [adding, setAdding] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [addError, setAddError] = useState('')
  const [addBusy, setAddBusy] = useState(false)
  // Closing the menu forgets the field, unless an add is still with Prometheus: its answer (a refusal especially) is then
  // waiting in the field when the menu opens again, not lost.
  useEffect(() => {
    if (open || addBusy) return
    setAdding(null)
    setDraft('')
    setAddError('')
  }, [open, addBusy])

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  // Plan names (Config → Models' words), read once per switcher when it has a catalog to label, so
  // the chip's tooltip names the plan before the menu is ever opened. The request lives as long as
  // the switcher, not the menu: closing the menu mid-request does not drop the answer. A refusal (an
  // older or phone-scoped daemon) leaves it empty, and rows fall back to subscription / API key.
  const [planNames, setPlanNames] = useState<Record<string, string>>({})
  const hasCatalog = models.length > 0
  useEffect(() => {
    if (!hasCatalog) return
    let alive = true
    void window.beacon?.daemon
      .get(PROVIDER_KEYS_PATH)
      .then((d) => {
        if (alive) setPlanNames(planNamesByService(d))
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [hasCatalog])

  const cur = currentOption(models, currentKey)
  // The TOPBAR chip names the model the way the catalog does. The COMPOSER chip is the last
  // thing you read before Send, so it carries the host too — `local · qwen2.5-32b`.
  const label = variant === 'composer' ? composerModelLabel(cur, fallbackLabel) : (cur?.label ?? fallbackLabel ?? '—')
  // "How it's connected" tooltip add-on (Prometheus PR 102) — '' on old daemons/local.
  const curPaid = cur ? paidBy(cur, defaultKey, planNames) : null
  const authSuffix = curPaid?.kind === 'plan' ? ` · via ${curPaid.text}` : cur ? authTitleSuffix(cur.auth, cur.provider) : ''
  const interactive = models.length > 0

  if (!interactive) {
    return (
      <span className={`model-switcher model-switcher-${variant} is-readonly`} title={error ? 'Model list unavailable — showing current model' : `Model: ${label}${authSuffix}`} data-untrusted>
        <Icon name="code" size={12} />
        <span className="model-switcher-label">{label}</span>
        {error ? <span className="model-switcher-warn">· offline</span> : null}
      </span>
    )
  }

  return (
    <div className={`model-switcher model-switcher-${variant}`} ref={ref}>
      <button
        className="model-switcher-btn"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={`Model: ${label}${authSuffix} — click to switch (this session)`}
        data-untrusted
      >
        <Icon name="code" size={12} />
        <span className="model-switcher-label">{label}</span>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} />
      </button>
      {open ? (
        <div className="model-switcher-menu" role="listbox">
          {(() => {
            // Local boxes first (the default + every configured backend row, Prometheus PR 390),
            // then cloud. Headers only when there is something on both sides to tell apart.
            const groups = groupOptions(models, defaultKey)
            const headed = groups.local.length > 0 && groups.cloud.length > 0
            const render = (o: ModelOption): ReactElement => {
              // Why it cannot be picked: a down BACKEND names the probe's error; a cloud row
              // without a credential still says "key missing". Never the wrong reason.
              const reason = optionUnavailableReason(o, defaultKey)
              // Backend rows badge their reported window / vision / latency; cloud rows say how
              // the provider is connected (Prometheus PR 102). Neither shows beside a reason.
              // Every row says how it is paid: "local" (with a backend's health), a plan's name, or
              // subscription / API key. Unknown → nothing, never a guess.
              const local = paidBy(o, defaultKey, planNames)?.kind === 'local'
              const badge = paidBadge(o, defaultKey, planNames, local ? backendHealthBadge(o) : null)
              return (
                <button
                  key={o.key}
                  role="option"
                  aria-selected={o.key === currentKey}
                  className={`model-switcher-opt${o.key === currentKey ? ' is-active' : ''}${o.available === false ? ' is-unavailable' : ''}`}
                  title={o.detail ?? undefined}
                  data-untrusted
                  onClick={() => {
                    setOpen(false)
                    if (o.key !== currentKey) onSelect(o.key)
                  }}
                >
                  <ServiceBadge name={`${o.provider ?? ''} ${o.label} ${o.model ?? ''}`} size={12} />
                  <span className="opt-main">
                    <span className="opt-label">{o.label}</span>
                    {o.model ? <span className="opt-sub">{o.model}</span> : null}
                  </span>
                  {reason ? <span className="opt-warn">{reason}</span> : null}
                  {!reason && badge ? (
                    <span className={local ? 'opt-health' : 'opt-auth'}>{badge}</span>
                  ) : null}
                  {o.key === currentKey ? <Icon name="check" size={12} /> : null}
                </button>
              )
            }
            // Inside each section, group by VENDOR. Prometheus PR 542 gave every preset its
            // own versions, so "Cloud" became a ~28-row flat scroll with each vendor's models
            // adjacent but unmarked — finding "the Qwen ones" meant reading every line. The
            // daemon's order is preserved, so each vendor still leads with its default.
            // "Other model…" closes each cloud provider's rows: a name its list does not have yet, added by Prometheus
            // to its own settings and then picked for this chat. Never on a box of your own (it lists what it serves).
            const other = (v: { id: string; label: string; options: ModelOption[] }): ReactElement | null => {
              if (!onAddModel || !canTakeOtherModel(v.options, defaultKey)) return null
              if (adding !== v.id) {
                return (
                  <button
                    className="model-switcher-opt model-switcher-other"
                    data-testid="model-other"
                    data-preset={v.id}
                        onClick={() => {
                      if (addBusy) return
                      setAdding(v.id)
                      setDraft('')
                      setAddError('')
                    }}
                  >
                    <span className="opt-main">
                      <span className="opt-label" style={{ color: 'var(--c-text-dim)', fontWeight: 400, fontSize: 12 }}>{MC.other}</span>
                    </span>
                  </button>
                )
              }
              const submit = async (): Promise<void> => {
                const problem = modelNameProblem(draft)
                if (problem) return setAddError(problem)
                setAddBusy(true)
                setAddError('')
                const err = await onAddModel(v.id, v.label, draft.trim()).catch(() => MC.failed)
                setAddBusy(false)
                if (err) return setAddError(err)
                setAdding(null)
                setOpen(false)
              }
              return (
                <div data-testid="model-other-form" data-preset={v.id} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 12px 8px' }}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      autoFocus
                      value={draft}
                      disabled={addBusy}
                      spellCheck={false}
                      aria-label={`${MC.other} ${v.label}`}
                      placeholder={modelChoicesFill(MC.placeholder, { vendor: v.label })}
                      onChange={(e) => {
                        setDraft(e.target.value)
                        setAddError('')
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          void submit()
                        } else if (e.key === 'Escape') {
                          e.stopPropagation()
                          setAdding(null)
                          // Focus goes back to the row that opened the field, not the page.
                          const id = v.id
                          requestAnimationFrame(() =>
                            ref.current?.querySelector<HTMLButtonElement>(`[data-testid="model-other"][data-preset="${CSS.escape(id)}"]`)?.focus()
                          )
                        }
                      }}
                      data-testid="model-other-input"
                      style={{ flex: 1, minWidth: 0, fontSize: 12, fontFamily: 'var(--font-mono)', padding: '3px 6px', background: 'var(--c-bg)', color: 'var(--c-text)', border: '1px solid var(--c-line)', borderRadius: 4 }}
                    />
                    <button className="model-switcher-btn" disabled={addBusy} onClick={() => void submit()} data-testid="model-other-use">
                      {addBusy ? MC.adding : MC.add}
                    </button>
                  </div>
                  {addError ? (
                    <div role="alert" data-testid="model-other-error" style={{ fontSize: 11, color: 'var(--warn)', whiteSpace: 'normal' }}>
                      {addError}
                    </div>
                  ) : (
                    <div style={{ fontSize: 11, color: 'var(--c-text-dim)', whiteSpace: 'normal' }}>{modelChoicesFill(MC.hint, { vendor: v.label })}</div>
                  )}
                </div>
              )
            }
            const section = (options: ModelOption[]): ReactElement => {
              const vendors = groupByVendor(options)
              if (!vendorHeadingsHelp(vendors)) {
                return (
                  <>
                    {options.map(render)}
                    {vendors.map((v) => (
                      <Fragment key={v.id}>{other(v)}</Fragment>
                    ))}
                  </>
                )
              }
              return (
                <>
                  {vendors.map((v) => (
                    <Fragment key={v.id}>
                      <div className="model-switcher-vendor">{v.label}</div>
                      {v.options.map(render)}
                      {other(v)}
                    </Fragment>
                  ))}
                </>
              )
            }
            return (
              <>
                {headed ? <div className="model-switcher-group">Local</div> : null}
                {section(groups.local)}
                {headed ? <div className="model-switcher-group">Cloud</div> : null}
                {section(groups.cloud)}
                <div className="menu-foot">Manage in Config → Models</div>
              </>
            )
          })()}
        </div>
      ) : null}
    </div>
  )
}
