import { useEffect, useState, type CSSProperties } from 'react'
import {
  addServerProblem,
  DEFAULT_TOKEN_HEADER,
  healthLabel,
  keyKnowledge,
  MAIN_KEY_NOTE,
  offersWrites,
  MCP_SERVERS_PATH,
  parseMcpServers,
  toggleTool,
  toolAllowed,
  urlServerBody,
  urlServerProblem,
  writeFailure,
  type KeyKnowledge,
  type McpServer,
  type UrlTransport
} from '@shared/connectors'
import {
  CONNECTOR_CATALOG,
  CONNECTOR_CATEGORIES,
  filterConnectorCatalog,
  findInstalledForPreset,
  initialPresetDraft,
  presetCommandPreview,
  presetProblem,
  presetServerBody,
  type ConnectorCategory,
  type ConnectorPreset,
  type PresetDraft
} from '@shared/connector-catalog'
import { DEVICES_PATH } from '@shared/device-role'
import { ServiceBadge } from './ServiceBadge'

// Config → Connectors — Installed MCP server cards + Curated Connector Gallery over
// Prometheus's MCP client (`/api/mcp/servers`).
//
// Invariants preserved from Prometheus issue 332 / Beacon B1:
// - Two server sources: prometheus.yaml (read-only over REST) and the daemon's 0600 store.
// - Writes apply to the live runtime; every write refetches from Prometheus (single source of truth).
// - Only the main key may add/edit/remove MCP servers (`keyKnowledge` / `offersWrites`).
// - Secrets (auth tokens, stdio env values) live only in form state during submission, are sent
//   once in POST, cleared immediately when POST settles, and blanked from any refusal via `writeFailure`.

const MONO = 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)'
const MAX_W = 880

const card: CSSProperties = {
  border: '1px solid var(--c-line)',
  borderRadius: 10,
  background: 'var(--c-base)',
  padding: '10px 12px',
  marginBottom: 8,
  maxWidth: MAX_W
}
const btn = (danger = false): CSSProperties => ({
  fontSize: 11,
  padding: '4px 10px',
  borderRadius: 6,
  border: '1px solid var(--c-line)',
  background: 'var(--c-raise)',
  color: danger ? 'var(--c-err)' : 'var(--c-text)',
  cursor: 'pointer',
  fontFamily: 'inherit'
})
const accentBtn = (disabled = false): CSSProperties => ({
  fontSize: 11,
  padding: '4px 11px',
  borderRadius: 6,
  border: '1px solid var(--c-arc)',
  background: 'var(--c-arc-soft)',
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-arc-text)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  fontWeight: 600,
  fontFamily: 'inherit'
})
const input: CSSProperties = {
  fontSize: 12,
  padding: '5px 9px',
  background: 'var(--c-inset)',
  border: '1px solid var(--c-line)',
  borderRadius: 6,
  color: 'var(--c-text)',
  outline: 'none',
  fontFamily: 'inherit'
}
const pillBtn = (active: boolean): CSSProperties => ({
  fontSize: 11,
  padding: '4px 10px',
  borderRadius: 999,
  border: `1px solid ${active ? 'var(--c-arc)' : 'var(--c-line)'}`,
  background: active ? 'var(--c-arc-soft)' : 'var(--c-base)',
  color: active ? 'var(--c-arc-text)' : 'var(--c-text-dim)',
  cursor: 'pointer',
  fontFamily: 'inherit'
})
const segWrap: CSSProperties = {
  display: 'inline-flex',
  padding: 2,
  borderRadius: 8,
  border: '1px solid var(--c-line)',
  background: 'var(--c-inset)',
  gap: 2
}
const segBtn = (active: boolean): CSSProperties => ({
  fontSize: 11,
  padding: '3px 10px',
  borderRadius: 6,
  border: 'none',
  background: active ? 'var(--c-raise)' : 'transparent',
  color: active ? 'var(--c-text)' : 'var(--c-text-dim)',
  fontWeight: active ? 600 : 400,
  cursor: 'pointer',
  fontFamily: 'inherit'
})

const HEALTH_COLOR: Record<McpServer['health'], string> = {
  connected: 'var(--c-ok)',
  failed: 'var(--c-err)',
  disabled: 'var(--c-text-faint)',
  unknown: 'var(--c-warn)'
}

function ServerCard({
  s,
  onNote,
  note,
  reload,
  canWrite
}: {
  s: McpServer
  onNote: (id: string, n: string) => void
  note?: string
  reload: () => void
  canWrite: boolean
}) {
  const [open, setOpen] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const write = async (method: 'PATCH' | 'DELETE', body?: unknown): Promise<void> => {
    onNote(s.id, '…')
    try {
      const r = (await window.beacon?.daemon.write(`${MCP_SERVERS_PATH}/${encodeURIComponent(s.id)}`, body, method)) as {
        error?: string
        applies?: string
      } | null
      onNote(s.id, r?.error ? `failed: ${r.error}` : r?.applies && r.applies !== 'live' ? `applies: ${r.applies}` : '')
      reload()
    } catch (e) {
      onNote(s.id, writeFailure(e instanceof Error ? e.message : String(e), body).words)
    }
  }
  const locked = !!s.readOnly || !canWrite
  return (
    <div style={card} data-testid={`connector-installed-${s.id}`}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span aria-hidden style={{ width: 8, height: 8, borderRadius: 4, background: HEALTH_COLOR[s.health], flexShrink: 0 }} />
        <ServiceBadge name={`${s.name} ${s.url ?? s.command ?? ''}`} size={14} />
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>{s.name}</span>
        <span style={{ fontFamily: MONO, fontSize: 10, textTransform: 'uppercase', letterSpacing: 'var(--track-caps)', color: 'var(--c-text-faint)' }}>
          {s.transport}
        </span>
        {s.readOnly ? (
          <span
            style={{ fontFamily: MONO, fontSize: 10, textTransform: 'uppercase', letterSpacing: 'var(--track-caps)', color: 'var(--c-text-faint)' }}
            title="Defined in prometheus.yaml — the daemon never writes its own yaml, so this card is read-only over REST"
          >
            yaml · read-only
          </span>
        ) : null}
        <span style={{ flex: 1 }} />
        {locked ? null : (
          <>
            <button style={btn()} onClick={() => void write('PATCH', { enabled: !s.enabled })}>
              {s.enabled ? 'Disable' : 'Enable'}
            </button>
            {confirmRemove ? (
              <button style={btn(true)} onClick={() => void write('DELETE')} title="Yes, remove this server">
                Remove — sure?
              </button>
            ) : (
              <button style={btn(true)} onClick={() => setConfirmRemove(true)} title="Remove this server">
                Remove
              </button>
            )}
          </>
        )}
      </div>
      <div style={{ fontFamily: MONO, fontSize: 11, color: 'var(--c-text-dim)', margin: '6px 0 0 18px', overflowWrap: 'anywhere' }}>
        {s.transport === 'stdio' ? s.command ?? '(no command)' : s.url ?? '(no url)'}
      </div>
      <div style={{ fontSize: 11, color: s.health === 'failed' ? 'var(--c-err)' : 'var(--c-text-dim)', margin: '4px 0 0 18px' }}>
        {healthLabel(s)}
      </div>
      {s.headerNames.length > 0 ? (
        <div style={{ fontSize: 11, color: 'var(--c-text-dim)', margin: '4px 0 0 18px' }}>
          Signs in with a token Prometheus keeps ({s.headerNames.join(', ')}). It is never shown here.
        </div>
      ) : null}
      {s.tools.length > 0 ? (
        <div style={{ margin: '6px 0 0 18px' }}>
          <button
            style={{ ...btn(), border: 'none', background: 'transparent', color: 'var(--c-arc)', padding: 0 }}
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
          >
            {open ? '▾' : '▸'} tools ({s.allowedTools === null ? `all ${s.tools.length} allowed` : `${s.allowedTools.length} of ${s.tools.length} allowed`})
          </button>
          {open ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 4 }}>
              {s.tools.map((t) => (
                <label
                  key={t.name}
                  style={{ display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 12, color: 'var(--c-text)', cursor: locked ? 'default' : 'pointer' }}
                >
                  <input
                    type="checkbox"
                    checked={toolAllowed(s.allowedTools, t.name)}
                    disabled={locked}
                    onChange={() => void write('PATCH', { allowed_tools: toggleTool(s.allowedTools, s.tools, t.name) })}
                    aria-label={`Allow tool ${t.name}`}
                    title={s.readOnly ? 'yaml-defined server — edit allowed_tools in prometheus.yaml' : locked ? MAIN_KEY_NOTE.title : undefined}
                  />
                  <span style={{ fontFamily: MONO }}>{t.name}</span>
                  {t.readOnlyHint === false ? (
                    <span
                      style={{ fontFamily: MONO, fontSize: 9, textTransform: 'uppercase', letterSpacing: 'var(--track-caps)', color: 'var(--c-warn)' }}
                      title="Not read-only — calls need approval at the gate"
                    >
                      writes
                    </span>
                  ) : null}
                  {t.description ? <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>{(t.description ?? '').split('\n')[0].slice(0, 90)}</span> : null}
                </label>
              ))}
            </div>
          ) : null}
        </div>
      ) : s.health === 'connected' ? (
        <div style={{ fontSize: 11, color: 'var(--c-text-faint)', margin: '4px 0 0 18px' }}>no tools offered</div>
      ) : null}
      {note ? (
        <div style={{ fontSize: 11, color: 'var(--c-text-dim)', margin: '4px 0 0 18px' }} role="status">
          {note}
        </div>
      ) : null}
    </div>
  )
}

/** Inline setup sheet for adding a curated connector from the gallery.
 *  Secrets (tokens + secret env vars) live only in local state, are sent once in POST,
 *  and are immediately wiped when the request settles or the sheet closes. */
function PresetSetupSheet({
  preset,
  onClose,
  reload,
  onNotice
}: {
  preset: ConnectorPreset
  onClose: () => void
  reload: () => void
  onNotice: (words: string) => void
}) {
  const [draft, setDraft] = useState<PresetDraft>(() => initialPresetDraft(preset))
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  useEffect(() => {
    setDraft(initialPresetDraft(preset))
    setNote('')
    setBusy(false)
  }, [preset])

  const clearSecrets = (): void => {
    setDraft((prev) => {
      const nextEnv = { ...prev.env }
      for (const f of preset.envFields ?? []) {
        if (f.secret) nextEnv[f.key] = ''
      }
      return { ...prev, token: '', env: nextEnv }
    })
  }

  const close = (): void => {
    clearSecrets()
    setNote('')
    onClose()
  }

  const submit = async (): Promise<void> => {
    if (busy) return
    const problem = presetProblem(preset, draft)
    if (problem) {
      setNote(problem)
      return
    }
    setBusy(true)
    setNote(`Connecting ${preset.name}… Prometheus initializes the server before answering.`)
    const body = presetServerBody(preset, draft)
    const hadSecret =
      (preset.kind === 'url' && !!draft.token.trim()) ||
      (preset.envFields ?? []).some((f) => f.secret && !!(draft.env[f.key] ?? '').trim())
    try {
      const r = (await window.beacon?.daemon.write(MCP_SERVERS_PATH, body, 'POST')) as { error?: string; applies?: string } | null
      clearSecrets()
      if (r?.error) {
        setNote(writeFailure(`HTTP 200: POST ${MCP_SERVERS_PATH} — ${r.error}`, body).words)
        return
      }
      setNote('')
      onClose()
      reload()
    } catch (e) {
      clearSecrets()
      const f = writeFailure(e instanceof Error ? e.message : String(e), body)
      if (f.kind === 'no-answer') {
        onNotice(f.words)
        onClose()
        reload()
        return
      }
      setNote(`${f.words}${hadSecret && f.kind === 'refused' ? ' Enter credentials again to retry.' : ''}`)
    } finally {
      setBusy(false)
    }
  }

  const hint: CSSProperties = { fontSize: 11, color: 'var(--c-text-dim)', lineHeight: 1.45 }
  const fieldLabel: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--c-text-dim)' }
  const previewCmd = presetCommandPreview(preset, draft)

  return (
    <div
      style={{
        ...card,
        borderColor: 'var(--c-arc)',
        background: 'var(--c-raise)',
        padding: '14px 16px',
        marginBottom: 14,
        display: 'flex',
        flexDirection: 'column',
        gap: 10
      }}
      data-testid={`connector-preset-sheet-${preset.id}`}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span
          style={{
            width: 30,
            height: 30,
            borderRadius: 8,
            border: '1px solid var(--c-line)',
            background: 'var(--c-inset)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0
          }}
        >
          <ServiceBadge id={preset.icon} size={16} framed={false} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--c-text)' }}>Connect {preset.name}</span>
            <span
              style={{
                fontFamily: MONO,
                fontSize: 10,
                padding: '1px 6px',
                borderRadius: 4,
                background: 'var(--c-inset)',
                color: 'var(--c-text-dim)'
              }}
            >
              {preset.kind === 'url' ? `remote · ${preset.transport ?? 'streamable-http'}` : 'local · runs on Prometheus'}
            </span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)', marginTop: 2 }}>{preset.tagline}</div>
        </div>
        <a
          href={preset.docsUrl}
          target="_blank"
          rel="noreferrer"
          style={{ fontSize: 11, color: 'var(--c-arc-text)', textDecoration: 'none', flexShrink: 0 }}
        >
          Docs ↗
        </a>
        <button style={btn()} onClick={close} aria-label="Close setup">
          ✕
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
        <label style={fieldLabel}>
          <span>Server name</span>
          <input
            style={input}
            value={draft.name}
            onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
            aria-label="Preset server name"
            spellCheck={false}
          />
        </label>

        {preset.kind === 'url' ? (
          <label style={fieldLabel}>
            <span>Endpoint URL</span>
            {preset.urlEditable ? (
              <input
                style={{ ...input, fontFamily: MONO }}
                value={draft.url}
                onChange={(e) => setDraft((p) => ({ ...p, url: e.target.value }))}
                aria-label="Preset server address"
                spellCheck={false}
                autoCapitalize="off"
              />
            ) : (
              <div
                style={{
                  ...input,
                  fontFamily: MONO,
                  color: 'var(--c-text-dim)',
                  overflowWrap: 'anywhere'
                }}
              >
                {preset.url}
              </div>
            )}
          </label>
        ) : null}
      </div>

      {preset.kind === 'url' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label style={fieldLabel}>
            <span>
              {preset.headerName && preset.headerName !== DEFAULT_TOKEN_HEADER ? `${preset.headerName}` : 'API key / Bearer token'}
              {preset.tokenRequired ? '' : ' (optional)'}
            </span>
            <input
              style={input}
              type="password"
              placeholder={preset.tokenPlaceholder ?? 'Paste token'}
              value={draft.token}
              onChange={(e) => setDraft((p) => ({ ...p, token: e.target.value }))}
              aria-label="Preset token"
              autoComplete="new-password"
              spellCheck={false}
            />
          </label>
          {preset.tokenHint ? <div style={hint}>{preset.tokenHint}</div> : null}
          <div style={hint}>
            Sent once to Prometheus ({preset.headerName ?? DEFAULT_TOKEN_HEADER}) and kept write-only in Prometheus’s store; Beacon never stores or echoes it.
            {preset.oauthCapable ? ' Browser OAuth 2.1 sign-in is coming next.' : ''}
          </div>
        </div>
      ) : (
        <>
          {(preset.argFields ?? []).map((f) => (
            <label key={f.id} style={fieldLabel}>
              <span>
                {f.label}
                {f.required ? '' : ' (optional)'}
              </span>
              <input
                style={{ ...input, fontFamily: MONO }}
                placeholder={f.placeholder}
                value={draft.args[f.id] ?? ''}
                onChange={(e) => setDraft((p) => ({ ...p, args: { ...p.args, [f.id]: e.target.value } }))}
                aria-label={f.label}
                spellCheck={false}
              />
              {f.hint ? <span style={hint}>{f.hint}</span> : null}
            </label>
          ))}

          {(preset.envFields ?? []).map((f) => (
            <label key={f.key} style={fieldLabel}>
              <span>
                {f.label} <span style={{ fontFamily: MONO, color: 'var(--c-text-faint)' }}>({f.key})</span>
              </span>
              <input
                style={input}
                type={f.secret ? 'password' : 'text'}
                placeholder={f.placeholder ?? ''}
                value={draft.env[f.key] ?? ''}
                onChange={(e) => setDraft((p) => ({ ...p, env: { ...p.env, [f.key]: e.target.value } }))}
                aria-label={f.label}
                autoComplete={f.secret ? 'new-password' : 'off'}
                spellCheck={false}
              />
              {f.hint ? <span style={hint}>{f.hint}</span> : null}
            </label>
          ))}

          <div
            style={{
              fontFamily: MONO,
              fontSize: 11,
              color: 'var(--c-text-dim)',
              background: 'var(--c-inset)',
              border: '1px solid var(--c-line)',
              borderRadius: 6,
              padding: '6px 9px',
              overflowWrap: 'anywhere'
            }}
          >
            <span style={{ color: 'var(--c-text-faint)' }}>$ </span>
            {previewCmd}
          </div>
        </>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button style={accentBtn(busy)} disabled={busy} onClick={() => void submit()}>
          {busy ? 'Connecting…' : `Connect ${preset.name}`}
        </button>
        <button style={{ ...btn(), color: 'var(--c-text-dim)' }} onClick={close}>
          Cancel
        </button>
        <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
          After connecting, you can restrict individual tools via the per-tool checkboxes.
        </span>
      </div>

      <div style={{ fontSize: 11, color: 'var(--c-text-dim)', lineHeight: 1.4 }} role="status">
        {note}
      </div>
    </div>
  )
}

type AddKind = 'url' | 'command'

/** Add a custom server: one at an address (with the token it signs in with), or a command that runs on
 *  the Prometheus computer. The token is held only in this form's state, sent once in the POST,
 *  and dropped when the POST answers (@shared/connectors, "WHERE THE TOKEN GOES"). */
function AddServerForm({ reload, onNotice }: { reload: () => void; onNotice: (words: string) => void }) {
  const [openForm, setOpenForm] = useState(false)
  const [kind, setKind] = useState<AddKind>('url')
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')
  const [url, setUrl] = useState('')
  const [transport, setTransport] = useState<UrlTransport>('streamable-http')
  const [token, setToken] = useState('')
  const [headerName, setHeaderName] = useState<string>(DEFAULT_TOKEN_HEADER)
  const [otherHeader, setOtherHeader] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const close = (): void => {
    setToken('')
    setNote('')
    setOpenForm(false)
  }
  const submit = async (): Promise<void> => {
    if (busy) return
    const form = { name, url, transport, token, headerName: otherHeader ? headerName : DEFAULT_TOKEN_HEADER }
    const problem = kind === 'url' ? urlServerProblem(form) : addServerProblem({ name, transport: 'stdio', command })
    if (problem) {
      setNote(problem)
      return
    }
    setBusy(true)
    setNote('Adding… Prometheus connects to the server before it answers, which can take a little while.')
    const parts = command.trim().split(/\s+/)
    const body = kind === 'url' ? urlServerBody(form) : { name: name.trim(), command: parts[0], args: parts.slice(1) }
    const hadToken = kind === 'url' && !!token.trim()
    try {
      const r = (await window.beacon?.daemon.write(MCP_SERVERS_PATH, body, 'POST')) as { error?: string; applies?: string } | null
      setToken('')
      if (r?.error) {
        setNote(writeFailure(`HTTP 200: POST ${MCP_SERVERS_PATH} — ${r.error}`, body).words)
        return
      }
      setName('')
      setCommand('')
      setUrl('')
      setNote('')
      setOpenForm(false)
      reload()
    } catch (e) {
      setToken('')
      const f = writeFailure(e instanceof Error ? e.message : String(e), body)
      if (f.kind === 'no-answer') {
        onNotice(f.words)
        reload()
        return
      }
      setNote(`${f.words}${hadToken && f.kind === 'refused' ? ' Enter the token again to retry.' : ''}`)
    } finally {
      setBusy(false)
    }
  }
  if (!openForm)
    return (
      <button style={btn()} onClick={() => setOpenForm(true)}>
        ＋ Add server
      </button>
    )
  const pick = (k: AddKind): CSSProperties => ({
    ...btn(),
    background: kind === k ? 'var(--c-arc-soft)' : 'var(--c-raise)',
    color: kind === k ? 'var(--c-arc)' : 'var(--c-text)'
  })
  const hint: CSSProperties = { fontSize: 11, color: 'var(--c-text-dim)', lineHeight: 1.4 }
  return (
    <div style={{ ...card, display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
      <div style={{ display: 'flex', gap: 6 }} role="group" aria-label="Where the server is">
        <button
          style={pick('url')}
          aria-pressed={kind === 'url'}
          onClick={() => {
            setKind('url')
            setNote('')
          }}
        >
          At an address
        </button>
        <button
          style={pick('command')}
          aria-pressed={kind === 'command'}
          onClick={() => {
            setKind('command')
            setToken('')
            setNote('')
          }}
        >
          A command on the Prometheus computer
        </button>
      </div>
      <input style={{ ...input, width: 200 }} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Server name" />
      {kind === 'command' ? (
        <input
          style={input}
          placeholder="Command (runs on the Prometheus computer, e.g. uvx mcp-server-time)"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          aria-label="Command"
          spellCheck={false}
        />
      ) : (
        <>
          <input
            style={input}
            placeholder="https://example.com/mcp (an address Prometheus can reach)"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="Server address"
            spellCheck={false}
            autoCapitalize="off"
          />
          <label style={{ ...hint, display: 'flex', alignItems: 'center', gap: 6 }}>
            How it talks
            <select style={{ ...input, padding: '3px 6px' }} value={transport} onChange={(e) => setTransport(e.target.value as UrlTransport)} aria-label="How it talks">
              <option value="streamable-http">Streamable HTTP (most servers)</option>
              <option value="sse">SSE (older servers)</option>
            </select>
          </label>
          <input
            style={input}
            type="password"
            placeholder="Token, if the server needs one"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            aria-label="Token"
            aria-describedby="connector-token-hint"
            autoComplete="new-password"
            spellCheck={false}
          />
          <div id="connector-token-hint" style={hint}>
            The token goes to Prometheus, which keeps it and uses it to sign in to this server. Beacon does not keep it and cannot show it again. To change it later, remove the server and add it again (its allowed-tools choices start over).
          </div>
          <label style={{ ...hint, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={otherHeader} onChange={(e) => setOtherHeader(e.target.checked)} />
            The server asks for the token in a header other than Authorization
          </label>
          {otherHeader ? (
            <input style={{ ...input, width: 220 }} placeholder="Header name, e.g. X-API-Key" value={headerName} onChange={(e) => setHeaderName(e.target.value)} aria-label="Header name" spellCheck={false} />
          ) : null}
        </>
      )}
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <button style={{ ...btn(), cursor: busy ? 'not-allowed' : 'pointer', color: busy ? 'var(--c-text-faint)' : 'var(--c-text)' }} disabled={busy} onClick={() => void submit()}>
          Add
        </button>
        <button style={{ ...btn(), color: 'var(--c-text-dim)' }} onClick={close}>
          Cancel
        </button>
      </div>
      <div style={{ fontSize: 11, color: 'var(--c-text-dim)', lineHeight: 1.4 }} role="status">
        {note}
      </div>
    </div>
  )
}

type ViewScope = 'all' | 'gallery' | 'installed'

const KEY_REMEMBER_MS = 5_000
let lastKey: { value: KeyKnowledge; at: number } = { value: 'asking', at: 0 }
/** Words for the tab to show after the reload that follows a write with no answer. */
let pendingNotice = ''

export function ConnectorsTab({ initial, reload }: { initial: unknown; reload: () => void }) {
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [scope, setScope] = useState<ViewScope>('all')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<ConnectorCategory | 'all'>('all')
  const [selectedPreset, setSelectedPreset] = useState<ConnectorPreset | null>(null)

  const [key, setKey] = useState<KeyKnowledge>(() => (Date.now() - lastKey.at < KEY_REMEMBER_MS ? lastKey.value : 'asking'))
  const [notice, setNotice] = useState(() => {
    const words = pendingNotice
    pendingNotice = ''
    return words
  })
  useEffect(() => {
    let alive = true
    const got = (k: KeyKnowledge): void => {
      lastKey = { value: k, at: Date.now() }
      if (alive) setKey(k)
    }
    const b = window.beacon
    if (!b) return got('unknown')
    void b.daemon.get(DEVICES_PATH).then(
      (d) => got(keyKnowledge({ state: 'answered', devices: d })),
      () => got(keyKnowledge({ state: 'failed' }))
    )
    return () => {
      alive = false
    }
  }, [])

  if (initial === null || initial === undefined)
    return (
      <div style={{ maxWidth: 560, fontSize: 13, color: 'var(--c-text-dim)', lineHeight: 1.5 }}>
        This daemon predates the connectors surface. Prometheus issue{' '}
        <a href="https://github.com/OAraLabs/Prometheus/issues/332" target="_blank" rel="noreferrer" style={{ color: 'var(--c-arc)' }}>
          332
        </a>{' '}
        added <span style={{ fontFamily: MONO }}>GET /api/mcp/servers</span> over the MCP client.
        Update and redeploy the daemon to light it up.
      </div>
    )

  const servers = parseMcpServers(initial)
  const onNote = (id: string, n: string): void => setNotes((prev) => ({ ...prev, [id]: n }))
  const canWrite = offersWrites(key)
  const filteredCatalog = filterConnectorCatalog(query, category)
  const showInstalled = scope === 'all' || scope === 'installed'
  const showGallery = scope === 'all' || scope === 'gallery'

  const shelves = CONNECTOR_CATEGORIES.map((cat) => ({
    cat,
    items: filteredCatalog.filter((p) => p.category === cat.id)
  })).filter((s) => s.items.length > 0)

  const publishNotice = (words: string): void => {
    pendingNotice = words
    setNotice(words)
  }

  return (
    <div style={{ maxWidth: MAX_W }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <div style={{ fontSize: 12, color: 'var(--c-text-dim)', maxWidth: 540, lineHeight: 1.5 }}>
          MCP connectors give Prometheus external and local tools. Every tool runs on your daemon and obeys the per-tool{' '}
          <span style={{ fontFamily: MONO }}>allowed_tools</span> allowlist and approval gate.
        </div>
        <div style={segWrap} role="tablist" aria-label="Connectors view">
          <button style={segBtn(scope === 'all')} role="tab" aria-selected={scope === 'all'} onClick={() => setScope('all')}>
            All
          </button>
          <button style={segBtn(scope === 'gallery')} role="tab" aria-selected={scope === 'gallery'} onClick={() => setScope('gallery')}>
            Gallery ({CONNECTOR_CATALOG.length})
          </button>
          <button style={segBtn(scope === 'installed')} role="tab" aria-selected={scope === 'installed'} onClick={() => setScope('installed')}>
            Installed ({servers.length})
          </button>
        </div>
      </div>

      {notice ? (
        <div style={{ fontSize: 12, color: 'var(--c-warn-text)', marginBottom: 10 }} role="status">
          {notice}
        </div>
      ) : null}

      {key === 'device' ? (
        <div style={{ ...card, marginBottom: 12 }} role="note" aria-label={MAIN_KEY_NOTE.title}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)', marginBottom: 4 }}>{MAIN_KEY_NOTE.title}</div>
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)', lineHeight: 1.5 }}>{MAIN_KEY_NOTE.body}</div>
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)', lineHeight: 1.5, marginTop: 6 }}>{MAIN_KEY_NOTE.how}</div>
        </div>
      ) : null}

      {/* ── Installed MCP servers ───────────────────────────────────────────── */}
      {showInstalled ? (
        <section style={{ marginBottom: showGallery ? 20 : 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 11, fontFamily: MONO, textTransform: 'uppercase', letterSpacing: 'var(--track-caps)', color: 'var(--c-text-faint)' }}>
              Installed connectors · {servers.length}
            </div>
            {canWrite ? (
              <AddServerForm reload={reload} onNotice={publishNotice} />
            ) : null}
          </div>
          {servers.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--c-text-dim)', marginBottom: 8 }}>
              No servers configured yet. Pick one from the gallery below or add a custom MCP server.
            </div>
          ) : null}
          {servers.map((s) => (
            <ServerCard key={s.id} s={s} onNote={onNote} note={notes[s.id]} reload={reload} canWrite={canWrite} />
          ))}
        </section>
      ) : null}

      {/* ── Curated Connector Gallery ───────────────────────────────────────── */}
      {showGallery ? (
        <section data-testid="connectors-gallery">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>Connector Gallery</div>
              <div style={{ fontSize: 11, color: 'var(--c-text-dim)', marginTop: 2 }}>
                Verified local-first and remote MCP servers — pick one to pre-fill its setup.
              </div>
            </div>
            <input
              style={{ ...input, width: 240 }}
              placeholder="Search connectors…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search connectors"
            />
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }} role="group" aria-label="Connector categories">
            <button style={pillBtn(category === 'all')} aria-pressed={category === 'all'} onClick={() => setCategory('all')}>
              All
            </button>
            {CONNECTOR_CATEGORIES.map((cat) => (
              <button key={cat.id} style={pillBtn(category === cat.id)} aria-pressed={category === cat.id} onClick={() => setCategory(cat.id)}>
                {cat.title}
              </button>
            ))}
          </div>

          {selectedPreset && canWrite ? (
            <PresetSetupSheet
              key={selectedPreset.id}
              preset={selectedPreset}
              onClose={() => setSelectedPreset(null)}
              reload={reload}
              onNotice={publishNotice}
            />
          ) : null}

          {shelves.length === 0 ? (
            <div style={{ ...card, color: 'var(--c-text-dim)', fontSize: 12 }}>
              No connectors match “{query}”.
              {canWrite ? (
                <>
                  {' '}
                  Use <span style={{ fontFamily: MONO }}>＋ Add server</span> to connect any custom MCP endpoint or command.
                </>
              ) : null}
            </div>
          ) : (
            shelves.map(({ cat, items }) => (
              <div key={cat.id} style={{ marginBottom: 18 }}>
                <div style={{ marginBottom: 8 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>{cat.title}</div>
                  <div style={{ fontSize: 11, color: 'var(--c-text-dim)', marginTop: 1 }}>{cat.subtitle}</div>
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(265px, 1fr))',
                    gap: 10
                  }}
                >
                  {items.map((preset) => {
                    const installed = findInstalledForPreset(preset, servers)
                    const active = selectedPreset?.id === preset.id
                    return (
                      <div
                        key={preset.id}
                        data-testid={`connector-card-${preset.id}`}
                        style={{
                          border: `1px solid ${active ? 'var(--c-arc)' : 'var(--c-line)'}`,
                          borderRadius: 10,
                          background: active ? 'var(--c-raise)' : 'var(--c-base)',
                          padding: '11px 12px',
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 10
                        }}
                      >
                        <span
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: 8,
                            border: '1px solid var(--c-line)',
                            background: 'var(--c-inset)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                            marginTop: 1
                          }}
                        >
                          <ServiceBadge id={preset.icon} size={16} framed={false} />
                        </span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>{preset.name}</span>
                            <span
                              style={{
                                fontFamily: MONO,
                                fontSize: 9,
                                textTransform: 'uppercase',
                                letterSpacing: 'var(--track-caps)',
                                color: preset.kind === 'command' ? 'var(--c-ok-text)' : 'var(--c-text-faint)'
                              }}
                            >
                              {preset.kind === 'command' ? 'local' : preset.oauthCapable ? 'remote · oauth soon' : 'remote'}
                            </span>
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--c-text-dim)', lineHeight: 1.4, marginTop: 3 }}>
                            {preset.tagline}
                          </div>
                        </div>
                        <div style={{ flexShrink: 0, alignSelf: 'center' }}>
                          {installed ? (
                            <button
                              style={{
                                ...btn(),
                                borderColor: 'var(--c-ok)',
                                color: 'var(--c-ok-text)',
                                background: 'var(--c-inset)'
                              }}
                              onClick={() => setScope('installed')}
                              title={`Installed as ${installed.name} (${healthLabel(installed)})`}
                            >
                              Added
                            </button>
                          ) : canWrite ? (
                            <button
                              style={active ? accentBtn() : btn()}
                              onClick={() => setSelectedPreset(active ? null : preset)}
                              aria-label={`Add ${preset.name}`}
                            >
                              {active ? 'Close' : '+'}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))
          )}
        </section>
      ) : null}
    </div>
  )
}
