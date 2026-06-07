/**
 * Public factory for `loopmem/server`.
 *
 * Per ADR D11: `createServer({ memory, authVerifier? })` consumes the
 * `Memory` interface via DI. Caller wires `createMemory({ ... })` →
 * `createServer({ memory })`. No `createServerWithMemory` shortcut.
 *
 * @see Plan loopmem-standalone-p0 § ADR D11
 */
export { createApp as createServer } from './app.js';
export type { AdminApiOptions, CreateServerOptions } from './app.js';

export { BearerAuthVerifier, readApiKey } from './auth/bearer-verifier.js';
export { bearerAuth } from './auth/middleware.js';
