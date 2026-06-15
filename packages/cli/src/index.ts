/**
 * Public barrel for `loopmem/agent-tools` (v0.3 MCP server subpath).
 *
 * Stub barrel at T0.2 — exports `createMcpServer` placeholder + the public types
 * from `./types.ts`. Real `McpServer` class lands at T1.1 (Phase 1 bootstrap).
 *
 * @see ADR D4 — SDK integration via SDK's existing MCP client (no SDK changes)
 * @see ADR D8 — Package surface: this subpath, not the main `loopmem` barrel,
 *   ships the MCP server entry. Default barrel MUST NOT re-export anything from here
 *   (bundle isolation verified by `tests/integration/agent-tools/public-paths.test.ts`).
 */

import type { McpServerOptions } from 'loopmem-agent-core';
import { McpServer } from 'loopmem-mcp';


export type { TransportKind, McpServerOptions } from 'loopmem-agent-core';
export { McpServer } from 'loopmem-mcp';
export { withScope, getScope } from 'loopmem-agent-core';
export { connectStdio } from 'loopmem-mcp';
export { connectStreamableHttp } from 'loopmem-mcp';
export type { StreamableHttpOptions, StreamableHttpHandle } from 'loopmem-mcp';

// --- Shared agent-tools symbols consumed by loopmem-mcp (T2.1 dedup) ---
export {
  assertEnvOrExit,
  createAgentToolsMemory,
  LOCAL_EMBEDDER_DIM,
  OPENAI_API_KEY_ENV_SPEC,
  PG_URI_ENV_SPEC,
  wireMemoryFromPool,
} from 'loopmem-agent-core';
export {
  classifyError,
  EXPECTED_DOMAIN_ERRORS,
  UnknownToolError,
} from 'loopmem-agent-core';
export type {
  ClassifiedError,
  ProtocolErrorPayload,
  ToolExecutionErrorPayload,
} from 'loopmem-agent-core';
export {
  resolveBootstrapToken,
  resolveOidcConfig,
} from 'loopmem-agent-core';
export type {
  ResolveOidcConfigInput,
  ResolvedOidcConfig,
} from 'loopmem-agent-core';

/**
 * Constructs an MCP server bound to a TheMemory runtime.
 *
 * @param options server identity + version (defaults: name='themory', version='0.3.0')
 * @returns an `McpServer` handle ready for transport binding (T6.1 stdio / T6.2 streamable-HTTP)
 */
export function createMcpServer(options?: McpServerOptions): McpServer {
  return new McpServer(options ?? {});
}
