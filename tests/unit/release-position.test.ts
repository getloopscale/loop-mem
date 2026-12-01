/**
 * `scripts/release-position.sh` decides whether a release tag may publish. Both publish
 * workflows read its answer, so it runs here against a real git repository with each of the
 * four shapes a tag can have relative to main.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

const SCRIPT = resolve(fileURLToPath(import.meta.url), '../../../scripts/release-position.sh');

let repo: string;

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf-8' }).trim();
}

function commit(message: string): string {
  git('commit', '-q', '--allow-empty', '-m', message);
  return git('rev-parse', 'HEAD');
}

function position(sha: string, mainRef = 'main'): { status: number; stdout: string; stderr: string } {
  const run = spawnSync('sh', [SCRIPT, sha, mainRef], { cwd: repo, encoding: 'utf-8' });
  return { status: run.status ?? -1, stdout: run.stdout.trim(), stderr: run.stderr.trim() };
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'release-position-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  git('config', 'commit.gpgsign', 'false');
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe('release-position.sh', () => {
  test('reports identical when the tag is the head of main', () => {
    const head = commit('one');

    expect(position(head)).toMatchObject({ status: 0, stdout: 'identical' });
  });

  test('reports behind when main moved on past the tag', () => {
    const tagged = commit('one');
    commit('two');

    expect(position(tagged)).toMatchObject({ status: 0, stdout: 'behind' });
  });

  test('reports ahead when the tag has commits main does not', () => {
    commit('one');
    git('switch', '-q', '-c', 'develop');
    const unpromoted = commit('two');
    git('switch', '-q', 'main');

    expect(position(unpromoted)).toMatchObject({ status: 0, stdout: 'ahead' });
  });

  test('reports diverged when tag and main each have their own commits', () => {
    commit('one');
    git('switch', '-q', '-c', 'develop');
    const sideways = commit('two');
    git('switch', '-q', 'main');
    commit('three');

    expect(position(sideways)).toMatchObject({ status: 0, stdout: 'diverged' });
  });

  test('fails with a named error when the main ref does not resolve', () => {
    const head = commit('one');

    const run = position(head, 'origin/main');

    expect(run.status).not.toBe(0);
    expect(run.stdout).toBe('');
    expect(run.stderr).toMatch(/origin\/main/);
  });

  test('fails with usage when called without arguments', () => {
    const run = spawnSync('sh', [SCRIPT], { cwd: repo, encoding: 'utf-8' });

    expect(run.status).toBe(2);
    expect(run.stderr).toMatch(/usage/i);
  });
});
