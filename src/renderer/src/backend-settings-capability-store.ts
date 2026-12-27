import { useEffect, useState } from 'react'

/**
 * Whether the connected Prometheus advertised `backend_settings` in its latest `subscribed` reply
 * (`ConnectionStatus.backendSettings`). Fail-closed (`false`) until the daemon explicitly advertises
 * it, and updates live across reconnects or switching to another Prometheus.
 */
export function useBackendSettingsCapability(): boolean {
  const [advertised, setAdvertised] = useState<boolean>(false)
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let live = true
    const apply = (s: { backendSettings?: boolean } | null | undefined): void => {
      if (!live) return
      const next = s?.backendSettings === true
      setAdvertised((prev) => (prev === next ? prev : next))
    }
    let told = false
    void b.connection
      .status()
      .then((s) => (told ? undefined : apply(s)))
      .catch(() => undefined)
    const off = b.connection.onStatus((s) => {
      told = true
      apply(s)
    })
    return () => {
      live = false
      off()
    }
  }, [])
  return advertised
}
