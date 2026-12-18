/**
 * Concurrency groups of the workflows that run both for a push to develop and for a pull request
 * develop -> main (issue #378).
 *
 * ci.yml and integration.yml run on a push to develop through publish.yml (workflow_call, so they
 * see the caller's `push` event) and directly on a pull request into main; security-sast.yml runs
 * on both triggers itself. Keyed on the branch alone, a push to develop and the open develop -> main
 * pull request landed in the same group, and with cancel-in-progress one run cancelled the other.
 * A cancelled ci or integration call fails publish.yml, so the `:develop` image of b7a1771 was
 * never pushed.
 *
 * The test reads each workflow's top-level `concurrency.group` and evaluates its expression for
 * both contexts with a small evaluator that supports what these groups use: property paths and
 * `||`.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

const WORKFLOWS_DIR = resolve(fileURLToPath(import.meta.url), '../../../.github/workflows');

const WORKFLOWS_ON_PUSH_AND_MAIN_PULL_REQUEST = ['ci.yml', 'integration.yml', 'security-sast.yml'];

type Context = Record<string, unknown>;

const pushToDevelop: Context = {
  github: { event_name: 'push', ref: 'refs/heads/develop', ref_name: 'develop', event: {} },
};

const anotherPushToDevelop: Context = pushToDevelop;

const pullRequestDevelopToMain: Context = {
  github: {
    event_name: 'pull_request',
    ref: 'refs/pull/41/merge',
    ref_name: '41/merge',
    event: { pull_request: { number: 41, head: { ref: 'develop' }, base: { ref: 'main' } } },
  },
};

function concurrencyGroup(workflow: string): string {
  const text = readFileSync(resolve(WORKFLOWS_DIR, workflow), 'utf-8');
  const block = /^concurrency:\n((?:[ \t]+.*\n|[ \t]*\n)+)/m.exec(text);
  if (!block) throw new Error(`${workflow} has no top-level concurrency block`);
  const group = /^[ \t]+group:[ \t]*(.+)$/m.exec(block[1] ?? '');
  if (!group) throw new Error(`${workflow} concurrency block has no group`);
  return (group[1] ?? '').trim();
}

function lookup(path: string, context: Context): unknown {
  let value: unknown = context;
  for (const key of path.split('.')) {
    if (value === null || typeof value !== 'object') return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function evaluate(template: string, context: Context): string {
  return template.replace(/\$\{\{\s*(.+?)\s*\}\}/g, (_match, expression: string) => {
    for (const operand of expression.split('||').map((part) => part.trim())) {
      if (!/^[a-z_]+(\.[a-z_]+)*$/.test(operand)) {
        throw new Error(`unsupported operand in concurrency group: ${operand}`);
      }
      const value = lookup(operand, context);
      if (value !== undefined && value !== null && value !== '' && value !== false) return String(value);
    }
    return '';
  });
}

describe('concurrency of workflows triggered by a push to develop and a pull request into main', () => {
  test.each(WORKFLOWS_ON_PUSH_AND_MAIN_PULL_REQUEST)(
    '%s: the push and the develop -> main pull request do not share a group',
    (workflow) => {
      const group = concurrencyGroup(workflow);
      expect(evaluate(group, pushToDevelop)).not.toBe(evaluate(group, pullRequestDevelopToMain));
    },
  );

  test.each(WORKFLOWS_ON_PUSH_AND_MAIN_PULL_REQUEST)(
    '%s: two pushes to develop still share a group, so a newer push replaces the older run',
    (workflow) => {
      const group = concurrencyGroup(workflow);
      expect(evaluate(group, pushToDevelop)).toBe(evaluate(group, anotherPushToDevelop));
    },
  );
});
