import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { backendReading } from '@shared/backend-health'
import type { BackendStatusDTO } from '@shared/daemon-api'
import {
  HOME_MACHINES_COPY as C,
  buildMachineSavePayload,
  displayEngineName,
  formatWindowTokens,
  isSingleModelProvider,
  modelReasonWords,
  suggestMachineName,
  validateMachineName,
  validateMachineUrl,
  type CheckedModel,
  type HomeMachineRow,
  type MachineCheckResult,
  type MachinePlace,
  type MachineTestResult
} from '@shared/home-machines'
import { gpuWords, homeMachineKey, homeMachinePicture } from '@shared/machine-picture'
import { usePictureChoices } from '../picture-choices'
import { PictureButton, PicturePicker } from './PicturePicker'

// Config → Models → "Your own hardware" (editable home machines, gated on daemon `backend_settings`).
// Only mounted when the connected Prometheus advertises `backend_settings` AND this Beacon is an owner.
// Keys go straight to main via window.beacon.homeMachines.{check,save}, never through generic daemon.write.

const MONO = 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)'

const th: CSSProperties = {
  fontFamily: MONO,
  fontSize: 9,
  letterSpacing: 'var(--track-caps)',
  textTransform: 'uppercase',
  color: 'var(--ink3)',
  textAlign: 'left',
  padding: '0 8px 4px 0',
  fontWeight: 400,
  whiteSpace: 'nowrap'
}

const td: CSSProperties = {
  fontFamily: MONO,
  fontSize: 11.5,
  color: 'var(--ink5)',
  padding: '0 8px 0 0',
  height: 32,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  maxWidth: 0,
  borderTop: '1px solid var(--line3)',
  verticalAlign: 'middle'
}

const stateChip = (tone: 'ok' | 'idle' | 'err' | 'none'): CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  fontFamily: MONO,
  fontSize: 10,
  letterSpacing: '0.06em',
  color:
    tone === 'ok'
      ? 'var(--online-text)'
      : tone === 'idle'
        ? 'var(--idle-text)'
        : tone === 'err'
          ? 'var(--sang-text)'
          : 'var(--ink4)'
})

const dot = (tone: 'ok' | 'idle' | 'err' | 'none'): CSSProperties => ({
  width: 6,
  height: 6,
  borderRadius: '50%',
  flex: 'none',
  background:
    tone === 'ok'
      ? 'var(--online)'
      : tone === 'idle'
        ? 'var(--idle)'
        : tone === 'err'
          ? 'var(--sang)'
          : 'var(--ink4)'
})

const countChip: CSSProperties = {
  font: 'inherit',
  fontFamily: MONO,
  fontSize: 10,
  color: 'var(--ink3)',
  background: 'var(--line3)',
  borderRadius: 4,
  padding: '1px 6px',
  border: 'none',
  cursor: 'pointer'
}

const metaChip: CSSProperties = {
  fontFamily: MONO,
  fontSize: 9.5,
  color: 'var(--ink3)',
  background: 'var(--line3)',
  borderRadius: 4,
  padding: '1px 5px',
  marginLeft: 6
}

const hostCell: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8 }

const primaryBtn = (disabled: boolean): CSSProperties => ({
  font: 'inherit',
  fontSize: 12,
  padding: '5px 12px',
  borderRadius: 6,
  border: '1px solid var(--c-line)',
  background: 'var(--c-raise)',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  flexShrink: 0
})

const rowBtn = (disabled: boolean, danger = false): CSSProperties => ({
  font: 'inherit',
  fontFamily: MONO,
  fontSize: 10.5,
  padding: '2px 7px',
  borderRadius: 4,
  border: '1px solid var(--line2)',
  background: 'transparent',
  color: disabled ? 'var(--c-text-faint)' : danger ? 'var(--sang-text)' : 'var(--ink2)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  flexShrink: 0
})

const formCard: CSSProperties = {
  background: 'var(--c-base)',
  border: '1px solid var(--c-line)',
  borderRadius: 8,
  padding: '12px 14px',
  marginBottom: 12,
  display: 'flex',
  flexDirection: 'column',
  gap: 10
}

const fieldRow: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4
}

const fieldLabel: CSSProperties = {
  fontSize: 12,
  color: 'var(--c-text-dim)'
}

const textInput = (disabled: boolean): CSSProperties => ({
  width: '100%',
  boxSizing: 'border-box',
  font: 'inherit',
  fontSize: 12.5,
  fontFamily: MONO,
  padding: '6px 9px',
  borderRadius: 6,
  border: '1px solid var(--c-line)',
  background: 'var(--c-inset)',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
  outline: 'none'
})

const checkBanner: CSSProperties = {
  padding: '8px 10px',
  borderRadius: 6,
  border: '1px solid var(--line2)',
  background: 'var(--c-raise)',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap',
  fontSize: 12.5,
  color: 'var(--c-text)'
}

const internetBox: CSSProperties = {
  padding: '8px 10px',
  borderRadius: 6,
  border: '1px solid var(--c-line)',
  background: 'var(--c-raise)',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  fontSize: 12.5,
  color: 'var(--c-text)'
}

const errLine: CSSProperties = {
  fontSize: 12,
  color: 'var(--sang-text)',
  lineHeight: 1.4
}

const noteLine: CSSProperties = {
  fontSize: 12,
  color: 'var(--c-text-dim)',
  lineHeight: 1.4
}

function shortModel(identity: string | null | undefined): string {
  if (!identity) return 'unknown'
  const tail = identity.split('/').pop() ?? identity
  return tail.endsWith('.gguf') ? tail.slice(0, -5) : tail
}

function toStatusDto(row: HomeMachineRow): BackendStatusDTO {
  return {
    name: row.name,
    provider: row.provider,
    base_url: row.baseUrl ?? undefined,
    ok: row.ok,
    probed: row.probed,
    stale: row.stale,
    model: row.model,
    model_path: row.modelPath,
    n_ctx: row.nCtx,
    latency_ms: row.latencyMs,
    probed_at: row.probedAt,
    error: row.error,
    changed_at: row.changedAt,
    loaded_models: row.loadedModels,
    available_models: row.availableModels
  }
}

function rowReadingState(row: HomeMachineRow): { tone: 'ok' | 'err' | 'none'; label: string; reason: string | null } {
  const r = backendReading(undefined, toStatusDto(row))
  if (r.state === 'checking') return { tone: 'none', label: 'checking', reason: null }
  if (r.state === 'up') return { tone: 'ok', label: 'up', reason: null }
  return { tone: 'err', label: 'down', reason: r.reason }
}

interface FormState {
  mode: 'add' | 'edit'
  name: string
  baseUrl: string
  apiKey: string
  clearKey: boolean
  hadSavedKey: boolean
  model: string
  contextLimit: string
  /** On Edit: the saved values from `row.saved` before editing (only deltas are sent). */
  initialSaved: { model: string; contextLimit: string }
  /** Detected/measured values shown only as grey hints, never saved unless chosen. */
  measuredModel: string | null
  measuredWindow: number | null
  provider: string | null
  engine: string | null
  checkResult: Extract<MachineCheckResult, { ok: true }> | null
  checkedUrl: string
  internetConfirm: boolean
  needsInternetConfirm: boolean
  existingModels: string[]
}

function emptyAddForm(): FormState {
  return {
    mode: 'add',
    name: '',
    baseUrl: '',
    apiKey: '',
    clearKey: false,
    hadSavedKey: false,
    model: '',
    contextLimit: '',
    initialSaved: { model: '', contextLimit: '' },
    measuredModel: null,
    measuredWindow: null,
    provider: null,
    engine: null,
    checkResult: null,
    checkedUrl: '',
    internetConfirm: false,
    needsInternetConfirm: false,
    existingModels: []
  }
}

function editFormFor(row: HomeMachineRow): FormState {
  const initialModels = Array.from(
    new Set([
      ...(row.saved.model ? [row.saved.model] : []),
      ...(row.saved.models ?? []),
      ...(row.model ? [row.model] : []),
      ...row.availableModels,
      ...row.loadedModels
    ])
  )
  const savedModel = row.saved.model ?? ''
  const savedCtx = row.saved.contextLimit !== null ? String(row.saved.contextLimit) : ''
  return {
    mode: 'edit',
    name: row.name,
    baseUrl: row.baseUrl ?? '',
    apiKey: '',
    clearKey: false,
    hadSavedKey: row.keySet,
    model: savedModel,
    contextLimit: savedCtx,
    initialSaved: { model: savedModel, contextLimit: savedCtx },
    measuredModel: row.model,
    measuredWindow: row.nCtx,
    provider: row.provider,
    engine: row.engine,
    checkResult: null,
    checkedUrl: row.baseUrl ?? '',
    internetConfirm: false,
    needsInternetConfirm: false,
    existingModels: initialModels
  }
}

export interface HomeMachinesSectionProps {
  onlyProblems: boolean
  /** Bumped when Main model saves a cloud switch that auto-saved own hardware into `backends:`. */
  refreshKey?: number
  /** Names of saved machines that currently back the Main model (running and/or saved for next start). */
  mainModelBackends?: ReadonlySet<string>
  onMachinesLoaded?: (machines: HomeMachineRow[]) => void
  onChanged?: () => void
}

export function HomeMachinesSection({
  onlyProblems,
  refreshKey = 0,
  mainModelBackends,
  onMachinesLoaded,
  onChanged
}: HomeMachinesSectionProps) {
  const [machines, setMachines] = useState<HomeMachineRow[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testingName, setTestingName] = useState<string | null>(null)
  const [testResults, setTestResults] = useState<Record<string, MachineTestResult>>({})
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)
  const { choices, choose } = usePictureChoices()
  const [picking, setPicking] = useState<string | null>(null)
  const [removingName, setRemovingName] = useState<string | null>(null)
  const [removeError, setRemoveError] = useState<string | null>(null)

  const lastGatewayRef = useRef<string | null>(null)
  const epochRef = useRef(0)

  const load = useCallback(async (): Promise<void> => {
    const b = window.beacon
    if (!b?.homeMachines) return
    const epoch = epochRef.current
    const res = await b.homeMachines.list()
    if (epoch !== epochRef.current) return
    if (!res.ok) {
      setLoadError(res.error)
      return
    }
    setLoadError(null)
    setMachines(res.machines)
    onMachinesLoaded?.(res.machines)
  }, [onMachinesLoaded])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  // Refresh cleanly when switching to another Prometheus; ignore status ticks on the same gateway.
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let alive = true
    void b.connection
      .status()
      .then((s) => {
        if (alive && lastGatewayRef.current === null) lastGatewayRef.current = s.gateway
      })
      .catch(() => undefined)
    const off = b.connection.onStatus((s) => {
      if (lastGatewayRef.current === null) {
        lastGatewayRef.current = s.gateway
        return
      }
      if (s.gateway !== lastGatewayRef.current) {
        lastGatewayRef.current = s.gateway
        epochRef.current += 1
        setMachines(null)
        setExpanded(null)
        setForm(null)
        setFormError(null)
        setConfirmRemove(null)
        setRemoveError(null)
        setTestResults({})
        setNotice(null)
        setLoadError(null)
        setChecking(false)
        setSaving(false)
        setTestingName(null)
        setRemovingName(null)
        if (s.state === 'connected' && s.backendSettings === true) void load()
      }
    })
    return () => {
      alive = false
      off()
    }
  }, [load])

  const openAdd = (): void => {
    setForm(emptyAddForm())
    setFormError(null)
    setNotice(null)
    setConfirmRemove(null)
  }

  const openEdit = (row: HomeMachineRow): void => {
    if (!row.editable) return
    setForm(editFormFor(row))
    setFormError(null)
    setNotice(null)
    setConfirmRemove(null)
  }

  const runCheck = async (): Promise<void> => {
    const b = window.beacon
    if (!b?.homeMachines || !form || checking || saving) return
    const urlErr = validateMachineUrl(form.baseUrl)
    if (urlErr) {
      setFormError(urlErr)
      return
    }
    const epoch = epochRef.current
    setChecking(true)
    setFormError(null)
    try {
      const res = await b.homeMachines.check({
        base_url: form.baseUrl.trim(),
        ...(form.apiKey.trim() && !form.clearKey
          ? { api_key: form.apiKey.trim() }
          : form.mode === 'edit' && !form.clearKey
            ? { name: form.name }
            : {})
      })
      if (epoch !== epochRef.current) return
      if (!res.ok) {
        setForm((prev) =>
          prev
            ? {
                ...prev,
                checkResult: null,
                checkedUrl: '',
                needsInternetConfirm: false,
                internetConfirm: false
              }
            : prev
        )
        setFormError(res.reason)
        return
      }
      const existingNames = (machines ?? []).map((m) => m.name)
      const usableModels = res.models.filter((m) => m.usable)
      const usableFirst = usableModels[0]?.id ?? ''
      const singleModel = isSingleModelProvider(res.provider, res.engine)
      const chosenModel = singleModel
        ? ''
        : form.mode === 'edit'
          ? form.model
          : form.model && usableModels.some((m) => m.id === form.model)
            ? form.model
            : usableFirst
      const suggested =
        form.mode === 'add' && !form.name.trim()
          ? suggestMachineName(res.baseUrl || form.baseUrl, res.engine || res.provider, existingNames)
          : form.name
      setForm((prev) =>
        prev
          ? {
              ...prev,
              baseUrl: res.baseUrl || prev.baseUrl.trim(),
              checkedUrl: res.baseUrl || prev.baseUrl.trim(),
              checkResult: res,
              provider: res.provider,
              engine: res.engine,
              measuredModel: usableFirst || res.models[0]?.id || prev.measuredModel,
              name: suggested,
              model: chosenModel,
              needsInternetConfirm: res.place === 'internet',
              internetConfirm: res.place === 'internet' ? prev.internetConfirm : false
            }
          : prev
      )
      if (res.models.length > 0 && usableModels.length === 0) {
        setFormError('No usable model was found on that server.')
      }
    } finally {
      if (epoch === epochRef.current) setChecking(false)
    }
  }

  const runSave = async (): Promise<void> => {
    const b = window.beacon
    if (!b?.homeMachines || !form || saving || checking) return
    const nameErr = form.mode === 'add' ? validateMachineName(form.name) : null
    if (nameErr) {
      setFormError(nameErr)
      return
    }
    const urlErr = validateMachineUrl(form.baseUrl)
    if (urlErr) {
      setFormError(urlErr)
      return
    }
    const requiresInternet = form.needsInternetConfirm || form.checkResult?.place === 'internet'
    if (requiresInternet && !form.internetConfirm) {
      setFormError(C.internetConfirm)
      return
    }

    const built = buildMachineSavePayload({
      mode: form.mode,
      name: form.name,
      baseUrl: form.baseUrl,
      model: form.model,
      contextLimit: form.contextLimit,
      apiKey: form.apiKey,
      clearKey: form.clearKey,
      confirmInternet: form.internetConfirm,
      provider: form.checkResult?.provider ?? form.provider,
      engine: form.checkResult?.engine ?? form.engine,
      initialSaved: form.initialSaved
    })
    if (!built.ok) {
      setFormError(built.error)
      return
    }

    const epoch = epochRef.current
    setSaving(true)
    setFormError(null)
    try {
      const res = await b.homeMachines.save(built.payload)
      if (epoch !== epochRef.current) return
      if (!res.ok) {
        if (res.needsInternetConfirm) {
          setForm((prev) => (prev ? { ...prev, needsInternetConfirm: true } : prev))
        }
        setFormError(res.error)
        if (res.code === 'config_changed' || res.code === 'unknown_backend') {
          void load()
        }
        return
      }
      const savedName = res.machine?.name ?? form.name.trim()
      setForm(null)
      setTestResults((prev) => {
        if (!(savedName in prev)) return prev
        const next = { ...prev }
        delete next[savedName]
        return next
      })
      setNotice(res.chatCommandsAfterRestart ? C.afterRestartNote(savedName) : C.savedNote(savedName))
      await load()
      if (epoch === epochRef.current) onChanged?.()
    } finally {
      if (epoch === epochRef.current) setSaving(false)
    }
  }

  const runTest = async (name: string): Promise<void> => {
    const b = window.beacon
    if (!b?.homeMachines || testingName !== null) return
    const epoch = epochRef.current
    setTestingName(name)
    try {
      const res = await b.homeMachines.test(name)
      if (epoch !== epochRef.current) return
      setTestResults((prev) => ({ ...prev, [name]: res }))
      // Contract v2: Test probes the machine again first so its row is fresh — reload rows afterwards.
      await load()
      if (epoch === epochRef.current) onChanged?.()
    } finally {
      if (epoch === epochRef.current) setTestingName(null)
    }
  }

  const runRemove = async (name: string): Promise<void> => {
    const b = window.beacon
    if (!b?.homeMachines || removingName !== null) return
    const epoch = epochRef.current
    setRemovingName(name)
    setRemoveError(null)
    try {
      const res = await b.homeMachines.remove(name)
      if (epoch !== epochRef.current) return
      if (!res.ok) {
        setRemoveError(res.error)
        if (res.code === 'unknown_backend' || res.code === 'config_changed') void load()
        return
      }
      setConfirmRemove(null)
      setTestResults((prev) => {
        if (!(name in prev)) return prev
        const next = { ...prev }
        delete next[name]
        return next
      })
      if (form?.mode === 'edit' && form.name === name) setForm(null)
      setNotice(C.removedNote(name, res.chatsMoved))
      await load()
      if (epoch === epochRef.current) onChanged?.()
    } finally {
      if (epoch === epochRef.current) setRemovingName(null)
    }
  }

  const rank = (row: HomeMachineRow): number =>
    ({ down: 0, checking: 1, up: 2 })[backendReading(undefined, toStatusDto(row)).state]

  const rows = (machines ?? [])
    .filter((row) => !onlyProblems || backendReading(undefined, toStatusDto(row)).state !== 'up')
    .sort((a, z) => rank(a) - rank(z))

  const formCheckReady =
    form !== null &&
    (form.mode === 'edit' || (form.checkResult !== null && form.checkedUrl === form.baseUrl.trim()))
  const requiresInternet =
    form !== null && (form.needsInternetConfirm || form.checkResult?.place === 'internet')
  const hasUnusableOnly =
    form !== null &&
    form.checkResult !== null &&
    form.checkResult.models.length > 0 &&
    form.checkResult.models.every((m) => !m.usable)
  const saveDisabled =
    !form ||
    saving ||
    checking ||
    !formCheckReady ||
    hasUnusableOnly ||
    (form.mode === 'add' && !form.name.trim()) ||
    !form.baseUrl.trim() ||
    (requiresInternet && !form.internetConfirm)

  const checkDisabled = !form || checking || saving || !form.baseUrl.trim()

  const modelOptions: CheckedModel[] = form?.checkResult
    ? form.checkResult.models
    : (form?.existingModels ?? []).map((id) => ({ id, window: null, usable: true, reason: null }))

  const placeBadgeText = (place: MachinePlace): string => C.placeLabel[place]

  return (
    <div data-testid="home-machines-section">
      {picking !== null ? (
        <PicturePicker
          name={picking}
          automatic={homeMachinePicture()}
          current={choices.get(homeMachineKey(picking))}
          onChoose={(c) => choose(homeMachineKey(picking), c)}
          onClose={() => setPicking(null)}
        />
      ) : null}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 8,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ color: 'var(--c-text-dim)', fontSize: 13, fontFamily: 'var(--font-body)', flex: 1, minWidth: 220 }}>
          Your own hardware, from the daemon&apos;s backend registry. Switch a chat with /&lt;name&gt; or the composer&apos;s
          model picker; changes apply right away without restarting.
        </div>
        {!form ? (
          <button
            type="button"
            onClick={openAdd}
            disabled={saving || removingName !== null}
            style={primaryBtn(saving || removingName !== null)}
            data-testid="add-machine-btn"
          >
            {C.addMachine}
          </button>
        ) : null}
      </div>

      {notice ? (
        <div style={{ ...noteLine, marginBottom: 8, color: 'var(--online-text)' }} data-testid="home-machines-notice" role="status">
          {notice}
        </div>
      ) : null}
      {loadError ? (
        <div style={{ ...errLine, marginBottom: 8 }} data-testid="home-machines-load-error" role="alert">
          {loadError}
        </div>
      ) : null}

      {form ? (
        <div style={formCard} data-testid="home-machine-form">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <strong style={{ fontSize: 13, color: 'var(--ink)' }}>
              {form.mode === 'add' ? 'Add a machine' : `Edit ${form.name}`}
            </strong>
            <button
              type="button"
              onClick={() => { setForm(null); setFormError(null) }}
              disabled={saving || checking}
              style={rowBtn(saving || checking)}
            >
              Cancel
            </button>
          </div>

          {form.mode === 'edit' && mainModelBackends?.has(form.name) ? (
            <div style={noteLine} data-testid="machine-main-model-note">
              {C.editMainModelNote}
            </div>
          ) : null}

          <div style={fieldRow}>
            <label htmlFor="hm-url" style={fieldLabel}>Address</label>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                id="hm-url"
                type="text"
                spellCheck={false}
                placeholder={C.urlPlaceholder}
                value={form.baseUrl}
                disabled={checking || saving}
                style={textInput(checking || saving)}
                onChange={(e) =>
                  setForm((prev) =>
                    prev
                      ? {
                          ...prev,
                          baseUrl: e.target.value,
                          checkResult: null,
                          checkedUrl: '',
                          needsInternetConfirm: false,
                          internetConfirm: false
                        }
                      : prev
                  )
                }
                data-testid="machine-url-input"
              />
              <button
                type="button"
                onClick={() => void runCheck()}
                disabled={checkDisabled}
                style={primaryBtn(checkDisabled)}
                data-testid="machine-check-btn"
              >
                {checking ? 'Checking…' : 'Check'}
              </button>
            </div>
          </div>

          <div style={fieldRow}>
            <label htmlFor="hm-key" style={fieldLabel}>
              API key {form.hadSavedKey ? '(a key is saved on the Prometheus computer)' : '(optional)'}
            </label>
            <input
              id="hm-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={form.hadSavedKey ? C.keyPlaceholderKeep : C.keyPlaceholderAdd}
              value={form.apiKey}
              disabled={checking || saving || form.clearKey}
              style={textInput(checking || saving || form.clearKey)}
              onChange={(e) => setForm((prev) => (prev ? { ...prev, apiKey: e.target.value } : prev))}
              data-testid="machine-key-input"
            />
            {form.mode === 'edit' && form.hadSavedKey ? (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--c-text-dim)', cursor: 'pointer', marginTop: 2 }}>
                <input
                  type="checkbox"
                  checked={form.clearKey}
                  disabled={checking || saving}
                  onChange={(e) =>
                    setForm((prev) =>
                      prev ? { ...prev, clearKey: e.target.checked, apiKey: e.target.checked ? '' : prev.apiKey } : prev
                    )
                  }
                  data-testid="machine-clear-key"
                />
                Remove saved key
              </label>
            ) : null}
          </div>

          {form.checkResult ? (
            <div style={checkBanner} data-testid="machine-check-summary">
              <span style={dot('ok')} />
              <strong>{form.checkResult.summary}</strong>
              <span style={metaChip}>{placeBadgeText(form.checkResult.place)}</span>
            </div>
          ) : null}

          {formCheckReady ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
                <div style={fieldRow}>
                  <label htmlFor="hm-model" style={fieldLabel}>Model</label>
                  {isSingleModelProvider(form.checkResult?.provider ?? form.provider, form.checkResult?.engine ?? form.engine) ? (
                    <input
                      id="hm-model"
                      type="text"
                      readOnly
                      value=""
                      placeholder={
                        form.checkResult?.models[0]?.id
                          ? `Auto from server (${form.checkResult.models[0].id})`
                          : form.measuredModel
                            ? `Auto from server (${form.measuredModel})`
                            : 'Auto from server'
                      }
                      disabled
                      style={textInput(true)}
                      data-testid="machine-model-auto"
                    />
                  ) : modelOptions.length > 0 ? (
                    <select
                      id="hm-model"
                      value={form.model}
                      disabled={checking || saving}
                      style={textInput(checking || saving)}
                      onChange={(e) => {
                        const nextId = e.target.value
                        setForm((prev) => (prev ? { ...prev, model: nextId } : prev))
                      }}
                      data-testid="machine-model-select"
                    >
                      {form.mode === 'edit' ? (
                        <option value="">
                          {form.measuredModel ? `Auto from server (${form.measuredModel})` : 'Auto from server'}
                        </option>
                      ) : !form.model ? (
                        <option value="">Pick a model</option>
                      ) : null}
                      {!modelOptions.some((m) => m.id === form.model) && form.model ? (
                        <option value={form.model}>{form.model}</option>
                      ) : null}
                      {modelOptions.map((m) => {
                        const w = formatWindowTokens(m.window)
                        const reasonText = modelReasonWords(m.reason)
                        const suffix = !m.usable
                          ? ` — ${reasonText ?? 'not usable'}`
                          : w
                            ? ` (${w})`
                            : ''
                        return (
                          <option key={m.id} value={m.id} disabled={!m.usable}>
                            {m.id}{suffix}
                          </option>
                        )
                      })}
                    </select>
                  ) : (
                    <input
                      id="hm-model"
                      type="text"
                      spellCheck={false}
                      placeholder={form.measuredModel ? `Auto from server (${form.measuredModel})` : 'Auto from server'}
                      value={form.model}
                      disabled={checking || saving}
                      style={textInput(checking || saving)}
                      onChange={(e) => setForm((prev) => (prev ? { ...prev, model: e.target.value } : prev))}
                      data-testid="machine-model-input"
                    />
                  )}
                </div>

                {form.mode === 'add' ? (
                  <div style={fieldRow}>
                    <label htmlFor="hm-name" style={fieldLabel}>Name (used for /&lt;name&gt;)</label>
                    <input
                      id="hm-name"
                      type="text"
                      spellCheck={false}
                      placeholder="gpu_box"
                      value={form.name}
                      disabled={checking || saving}
                      style={textInput(checking || saving)}
                      onChange={(e) =>
                        setForm((prev) => (prev ? { ...prev, name: e.target.value.toLowerCase() } : prev))
                      }
                      data-testid="machine-name-input"
                    />
                  </div>
                ) : null}

                <div style={fieldRow}>
                  <label htmlFor="hm-ctx" style={fieldLabel}>Context limit (optional)</label>
                  <input
                    id="hm-ctx"
                    type="text"
                    inputMode="numeric"
                    spellCheck={false}
                    placeholder={(() => {
                      const checkedWin =
                        modelOptions.find((m) => m.id === form.model)?.window ??
                        form.checkResult?.models.find((m) => m.usable)?.window ??
                        form.measuredWindow
                      const label = formatWindowTokens(checkedWin)
                      return label ? `Auto from server (${label})` : 'Auto from server'
                    })()}
                    value={form.contextLimit}
                    disabled={checking || saving}
                    style={textInput(checking || saving)}
                    onChange={(e) => setForm((prev) => (prev ? { ...prev, contextLimit: e.target.value } : prev))}
                    data-testid="machine-context-input"
                  />
                </div>
              </div>

              {requiresInternet ? (
                <label style={internetBox} data-testid="machine-internet-confirm-box">
                  <input
                    type="checkbox"
                    checked={form.internetConfirm}
                    disabled={saving || checking}
                    onChange={(e) =>
                      setForm((prev) => (prev ? { ...prev, internetConfirm: e.target.checked } : prev))
                    }
                    data-testid="machine-internet-confirm"
                  />
                  <span>{C.internetConfirm}</span>
                </label>
              ) : null}
            </>
          ) : (
            <div style={noteLine}>
              Enter an address and click <strong>Check</strong> to see what server and models are running there.
            </div>
          )}

          {formError ? (
            <div style={errLine} role="alert" data-testid="home-machine-form-error">
              {formError}
            </div>
          ) : null}

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              onClick={() => void runSave()}
              disabled={saveDisabled}
              style={primaryBtn(saveDisabled)}
              data-testid="machine-save-btn"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      ) : null}

      {machines === null && !loadError ? (
        <div style={{ color: 'var(--c-text-dim)', fontSize: 13 }}>Loading your machines…</div>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }} data-testid="backend-table">
          <thead>
            <tr>
              <th style={{ ...th, width: 194 }}>host</th>
              <th style={th}>runtime · model</th>
              <th style={{ ...th, width: 112 }}>endpoint</th>
              <th style={{ ...th, width: 48 }}>window</th>
              <th style={{ ...th, width: 48 }}>lat</th>
              <th style={{ ...th, width: 88 }}>state</th>
              <th style={{ ...th, width: 154 }} />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td style={{ ...td, color: 'var(--ink2)', fontFamily: 'var(--font-body)', fontSize: 13 }} colSpan={7}>
                  {onlyProblems ? 'Every machine is up.' : 'No home machines saved yet.'}
                </td>
              </tr>
            ) : null}
            {rows.map((row) => {
              const st = rowReadingState(row)
              const isOpen = expanded === row.name
              const testRes = testResults[row.name]
              const isConfirming = confirmRemove === row.name
              const busyRow = testingName === row.name || removingName === row.name
              const engineLabel = displayEngineName(row.engine, row.provider)
              const look = homeMachinePicture(choices.get(homeMachineKey(row.name)))
              // All of it, for when the name and its chips do not fit in the cell.
              const hostWords = [row.name, row.isFallback ? 'fallback' : null, row.keySet ? 'key' : null, look.gpus > 0 ? gpuWords(look.gpus) : null].filter(Boolean).join(' · ')
              return (
                <Fragment key={row.name}>
                  <tr data-testid="backend-row" data-machine={row.name} data-state={st.label}>
                    <td style={{ ...td, color: 'var(--ink)', overflow: 'visible' }} title={hostWords} data-untrusted>
                      <span style={hostCell}>
                        <PictureButton name={row.name} look={look} width={30} onClick={() => setPicking(row.name)} />
                        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {row.name}
                          {row.name === 'local' ? <span style={{ color: 'var(--ink3)' }}> · default</span> : null}
                          {row.isFallback ? <span style={metaChip}>fallback</span> : null}
                          {row.keySet ? <span style={metaChip}>key</span> : null}
                          {look.gpus > 0 ? <span style={metaChip}>{gpuWords(look.gpus)}</span> : null}
                        </span>
                      </span>
                    </td>
                    <td style={td} title={`${engineLabel} · ${row.modelPath ?? row.model ?? ''}`} data-untrusted>
                      {engineLabel} · {shortModel(row.modelPath ?? row.model)}
                      {row.availableModels.length > 0 ? (
                        <button
                          type="button"
                          style={{ ...countChip, marginLeft: 8 }}
                          onClick={() => setExpanded(isOpen ? null : row.name)}
                          aria-expanded={isOpen}
                          title={row.availableModels.join(', ')}
                          data-untrusted
                        >
                          {row.availableModels.length} models
                        </button>
                      ) : null}
                    </td>
                    <td style={{ ...td, color: 'var(--ink4)' }} title={row.baseUrl ?? ''} data-untrusted>{row.baseUrl ?? '—'}</td>
                    <td style={{ ...td, color: 'var(--ink4)' }}>{formatWindowTokens(row.nCtx) ?? '—'}</td>
                    <td style={{ ...td, color: 'var(--ink4)' }}>
                      {typeof row.latencyMs === 'number' ? `${Math.round(row.latencyMs)}ms` : '—'}
                    </td>
                    <td
                      style={td}
                      title={[
                        st.reason,
                        row.error && st.reason ? `(${row.error})` : null,
                        row.probedAt ? `last checked ${new Date(row.probedAt).toLocaleTimeString()}` : null
                      ]
                        .filter(Boolean)
                        .join(' ') || undefined}
                      data-untrusted
                    >
                      <span style={stateChip(st.tone)}>
                        <span style={dot(st.tone)} />
                        {st.label}
                        {st.reason ? (
                          <span style={{ color: 'var(--ink4)', letterSpacing: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {' '}· {st.reason}
                          </span>
                        ) : null}
                      </span>
                    </td>
                    <td style={{ ...td, textAlign: 'right', overflow: 'visible', maxWidth: 'none' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {row.editable ? (
                          <button
                            type="button"
                            onClick={() => openEdit(row)}
                            disabled={busyRow || saving}
                            style={rowBtn(busyRow || saving)}
                            data-testid={`machine-edit-${row.name}`}
                          >
                            Edit
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void runTest(row.name)}
                          disabled={testingName !== null}
                          style={rowBtn(testingName !== null)}
                          data-testid={`machine-test-${row.name}`}
                          title="Send a small test tool request to this machine"
                        >
                          {testingName === row.name ? '…' : 'Test'}
                        </button>
                        {row.editable ? (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmRemove(isConfirming ? null : row.name)
                              setRemoveError(null)
                            }}
                            disabled={busyRow || saving}
                            style={rowBtn(busyRow || saving, true)}
                            data-testid={`machine-remove-${row.name}`}
                          >
                            Remove
                          </button>
                        ) : null}
                      </span>
                    </td>
                  </tr>

                  {isOpen ? (
                    <tr>
                      <td
                        style={{
                          ...td,
                          height: 'auto',
                          whiteSpace: 'normal',
                          padding: '4px 8px 8px 0',
                          color: 'var(--ink4)',
                          fontSize: 11,
                          borderTop: 'none'
                        }}
                        colSpan={7}
                      >
                        available: {row.availableModels.join(', ')}
                        {row.loadedModels.length > 0 ? ` · loaded: ${row.loadedModels.join(', ')}` : ''}
                      </td>
                    </tr>
                  ) : null}

                  {testRes ? (
                    <tr data-testid={`machine-test-result-${row.name}`}>
                      <td
                        style={{
                          ...td,
                          height: 'auto',
                          whiteSpace: 'normal',
                          padding: '4px 8px 8px 0',
                          fontFamily: 'var(--font-body)',
                          fontSize: 12,
                          color: testRes.ok && testRes.answers ? 'var(--online-text)' : 'var(--sang-text)',
                          borderTop: 'none'
                        }}
                        colSpan={7}
                      >
                        {testRes.ok ? testRes.summary : testRes.error}
                      </td>
                    </tr>
                  ) : null}

                  {isConfirming ? (
                    <tr data-testid={`machine-remove-confirm-${row.name}`}>
                      <td
                        style={{
                          ...td,
                          height: 'auto',
                          whiteSpace: 'normal',
                          padding: '6px 8px 10px 0',
                          fontFamily: 'var(--font-body)',
                          fontSize: 12.5,
                          color: 'var(--c-text)',
                          borderTop: 'none'
                        }}
                        colSpan={7}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <span>{C.removeConfirmPrompt(row.name, row.chats)}</span>
                          {row.isFallback ? <span style={errLine}>{C.fallbackNote}</span> : null}
                          {removeError ? <span style={errLine} role="alert">{removeError}</span> : null}
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <button
                              type="button"
                              onClick={() => void runRemove(row.name)}
                              disabled={removingName !== null || row.isFallback}
                              style={rowBtn(removingName !== null || row.isFallback, true)}
                              data-testid={`machine-remove-confirm-btn-${row.name}`}
                            >
                              {removingName === row.name ? 'Removing…' : 'Remove machine'}
                            </button>
                            <button
                              type="button"
                              onClick={() => { setConfirmRemove(null); setRemoveError(null) }}
                              disabled={removingName !== null}
                              style={rowBtn(removingName !== null)}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
