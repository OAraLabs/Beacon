// The environment for a smoke that must not reach a Prometheus.
//
// Taking the caller's settings away is not enough: with nothing set, src/main/connection/config.ts resolveGateway() falls
// back to 127.0.0.1:8005 and :8010, which on a computer that runs Prometheus is the real one. So the addresses are SET, to
// a port nothing listens on, and the whole-address variables are the ones set because they win over host and port.

export const DEAD_API = 'http://127.0.0.1:9'
export const DEAD_WS = 'ws://127.0.0.1:9'

// Every name a caller may give the token under. The smokes read the last three; PROMETHEUS_API_TOKEN is also the name the
// daemon's own env file uses, so it is the one a caller reaches for first.
export const TOKEN_NAMES = ['BEACON_SMOKE_TOKEN', 'BEACON_API_TOKEN', 'PROMETHEUS_API_TOKEN', 'BEACON_GATEWAY_TOKEN']

/** A copy of `env` with no Prometheus in it: dead addresses, no token. */
export function offlineEnv(env) {
  const e = { ...env }
  for (const n of [...TOKEN_NAMES, 'BEACON_GATEWAY_HOST', 'BEACON_GATEWAY_API_PORT', 'BEACON_GATEWAY_WS_PORT']) delete e[n]
  e.BEACON_GATEWAY_API = DEAD_API
  e.BEACON_GATEWAY_WS = DEAD_WS
  return e
}
