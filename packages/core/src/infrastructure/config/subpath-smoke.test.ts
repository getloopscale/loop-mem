/**
 * M25 T2.2 — smoke import: the `loopmem/config` subpath resolves and
 * exposes the layered-config public surface (resolveConfig / loadConfig /
 * isSecretKey / maskSecret / ConfigParseError).
 *
 * @see .claude/knowledge-base/plans/layered-config-cli-plan.md § T2.2
 */
import { describe, expect, it } from 'vitest';

import {
  resolveConfig,
  loadConfig,
  isSecretKey,
  maskSecret,
  ConfigParseError,
} from 'loopmem/config';

describe('loopmem/config subpath', () => {
  it('exports the layered-config surface as callable functions', () => {
    expect(typeof resolveConfig).toBe('function');
    expect(typeof loadConfig).toBe('function');
    expect(typeof isSecretKey).toBe('function');
    expect(typeof maskSecret).toBe('function');
    expect(ConfigParseError.prototype).toBeInstanceOf(Error);
  });
});
