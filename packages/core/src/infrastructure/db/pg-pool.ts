/**
 * The one place a `pg.Pool` is built for a LoopMem process.
 *
 * Two defects came from every package constructing its own pool:
 *
 * - No pool registered an `'error'` listener. In node-postgres an idle pooled client that
 *   loses its connection emits `'error'` on the pool, and an `EventEmitter` with no
 *   listener turns that into an uncaught exception. A Postgres restart, a failover or an
 *   administrator terminating sessions killed the server, the worker and the MCP process.
 * - Bounds were declared in some places and inherited in others, so `max`, the idle
 *   timeout and `statement_timeout` could not be tuned per deployment.
 *
 * The listener does not swallow the error. node-postgres has already removed the broken
 * client from the pool when the event fires, and the next query opens a new connection, so
 * the right reaction is to keep running and make the loss visible: a line on stderr naming
 * the pool, and the `loopmem.pg.pool.idle_client_errors` counter.
 */
import { metrics, type Counter } from '@opentelemetry/api';
import { Pool } from 'pg';

/** OTel counter incremented each time an idle pooled client fails. Attribute: `pool`. */
export const PG_POOL_IDLE_CLIENT_ERROR_COUNTER_NAME = 'loopmem.pg.pool.idle_client_errors';

/** Settings of {@link createPgPool}. Every bound is explicit; the defaults are listed per field. */
export interface PgPoolOptions {
  readonly connectionString: string;
  /**
   * Names the pool in logs and in the counter attribute, e.g. `request`, `worker`, `migrate`.
   * Never put the connection string here: it carries the password.
   */
  readonly label: string;
  /** Maximum open connections. Default 10. */
  readonly max?: number;
  /** Close a connection idle for this long. Default 30 000 ms. */
  readonly idleTimeoutMillis?: number;
  /** Give up acquiring a new connection after this long. Default 5 000 ms. */
  readonly connectionTimeoutMillis?: number;
  /** Retire a connection after this many seconds, so failovers are noticed. Default 3 600 s. */
  readonly maxLifetimeSeconds?: number;
  /**
   * Server-side `statement_timeout` for every connection of the pool, in milliseconds. Omit
   * it, or pass 0, to leave the server default (no limit). It is sent as a startup
   * parameter, and PgBouncer 1.26 with its default settings refuses the connection
   * ("unsupported startup parameter: statement_timeout"), so it is never turned on
   * implicitly. Behind such a pooler, set the timeout on the database role instead.
   */
  readonly statementTimeoutMs?: number;
  /**
   * Replaces the default report of an idle client failure (a line on stderr). The counter
   * is incremented either way.
   */
  readonly onIdleClientError?: (err: Error, label: string) => void;
}

let lazyCounter: Counter | undefined;
function idleClientErrorCounter(): Counter {
  // Resolved lazily so a MeterProvider registered after import still receives the counts.
  lazyCounter ??= metrics.getMeter('loopmem').createCounter(PG_POOL_IDLE_CLIENT_ERROR_COUNTER_NAME, {
    description: 'Idle pooled Postgres clients that failed and were dropped from the pool',
  });
  return lazyCounter;
}

function reportToStderr(err: Error, label: string): void {
  const code = (err as { code?: unknown }).code;
  const codePart = typeof code === 'string' ? `${code} ` : '';
  process.stderr.write(
    `loopmem: idle Postgres connection in pool "${label}" failed (${codePart}${err.message}); ` +
      'the pool dropped it and the next query opens a new connection.\n',
  );
}

function requireNonNegativeInteger(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
    throw new RangeError(`createPgPool: ${name} must be a non-negative integer; got ${String(value)}`);
  }
}

/**
 * Builds a `pg.Pool` with declared bounds and an `'error'` listener that keeps the process
 * alive when an idle client loses its connection.
 *
 * @throws {RangeError} when a bound is not a non-negative integer, or `max` is 0.
 */
export function createPgPool(options: PgPoolOptions): Pool {
  if (options.label.trim() === '') {
    throw new RangeError('createPgPool: label must name the pool');
  }
  requireNonNegativeInteger('max', options.max);
  requireNonNegativeInteger('idleTimeoutMillis', options.idleTimeoutMillis);
  requireNonNegativeInteger('connectionTimeoutMillis', options.connectionTimeoutMillis);
  requireNonNegativeInteger('maxLifetimeSeconds', options.maxLifetimeSeconds);
  requireNonNegativeInteger('statementTimeoutMs', options.statementTimeoutMs);
  if (options.max === 0) {
    throw new RangeError('createPgPool: max must be at least 1');
  }

  const statementTimeout = options.statementTimeoutMs ?? 0;
  const pool = new Pool({
    connectionString: options.connectionString,
    max: options.max ?? 10,
    idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 5_000,
    maxLifetimeSeconds: options.maxLifetimeSeconds ?? 3_600,
    ...(statementTimeout > 0 ? { statement_timeout: statementTimeout } : {}),
  });

  const report = options.onIdleClientError ?? reportToStderr;
  pool.on('error', (err: Error) => {
    idleClientErrorCounter().add(1, { pool: options.label });
    report(err, options.label);
  });
  return pool;
}
