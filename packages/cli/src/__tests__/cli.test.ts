/**
 * CLI bootstrap + commander router tests.
 *
 * Originally T6.1 covered `main()` bootstrap behavior (EC-7). T2.1 (this
 * file) RETAINS those assertions but moves them to `runMcpServer` from
 * `../run-mcp-server.js` (the extracted MCP composition root — see ADR D8 +
 * plan T2.1) and ADDS commander-router + alias-detection coverage.
 *
 * @see ADR D1 — stdio transport (primary)
 * @see EC-7 (plan v1.1) — SIGINT + SIGTERM + env-var hard-fail
 * @see Plan loopmem-standalone-p0 § T2.1 + EC-27 + EC-28 + EC-29
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Module under test (loaded lazily so vi.mock applies before import).
// T2.2: signature accepts `RunMcpServerOptions` (CLI flags override env vars).
let runMcpServer: (options?: { transport?: 'stdio' | 'streamable-http'; port?: number; host?: string }) => Promise<void>;

const mockConnect = vi.fn();
const mockStop = vi.fn();

vi.mock('@modelcontextprotocol/sdk/server/stdio.js', () => {
  class MockStdioServerTransport {}
  return { StdioServerTransport: MockStdioServerTransport };
});

vi.mock('loopmem-mcp', () => {
  class MockMcpServer {
    start = mockConnect;
    stop = mockStop;
  }
  return { McpServer: MockMcpServer, runMcpServer: vi.fn().mockResolvedValue(undefined), connectStdio: vi.fn().mockResolvedValue(undefined), connectStreamableHttp: vi.fn().mockResolvedValue({ host: '127.0.0.1', port: 8081, address: () => null, close: () => Promise.resolve() }) };
});

vi.mock('loopmem', () => ({
  createLocalMemory: vi.fn().mockResolvedValue({ /* fake Memory */ }),
  runMigrations: vi.fn().mockResolvedValue(undefined),
  StubEmbedder: class MockStubEmbedder {},
  StubLLM: class MockStubLLM {},
  PgvectorStore: class MockPgvectorStore {},
}));

vi.mock('pg', () => ({
  Pool: class MockPool {},
}));

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  mockConnect.mockReset();
  mockStop.mockReset();
  vi.stubEnv('LOOPMEM_PG_URI', 'postgres://loopmem:loopmem@localhost:5432/loopmem');
  // T3.2 alignment — run-mcp-server.ts (e43d801) + run-server.ts (T3.2) both
  // hard-fail on missing OPENAI_API_KEY. Stub a fake key so bootstrap tests
  // reach the connectStdio / connectStreamableHttp / serve() call sites.
  vi.stubEnv('OPENAI_API_KEY', 'sk-fake-test-key-for-boot');
  // Lazily import AFTER vi.mock takes effect
  const mcpModule = await import('loopmem-mcp');
  runMcpServer = mcpModule.runMcpServer;
});

afterEach(() => {
  vi.unstubAllEnvs();
  process.removeAllListeners('SIGTERM');
  process.removeAllListeners('SIGINT');
});

describe('runMcpServer bootstrap (post-T2.1 extraction)', () => {
  it('bootstraps with env vars: connects stdio transport via server.start', async () => {
    await runMcpServer();
    expect(mockConnect).toHaveBeenCalledTimes(1);
  });

  it('uses LOOPMEM_PG_URI for memory factory (calls createLocalMemory with parsed pool)', async () => {
    const { createLocalMemory } = await import('loopmem');
    await runMcpServer();
    expect(vi.mocked(createLocalMemory)).toHaveBeenCalledTimes(1);
  });
});

describe('EC-7 absorption — env-var hard-fail + signal handlers', () => {
  it('exits with code 2 when LOOPMEM_PG_URI is absent', async () => {
    vi.stubEnv('LOOPMEM_PG_URI', '');
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((_code?: number) => {
      throw new Error('process.exit-called');
    }) as never);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    await expect(runMcpServer()).rejects.toThrow('process.exit-called');

    expect(exitSpy).toHaveBeenCalledWith(2);
    const writtenText = stderrSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(writtenText).toContain('LOOPMEM_PG_URI');
    expect(writtenText).toMatch(/postgres:\/\//);
  });

  it('registers BOTH SIGINT and SIGTERM handlers', async () => {
    const beforeSigterm = process.listenerCount('SIGTERM');
    const beforeSigint = process.listenerCount('SIGINT');
    await runMcpServer();
    expect(process.listenerCount('SIGTERM')).toBe(beforeSigterm + 1);
    expect(process.listenerCount('SIGINT')).toBe(beforeSigint + 1);
  });

  it('calls server.stop on SIGTERM (shutdown discipline)', async () => {
    mockStop.mockResolvedValue(undefined);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((_code?: number) => undefined) as never);
    await runMcpServer();

    process.emit('SIGTERM');
    await new Promise<void>((r) => setImmediate(r));

    expect(mockStop).toHaveBeenCalled();
    exitSpy.mockRestore();
  });

  it('SIGINT triggers shutdown handler (Ctrl-C operator scenario)', async () => {
    mockStop.mockResolvedValue(undefined);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((_code?: number) => undefined) as never);
    await runMcpServer();

    process.emit('SIGINT');
    await new Promise<void>((r) => setImmediate(r));

    expect(mockStop).toHaveBeenCalled();
    exitSpy.mockRestore();
  });
});

describe('T2.1 — commander router + alias detection', () => {
  it('32. loopmem --help lists exactly 4 subcommands (mcp, server, migrate, health)', async () => {
    const { buildProgram } = await import('../cli.js');
    const program = buildProgram();
    const helpText = program.helpInformation();
    expect(helpText).toContain('mcp');
    expect(helpText).toContain('server');
    expect(helpText).toContain('migrate');
    expect(helpText).toContain('health');
    // Strict count: parse the Commands block.
    const commandLines = helpText.split('\n').filter((l) => /^\s{2}\w+(\s|$)/.test(l));
    const knownSubcommands = commandLines.filter((l) =>
      /^\s{2}(mcp|server|migrate|health)\b/.test(l),
    );
    expect(knownSubcommands).toHaveLength(4);
  });

  it('33. loopmem-mcp alias detected via direct path basename (EC-27)', async () => {
    const { detectMcpAlias } = await import('../cli.js');
    expect(detectMcpAlias('/usr/local/bin/loopmem-mcp')).toBe(true);
    expect(detectMcpAlias('./dist/agent-tools/cli.js')).toBe(false);
    expect(detectMcpAlias('loopmem')).toBe(false);
    expect(detectMcpAlias(undefined)).toBe(false);
  });

  it('34. loopmem-mcp alias detected via npm exec wrapper + npx temp paths (EC-27)', async () => {
    const { detectMcpAlias } = await import('../cli.js');
    // npm exec wrapper
    expect(detectMcpAlias('/home/u/.npm/_npx/abc/node_modules/.bin/loopmem-mcp')).toBe(true);
    // npx Windows-flavored path
    expect(detectMcpAlias('C:\\Users\\u\\AppData\\Local\\npm-cache\\_npx\\1\\node_modules\\.bin\\loopmem-mcp')).toBe(true);
    // direct .js suffix (build output)
    expect(detectMcpAlias('/opt/dist/loopmem-mcp.js')).toBe(true);
    // .mjs / .cjs variants
    expect(detectMcpAlias('/x/loopmem-mcp.mjs')).toBe(true);
    expect(detectMcpAlias('/x/loopmem-mcp.cjs')).toBe(true);
  });

  it('35. applyAliasArgvShim splices "mcp" idempotently (EC-29)', async () => {
    const { applyAliasArgvShim } = await import('../cli.js');
    // Plain alias call: loopmem-mcp --port 8080
    expect(applyAliasArgvShim(['node', 'loopmem-mcp', '--port', '8080'])).toEqual([
      'node',
      'loopmem-mcp',
      'mcp',
      '--port',
      '8080',
    ]);
    // Idempotent: user already typed `loopmem-mcp mcp` → unchanged
    expect(applyAliasArgvShim(['node', 'loopmem-mcp', 'mcp', '--port', '8080'])).toEqual([
      'node',
      'loopmem-mcp',
      'mcp',
      '--port',
      '8080',
    ]);
  });

  it('36. package.json bin lists BOTH loopmem and loopmem-mcp entries (EC-28)', () => {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
    const pkg = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf-8')) as {
      bin: Record<string, string>;
    };
    expect(pkg.bin).toHaveProperty('loopmem');
    expect(pkg.bin).toHaveProperty('loopmem-mcp');
    expect(pkg.bin['loopmem']).toBe(pkg.bin['loopmem-mcp']);
    expect(pkg.bin['loopmem']).toBe('./dist/agent-tools/cli.js');
  });
});

describe('T2.2 — loopmem mcp wired with --transport / --port / --host options', () => {
  it('39. loopmem mcp --transport stdio routes to connectStdio (default branch)', async () => {
    // Given a stub MCP transport pair + valid env
    const stdioModule = await import('loopmem-mcp');
    const httpModule = await import('loopmem-mcp');
    const stdioSpy = vi.spyOn(stdioModule, 'connectStdio').mockResolvedValue(undefined);
    const httpSpy = vi.spyOn(httpModule, 'connectStreamableHttp').mockResolvedValue({
      host: '127.0.0.1',
      port: 8081,
      address: () => null,
      close: () => Promise.resolve(),
    });
    // When runMcpServer is invoked with explicit transport=stdio option
    const { runMcpServer: rms } = await import('loopmem-mcp');
    await rms({ transport: 'stdio' });
    // Then stdio transport was connected; HTTP transport was NOT
    expect(stdioSpy).toHaveBeenCalledTimes(1);
    expect(httpSpy).not.toHaveBeenCalled();
    stdioSpy.mockRestore();
    httpSpy.mockRestore();
  });

  it('40. loopmem mcp --transport streamable-http --port 8081 binds HTTP on port 8081', async () => {
    const stdioModule = await import('loopmem-mcp');
    const httpModule = await import('loopmem-mcp');
    const stdioSpy = vi.spyOn(stdioModule, 'connectStdio').mockResolvedValue(undefined);
    const httpSpy = vi.spyOn(httpModule, 'connectStreamableHttp').mockResolvedValue({
      host: '127.0.0.1',
      port: 8081,
      address: () => null,
      close: () => Promise.resolve(),
    });
    const { runMcpServer: rms } = await import('loopmem-mcp');
    await rms({ transport: 'streamable-http', port: 8081, host: '127.0.0.1' });
    expect(httpSpy).toHaveBeenCalledTimes(1);
    expect(httpSpy.mock.calls[0]?.[1]).toMatchObject({ port: 8081, host: '127.0.0.1' });
    expect(stdioSpy).not.toHaveBeenCalled();
    stdioSpy.mockRestore();
    httpSpy.mockRestore();
  });

  it('41. CLI option overrides env var (precedence CLI > env > default)', async () => {
    vi.stubEnv('LOOPMEM_MCP_TRANSPORT', 'stdio');
    vi.stubEnv('LOOPMEM_MCP_HTTP_PORT', '9000');
    const httpModule = await import('loopmem-mcp');
    const httpSpy = vi.spyOn(httpModule, 'connectStreamableHttp').mockResolvedValue({
      host: '127.0.0.1',
      port: 8081,
      address: () => null,
      close: () => Promise.resolve(),
    });
    const { runMcpServer: rms } = await import('loopmem-mcp');
    // CLI options FORCE streamable-http on port 8081 despite env saying stdio:9000.
    await rms({ transport: 'streamable-http', port: 8081 });
    expect(httpSpy).toHaveBeenCalledTimes(1);
    expect(httpSpy.mock.calls[0]?.[1]).toMatchObject({ port: 8081 });
    httpSpy.mockRestore();
  });

  it('42. invalid port (out of range) throws InvalidPort-shaped error', async () => {
    const { runMcpServer: rms } = await import('loopmem-mcp');
    await expect(rms({ transport: 'streamable-http', port: 99_999 })).rejects.toThrow(/port/i);
  });
});

// ── verbs-as-cli-fixes-cycle-2 T1.1 / ADR D1 — parser strict-coercion
//    contract tests at the runtime-behavior layer.
//    The strict-coercion factories `parseIntInRange` + `parseFloatInRange` at
//    src/agent-tools/cli.ts are inline-defined inside buildProgram() (per ADR
//    D4 of fix-cycle-1) and exposed only via commander's option-parser path —
//    making them unreachable as a direct import target. The canonical contract
//    test surface is the INTEGRATION SUITE at
//    `tests/integration/cli/verbs-cli-fixes-cycle-2.test.ts` (8 spawn-based
//    assertions covering all 6 parser-strict paths + 2 EC absorption paths
//    via real `node dist/agent-tools/cli.js ... --top-k <X>` invocations + exit
//    code 2 verification). The integration tier is the load-bearing TDD layer
//    for ADR D1; this comment is the locus pointer.
//
// @see tests/integration/cli/verbs-cli-fixes-cycle-2.test.ts § tests 1-4, 7-8
