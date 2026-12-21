import { useEffect, useState } from 'react'
import { BOT_CAPABILITIES_NONE, botCapabilitiesEqual, type BotCapabilities } from '@shared/bots'

/**
 * Which optional bots features the connected Prometheus advertised in its latest `subscribed`
 * reply (`ConnectionStatus.botCapabilities`). Fail-closed (`BOT_CAPABILITIES_NONE`) until the
 * daemon explicitly advertises them, and updates live across reconnects or daemon switches.
 */
export function useBotCapabilities(): BotCapabilities {
  const [caps, setCaps] = useState<BotCapabilities>(BOT_CAPABILITIES_NONE)
  useEffect(() => {
    const b = window.beacon
    if (!b) return
    let live = true
    const apply = (s: { botCapabilities?: BotCapabilities } | null | undefined): void => {
      if (!live) return
      const next = s?.botCapabilities ?? BOT_CAPABILITIES_NONE
      setCaps((prev) => (botCapabilitiesEqual(prev, next) ? prev : next))
    }
    let told = false
    void b.connection.status().then((s) => (told ? undefined : apply(s))).catch(() => undefined)
    const off = b.connection.onStatus((s) => {
      told = true
      apply(s)
    })
    return () => {
      live = false
      off()
    }
  }, [])
  return caps
}
