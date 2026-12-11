/**
 * T3.1 tests for SleepTimeReflectionPolicy.
 *
 * The tick tests drive croner on fake timers from a clock pinned to a whole second, so each tick
 * lands at a known instant: no wall-clock wait and no retry to absorb jitter.
 */
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { ReflectionTrigger } from './../../domain/dip/reflection-policy.js';
import { InvalidCronExpressionError } from './../../domain/errors.js';
import type { Scope } from './../../domain/scope.js';
import { SleepTimeReflectionPolicy } from './reflection/sleep-time-reflection-policy.js';

const TRIGGER: ReflectionTrigger = { kind: 'sleep-time' };
const SCOPE: Scope = { kind: 'user', userId: 'alice' };

/** A whole second, so a six-field `* * * * * *` cron fires exactly 1000 ms after `start()`. */
const PINNED_NOW = new Date('2026-01-01T00:00:00.000Z');

/** Advance the fake clock, running every timer (and croner's callbacks) that falls due. */
async function elapse(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

function useCronClock(): void {
  vi.useFakeTimers({ now: PINNED_NOW });
}

describe('SleepTimeReflectionPolicy', () => {
  let activePolicies: SleepTimeReflectionPolicy[] = [];

  afterEach(() => {
    for (const p of activePolicies) {
      p.stop();
    }
    activePolicies = [];
    vi.useRealTimers();
  });

  function track(p: SleepTimeReflectionPolicy): SleepTimeReflectionPolicy {
    activePolicies.push(p);
    return p;
  }

  test('kind is "sleep-time"', () => {
    const p = track(new SleepTimeReflectionPolicy({ cronExpression: '* * * * *' }));
    expect(p.kind).toBe('sleep-time');
  });

  test('EC-4: constructor throws InvalidCronExpressionError on empty cronExpression', () => {
    expect(() => new SleepTimeReflectionPolicy({ cronExpression: '' })).toThrow(InvalidCronExpressionError);
  });

  test('EC-4: constructor throws InvalidCronExpressionError on malformed cronExpression', () => {
    expect(() => new SleepTimeReflectionPolicy({ cronExpression: 'not a cron' })).toThrow(InvalidCronExpressionError);
  });

  test('EC-4: InvalidCronExpressionError exposes providedExpression', () => {
    try {
      new SleepTimeReflectionPolicy({ cronExpression: 'bogus' });
      expect.fail('expected to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidCronExpressionError);
      const e = err as InvalidCronExpressionError;
      expect(e.providedExpression).toBe('bogus');
    }
  });

  test('shouldReflect returns false before start()', async () => {
    const p = track(new SleepTimeReflectionPolicy({ cronExpression: '* * * * *' }));
    expect(await p.shouldReflect(SCOPE, TRIGGER)).toBe(false);
  });

  test('EC-11: start() is idempotent (second call is no-op)', () => {
    const p = track(new SleepTimeReflectionPolicy({ cronExpression: '* * * * *' }));
    p.start();
    expect(() => p.start()).not.toThrow();
  });

  test('stop() is idempotent', () => {
    const p = track(new SleepTimeReflectionPolicy({ cronExpression: '* * * * *' }));
    p.start();
    p.stop();
    expect(() => p.stop()).not.toThrow();
  });

  test('stop() before start() is no-op', () => {
    const p = track(new SleepTimeReflectionPolicy({ cronExpression: '* * * * *' }));
    expect(() => p.stop()).not.toThrow();
  });

  test('shouldReflect returns true after a cron tick fires', async () => {
    useCronClock();
    // '* * * * * *' = every second (6-field syntax)
    const p = track(new SleepTimeReflectionPolicy({ cronExpression: '* * * * * *' }));
    p.start();
    await elapse(1500);
    expect(await p.shouldReflect(SCOPE, TRIGGER)).toBe(true);
    // latch reset → next call without new tick returns false
    expect(await p.shouldReflect(SCOPE, TRIGGER)).toBe(false);
  });

  test('consecutive ticks re-fire (latch resets correctly)', async () => {
    useCronClock();
    const p = track(new SleepTimeReflectionPolicy({ cronExpression: '* * * * * *' }));
    p.start();
    await elapse(1500);
    expect(await p.shouldReflect(SCOPE, TRIGGER)).toBe(true);
    await elapse(1500);
    expect(await p.shouldReflect(SCOPE, TRIGGER)).toBe(true);
  });

  test('stop() halts future ticks', async () => {
    useCronClock();
    const p = track(new SleepTimeReflectionPolicy({ cronExpression: '* * * * * *' }));
    p.start();
    await elapse(1500);
    // consume any pending tick
    await p.shouldReflect(SCOPE, TRIGGER);
    p.stop();
    await elapse(2000);
    // After stop, no new tick should fire
    expect(await p.shouldReflect(SCOPE, TRIGGER)).toBe(false);
  });
});
