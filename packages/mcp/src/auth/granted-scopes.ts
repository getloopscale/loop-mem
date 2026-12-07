/**
 * The scopes of the access token behind the MCP request being handled (#213).
 *
 * The streamable-HTTP transport runs each request inside `withGrantedScopes` with the scopes the
 * OAuth gate attached, and the `tools/list` and `tools/call` handlers read them back. A request
 * that carried no token (stdio, the unauthenticated localhost listener) runs outside it, and
 * `grantedScopes()` answers `undefined`.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<readonly string[]>();

export function withGrantedScopes<T>(scopes: readonly string[], fn: () => T): T {
  return storage.run(scopes, fn);
}

export function grantedScopes(): readonly string[] | undefined {
  return storage.getStore();
}
