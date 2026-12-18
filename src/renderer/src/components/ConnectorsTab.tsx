import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  addServerProblem,
  DEFAULT_TOKEN_HEADER,
  enableReadOnlyForBots,
  healthLabel,
  isRemoteHttpsServer,
  keyKnowledge,
  MAIN_KEY_NOTE,
  oauthIssuerHostLabel,
  offersWrites,
  MCP_SERVERS_PATH,
  parseMcpServers,
  parseMcpWriteScope,
  toggleTool,
  toggleUnattendedTool,
  toolAllowed,
  toolUnattendedSafe,
  urlServerBody,
  urlServerProblem,
  writeFailure,
  type KeyKnowledge,
  type McpOAuthPrepareOk,
  type McpServer,
  type UrlTransport
} from '@shared/connectors'
import {
  CONNECTOR_CATALOG,
  CONNECTOR_CATEGORIES,
  filterConnectorCatalog,
  findInstalledForPreset,
  findPresetForServer,
  initialPresetDraft,
  presetOAuthProblem,
  presetOAuthServerBody,
  presetProblem,
  presetServerBody,
  type ConnectorCategory,
  type ConnectorPreset,
  type PresetDraft
} from '@shared/connector-catalog'
import { DEVICES_PATH } from '@shared/device-role'
import { ConnectorLogo } from './ConnectorLogo'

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

/** Explicit sign-in host confirmation shown BEFORE Beacon opens the system browser. */
function OAuthConfirmBanner({
  pending,
  waiting,
  onContinue,
  onCancel
}: {
  pending: McpOAuthPrepareOk
  waiting: boolean
  onContinue: () => void
  onCancel: () => void
}) {
  const sameHost = pending.issuerHost === pending.authorizeHost
  return (
    <div
      data-testid={`oauth-confirm-${pending.serverName}`}
      style={{
        marginTop: 8,
        padding: '10px 12px',
        borderRadius: 8,
        border: '1px solid var(--c-arc)',
        background: 'var(--c-inset)',
        display: 'flex',
        flexDirection: 'column',
        gap: 6
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--c-text)' }}>
        {waiting ? `Waiting for sign-in at ${pending.issuerHost}…` : 'Confirm sign-in host'}
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--c-text-dim)', lineHeight: 1.45 }}>
        Sign in to <span style={{ fontFamily: MONO, color: 'var(--c-text)' }}>{pending.serverName}</span> at{' '}
        <span style={{ fontFamily: MONO, color: 'var(--c-text)', fontWeight: 600 }}>{pending.issuerHost}</span>
        {sameHost ? ' in your system browser?' : (
          <>
            {' '}
            (opens <span style={{ fontFamily: MONO, color: 'var(--c-text)' }}>{pending.authorizeHost}</span> in your system browser)?
          </>
        )}
      </div>
      <div style={{ fontSize: 11, color: 'var(--c-text-faint)', lineHeight: 1.4 }}>
        Beacon listens once on <span style={{ fontFamily: MONO }}>127.0.0.1</span> (up to 10 minutes), sends the authorization code straight to Prometheus, and never logs or stores tokens.
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 2 }}>
        {waiting ? null : (
          <button style={accentBtn(false)} onClick={onContinue}>
            Continue in browser
          </button>
        )}
        <button style={btn()} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function ServerCard({
  s,
  onNote,
  note,
  reload,
  canWrite,
  onNotice,
  oauthOwner,
  onOAuthClaim
}: {
  s: McpServer
  onNote: (id: string, n: string) => void
  note?: string
  reload: () => void
  canWrite: boolean
  onNotice: (words: string) => void
  oauthOwner: string | null
  onOAuthClaim: (owner: string | null) => void
}) {
  const ownerKey = `card:${s.id}`
  const [open, setOpen] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [oauthPending, setOauthPending] = useState<McpOAuthPrepareOk | null>(null)
  const [oauthBusy, setOauthBusy] = useState<'preparing' | 'waiting' | 'signing-out' | null>(null)
  const [showClientAppForm, setShowClientAppForm] = useState(false)
  const [cardClientId, setCardClientId] = useState('')
  const [cardClientSecret, setCardClientSecret] = useState('')
  const mountedRef = useRef(true)
  const oauthActiveRef = useRef(false)
  oauthActiveRef.current = !!oauthPending || oauthBusy === 'preparing' || oauthBusy === 'waiting'

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (oauthActiveRef.current) {
        void window.beacon?.mcpOAuth.cancel()
      }
    }
  }, [])

  useEffect(() => {
    if (oauthOwner !== ownerKey && oauthPending) {
      setOauthPending(null)
    }
  }, [oauthOwner, ownerKey, oauthPending])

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

  const matchedPreset = findPresetForServer(s)
  const needsClientApp = matchedPreset?.authMode === 'oauth-client-app'

  const prepareOAuth = async (): Promise<void> => {
    if (oauthBusy || oauthPending) return
    if (needsClientApp && !showClientAppForm) {
      setShowClientAppForm(true)
      return
    }
    const trimmedCid = cardClientId.trim()
    const trimmedCsec = cardClientSecret.trim()
    if (needsClientApp && !trimmedCid) {
      onNote(s.id, `Paste your OAuth Client ID for ${matchedPreset?.name ?? s.name} before signing in.`)
      return
    }
    const hadClientSecret = trimmedCsec.length > 0
    const secretRetryHint = hadClientSecret ? ' Re-enter your Client Secret to retry.' : ''
    setCardClientSecret('')
    onOAuthClaim(ownerKey)
    setOauthBusy('preparing')
    onNote(s.id, 'Discovering OAuth sign-in details…')
    try {
      const opts = needsClientApp
        ? {
            clientId: trimmedCid,
            ...(trimmedCsec ? { clientSecret: trimmedCsec } : {}),
            ...(matchedPreset?.defaultScopes?.length ? { scopes: matchedPreset.defaultScopes } : {})
          }
        : undefined
      const res = await window.beacon?.mcpOAuth.prepare(s.id, opts)
      if (!mountedRef.current) {
        if (res?.ok) void window.beacon?.mcpOAuth.cancel()
        return
      }
      if (!res || !res.ok) {
        onNote(s.id, `${res?.detail ?? 'Could not start browser sign-in.'}${secretRetryHint}`)
        setOauthBusy(null)
        return
      }
      setShowClientAppForm(false)
      setCardClientId('')
      setOauthPending(res)
      setOauthBusy(null)
      onNote(s.id, '')
    } catch (e) {
      if (!mountedRef.current) return
      setOauthBusy(null)
      onNote(
        s.id,
        `${writeFailure(
          e instanceof Error ? e.message : String(e),
          trimmedCsec ? { client_secret: trimmedCsec } : undefined
        ).words}${secretRetryHint}`
      )
    }
  }

  const confirmOAuth = async (): Promise<void> => {
    if (!oauthPending || oauthBusy) return
    const flowId = oauthPending.flowId
    setOauthBusy('waiting')
    try {
      const res = await window.beacon?.mcpOAuth.confirm(flowId)
      if (!mountedRef.current) return
      setOauthPending(null)
      setOauthBusy(null)
      onOAuthClaim(null)
      if (!res || !res.ok) {
        onNote(s.id, res?.detail ?? 'Browser sign-in did not complete.')
        return
      }
      onNotice(res.applies && res.applies !== 'live' ? `Signed in to ${s.name} (${res.applies}).` : `Signed in to ${s.name} via OAuth.`)
      reload()
    } catch (e) {
      if (!mountedRef.current) return
      setOauthPending(null)
      setOauthBusy(null)
      onOAuthClaim(null)
      onNote(s.id, writeFailure(e instanceof Error ? e.message : String(e)).words)
    }
  }

  const cancelOAuth = (): void => {
    void window.beacon?.mcpOAuth.cancel()
    setOauthPending(null)
    setOauthBusy(null)
    onOAuthClaim(null)
    onNote(s.id, 'Sign-in canceled.')
  }

  const signOutOAuth = async (): Promise<void> => {
    if (oauthBusy) return
    setOauthBusy('signing-out')
    onNote(s.id, 'Signing out…')
    try {
      const r = (await window.beacon?.daemon.write(
        `${MCP_SERVERS_PATH}/${encodeURIComponent(s.id)}/oauth`,
        undefined,
        'DELETE'
      )) as { error?: string; note?: string } | null
      onNotice(r?.error ? `Sign-out failed: ${r.error}` : r?.note ?? `Signed out of ${s.name}.`)
      reload()
    } catch (e) {
      if (!mountedRef.current) return
      onNote(s.id, writeFailure(e instanceof Error ? e.message : String(e)).words)
    } finally {
      if (mountedRef.current) setOauthBusy(null)
    }
  }

  const locked = !!s.readOnly || !canWrite
  const isRemote = s.transport !== 'stdio'
  const oauthStatus = s.oauth?.status ?? 'none'
  const issuerHost = oauthIssuerHostLabel(s.oauth?.issuer)
  const oauthBusyFlag = oauthBusy !== null
  const signInDisabled = oauthBusyFlag || !!oauthPending
  return (
    <div style={card} data-testid={`connector-installed-${s.id}`}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span aria-hidden style={{ width: 8, height: 8, borderRadius: 4, background: HEALTH_COLOR[s.health], flexShrink: 0 }} />
        <span
          style={{
            width: 30,
            height: 30,
            borderRadius: 7,
            border: '1px solid var(--c-line)',
            background: 'var(--c-inset)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0
          }}
        >
          <ConnectorLogo
            presetId={matchedPreset?.id}
            fallbackIcon={matchedPreset?.icon}
            fallbackName={`${s.name} ${s.url ?? s.command ?? ''}`}
            size={20}
          />
        </span>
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
            {isRemote && oauthStatus !== 'connected' ? (
              <button
                style={oauthStatus === 'expired' ? accentBtn(signInDisabled) : { ...btn(), cursor: signInDisabled ? 'not-allowed' : 'pointer', color: signInDisabled ? 'var(--c-text-faint)' : 'var(--c-text)' }}
                disabled={signInDisabled}
                onClick={() => void prepareOAuth()}
              >
                {oauthBusy === 'preparing' ? 'Preparing…' : oauthStatus === 'expired' ? 'Reconnect' : 'Sign in'}
              </button>
            ) : null}
            {isRemote && oauthStatus !== 'none' ? (
              <button
                style={{ ...btn(), cursor: oauthBusyFlag ? 'not-allowed' : 'pointer', color: oauthBusyFlag ? 'var(--c-text-faint)' : 'var(--c-text)' }}
                disabled={oauthBusyFlag}
                onClick={() => void signOutOAuth()}
              >
                {oauthBusy === 'signing-out' ? 'Signing out…' : 'Sign out'}
              </button>
            ) : null}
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
      {oauthStatus === 'connected' ? (
        <div style={{ fontSize: 11, color: 'var(--c-ok-text)', margin: '4px 0 0 18px' }}>
          Signed in via OAuth{issuerHost ? ` · ${issuerHost}` : ''}{s.oauth?.hasRefreshToken ? ' · auto-refresh' : ''}. Tokens stay write-only in Prometheus.
        </div>
      ) : oauthStatus === 'expired' ? (
        <div style={{ fontSize: 11, color: 'var(--c-warn-text)', margin: '4px 0 0 18px' }}>
          OAuth session expired{issuerHost ? ` · ${issuerHost}` : ''} — sign in again to reconnect.
        </div>
      ) : null}
      {s.headerNames.length > 0 ? (
        <div style={{ fontSize: 11, color: 'var(--c-text-dim)', margin: '4px 0 0 18px' }}>
          Signs in with a token Prometheus keeps ({s.headerNames.join(', ')}). It is never shown here.
        </div>
      ) : null}
      {showClientAppForm && needsClientApp && !oauthPending ? (
        <div
          style={{
            margin: '8px 0 0 18px',
            padding: '10px 12px',
            borderRadius: 6,
            border: '1px solid var(--c-line)',
            background: 'var(--c-inset)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8
          }}
        >
          {matchedPreset?.tokenHint ? (
            <div style={{ fontSize: 11, color: 'var(--c-text-dim)', lineHeight: 1.45 }}>{matchedPreset.tokenHint}</div>
          ) : null}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--c-text-dim)' }}>
              <span>OAuth Client ID</span>
              <input
                style={{ ...input, fontFamily: MONO, color: oauthBusyFlag ? 'var(--c-text-faint)' : 'var(--c-text)', cursor: oauthBusyFlag ? 'not-allowed' : 'text' }}
                value={cardClientId}
                disabled={oauthBusyFlag}
                onChange={(e) => setCardClientId(e.target.value)}
                placeholder="123456-….apps.googleusercontent.com"
                spellCheck={false}
                autoCapitalize="off"
                aria-label="OAuth Client ID"
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--c-text-dim)' }}>
              <span>OAuth Client Secret (optional)</span>
              <input
                type="password"
                style={{ ...input, fontFamily: MONO, color: oauthBusyFlag ? 'var(--c-text-faint)' : 'var(--c-text)', cursor: oauthBusyFlag ? 'not-allowed' : 'text' }}
                value={cardClientSecret}
                disabled={oauthBusyFlag}
                onChange={(e) => setCardClientSecret(e.target.value)}
                placeholder="GOCSPX-… (for Desktop OAuth clients)"
                spellCheck={false}
                autoComplete="new-password"
                aria-label="OAuth Client Secret"
              />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button style={accentBtn(oauthBusyFlag)} disabled={oauthBusyFlag} onClick={() => void prepareOAuth()}>
              {oauthBusy === 'preparing' ? 'Preparing…' : 'Continue to sign in'}
            </button>
            <button
              style={{ ...btn(), color: oauthBusyFlag ? 'var(--c-text-faint)' : 'var(--c-text-dim)', cursor: oauthBusyFlag ? 'not-allowed' : 'pointer' }}
              disabled={oauthBusyFlag}
              onClick={() => {
                setShowClientAppForm(false)
                setCardClientId('')
                setCardClientSecret('')
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {oauthPending ? (
        <div style={{ marginLeft: 18 }}>
          <OAuthConfirmBanner
            pending={oauthPending}
            waiting={oauthBusy === 'waiting'}
            onContinue={() => void confirmOAuth()}
            onCancel={cancelOAuth}
          />
        </div>
      ) : null}
      {s.tools.length > 0 ? (
        <div style={{ margin: '6px 0 0 18px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              style={{ ...btn(), border: 'none', background: 'transparent', color: 'var(--c-arc)', padding: 0 }}
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
            >
              {open ? '▾' : '▸'} tools (
              {s.allowedTools === null ? `all ${s.tools.length} allowed` : `${s.allowedTools.length} of ${s.tools.length} allowed`}
              {s.unattendedSafeTools.length > 0 ? ` · ${s.unattendedSafeTools.length} for bots` : ''})
            </button>
            {open && !locked ? (() => {
              const nextReadOnly = enableReadOnlyForBots(s.unattendedSafeTools, s.tools, s.allowedTools)
              const hasNewReadOnly = nextReadOnly.length > s.unattendedSafeTools.length
              return (
                <>
                  {hasNewReadOnly ? (
                    <button
                      type="button"
                      style={btn()}
                      onClick={() => void write('PATCH', { unattended_safe_tools: nextReadOnly })}
                      title="Mark every allowed read-only tool on this connector safe for bot and background runs"
                    >
                      Allow read-only for bots
                    </button>
                  ) : null}
                  {s.unattendedSafeTools.length > 0 ? (
                    <button
                      type="button"
                      style={btn()}
                      onClick={() => void write('PATCH', { unattended_safe_tools: [] })}
                      title="Remove all tools on this connector from bot / unattended access"
                    >
                      Clear bot access
                    </button>
                  ) : null}
                </>
              )
            })() : null}
          </div>
          {open ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
              {s.tools.map((t) => {
                const isAllowed = toolAllowed(s.allowedTools, t.name)
                const isBotSafe = isAllowed && toolUnattendedSafe(s.unattendedSafeTools, t.name)
                const botToggleDisabled = locked || !isAllowed
                return (
                  <div
                    key={t.name}
                    style={{ display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 12, color: 'var(--c-text)', flexWrap: 'wrap' }}
                  >
                    <label
                      style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6, cursor: locked ? 'default' : 'pointer' }}
                    >
                      <input
                        type="checkbox"
                        checked={isAllowed}
                        disabled={locked}
                        onChange={() => {
                          const nextAllowed = toggleTool(s.allowedTools, s.tools, t.name)
                          const turningOff = nextAllowed !== null && !nextAllowed.includes(t.name)
                          const patchBody: Record<string, unknown> = { allowed_tools: nextAllowed }
                          if (turningOff && s.unattendedSafeTools.includes(t.name)) {
                            patchBody.unattended_safe_tools = s.unattendedSafeTools.filter((n) => n !== t.name)
                          }
                          void write('PATCH', patchBody)
                        }}
                        aria-label={`Allow tool ${t.name}`}
                        title={s.readOnly ? 'yaml-defined server — edit allowed_tools in prometheus.yaml' : locked ? MAIN_KEY_NOTE.title : undefined}
                      />
                      <span style={{ fontFamily: MONO }}>{t.name}</span>
                    </label>
                    {t.readOnlyHint === true ? (
                      <span
                        style={{ fontFamily: MONO, fontSize: 9, textTransform: 'uppercase', letterSpacing: 'var(--track-caps)', color: 'var(--c-ok-text)' }}
                        title="Declared read-only by this MCP server"
                      >
                        read-only
                      </span>
                    ) : t.readOnlyHint === false ? (
                      <span
                        style={{ fontFamily: MONO, fontSize: 9, textTransform: 'uppercase', letterSpacing: 'var(--track-caps)', color: 'var(--c-warn)' }}
                        title="Not read-only — calls need approval at the gate"
                      >
                        writes
                      </span>
                    ) : null}
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 11,
                        color: botToggleDisabled ? 'var(--c-text-faint)' : isBotSafe ? 'var(--c-ok-text)' : 'var(--c-text-dim)',
                        cursor: botToggleDisabled ? 'default' : 'pointer'
                      }}
                      title={
                        s.readOnly
                          ? 'yaml-defined server — edit unattended_safe_tools in prometheus.yaml'
                          : locked
                            ? MAIN_KEY_NOTE.title
                            : !isAllowed
                              ? 'Allow this tool first before enabling it for bots'
                              : 'Allow bots and scheduled routines to call this tool'
                      }
                    >
                      <input
                        type="checkbox"
                        checked={isBotSafe}
                        disabled={botToggleDisabled}
                        onChange={() =>
                          void write('PATCH', {
                            unattended_safe_tools: toggleUnattendedTool(s.unattendedSafeTools, t.name)
                          })
                        }
                        aria-label={`Allow tool ${t.name} for bots`}
                      />
                      <span>Bots</span>
                    </label>
                    {t.description ? <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>{(t.description ?? '').split('\n')[0].slice(0, 90)}</span> : null}
                  </div>
                )
              })}
            </div>
          ) : null}
        </div>
      ) : s.health === 'connected' ? (
        <div style={{ fontSize: 11, color: 'var(--c-text-faint)', margin: '4px 0 0 18px' }}>no tools offered</div>
      ) : null}
      {s.tools.length === 0 && s.unattendedSafeTools.length > 0 && !locked ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '6px 0 0 18px', fontSize: 11, color: 'var(--c-text-dim)' }}>
          <span>{s.unattendedSafeTools.length} tool{s.unattendedSafeTools.length === 1 ? '' : 's'} enabled for bots</span>
          <button
            type="button"
            style={btn()}
            onClick={() => void write('PATCH', { unattended_safe_tools: [] })}
            title="Remove all tools on this connector from bot / unattended access"
          >
            Clear bot access
          </button>
        </div>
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
 *  Secrets (tokens) live only in local state, are sent once in POST, and are immediately wiped
 *  when the request settles or the sheet closes. OAuth sign-in runs in main with explicit issuer
 *  host confirmation before opening the system browser. */
function PresetSetupSheet({
  preset,
  onClose,
  reload,
  onNotice,
  oauthOwner,
  onOAuthClaim,
  allowLocal = true
}: {
  preset: ConnectorPreset
  onClose: () => void
  reload: () => void
  onNotice: (words: string) => void
  oauthOwner: string | null
  onOAuthClaim: (owner: string | null) => void
  allowLocal?: boolean
}) {
  const ownerKey = `preset:${preset.id}`
  const [draft, setDraft] = useState<PresetDraft>(() => initialPresetDraft(preset))
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [oauthPending, setOauthPending] = useState<McpOAuthPrepareOk | null>(null)
  const [oauthStage, setOauthStage] = useState<'idle' | 'creating' | 'preparing' | 'waiting'>('idle')
  const [createdName, setCreatedName] = useState<string | null>(null)
  const [showTokenForm, setShowTokenForm] = useState(() => preset.authMode !== 'oauth-or-token')
  const [showDetails, setShowDetails] = useState(() => !!preset.urlEditable)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')

  const mountedRef = useRef(true)
  const closedRef = useRef(false)
  const oauthActiveRef = useRef(false)
  oauthActiveRef.current = !!oauthPending || oauthStage === 'preparing' || oauthStage === 'waiting'

  useEffect(() => {
    mountedRef.current = true
    closedRef.current = false
    return () => {
      mountedRef.current = false
      closedRef.current = true
      if (oauthActiveRef.current) {
        void window.beacon?.mcpOAuth.cancel()
      }
    }
  }, [])

  useEffect(() => {
    if (oauthActiveRef.current) void window.beacon?.mcpOAuth.cancel()
    closedRef.current = false
    setDraft(initialPresetDraft(preset))
    setNote('')
    setBusy(false)
    setOauthPending(null)
    setOauthStage('idle')
    setCreatedName(null)
    setShowTokenForm(preset.authMode !== 'oauth-or-token')
    setShowDetails(!!preset.urlEditable)
    setClientId('')
    setClientSecret('')
  }, [preset])

  useEffect(() => {
    if (oauthOwner !== ownerKey && oauthPending) {
      setOauthPending(null)
    }
  }, [oauthOwner, ownerKey, oauthPending])

  const clearSecrets = (): void => {
    setDraft((prev) => ({ ...prev, token: '' }))
    setClientSecret('')
  }

  const close = (): void => {
    closedRef.current = true
    if (oauthActiveRef.current) {
      void window.beacon?.mcpOAuth.cancel()
      onOAuthClaim(null)
    }
    clearSecrets()
    setOauthPending(null)
    setOauthStage('idle')
    setNote('')
    onClose()
    if (createdName) reload()
  }

  const submitToken = async (): Promise<void> => {
    if (busy || oauthStage !== 'idle') return
    const problem =
      presetProblem(preset, draft) ||
      (!allowLocal && !/^https:\/\//i.test((preset.urlEditable ? draft.url : preset.url).trim())
        ? 'Owner devices can add https:// remote servers; plain http:// servers require the main key.'
        : '')
    if (problem) {
      setNote(problem)
      return
    }
    setBusy(true)
    setNote(`Connecting ${preset.name}… Prometheus initializes the server before answering.`)
    const body = presetServerBody(preset, draft)
    const hadSecret = !!draft.token.trim()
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

  const startOAuth = async (): Promise<void> => {
    if (busy || oauthStage !== 'idle') return
    const problem =
      presetOAuthProblem(preset, draft) ||
      (!allowLocal && !/^https:\/\//i.test((preset.urlEditable ? draft.url : preset.url).trim())
        ? 'Owner devices can add https:// remote servers; plain http:// servers require the main key.'
        : '')
    if (problem) {
      setNote(problem)
      return
    }
    const isClientApp = preset.authMode === 'oauth-client-app'
    const trimmedCid = clientId.trim()
    const trimmedCsec = clientSecret.trim()
    if (isClientApp && !trimmedCid) {
      setNote(`Paste your OAuth Client ID for ${preset.name} before signing in.`)
      return
    }
    const name = draft.name.trim()
    const secretRetryHint = isClientApp && trimmedCsec.length > 0 ? ' Re-enter your Client Secret to retry.' : ''
    clearSecrets()
    onOAuthClaim(ownerKey)
    let addedHere = createdName === name

    if (!addedHere) {
      setOauthStage('creating')
      setNote(`Adding ${preset.name} to Prometheus…`)
      const body = presetOAuthServerBody(preset, draft)
      try {
        const r = (await window.beacon?.daemon.write(MCP_SERVERS_PATH, body, 'POST')) as { error?: string; applies?: string } | null
        if (!mountedRef.current || closedRef.current) return
        if (r?.error) {
          setOauthStage('idle')
          setNote(`${writeFailure(`HTTP 200: POST ${MCP_SERVERS_PATH} — ${r.error}`, body).words}${secretRetryHint}`)
          return
        }
        setCreatedName(name)
        addedHere = true
      } catch (e) {
        if (!mountedRef.current || closedRef.current) return
        setOauthStage('idle')
        const f = writeFailure(e instanceof Error ? e.message : String(e), body)
        if (f.kind === 'no-answer') {
          onNotice(f.words)
          onClose()
          reload()
          return
        }
        setNote(`${f.words}${secretRetryHint}`)
        return
      }
    }

    if (!mountedRef.current || closedRef.current) return
    setOauthStage('preparing')
    setNote(`Discovering OAuth sign-in details for ${preset.name}…`)
    try {
      const prepOpts = isClientApp
        ? {
            clientId: trimmedCid,
            ...(trimmedCsec ? { clientSecret: trimmedCsec } : {}),
            ...(preset.defaultScopes?.length ? { scopes: preset.defaultScopes } : {})
          }
        : undefined
      const prep = await window.beacon?.mcpOAuth.prepare(name, prepOpts)
      if (!mountedRef.current || closedRef.current) {
        if (prep?.ok) void window.beacon?.mcpOAuth.cancel()
        return
      }
      if (!prep || !prep.ok) {
        setOauthStage('idle')
        const msg = prep?.detail ?? 'Could not start OAuth sign-in.'
        if (addedHere) {
          onNotice(msg)
          reload()
        } else {
          setNote(msg)
        }
        return
      }
      setOauthPending(prep)
      setOauthStage('idle')
      setNote('')
    } catch (e) {
      if (!mountedRef.current || closedRef.current) return
      setOauthStage('idle')
      const msg = writeFailure(
        e instanceof Error ? e.message : String(e),
        trimmedCsec ? { client_secret: trimmedCsec } : undefined
      ).words
      if (addedHere) {
        onNotice(msg)
        reload()
      } else {
        setNote(msg)
      }
    }
  }

  const confirmOAuth = async (): Promise<void> => {
    if (!oauthPending || oauthStage !== 'idle') return
    const flowId = oauthPending.flowId
    setOauthStage('waiting')
    try {
      const res = await window.beacon?.mcpOAuth.confirm(flowId)
      if (!mountedRef.current || closedRef.current) return
      setOauthPending(null)
      setOauthStage('idle')
      onOAuthClaim(null)
      if (!res || !res.ok) {
        const msg = res?.detail ?? 'Browser sign-in did not complete.'
        if (createdName) {
          onNotice(msg)
          reload()
        } else {
          setNote(msg)
        }
        return
      }
      onNotice(`Signed in to ${preset.name} via OAuth.`)
      onClose()
      reload()
    } catch (e) {
      if (!mountedRef.current || closedRef.current) return
      setOauthPending(null)
      setOauthStage('idle')
      onOAuthClaim(null)
      const msg = writeFailure(e instanceof Error ? e.message : String(e)).words
      if (createdName) {
        onNotice(msg)
        reload()
      } else {
        setNote(msg)
      }
    }
  }

  const cancelOAuth = (): void => {
    void window.beacon?.mcpOAuth.cancel()
    setOauthPending(null)
    setOauthStage('idle')
    onOAuthClaim(null)
    const msg = createdName
      ? 'Sign-in canceled. The server entry is saved — you can click Sign in on its card any time.'
      : 'Sign-in canceled.'
    if (createdName) {
      onNotice(msg)
      reload()
    } else {
      setNote(msg)
    }
  }

  const hint: CSSProperties = { fontSize: 11, color: 'var(--c-text-dim)', lineHeight: 1.45 }
  const fieldLabel: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--c-text-dim)' }
  const isOAuthOnly = preset.authMode === 'oauth-only' || preset.authMode === 'oauth-client-app'
  const isOAuthClientApp = preset.authMode === 'oauth-client-app'
  const isOAuthOrToken = preset.authMode === 'oauth-or-token'
  const oauthDisabled = busy || oauthStage !== 'idle' || !!oauthPending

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
            width: 42,
            height: 42,
            borderRadius: 10,
            border: '1px solid var(--c-line)',
            background: 'var(--c-inset)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0
          }}
        >
          <ConnectorLogo presetId={preset.id} fallbackIcon={preset.icon} size={26} />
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
              {isOAuthClientApp
                ? `remote · ${preset.transport} · oauth app`
                : isOAuthOnly
                  ? `remote · ${preset.transport} · oauth only`
                  : `remote · ${preset.transport}`}
            </span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)', marginTop: 2 }}>{preset.tagline}</div>
        </div>
        {!preset.urlEditable ? (
          <button
            style={{ ...btn(), color: 'var(--c-text-dim)', flexShrink: 0 }}
            onClick={() => setShowDetails((v) => !v)}
            aria-expanded={showDetails}
          >
            {showDetails ? 'Hide details' : 'Customize'}
          </button>
        ) : null}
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

      {showDetails || preset.urlEditable ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
          <label style={fieldLabel}>
            <span>Server name</span>
            <input
              style={{ ...input, color: createdName ? 'var(--c-text-faint)' : 'var(--c-text)', cursor: createdName ? 'not-allowed' : 'text' }}
              value={draft.name}
              disabled={!!createdName}
              onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
              aria-label="Preset server name"
              spellCheck={false}
            />
          </label>

          <label style={fieldLabel}>
            <span>Endpoint URL</span>
            {preset.urlEditable ? (
              <input
                style={{ ...input, fontFamily: MONO, color: createdName ? 'var(--c-text-faint)' : 'var(--c-text)', cursor: createdName ? 'not-allowed' : 'text' }}
                value={draft.url}
                disabled={!!createdName}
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
        </div>
      ) : null}

      {preset.oauthCapable ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {preset.tokenHint ? <div style={hint}>{preset.tokenHint}</div> : null}
          {isOAuthClientApp && !oauthPending ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <label style={fieldLabel}>
                <span>OAuth Client ID</span>
                <input
                  style={{ ...input, fontFamily: MONO, color: oauthDisabled ? 'var(--c-text-faint)' : 'var(--c-text)', cursor: oauthDisabled ? 'not-allowed' : 'text' }}
                  value={clientId}
                  disabled={oauthDisabled}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder="123456-….apps.googleusercontent.com"
                  spellCheck={false}
                  autoCapitalize="off"
                  aria-label="Preset OAuth Client ID"
                />
              </label>
              <label style={fieldLabel}>
                <span>OAuth Client Secret (optional)</span>
                <input
                  type="password"
                  style={{ ...input, fontFamily: MONO, color: oauthDisabled ? 'var(--c-text-faint)' : 'var(--c-text)', cursor: oauthDisabled ? 'not-allowed' : 'text' }}
                  value={clientSecret}
                  disabled={oauthDisabled}
                  onChange={(e) => setClientSecret(e.target.value)}
                  placeholder="GOCSPX-… (for Desktop OAuth clients)"
                  spellCheck={false}
                  autoComplete="new-password"
                  aria-label="Preset OAuth Client Secret"
                />
              </label>
            </div>
          ) : null}
          {oauthPending ? (
            <OAuthConfirmBanner
              pending={oauthPending}
              waiting={oauthStage === 'waiting'}
              onContinue={() => void confirmOAuth()}
              onCancel={cancelOAuth}
            />
          ) : (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button style={accentBtn(oauthDisabled)} disabled={oauthDisabled} onClick={() => void startOAuth()}>
                {oauthStage === 'creating'
                  ? 'Adding server…'
                  : oauthStage === 'preparing'
                    ? 'Preparing sign-in…'
                    : `Sign in to ${preset.name}`}
              </button>
              {isOAuthOrToken ? (
                <button
                  style={{ ...btn(), color: 'var(--c-text-dim)' }}
                  onClick={() => setShowTokenForm((v) => !v)}
                >
                  {showTokenForm ? 'Hide token option' : 'Or paste an API token'}
                </button>
              ) : null}
              {isOAuthOnly ? (
                <button style={{ ...btn(), color: 'var(--c-text-dim)' }} onClick={close}>
                  Cancel
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {!isOAuthOnly && showTokenForm ? (
        <>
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
            {!preset.oauthCapable && preset.tokenHint ? <div style={hint}>{preset.tokenHint}</div> : null}
            <div style={hint}>
              Sent once to Prometheus ({preset.headerName ?? DEFAULT_TOKEN_HEADER}) and kept write-only in Prometheus’s store; Beacon never stores or echoes it.
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button style={isOAuthOrToken ? { ...btn(), cursor: busy ? 'not-allowed' : 'pointer', color: busy ? 'var(--c-text-faint)' : 'var(--c-text)' } : accentBtn(busy)} disabled={busy} onClick={() => void submitToken()}>
              {busy ? 'Connecting…' : isOAuthOrToken ? `Connect with token` : `Connect ${preset.name}`}
            </button>
            <button style={{ ...btn(), color: 'var(--c-text-dim)' }} onClick={close}>
              Cancel
            </button>
            <span style={{ fontSize: 11, color: 'var(--c-text-faint)' }}>
              After connecting, you can restrict individual tools via the per-tool checkboxes.
            </span>
          </div>
        </>
      ) : null}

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
function AddServerForm({
  reload,
  onNotice,
  allowLocal = true
}: {
  reload: () => void
  onNotice: (words: string) => void
  allowLocal?: boolean
}) {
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
    const effectiveKind: AddKind = allowLocal ? kind : 'url'
    const form = { name, url, transport, token, headerName: otherHeader ? headerName : DEFAULT_TOKEN_HEADER }
    const problem =
      effectiveKind === 'url'
        ? urlServerProblem(form) || (!allowLocal && !/^https:\/\//i.test(url.trim()) ? 'Owner devices can add https:// remote servers; plain http:// servers require the main key.' : '')
        : addServerProblem({ name, transport: 'stdio', command })
    if (problem) {
      setNote(problem)
      return
    }
    setBusy(true)
    setNote('Adding… Prometheus connects to the server before it answers, which can take a little while.')
    const parts = command.trim().split(/\s+/)
    const body = effectiveKind === 'url' ? urlServerBody(form) : { name: name.trim(), command: parts[0], args: parts.slice(1) }
    const hadToken = effectiveKind === 'url' && !!token.trim()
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
      {allowLocal ? (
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
      ) : (
        <div style={hint}>
          Add a remote <span style={{ fontFamily: MONO }}>https://</span> MCP server. Local command servers require the main key (Settings → Connection → Advanced).
        </div>
      )}
      <input style={{ ...input, width: 200 }} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Server name" />
      {allowLocal && kind === 'command' ? (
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
  const [oauthOwner, setOauthOwner] = useState<string | null>(null)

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
  const wireWriteScope = parseMcpWriteScope(initial)
  const onNote = (id: string, n: string): void => setNotes((prev) => ({ ...prev, [id]: n }))
  const canWriteAll = wireWriteScope !== null ? wireWriteScope === 'all' : offersWrites(key)
  const canWrite = wireWriteScope !== null ? wireWriteScope === 'all' || wireWriteScope === 'remote_https' : offersWrites(key)
  const showMainKeyBanner = wireWriteScope === null && key === 'device'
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

      {showMainKeyBanner ? (
        <div style={{ ...card, marginBottom: 12 }} role="note" aria-label={MAIN_KEY_NOTE.title}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)', marginBottom: 4 }}>{MAIN_KEY_NOTE.title}</div>
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)', lineHeight: 1.5 }}>{MAIN_KEY_NOTE.body}</div>
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)', lineHeight: 1.5, marginTop: 6 }}>{MAIN_KEY_NOTE.how}</div>
          <div style={{ marginTop: 10 }}>
            <button
              style={btn()}
              onClick={() => window.dispatchEvent(new CustomEvent('beacon:open-settings', { detail: { section: 'connection' } }))}
            >
              Open Connection Settings
            </button>
          </div>
        </div>
      ) : null}

      {wireWriteScope === 'none' ? (
        <div style={{ ...card, marginBottom: 12 }} role="note">
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)', marginBottom: 4 }}>Connector changes are disabled on this Prometheus</div>
          <div style={{ fontSize: 12, color: 'var(--c-text-dim)', lineHeight: 1.5 }}>
            <span style={{ fontFamily: MONO }}>mcp.rest_management</span> is set to <span style={{ fontFamily: MONO }}>false</span> in <span style={{ fontFamily: MONO }}>prometheus.yaml</span>.
          </div>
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
              <AddServerForm reload={reload} onNotice={publishNotice} allowLocal={canWriteAll} />
            ) : null}
          </div>
          {servers.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--c-text-dim)', marginBottom: 8 }}>
              No servers configured yet. Pick one from the gallery below or add a custom MCP server.
            </div>
          ) : null}
          {servers.map((s) => (
            <ServerCard
              key={s.id}
              s={s}
              onNote={onNote}
              note={notes[s.id]}
              reload={reload}
              canWrite={canWriteAll || (canWrite && isRemoteHttpsServer(s))}
              onNotice={publishNotice}
              oauthOwner={oauthOwner}
              onOAuthClaim={setOauthOwner}
            />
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
                {canWrite
                  ? 'Verified remote MCP servers — pick one to connect.'
                  : 'Browse verified remote MCP servers — connect with the main key to add one.'}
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
              oauthOwner={oauthOwner}
              onOAuthClaim={setOauthOwner}
              allowLocal={canWriteAll}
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
                            width: 42,
                            height: 42,
                            borderRadius: 10,
                            border: '1px solid var(--c-line)',
                            background: 'var(--c-inset)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                            marginTop: 1
                          }}
                        >
                          <ConnectorLogo presetId={preset.id} fallbackIcon={preset.icon} size={26} />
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
                                color: 'var(--c-text-faint)'
                              }}
                            >
                              {preset.authMode === 'oauth-client-app'
                                ? 'remote · oauth app'
                                : preset.authMode === 'oauth-only'
                                  ? 'remote · oauth'
                                  : preset.authMode === 'oauth-or-token'
                                    ? 'remote · oauth / token'
                                    : 'remote'}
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
                          ) : showMainKeyBanner ? (
                            <button
                              style={{ ...btn(), color: 'var(--c-text-dim)' }}
                              onClick={() => window.dispatchEvent(new CustomEvent('beacon:open-settings', { detail: { section: 'connection' } }))}
                              title="Connect with Prometheus’s main key in Settings → Connection → Advanced to add connectors"
                              aria-label={`Open Connection Settings to add ${preset.name}`}
                            >
                              Main key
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
