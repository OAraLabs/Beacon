import { IPC } from '@shared/ipc'
import type { McpOAuthConfirmResult, McpOAuthPrepareResult } from '@shared/connectors'
import type { McpOAuthFlowManager } from './mcp-oauth'
import { handleFromShell } from './shell-windows'

// Config → Connectors MCP OAuth 2.1 browser sign-in IPC.
// The loopback listener, state, authorize_url and authorization code remain exclusively in main.
export function registerMcpOAuthHandlers(flow: McpOAuthFlowManager): void {
  handleFromShell(IPC.MCP_OAUTH_PREPARE, async (_e, serverName: unknown): Promise<McpOAuthPrepareResult> =>
    typeof serverName === 'string'
      ? flow.prepare(serverName)
      : { ok: false, kind: 'refused', detail: 'A connector server name is required.' }
  )
  handleFromShell(IPC.MCP_OAUTH_CONFIRM, async (_e, flowId: unknown): Promise<McpOAuthConfirmResult> =>
    typeof flowId === 'string'
      ? flow.confirm(flowId)
      : { ok: false, kind: 'no-flow', detail: 'No pending sign-in matches this request.' }
  )
  handleFromShell(IPC.MCP_OAUTH_CANCEL, async (): Promise<void> => {
    flow.cancel()
  })
}
