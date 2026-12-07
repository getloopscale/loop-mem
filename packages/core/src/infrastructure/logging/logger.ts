/**
 * The logger the package writes its diagnostics through (#212).
 *
 * By default each call is one JSON line on stderr with `level`, `time` and `msg`, the fields,
 * and the `trace_id` and `span_id` of the active OpenTelemetry span, so a line can be joined to
 * its trace. An application that already runs a logger passes it to `setLogger` once at start.
 */
import { trace } from '@opentelemetry/api';

import type { LogFields, Logger } from '../../domain/dip/logger.js';

type Level = 'debug' | 'info' | 'warn' | 'error';

export interface JsonLoggerOptions {
  /** Receives one JSON document per call, without the newline. Defaults to stderr. */
  readonly write?: (line: string) => void;
  readonly now?: () => Date;
}

/** An `Error` serialises to `{}`; keep what an operator needs from it. */
function plain(value: unknown): unknown {
  return value instanceof Error ? { name: value.name, message: value.message } : value;
}

export function createJsonLogger(options: JsonLoggerOptions = {}): Logger {
  const write = options.write ?? ((line: string): void => void process.stderr.write(`${line}\n`));
  const now = options.now ?? ((): Date => new Date());
  const log = (level: Level) => (fields: LogFields, message: string): void => {
    const span = trace.getActiveSpan()?.spanContext();
    const correlation =
      span !== undefined && trace.isSpanContextValid(span) ? { trace_id: span.traceId, span_id: span.spanId } : {};
    const data = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, plain(value)]));
    write(JSON.stringify({ ...data, ...correlation, level, time: now().toISOString(), msg: message }));
  };
  return { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
}

let current: Logger = createJsonLogger();

/** The logger in use. */
export function getLogger(): Logger {
  return current;
}

/** Sends the package's diagnostics to `logger` from now on. */
export function setLogger(logger: Logger): void {
  current = logger;
}
