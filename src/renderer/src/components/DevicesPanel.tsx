import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import {
  activeDevices,
  deviceErrorWords,
  deviceSeen,
  hostForPairing,
  normalizePlatform,
  pairHostUnusable,
  pairPayloadProblem,
  pairUrl,
  revokedDevices,
  sortDevices,
  splitBySeen,
  type DeviceDTO,
  type DevicePlatform,
  type MintedDevice
} from '@shared/devices'
import { deviceKey, devicePicture, gpuWords, type MachineKind } from '@shared/machine-picture'
import { usePictureChoices } from '../picture-choices'
import { Icon } from './Icon'
import { MachinePicture } from './MachinePicture'
import { PictureButton, PicturePicker } from './PicturePicker'
import { qrSvg } from '../qr'
import type { WaitingRequest } from '@shared/join-owner'
import { OWNER_COPY } from '@shared/owner-strings'
import { OwnerOnlyNote, useDeviceRole } from './OwnerOnlyNote'

// Device enrolment — the desktop half of GRAFT-MOBILE-BRIDGE Piece 1 (Prometheus PR 310).
//
// Lives on the DESKTOP because minting requires the global token, which only this app holds. A
// device token presented to POST /api/devices gets 401 by design: a stolen phone must not be able
// to enrol a second attacker device.
//
// THE ONE-SHOT TOKEN SHAPES THIS WHOLE PANEL. The daemon returns the plaintext once and keeps only
// a SHA-256, so:
//   * the QR is rendered from the mint response held in memory, and the token is never written to
//     the cache, to settings, or to a log;
//   * there is deliberately no "show it again" affordance, because there is nothing to show;
//   * the device list refreshes IMMEDIATELY after a mint. If the QR is dismissed unscanned, the
//     credential still exists on the daemon — the only way it stays revocable is if the user can
//     see the row. An orphan you cannot see is a credential you cannot withdraw.

const panel: CSSProperties = { flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }
const head: CSSProperties = {
  padding: '10px 16px', borderBottom: '1px solid var(--c-line)',
  display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0
}
const input: CSSProperties = {
  padding: '5px 9px', fontSize: 12, background: 'var(--c-inset)',
  border: '1px solid var(--c-line)', borderRadius: 6, color: 'var(--c-text)', outline: 'none'
}
/** Disabled is a VISIBLE state (copyBtn's idiom in PreviewPane): a button whose disabled prop and
 * style come from different places drifts, and drifted here — Enrol looked live with an empty
 * name field and read as a broken panel. One derived flag feeds both, always. */
const btn = (disabled = false): CSSProperties => ({
  padding: '5px 11px', fontSize: 12, background: 'var(--c-inset)',
  border: '1px solid var(--c-line)', borderRadius: 6,
  color: disabled ? 'var(--c-text-faint)' : 'var(--c-text)',
  cursor: disabled ? 'not-allowed' : 'pointer'
})
const note: CSSProperties = { padding: '36px 16px', textAlign: 'center', color: 'var(--c-text-dim)', fontSize: 12.5 }
const warn: CSSProperties = {
  margin: '0 0 14px', padding: '9px 12px', fontSize: 11.5, borderRadius: 6,
  border: '1px solid var(--c-line)', background: 'var(--c-inset)', color: 'var(--c-text-dim)'
}


/** Devices asking to join, with Review: the "Approve new device?" prompt (ApprovePrompt) for that one, set aside or not. The device
 *  names are the requesters' own words, shown as such. */
function WaitingToJoin() {
  const [waiting, setWaiting] = useState<WaitingRequest[]>([])
  useEffect(() => {
    const p = window.beacon?.pairing
    if (!p) return
    let alive = true
    void p.requests().then((r) => alive && setWaiting(r)).catch(() => undefined)
    const off = p.onRequests((r) => setWaiting(r))
    return () => {
      alive = false
      off()
    }
  }, [])
  if (waiting.length === 0) return null
  return (
    <div data-testid="waiting-to-join" style={{ margin: '0 0 14px', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: 11, color: 'var(--c-text-dim)', textTransform: 'uppercase', letterSpacing: 0.6 }}>{OWNER_COPY.waiting}</div>
      {waiting.map((r) => (
        <div key={r.requestId} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5 }}>
          <span data-untrusted style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--c-text)' }}>
            {r.deviceName}
          </span>
          <span style={{ fontSize: 10.5, color: 'var(--c-text-faint)' }}>{r.platform}</span>
          <button
            style={{ ...btn(false), padding: '3px 8px', fontSize: 11 }}
            onClick={() => window.dispatchEvent(new CustomEvent('beacon:review-join', { detail: { requestId: r.requestId } }))}
            data-testid="review-join"
          >
            {OWNER_COPY.review}
          </button>
        </div>
      ))}
    </div>
  )
}

export function DevicesPanel() {
  const [rows, setRows] = useState<DeviceDTO[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [platform, setPlatform] = useState<DevicePlatform>('ios')
  const [minted, setMinted] = useState<MintedDevice | null>(null)
  /** The TLS pin the shown code carries (0.4.3), decided before the token was minted; null = a plain code. */
  const [pin, setPin] = useState<string | null>(null)
  // The node key Beacon pinned for this Prometheus, in the code's form, for the phone to pin.
  const [node, setNode] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [host, setHost] = useState('')
  const [showRevoked, setShowRevoked] = useState(false)
  /** The drawing for the computer Beacon runs on: read there, held here, sent nowhere. */
  const [thisComputer, setThisComputer] = useState<MachineKind | null>(null)
  const { choices, choose } = usePictureChoices()
  const [picking, setPicking] = useState<DeviceDTO | null>(null)
  // An approved device lists only itself (it may sign itself out); adding a device is the owner's (POST /api/devices is refused), so
  // there is no Enrol to press, only the note.
  const limited = useDeviceRole() === 'limited'

  const load = useCallback((): void => {
    window.beacon.daemon
      .get('/api/devices')
      .then((raw) => setRows(Array.isArray(raw) ? (raw as DeviceDTO[]) : []))
      .catch((e) => setErr(deviceErrorWords(e instanceof Error ? e.message : String(e))))
  }, [])

  useEffect(() => {
    load()
    // The host the phone must reach is the gateway this desktop is paired to — read from the
    // SAME settings the connection uses, so a pairing code can never point somewhere the desktop
    // does not itself talk to.
    window.beacon.connection
      .getSettings()
      .then((c) => setHost(hostForPairing(c?.apiBase ?? '')))
      .catch(() => setHost(''))
    void window.beacon.thisComputerPicture().then(setThisComputer).catch(() => undefined)
  }, [load])

  /**
   * A host problem that is knowable BEFORE the token exists.
   *
   * The payload check ran on `minted`, so an unusable host was discovered one step too late: the
   * daemon had already issued the one-shot token, the row was already enrolled, and the user's
   * recovery was to revoke the orphan and start again. Everything about the HOST is knowable
   * before minting, so it is checked before minting. A bad token or name still surfaces after,
   * because those are not knowable earlier.
   */
  const hostProblem = pairPayloadProblem(host, 'x', 'x') || pairHostUnusable(host)

  // ONE derived flag feeds the disabled prop, the style, and the title — they cannot drift.
  const enrolDisabled = busy || !name.trim() || !!hostProblem

  const mint = (): void => {
    // Belt as well as braces: the button is disabled, and the call still refuses. A disabled
    // button is a UI state; this is the thing that must not spend a credential.
    if (hostProblem) {
      setErr(hostProblem)
      return
    }
    setErr(null)
    setBusy(true)
    // The pin is decided BEFORE the token exists (0.4.3): a refusal here (TLS ports that do not answer with the key, a key that is not a
    // key, a daemon Beacon could not ask) spends nothing. Plain means today's code, unchanged.
    window.beacon.pairPin
      .decide(host)
      .then((d) => {
        if (d.kind === 'refused') throw new Error(d.message)
        setPin(d.kind === 'pinned' ? d.pin : null)
        setNode(d.node)
        return window.beacon.daemon.write('/api/devices', { name: name.trim(), platform }, 'POST')
      })
      .then((raw) => {
        const m = raw as MintedDevice
        if (!m || !m.token) throw new Error('the daemon returned no token')
        setMinted(m)
        setName('')
        // IMMEDIATELY, not on dismiss: if this render throws or the window closes, the row is
        // already visible and therefore revocable. See the panel comment.
        load()
      })
      .catch((e) => setErr(deviceErrorWords(e instanceof Error ? e.message : String(e))))
      .finally(() => setBusy(false))
  }

  const revoke = (d: DeviceDTO): void => {
    setErr(null)
    window.beacon.daemon
      .write(`/api/devices/${encodeURIComponent(d.id)}`, undefined, 'DELETE')
      .then(() => load())
      .catch((e) => setErr(deviceErrorWords(e instanceof Error ? e.message : String(e))))
  }

  // Both questions, because they fail differently: a malformed payload the phone cannot parse,
  // and a well-formed one it can parse but can never connect to.
  const problem = minted ? pairPayloadProblem(host, minted.token, minted.name) || pairHostUnusable(host) : ''
  const payload = minted && !problem ? pairUrl(host, minted.token, minted.name, pin, node) : ''
  const svg = useMemo(() => (payload ? qrSvg(payload) : ''), [payload])
  const payloadPin = payload ? /[?&]pin=([^&]*)/.exec(payload)?.[1] ?? null : null
  const payloadNode = payload ? /[?&]node=([^&]*)/.exec(payload)?.[1] ?? null : null
  const sorted = useMemo(() => sortDevices(rows ?? []), [rows])
  const live = activeDevices(sorted).length

  const liveRows = activeDevices(sorted)
  const dead = revokedDevices(sorted)

  const { recent, older } = splitBySeen(liveRows)

  // The pieces every device shows, card or row, so the two cannot drift. A revoked device has no marks: Prometheus remembers that it was
  // an owner, but it can no longer do any of what they say.
  const nameId = (d: DeviceDTO): string => `device-name-${d.id}`
  const deviceName = (d: DeviceDTO, className: string) => (
    <span id={nameId(d)} className={className} title={d.name} data-untrusted>
      {d.name}
    </span>
  )
  const marks = (d: DeviceDTO) => d.revoked_at ? null : (
    <>
      {d.is_self ? <span className="device-mark">this device</span> : null}
      {d.owner ? <span className="device-mark" title="An owner device: it sees every chat and can add or revoke devices.">owner</span> : null}
      {d.computer ? <span className="device-mark" title="Marked for computer use: it may start a desktop task and answer its prompts.">computer use</span> : null}
    </>
  )
  const seen = (d: DeviceDTO) => {
    const s = deviceSeen(d)
    return (
      <span className="device-seen" data-state={s.state}>
        <span className="device-seen-dot" aria-hidden />
        {s.words}
      </span>
    )
  }
  // Read out as "Revoke <name>", without the name becoming the button's own label (which the view trail writes down).
  const revokeButton = (d: DeviceDTO) => (
    <button
      id={`device-revoke-${d.id}`}
      style={{ ...btn(), padding: '3px 8px', fontSize: 11 }}
      onClick={() => revoke(d)}
      aria-labelledby={`device-revoke-${d.id} ${nameId(d)}`}
      data-testid="device-revoke"
    >
      Revoke
    </button>
  )

  const lookOf = (d: DeviceDTO) => devicePicture(d, thisComputer, choices.get(deviceKey(d.id)))

  const deviceCard = (d: DeviceDTO) => {
    const look = lookOf(d)
    return (
      <li key={d.id} className="device-card" data-testid="device-card" data-device={d.id}>
        <div className="device-card-picture">
          <PictureButton name={d.name} look={look} width={114} onClick={() => setPicking(d)} />
          {look.gpus > 0 ? (
            <span className="device-card-gpus" aria-hidden>
              {Array.from({ length: look.gpus }, (_, i) => <MachinePicture key={i} kind="gpu-card" width={28} />)}
            </span>
          ) : null}
        </div>
        {deviceName(d, 'device-card-name')}
        <div className="device-card-facts">
          <span>{look.label}</span>
          {look.gpus > 0 ? <span className="device-mark">{gpuWords(look.gpus)}</span> : null}
          {marks(d)}
        </div>
        <div className="device-card-foot">
          {seen(d)}
          {revokeButton(d)}
        </div>
      </li>
    )
  }

  // ONE row renderer for both groups below the cards: a tombstone that drifted from a live row (different columns, a Revoke button that
  // cannot work) would be a second thing to keep right.
  const deviceRow = (d: DeviceDTO) => {
    const look = lookOf(d)
    return (
      <li key={d.id} className="device-row" data-testid="device-row" data-device={d.id}>
        <span className="device-row-picture">
          {d.revoked_at ? <MachinePicture kind={look.kind} width={36} /> : <PictureButton name={d.name} look={look} width={36} onClick={() => setPicking(d)} />}
        </span>
        {deviceName(d, 'device-row-name')}
        <span className="device-row-facts">
          {marks(d)}
          <span className="device-row-label">{look.gpus > 0 ? `${look.label} · ${gpuWords(look.gpus)}` : look.label}</span>
          {seen(d)}
          {d.revoked_at ? null : revokeButton(d)}
        </span>
      </li>
    )
  }

  return (
    <div style={panel}>
      {picking ? (
        <PicturePicker
          name={picking.name}
          automatic={devicePicture(picking, thisComputer)}
          current={choices.get(deviceKey(picking.id))}
          onChoose={(c) => choose(deviceKey(picking.id), c)}
          onClose={() => setPicking(null)}
        />
      ) : null}
      <div style={head}>
                <span style={{ fontSize: 11, color: 'var(--c-text-dim)' }}>
          {rows === null ? 'loading…' : `${live} enrolled`}
        </span>
        <button
          style={{ ...btn(false), padding: '4px 10px', fontSize: 12 }}
          onClick={() => window.dispatchEvent(new CustomEvent('beacon:add-phone'))}
          data-testid="devices-add-phone"
          title="Show a code the phone scans to ask to join; you approve it here. No password in it."
        >
          Add a phone
        </button>
        {limited ? (
          <span style={{ marginLeft: 'auto' }} />
        ) : (
          <>
            <input
              style={{ ...input, marginLeft: 'auto', minWidth: 150 }}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Device name…"
              aria-label="Device name"
              spellCheck={false}
            />
            <select
              style={{ ...input, cursor: 'pointer' }}
              value={platform}
              onChange={(e) => setPlatform(normalizePlatform(e.target.value))}
              aria-label="Device platform"
            >
              <option value="ios">iOS</option>
              <option value="macos">macOS</option>
              <option value="other">Other</option>
            </select>
            <button
              style={btn(enrolDisabled)}
              onClick={mint}
              disabled={enrolDisabled}
              aria-label="Enrol device"
              title={
                busy
                  ? 'Minting a pairing code…'
                  : hostProblem
                    ? // Say WHY it is disabled, here, rather than leaving a dead button and a
                      // separate notice the reader has to connect to it.
                      hostProblem
                    : !name.trim()
                      ? 'Name the device first — the code is minted for a named device'
                      : 'Mint a one-shot pairing QR'
              }
            >
              {busy ? 'Minting…' : 'Enrol'}
            </button>
          </>
        )}
        <button
          onClick={load}
          title="Refresh"
          aria-label="Refresh devices"
          style={{ background: 'transparent', border: 'none', color: 'var(--c-text-dim)', cursor: 'pointer', display: 'inline-flex' }}
        >
          <Icon name="refresh" size={14} />
        </button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '16px' }}>
        <WaitingToJoin />
        {err ? <div style={{ ...warn, color: 'var(--c-err)' }}>{err}</div> : null}
        {/* Standing, not only on click: the host is wrong NOW, and the reader should learn that
            while looking at the panel rather than after pressing a button that does nothing. */}
        {!err && hostProblem && !limited ? <div style={{ ...warn, color: 'var(--c-err)' }}>{hostProblem}</div> : null}
        {limited ? (
          <div style={{ marginBottom: 16 }}>
            <OwnerOnlyNote area="enrol" compact />
          </div>
        ) : null}

        {minted ? (
          <div style={{ marginBottom: 22, display: 'flex', gap: 18, alignItems: 'flex-start' }}>
            {/* A QR needs a LIGHT quiet zone to scan reliably, in either theme — so this one surface
                  is deliberately not theme-following. It still comes from a token rather than a literal
                  so the palette owns the value. */}
            <div
              style={{ flexShrink: 0, width: 190, background: 'var(--c-qr-quiet)', padding: 8, borderRadius: 8 }}
              data-testid="pair-code"
              // Read back from the payload the QR encodes, not from state: what a probe reads is what the phone scans.
              data-pinned={payloadPin ? 'true' : 'false'}
              data-pin={payloadPin ?? undefined}
              data-node={payloadNode ?? undefined}
            >
              {/* eslint-disable-next-line react/no-danger -- locally generated SVG from qrcode-generator,
                  never remote content; the payload is our own string. */}
              {svg ? <div dangerouslySetInnerHTML={{ __html: svg }} /> : null}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-text)' }}>{minted.name}</div>
              {payloadPin ? (
                <div style={warn}>
                  Encrypted: this code carries Prometheus&apos;s key ({payloadPin.slice(0, 16)}…), so the phone connects over TLS on ports 8006 and 8011 and
                  only to this Prometheus.
                </div>
              ) : null}
              <div style={warn}>
                <strong>Scan this now.</strong> The token is shown once and cannot be shown again —
                the daemon keeps only a hash of it. If you dismiss this, revoke the device below
                and enrol again.
              </div>
              {problem ? (
                <div style={{ ...warn, color: 'var(--c-err)' }}>
                  Cannot build a pairing code: {problem}
                </div>
              ) : null}
              <button style={btn()} onClick={() => setMinted(null)}>Done</button>
            </div>
          </div>
        ) : null}

        {rows === null ? (
          <div style={note}>Loading…</div>
        ) : sorted.length === 0 ? (
          <div style={note}>
            No devices enrolled. Name one above and press Enrol to show a pairing code.
          </div>
        ) : (
          <>
            {recent.length > 0 ? <ul className="device-cards">{recent.map(deviceCard)}</ul> : null}
            {older.length > 0 ? (
              <>
                <div className="device-group">Not seen in the last 30 days</div>
                <ul className="device-rows">{older.map(deviceRow)}</ul>
              </>
            ) : null}
            {dead.length > 0 ? (
              <div style={{ marginTop: liveRows.length > 0 ? 14 : 0 }}>
                {/* Revoked rows are TOMBSTONES: `DELETE /api/devices/{id}` revokes, and the daemon
                    has no purge route by design, so no client can delete these. Every failed
                    pairing and every probe leaves one, and they pile up above the phone you
                    actually care about. Collapsed behind their count — reachable, never hidden
                    silently, never pretended to be deletable. */}
                <button
                  onClick={() => setShowRevoked((v) => !v)}
                  aria-expanded={showRevoked}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 6, width: '100%',
                    padding: '6px 2px', background: 'transparent', border: 'none',
                    borderTop: '1px solid var(--c-line)', color: 'var(--c-text-dim)',
                    fontSize: 11.5, cursor: 'pointer', font: 'inherit', textAlign: 'left'
                  }}
                  title="Revoked devices are kept by the daemon as a permanent record — they cannot authenticate, and no client can delete them."
                >
                  <span aria-hidden>{showRevoked ? '▾' : '▸'}</span>
                  <span>{dead.length} revoked</span>
                  <span style={{ color: 'var(--c-text-faint)' }}>
                    · kept as a record, cannot sign in
                  </span>
                </button>
                {showRevoked ? <ul className="device-rows">{dead.map(deviceRow)}</ul> : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
