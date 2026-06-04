/**
 * T1.7 RED — EC-25 subpath export typecheck contract.
 *
 * Asserts `loopmem/server` resolves to the `createServer` factory
 * at the public API surface. The subpath is ESM-only (matches the package's
 * `"type": "module"`); CJS consumers will see a clear ESM-resolution error
 * from Node's loader.
 *
 * @see Plan loopmem-standalone-p0 § T1.7 + EC-25
 */
import { createServer } from 'loopmem/server';
import type { CreateServerOptions } from 'loopmem/server';
import { expectTypeOf, test } from 'vitest';

test('25. loopmem/server exports createServer factory', () => {
  expectTypeOf(createServer).toBeFunction();
});

test('26. loopmem/server exports CreateServerOptions type', () => {
  expectTypeOf<CreateServerOptions>().toHaveProperty('memory');
});
