/**
 * Public barrel for `loopmem-agent-core`.
 *
 * Shared agent-runtime helpers consumed by BOTH the CLI (`loopmem-cli`,
 * the `loopmem` entrypoint) and the MCP server (`loopmem-mcp`). Extracted
 * to this leaf package (depends ONLY on `loopmem` + pg + zod) to break the
 * former `cli ↔ mcp` import cycle: previously `mcp` imported these helpers from the
 * cli via the phantom `loopmem/agent-tools` subpath (which resolved only via
 * build-time shims, not Node `exports`). See ADR D3 of
 * `.claude/knowledge-base/plans/complete-workspace-publish-topology-plan.md`.
 *
 * NOTE (public surface, breaking — pre-release): the previously-documented
 * `loopmem/agent-tools` subpath is REDEFINED to this package. Core
 * (`loopmem`) cannot re-export a leaf without re-introducing a cycle, so the
 * agent-tools helpers ship as `loopmem-agent-core`.
 */
export * from './scope.js';
export * from './agent-tools-memory.js';
export * from './oidc-cli-resolver.js';
export * from './error-classifier.js';
export * from './types.js';
