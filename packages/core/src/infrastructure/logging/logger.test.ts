import { AsyncLocalStorage } from 'node:async_hooks';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { context, ROOT_CONTEXT, trace, TraceFlags } from '@opentelemetry/api';
import type { Context, ContextManager } from '@opentelemetry/api';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createJsonLogger, getLogger, setLogger } from './logger.js';

function capture(): { lines: () => Record<string, unknown>[]; write: (line: string) => void } {
  const raw: string[] = [];
  return {
    write: (line) => raw.push(line),
    lines: () => raw.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

/** What the OpenTelemetry SDK registers in a real process; the API alone keeps no active span. */
class TestContextManager implements ContextManager {
  private readonly storage = new AsyncLocalStorage<Context>();
  active(): Context { return this.storage.getStore() ?? ROOT_CONTEXT; }
  with<A extends unknown[], F extends (...args: A) => ReturnType<F>>(ctx: Context, fn: F, thisArg?: ThisParameterType<F>, ...args: A): ReturnType<F> {
    return this.storage.run(ctx, () => fn.call(thisArg, ...args));
  }
  bind<T>(_ctx: Context, target: T): T { return target; }
  enable(): this { return this; }
  disable(): this { return this; }
}

describe('createJsonLogger', () => {
  beforeAll(() => { context.setGlobalContextManager(new TestContextManager()); });
  afterAll(() => { context.disable(); });

  it('writes one JSON line per call with the level, the message, the time and the fields', () => {
    const out = capture();
    const logger = createJsonLogger({ write: out.write, now: () => new Date('2026-12-07T10:00:00.000Z') });

    logger.warn({ scope_id: 's-1' }, 'recall cache invalidation failed');

    expect(out.lines()).toEqual([
      { level: 'warn', time: '2026-12-07T10:00:00.000Z', msg: 'recall cache invalidation failed', scope_id: 's-1' },
    ]);
  });

  it('writes an error as its name and message, never as an empty object', () => {
    const out = capture();
    createJsonLogger({ write: out.write }).error({ err: new TypeError('connection reset') }, 'history persist failed');

    expect(out.lines()[0]?.['err']).toEqual({ name: 'TypeError', message: 'connection reset' });
  });

  it('carries the trace and span of the active span, so the line joins its trace', () => {
    const out = capture();
    const logger = createJsonLogger({ write: out.write });
    const span = trace.wrapSpanContext({
      traceId: '0af7651916cd43dd8448eb211c80319c',
      spanId: 'b7ad6b7169203331',
      traceFlags: TraceFlags.SAMPLED,
    });

    context.with(trace.setSpan(context.active(), span), () => logger.info({}, 'inside a span'));
    logger.info({}, 'outside any span');

    const [inside, outside] = out.lines();
    expect(inside).toMatchObject({ trace_id: '0af7651916cd43dd8448eb211c80319c', span_id: 'b7ad6b7169203331' });
    expect(outside).not.toHaveProperty('trace_id');
  });

  it('keeps the level, message and time when a field uses one of their names', () => {
    const out = capture();
    createJsonLogger({ write: out.write, now: () => new Date('2026-12-07T10:00:00.000Z') }).info({ msg: 'spoof', level: 'debug' }, 'real');

    expect(out.lines()[0]).toMatchObject({ level: 'info', msg: 'real', time: '2026-12-07T10:00:00.000Z' });
  });
});

describe('setLogger', () => {
  const original = getLogger();
  afterEach(() => setLogger(original));

  it('replaces the logger the package writes through, for example with a pino instance', () => {
    const seen: string[] = [];
    setLogger({
      debug: () => undefined,
      info: () => undefined,
      warn: (_fields, msg) => seen.push(msg),
      error: () => undefined,
    });

    getLogger().warn({}, 'to the operator logger');

    expect(seen).toEqual(['to the operator logger']);
  });
});

describe('no console output in the core and api sources', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sources(path);
      return path.endsWith('.ts') && !/\.test(-d)?\.ts$/.test(path) && !/\/_test-/.test(path) ? [path] : [];
    });

  it('writes every diagnostic through the logger, with no console call left', () => {
    const calls = ['packages/core/src', 'packages/api/src']
      .flatMap((dir) => sources(join(root, dir)))
      .flatMap((path) =>
        readFileSync(path, 'utf8')
          .split('\n')
          .map((line, index) => ({ path, line: index + 1, text: line }))
          .filter(({ text }) => /\bconsole\.(log|warn|error|info|debug)\(/.test(text) && !/^\s*(\*|\/\/)/.test(text)),
      )
      .map(({ path, line }) => `${path.slice(root.length + 1)}:${String(line)}`);

    expect(calls).toEqual([]);
  });
});
