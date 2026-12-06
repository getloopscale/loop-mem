/**
 * T2.3 RED — `loopmem server` runtime contract (in-process slice).
 *
 * Covers the SOLO HTTP/composition behavior of `runServer(options)`:
 *  - readiness gate 503 → 200 during Memory factory warm-up (EC-33)
 *  - migrate-on-startup BEFORE port binding (ADR D8)
 *  - LOOPMEM_SKIP_MIGRATIONS=true positive opt-in escape hatch
 *  - DB-unreachable fast-fail exit 1
 *
 * SIGTERM (EC-32) + EADDRINUSE (EC-31) require real signals + real port
 * collisions and are covered by `tests/integration/cli-consolidated.test.ts`
 * via child-process spawning.
 *
 * @see Plan loopmem-standalone-p0 § T2.3 + ADR D8 + EC-31/32/33
 */
import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockServeClose = vi.fn();
const mockServeOn = vi.fn();
const mockServeListener = vi.fn();
const mockPoolEnd = vi.fn();
const mockRunMigrations = vi.fn();
const mockCreateLocalMemory = vi.fn();

vi.mock('@hono/node-server', () => ({
  serve: (
    config: { fetch: unknown; port: number; hostname?: string },
    cb?: (info: { port: number }) => void,
  ): { close: typeof mockServeClose; on: typeof mockServeOn } => {
    if (cb !== undefined) cb({ port: config.port });
    mockServeListener(config);
    return { close: mockServeClose, on: mockServeOn };
  },
}));

const mockRequireStrictWorkspaceWrites = vi.fn();
const mockAssertRequestPoolIsolated = vi.fn(() =>
  Promise.resolve({ role: 'loopmem_app', superuser: false, bypassRls: false }),
);
const mockMeasureRequestPosture = vi.fn(() =>
  Promise.resolve({ role: 'loopmem_admin', superuser: false, bypassRls: false }),
);
const mockAssertBackgroundPoolCrossWorkspace = vi.fn(() =>
  Promise.resolve({ role: 'loopmem_worker', bypassRls: false, policy: 'recall_traces_worker_cross_workspace' }),
);

vi.mock('loopmem', () => ({
  createLocalMemory: mockCreateLocalMemory,
  runMigrations: mockRunMigrations,
  StubEmbedder: class MockStubEmbedder {},
  StubLLM: class MockStubLLM {},
  PgvectorStore: class MockPgvectorStore {},
  PgMemoryEntityStore: class MockPgMemoryEntityStore {},
  PgMemoryGraphStore: class MockPgMemoryGraphStore {},
  PgMemoryEvidenceStore: class MockPgMemoryEvidenceStore {},
  PgMemoryJobStore: class MockPgMemoryJobStore {},
  PgUsageCounterStore: class MockPgUsageCounterStore {},
  // M11/M13 full-suite fix: run-server.ts also imports these two — the mock
  // must mirror the import list or vitest fails the whole file at load.
  PgRoutingPolicyStore: class MockPgRoutingPolicyStore {},
  PgRoutingAuditStore: class MockPgRoutingAuditStore {},
  // Tenant isolation (migration 0029): runServer wraps the raw pool so every
  // store receives the workspace-scoped view. Identity here — these tests assert
  // composition wiring, not RLS behaviour, which is covered against a real
  // database in the integration suite.
  tenantScopedPool: (p: unknown) => p,
  // The REST workspace middleware binds the scope around each request; pass-through here, for the
  // same reason as `tenantScopedPool`.
  withWorkspaceScope: <T>(_workspaceId: string, fn: () => Promise<T>): Promise<T> => fn(),
  // O guard de modo de escrita: o servidor multi-inquilino o chama DEPOIS da
  // fiação e se recusa a subir se os stores tiverem sido construídos sobre um
  // pool cru. O que este arquivo prova é que a chamada existe e acontece na
  // ordem certa; o COMPORTAMENTO do guard é provado sem banco em
  // packages/core/src/infrastructure/db/workspace-write-scope.unit.test.ts.
  requireStrictWorkspaceWrites: mockRequireStrictWorkspaceWrites,
  // O guard que mede se o papel do banco é contido pelas policies. O servidor o
  // chama ANTES de bindar a porta; o comportamento dele é provado sem banco em
  // packages/core/src/infrastructure/db/request-pool-guard.unit.test.ts e contra
  // papéis reais em tests/integration/tenant-isolation/request-pool-guard.test.ts.
  assertRequestPoolIsolated: mockAssertRequestPoolIsolated,
  // Measures the role behind LOOPMEM_ADMIN_PG_URI; the rule it feeds is proven in
  // packages/cli/src/admin-api-pool.test.ts.
  measureRequestPosture: mockMeasureRequestPosture,
  assertBackgroundPoolCrossWorkspace: mockAssertBackgroundPoolCrossWorkspace,
  createPgPool: () => ({ end: mockPoolEnd, query: vi.fn().mockResolvedValue({ rows: [] }), on: vi.fn() }),
}));

// FLAKY-boot-import — `run-server.ts` importa `loopmem-agent-core` e
// `loopmem/recall-trace-pg` sem mock. O `await import('../run-server.js')` de cada teste pagava a
// transformacao do grafo REAL desses tres pacotes: 10-14 s medidos em isolamento
// contra um teto de 15 s. Sob carga da suite completa a margem sumia, e os
// testes falhavam de forma intermitente (medido: 0 / 3 / 4 falhas em tres runs
// da mesma arvore).
//
// Nenhum teste deste arquivo assere qualquer simbolo destes tres pacotes — o
// sujeito aqui e a ORDEM de `runServer` (migrar antes de bindar) e a porta.
// Mockar uma fronteira que o teste nao exercita e teste unitario correto, nao
// remendo: aumentar o teto e que esconderia o custo em vez de remove-lo.
vi.mock('loopmem/recall-trace-pg', () => ({
  PgRecallTraceStore: class MockPgRecallTraceStore {},
  PgRecallTraceRetention: class MockPgRecallTraceRetention {},
  startRecallTraceRetentionCron: vi.fn().mockReturnValue({ stop: vi.fn() }),
}));

vi.mock('loopmem/embedders/stub', () => ({
  DeterministicStubEmbedder: class MockDeterministicStubEmbedder {
    async embed(): Promise<readonly number[]> {
      return [0.1, 0.2, 0.3];
    }
    async embedBatch(texts: readonly string[]): Promise<readonly (readonly number[])[]> {
      return texts.map(() => [0.1, 0.2, 0.3]);
    }
  },
}));

vi.mock('pg', () => ({
  Pool: class MockPool {
    end = mockPoolEnd;
    query = vi.fn().mockResolvedValue({ rows: [] });
  },
}));

// EC-6 absorption (fixes-cycle-1 T2.2): mock process.stderr.write in beforeEach
// so the new T2.2 stub-embedder warning does NOT pollute the test log output
// across the 8 existing tests. The dedicated EC-6/T2.2 RED test reads from
// the shared spy's call record.
interface StderrSpy {
  mockRestore: () => void;
  mock: { calls: unknown[][] };
}
let stderrSpy: StderrSpy;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mockServeClose.mockReset();
  mockServeOn.mockReset();
  mockServeListener.mockReset();
  mockPoolEnd.mockReset();
  mockRunMigrations.mockReset();
  mockCreateLocalMemory.mockReset();
  mockRunMigrations.mockResolvedValue(undefined);
  mockCreateLocalMemory.mockResolvedValue({});
  vi.stubEnv('LOOPMEM_PG_URI', 'postgres://loopmem:loopmem@localhost:5432/loopmem');
  // T3.2 alignment — run-server.ts hard-fails on missing OPENAI_API_KEY.
  vi.stubEnv('OPENAI_API_KEY', 'sk-fake-test-key-for-boot');
  stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterEach(() => {
  vi.unstubAllEnvs();
  stderrSpy.mockRestore();
  process.removeAllListeners('SIGTERM');
  process.removeAllListeners('SIGINT');
});

describe('T2.3 — runServer composition contract', () => {
/**
 * TIMEOUT EXPLICITO — calibrado contra medicao, nao arredondado para cima.
 *
 * Estes testes fazem `await import()` de um modulo de boot: o que eles medem, de
 * fato, e TRANSFORMACAO DE MODULO, nao comportamento. Com 12 workers do vitest
 * competindo pelo transform, o piso de infraestrutura passa dos 15 s do
 * `testTimeout` global, e o teste falha por latencia da maquina em vez de por
 * defeito no codigo.
 *
 * O custo EVITAVEL ja foi removido: `loopmem/recall-trace-pg` passou a
 * ser mockado nestes arquivos (medido em isolamento: 14,0 s -> 5,7 s). O que
 * resta e inerente ao import dinamico de um grafo real sob contencao.
 *
 * 30 s = ~4x o custo isolado medido (5,7-8,8 s), com folga para a contencao.
 * Se voltar a estourar, o caminho e quebrar a cadeia de import do boot — nao
 * subir este numero de novo.
 */
  it('43. binds port 9999 via @hono/node-server serve', async () => {
    const { runServer } = await import('../run-server.js');
    await runServer({ port: 9999 });
    expect(mockServeListener).toHaveBeenCalledTimes(1);
    expect(mockServeListener.mock.calls[0]?.[0]).toMatchObject({ port: 9999 });
  }, 30_000);

  it('44. runs migrations BEFORE binding port (ADR D8)', async () => {
    // Capture call order: migrations must complete before serve() is invoked.
    const calls: string[] = [];
    mockRunMigrations.mockImplementation(async () => {
      calls.push('migrate');
      await Promise.resolve();
    });
    mockServeListener.mockImplementation(() => {
      calls.push('serve');
    });
    const { runServer } = await import('../run-server.js');
    await runServer({ port: 9998 });
    const migrateIdx = calls.indexOf('migrate');
    const serveIdx = calls.indexOf('serve');
    expect(migrateIdx).toBeGreaterThanOrEqual(0);
    expect(serveIdx).toBeGreaterThan(migrateIdx);
  });

  it('45. skips migrations when LOOPMEM_SKIP_MIGRATIONS=true (positive opt-in)', async () => {
    vi.stubEnv('LOOPMEM_SKIP_MIGRATIONS', 'true');
    const { runServer } = await import('../run-server.js');
    await runServer({ port: 9997 });
    expect(mockRunMigrations).not.toHaveBeenCalled();
  });

  it('46. runs migrations when LOOPMEM_SKIP_MIGRATIONS=false (fail-safe default)', async () => {
    vi.stubEnv('LOOPMEM_SKIP_MIGRATIONS', 'false');
    const { runServer } = await import('../run-server.js');
    await runServer({ port: 9996 });
    expect(mockRunMigrations).toHaveBeenCalledTimes(1);
  });

  it('47. EC-33 readiness gate — /v1/health returns 503 while Memory factory warming', async () => {
    // Defer factory resolution so we can probe /v1/health during warm-up.
    let resolveMemory: () => void = () => undefined;
    mockCreateLocalMemory.mockImplementation(
      () =>
        new Promise<Record<string, unknown>>((resolve) => {
          resolveMemory = () => resolve({});
        }),
    );
    const { runServer } = await import('../run-server.js');
    const runPromise = runServer({ port: 9995 });
    // Yield so serve() binds + readiness state initializes false.
    await new Promise<void>((r) => setImmediate(r));
    expect(mockServeListener).toHaveBeenCalledTimes(1);
    const serveConfig = mockServeListener.mock.calls[0]?.[0] as { fetch: (req: Request) => Promise<Response> };
    const warmingRes = await serveConfig.fetch(new Request('http://localhost/v1/health'));
    expect(warmingRes.status).toBe(503);
    // Now resolve the factory → readiness flips to true.
    resolveMemory();
    await runPromise;
    const readyRes = await serveConfig.fetch(new Request('http://localhost/v1/health'));
    expect(readyRes.status).toBe(200);

    // O guard de modo de escrita roda DEPOIS da fiação e ANTES de a instância
    // ficar pronta. Se ele parasse de ser chamado, um servidor multi-inquilino
    // construído sobre um pool cru subiria e gravaria tudo no balde `default`
    // até alguém ler o banco e estranhar — que é o modo de falha que este
    // trabalho inteiro existe para eliminar.
    expect(mockRequireStrictWorkspaceWrites).toHaveBeenCalled();
    // E o guard do pool de requisição, que é a pré-condição de tudo: sem ele o
    // servidor pode subir sobre um papel que ignora RLS, e aí nenhuma das outras
    // camadas está protegendo nada.
    expect(mockAssertRequestPoolIsolated).toHaveBeenCalled();
  });

  it('stays up and not ready when the provider refuses the warm, then becomes ready on a retry', async () => {
    // Staging, 2026-12-02: the embedding provider answered 429 (no credit) to the warm probe and
    // the process exited, so the pod crash-looped and /v1/health and /v1/version went dark with it.
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      mockCreateLocalMemory
        .mockRejectedValueOnce(Object.assign(new Error('429 You have no credits remaining'), { status: 429 }))
        .mockResolvedValue({});
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((_code?: number) => {
        throw new Error('process.exit-called');
      }) as never);
      const { runServer } = await import('../run-server.js');

      await runServer({ port: 9990 });
      const serveConfig = mockServeListener.mock.calls[0]?.[0] as { fetch: (req: Request) => Promise<Response> };
      const refused = await serveConfig.fetch(new Request('http://localhost/v1/health'));

      expect(exitSpy).not.toHaveBeenCalled();
      expect(refused.status).toBe(503);
      const stderr = stderrSpy.mock.calls.map((c) => String(c[0])).join('');
      expect(stderr).toMatch(/provider .*429 You have no credits remaining.*retrying in/i);

      await vi.advanceTimersByTimeAsync(60_000);
      const recovered = await serveConfig.fetch(new Request('http://localhost/v1/health'));
      expect(recovered.status).toBe(200);
      exitSpy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  }, 30_000);

  it('serves degraded when the provider rejects the credential, then recovers when it accepts it', async () => {
    // Staging, 2026-11-30: with the placeholder key `sk-NOT_SET` OpenAI answered 401 to the warm
    // probe, the server exited 1 and the pod crash-looped. Restarting cannot fix a rejected key, so
    // the process stays up: liveness answers 200, readiness and the memory verbs answer 503 with the
    // cause, and the warm keeps re-checking so a key the provider accepts again brings it back.
    const placeholderKey = 'sk-NOT_SET';
    let acceptKey = false;
    const provider = createHttpServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      if (!acceptKey) {
        res.statusCode = 401;
        res.end(
          JSON.stringify({
            error: {
              message: `Incorrect API key provided: ${placeholderKey}.`,
              type: 'invalid_request_error',
              code: 'invalid_api_key',
            },
          }),
        );
        return;
      }
      res.end(JSON.stringify({ object: 'list', data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2] }] }));
    });
    await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
    const { port: providerPort } = provider.address() as AddressInfo;
    vi.stubEnv('OPENAI_API_KEY', placeholderKey);
    vi.stubEnv('OPENAI_BASE_URL', `http://127.0.0.1:${String(providerPort)}/v1`);
    vi.stubEnv('LOOPMEM_EMBEDDER', 'openai');
    vi.stubEnv('LOOPMEM_PROVIDER_MAX_RETRIES', '0');
    // The real factory embeds a probe text through the embedder it receives (`probeEmbedder`);
    // this stand-in does the same through the real OpenAIEmbedder, against the stub above.
    mockCreateLocalMemory.mockImplementation(async (config: { embedder: { embed: (t: string) => Promise<unknown> } }) => {
      await config.embedder.embed('probe');
      return {};
    });
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((_code?: number) => {
      throw new Error('process.exit-called');
    }) as never);
    try {
      const { runServer } = await import('../run-server.js');
      await runServer({ port: 9988 });
      const serveConfig = mockServeListener.mock.calls[0]?.[0] as { fetch: (req: Request) => Promise<Response> };
      const get = (path: string): Promise<Response> => serveConfig.fetch(new Request(`http://localhost${path}`));

      expect(exitSpy).not.toHaveBeenCalled();

      const liveness = await get('/v1/health');
      expect(liveness.status).toBe(200);
      const livenessBody: unknown = await liveness.json();
      expect(livenessBody).toMatchObject({
        status: 'degraded',
        provider: { status: 'failed', reason: 'provider_credential_rejected' },
      });

      const readiness = await get('/v1/health/ready');
      expect(readiness.status).toBe(503);
      const readinessBody: unknown = await readiness.json();
      expect(readinessBody).toMatchObject({ status: 'unavailable', reason: 'provider_credential_rejected' });

      // A route that does not need the provider keeps answering.
      expect((await get('/v1/version')).status).toBe(200);

      const remember = await serveConfig.fetch(
        new Request('http://localhost/v1/remember', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ userId: 'alice', text: 'I like coffee' }),
        }),
      );
      expect(remember.status).toBe(503);
      const rememberBody = (await remember.json()) as { code: string; message: string };
      expect(rememberBody.code).toBe('PROVIDER_CREDENTIAL_REJECTED');
      expect(rememberBody.message).toMatch(/rejected the configured credential/);

      const stderr = stderrSpy.mock.calls.map((c) => String(c[0])).join('');
      expect(stderr).toMatch(/error: the model provider rejected the credential \(HTTP 401/);
      const responses = JSON.stringify([livenessBody, readinessBody, rememberBody]);
      expect(stderr).not.toContain(placeholderKey);
      expect(responses).not.toContain(placeholderKey);

      acceptKey = true;
      await vi.advanceTimersByTimeAsync(60_000);
      await vi.waitFor(async () => expect((await get('/v1/health/ready')).status).toBe(200));
      expect(await (await get('/v1/health')).json()).toEqual({ status: 'ok' });
    } finally {
      vi.useRealTimers();
      exitSpy.mockRestore();
      await new Promise<void>((resolve) => provider.close(() => resolve()));
    }
  }, 30_000);

  it('exits 1 when the warm fails for a reason other than the provider', async () => {
    mockCreateLocalMemory.mockRejectedValue(new Error('relation "memories" does not exist'));
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const { runServer } = await import('../run-server.js');

    await runServer({ port: 9989 });

    await vi.waitFor(() => expect(exitSpy).toHaveBeenCalledWith(1));
    const stderr = stderrSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(stderr).toContain('Memory factory failed to warm (relation "memories" does not exist)');
    exitSpy.mockRestore();
  }, 30_000);

  it('48. fails fast with exit 1 when migrations throw (DB unreachable proxy)', async () => {
    mockRunMigrations.mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1:5432'));
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((_code?: number) => {
      throw new Error('process.exit-called');
    }) as never);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const { runServer } = await import('../run-server.js');
    await expect(runServer({ port: 9994 })).rejects.toThrow('process.exit-called');
    expect(exitSpy).toHaveBeenCalledWith(1);
    const stderr = stderrSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(stderr).toMatch(/ECONNREFUSED|migrat/i);
    exitSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  it('49. registers BOTH SIGTERM and SIGINT shutdown handlers (EC-32)', async () => {
    const beforeSigterm = process.listenerCount('SIGTERM');
    const beforeSigint = process.listenerCount('SIGINT');
    const { runServer } = await import('../run-server.js');
    await runServer({ port: 9993 });
    expect(process.listenerCount('SIGTERM')).toBe(beforeSigterm + 1);
    expect(process.listenerCount('SIGINT')).toBe(beforeSigint + 1);
  });

  it('50. EC-7 absorption — exits 2 when LOOPMEM_PG_URI absent', async () => {
    vi.stubEnv('LOOPMEM_PG_URI', '');
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((_code?: number) => {
      throw new Error('process.exit-called');
    }) as never);
    // Use a SECOND spy here (in addition to the beforeEach one) because this
    // test pre-dates the EC-6 absorption and asserts a specific narrow path.
    const localStderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const { runServer } = await import('../run-server.js');
    await expect(runServer({ port: 9992 })).rejects.toThrow('process.exit-called');
    expect(exitSpy).toHaveBeenCalledWith(2);
    const stderr = localStderrSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(stderr).toContain('LOOPMEM_PG_URI');
    exitSpy.mockRestore();
    localStderrSpy.mockRestore();
  });

  it('runs the admin key API as the role behind LOOPMEM_ADMIN_PG_URI', async () => {
    vi.stubEnv('LOOPMEM_ADMIN_BOOTSTRAP_TOKEN', 'bootstrap-token-for-the-admin-pool-test');
    vi.stubEnv('LOOPMEM_ADMIN_PG_URI', 'postgres://loopmem_admin:loopmem_admin@localhost:5432/loopmem');
    const { runServer } = await import('../run-server.js');
    await runServer({ port: 9990 });
    const captured = stderrSpy.mock.calls.flat().map((arg: unknown) => String(arg)).join(' ');
    expect(captured).toContain('admin key API runs as "loopmem_admin"');
  }, 30_000);

  it('refuses to boot when LOOPMEM_ADMIN_PG_URI authenticates as a superuser', async () => {
    vi.stubEnv('LOOPMEM_ADMIN_BOOTSTRAP_TOKEN', 'bootstrap-token-for-the-admin-pool-test');
    vi.stubEnv('LOOPMEM_ADMIN_PG_URI', 'postgres://loopmem:loopmem@localhost:5432/loopmem');
    mockMeasureRequestPosture.mockResolvedValueOnce({ role: 'loopmem', superuser: true, bypassRls: false });
    // The refusal closes the pool it opened, and `end()` of a real pool returns a promise.
    mockPoolEnd.mockResolvedValue(undefined);
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((_code?: number) => {
      throw new Error('process.exit-called');
    }) as never);
    const { runServer } = await import('../run-server.js');
    await expect(runServer({ port: 9989 })).rejects.toThrow('process.exit-called');
    expect(exitSpy).toHaveBeenCalledWith(1);
    const captured = stderrSpy.mock.calls.flat().map((arg: unknown) => String(arg)).join(' ');
    expect(captured).toMatch(/LOOPMEM_ADMIN_PG_URI authenticates as "loopmem", which is a SUPERUSER/);
    exitSpy.mockRestore();
  }, 30_000);

  it('FC1-T2.2. runServer writes the real-providers disclosure to stderr on startup (post-T3.2)', async () => {
    // Post-T3.2 (mirror of MCP e43d801): stub-embedder warning REMOVED;
    // replacement banner announces real providers (LocalTransformerEmbedder
    // + OpenAILLM).
    process.env['OPENAI_API_KEY'] = 'sk-fake-test-key-for-boot';
    const { runServer } = await import('../run-server.js');
    await runServer({ port: 9991 });
    const captured = stderrSpy.mock.calls.flat().map((arg: unknown) => String(arg)).join(' ');
    expect(captured).toMatch(/real providers wired/i);
    expect(captured).toMatch(/loopmem server/i);
  });
});
