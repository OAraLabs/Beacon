import { IPC } from '@shared/ipc'
import type { McpOAuthConfirmResult, McpOAuthPrepareOptions, McpOAuthPrepareResult } from '@shared/connectors'
import type { McpOAuthFlowManager } from './mcp-oauth'
import { handleFromShell } from './shell-windows'

// Config → Connectors MCP OAuth 2.1 browser sign-in IPC.
// The loopback listener, state, authorize_url and authorization code remain exclusively in main.
export function registerMcpOAuthHandlers(flow: McpOAuthFlowManager): void {
  handleFromShell(IPC.MCP_OAUTH_PREPARE, async (_e, serverName: unknown, rawOpts?: unknown): Promise<McpOAuthPrepareResult> => {
    if (typeof serverName !== 'string') {
      return { ok: false, kind: 'refused', detail: 'A connector server name is required.' }
    }
    let options: McpOAuthPrepareOptions | undefined
    if (rawOpts !== undefined && rawOpts !== null) {
      if (typeof rawOpts !== 'object' || Array.isArray(rawOpts)) {
        return { ok: false, kind: 'refused', detail: 'Invalid OAuth sign-in options.' }
      }
      const o = rawOpts as Record<string, unknown>
      options = {
        ...(typeof o.clientId === 'string' ? { clientId: o.clientId } : {}),
        ...(typeof o.clientSecret === 'string' ? { clientSecret: o.clientSecret } : {}),
        ...(Array.isArray(o.scopes) ? { scopes: o.scopes.filter((s): s is string => typeof s === 'string') } : {})
      }
    }
    return flow.prepare(serverName, options)
  })
  handleFromShell(IPC.MCP_OAUTH_CONFIRM, async (_e, flowId: unknown): Promise<McpOAuthConfirmResult> =>
    typeof flowId === 'string'
      ? flow.confirm(flowId)
      : { ok: false, kind: 'no-flow', detail: 'No pending sign-in matches this request.' }
  )
  handleFromShell(IPC.MCP_OAUTH_CANCEL, async (): Promise<void> => {
    flow.cancel()
  })
}
