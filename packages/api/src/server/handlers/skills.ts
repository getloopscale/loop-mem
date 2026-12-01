/**
 * GET /v1/scopes/skill/:repoId/skills — read-only skills listing.
 *
 * dashboard-phase2b-skills-browse T2.1 (blueprint ADR D2). A dedicated
 * sub-resource for the Repo-tier skill library — distinct from the generic
 * `/v1/scopes/:type/:id/memories` endpoint, which keeps returning
 * `501 SKILL_LISTING_NOT_IMPLEMENTED` for `type=skill` (ADR D5). Skills carry a
 * code payload + provenance the memories projection does not surface, so they
 * get their own shape.
 *
 * EC-1 (workspace parity): resolves `memory.skills(repoId)` through the
 * workspace-bound Memory (`workspaceBoundMemory`), exactly like the memories /
 * metrics / entities handlers — otherwise a multi-workspace deployment would
 * list the wrong workspace OR return empty for a non-default one.
 *
 * EC-4 (truncation honesty): `getAll` is capped at `topK`; when the returned
 * count equals the cap, the response sets `truncated:true` so the dashboard can
 * disclose "showing first N" (Inquebrável Rule 3) rather than silently hiding
 * the tail.
 *
 * SCOPE = the repoId (Repo tier). Multi-tenant isolation across customers is the
 * gateway's job (it namespaces repoId by the authenticated subject, plan D3);
 * this endpoint lists whatever repoId is requested within the key's workspace,
 * consistent with the memories endpoint (EC-6).
 */
import type { Context } from 'hono';
import {
  InvalidSkillError,
  MemoryNotFound,
  SkillAlreadyExists,
  SkillExecutionNotConfiguredError,
  SkillExecutorUnavailableError,
  ToolInvocationDeniedError,
} from 'loopmem/contract';
import type { Memory, Skill } from 'loopmem/contract';
import type { SkillExecutionOptions } from 'loopmem/contract';
import { z } from 'zod';

import { EMPTY_BODY, MALFORMED_BODY, safeJson, workspaceBoundMemory } from './_body-parsing.js';

/** Listing cap (DOS guard + consistent with the memories endpoint's max). */
const MAX_TOP_K = 100;
const DEFAULT_TOP_K = 100;

/**
 * skills-write-surface T2.1 — code payload byte cap (DOS guard, tighter than the
 * 1 MiB remember body limit since a single skill should be modest). Oversize →
 * 413. Adjustable (Unresolved Q1).
 */
const MAX_SKILL_CODE_BYTES = 64 * 1024;

const PostSkillSchema = z
  .object({
    code: z.string().min(1),
    description: z.string().min(1),
    codeLanguage: z.enum(['typescript', 'javascript']),
  })
  .strict();

const QuerySchema = z.object({
  includeSuperseded: z.coerce.boolean().optional(),
  topK: z.coerce.number().int().min(1).max(MAX_TOP_K).default(DEFAULT_TOP_K),
});

interface SkillDto {
  readonly id: string;
  readonly hash: string;
  readonly description: string;
  readonly code: string | null;
  readonly codeLanguage: string | null;
  readonly createdAt: string;
  readonly derivedFrom: readonly string[];
  readonly supersededBy: string | null;
}

function toDto(s: Skill): SkillDto {
  return {
    id: s.id,
    hash: s.hash,
    description: s.description,
    code: s.code,
    codeLanguage: s.codeLanguage,
    createdAt: s.createdAt.toISOString(),
    derivedFrom: s.derivedFrom,
    supersededBy: s.supersededBy,
  };
}

/** skills-cross-repo-flat-list — DTO + the bare repoId the skill belongs to. */
interface SkillWithRepoDto extends SkillDto {
  readonly repoId: string;
}

/** skills-cross-repo-flat-list — query schema for the cross-repo flat listing. */
const AllSkillsQuerySchema = z.object({
  includeSuperseded: z.coerce.boolean().optional(),
  limit: z.coerce.number().int().min(1).max(MAX_TOP_K).default(DEFAULT_TOP_K),
  offset: z.coerce.number().int().min(0).default(0),
  q: z.string().optional(),
});

/**
 * GET /v1/scopes/skill/:subject/all — tenant-safe cross-repo skills listing
 * (skills-cross-repo-flat-list ADR D2). Lists ALL skills for the authenticated
 * subject across EVERY repo, each carrying its `repoId`, with offset pagination
 * + optional `q` description filter. The gateway injects the authenticated
 * subject into `:subject` (parity with how it injects `{subject}:{repoId}` into
 * `:repoId`). Distinct literal `all` segment → no collision with `/skills`.
 */
export async function skillsAllHandler(c: Context, memory: Memory): Promise<Response> {
  const subject = c.req.param('subject');
  if (subject === undefined || subject.length === 0) {
    return c.json(
      { code: 'INVALID_SCOPE', message: 'subject path segment is required and must be non-empty.' },
      400,
    );
  }
  // The ':' delimiter is the namespace separator — a subject carrying it would
  // build an ambiguous prefix (tenant-safety guard, Drawback #2).
  if (subject.includes(':')) {
    return c.json({ code: 'INVALID_SCOPE', message: 'subject must not contain ":".' }, 400);
  }

  const queryParse = AllSkillsQuerySchema.safeParse({
    includeSuperseded: c.req.query('includeSuperseded'),
    limit: c.req.query('limit'),
    offset: c.req.query('offset'),
    q: c.req.query('q'),
  });
  if (!queryParse.success) {
    return c.json(
      { code: 'INVALID_QUERY', message: queryParse.error.issues[0]?.message ?? 'Invalid query string' },
      422,
    );
  }
  const { includeSuperseded, limit, offset, q } = queryParse.data;

  const bound = workspaceBoundMemory(c, memory);
  const page = await bound.listSkillsBySubject(subject, {
    limit,
    offset,
    ...(includeSuperseded === true ? { includeSuperseded: true } : {}),
    ...(q !== undefined && q.length > 0 ? { q } : {}),
  });
  const skills: SkillWithRepoDto[] = page.skills.map((s) => ({ ...toDto(s), repoId: s.repoId }));
  // truncated: there are more rows beyond this page (UI "show more" affordance).
  const truncated = offset + skills.length < page.total;
  return c.json({ skills, total: page.total, truncated }, 200);
}

export async function skillsHandler(c: Context, memory: Memory): Promise<Response> {
  const repoId = c.req.param('repoId');
  if (repoId === undefined || repoId.length === 0) {
    return c.json(
      { code: 'INVALID_SCOPE', message: 'repoId path segment is required and must be non-empty.' },
      400,
    );
  }

  const queryParse = QuerySchema.safeParse({
    includeSuperseded: c.req.query('includeSuperseded'),
    topK: c.req.query('topK'),
  });
  if (!queryParse.success) {
    return c.json(
      {
        code: 'INVALID_QUERY',
        message: queryParse.error.issues[0]?.message ?? 'Invalid query string',
      },
      422,
    );
  }
  const { includeSuperseded, topK } = queryParse.data;

  // EC-1 — resolve via the workspace-bound Memory (parity with memories/metrics).
  const scoped = workspaceBoundMemory(c, memory).skills(repoId);
  // EC-4 — over-fetch ONE past the cap so truncation disclosure is exact: a repo
  // with EXACTLY `topK` skills must report `truncated:false` (not a false
  // positive). We request topK+1, then truncate to topK for the response.
  const fetched = await scoped.getAll(
    includeSuperseded === true ? { includeSuperseded: true, topK: topK + 1 } : { topK: topK + 1 },
  );
  const truncated = fetched.length > topK;
  const page = truncated ? fetched.slice(0, topK) : fetched;

  return c.json({ skills: page.map(toDto), truncated }, 200);
}

/**
 * POST /v1/scopes/skill/:repoId/skills — create a skill (skills-write-surface T2.1).
 * Body = SkillDraft {code, description, codeLanguage}. 201 on success; 409 on
 * dedup-collision (D1); 422 on invalid body / language / empty fields; 413 on
 * oversized code; 400 on empty repoId. Workspace-bound (EC-1 parity); store-only.
 */
export async function postSkillHandler(c: Context, memory: Memory): Promise<Response> {
  const repoId = c.req.param('repoId');
  if (repoId === undefined || repoId.length === 0) {
    return c.json(
      { code: 'INVALID_SCOPE', message: 'repoId path segment is required and must be non-empty.' },
      400,
    );
  }

  const json = await safeJson(c);
  if (json === MALFORMED_BODY) {
    return c.json({ code: 'BAD_REQUEST', message: 'Malformed JSON body' }, 400);
  }
  if (json === EMPTY_BODY) {
    return c.json({ code: 'INVALID_BODY', message: 'Request body required' }, 422);
  }
  const parsed = PostSkillSchema.safeParse(json);
  if (!parsed.success) {
    return c.json(
      { code: 'INVALID_BODY', message: parsed.error.issues[0]?.message ?? 'Invalid skill body' },
      422,
    );
  }
  // EC: code size cap (DOS guard) — 413 Payload Too Large.
  if (Buffer.byteLength(parsed.data.code, 'utf8') > MAX_SKILL_CODE_BYTES) {
    return c.json(
      { code: 'PAYLOAD_TOO_LARGE', message: `code exceeds ${String(MAX_SKILL_CODE_BYTES)} bytes` },
      413,
    );
  }

  const scoped = workspaceBoundMemory(c, memory).skills(repoId);
  try {
    const skill = await scoped.add(parsed.data);
    return c.json({ id: skill.id, hash: skill.hash }, 201);
  } catch (err) {
    if (err instanceof SkillAlreadyExists) {
      return c.json({ code: 'SKILL_ALREADY_EXISTS', message: err.message }, 409);
    }
    if (err instanceof InvalidSkillError) {
      return c.json({ code: 'INVALID_BODY', message: err.message }, 422);
    }
    throw err;
  }
}

/**
 * DELETE /v1/scopes/skill/:repoId/skills/:skillId — forget (curate) a skill
 * (skills-write-surface T2.2, D4). 204 on success; 404 when the id is not a skill
 * in this repo's scope (`MemoryNotFound`, scope-isolated). Workspace-bound.
 */
export async function deleteSkillHandler(c: Context, memory: Memory): Promise<Response> {
  const repoId = c.req.param('repoId');
  const skillId = c.req.param('skillId');
  if (repoId === undefined || repoId.length === 0 || skillId === undefined || skillId.length === 0) {
    return c.json(
      { code: 'INVALID_SCOPE', message: 'repoId and skillId path segments are required.' },
      400,
    );
  }
  const scoped = workspaceBoundMemory(c, memory).skills(repoId);
  try {
    await scoped.forget(skillId);
    return c.body(null, 204);
  } catch (err) {
    if (err instanceof MemoryNotFound) {
      return c.json({ code: 'NOT_FOUND', message: err.message }, 404);
    }
    throw err;
  }
}

/**
 * agentic-skill-execution-sandbox T2.3 — body for POST .../skills/:skillId/execute.
 * `args` is a structured object passed to the skill (never string-concatenated into
 * source, per the executor's D4 guard); `opts` are the per-call execution bounds.
 */
const ExecuteSkillSchema = z
  .object({
    args: z.record(z.unknown()).default({}),
    opts: z
      .object({
        // Bounded ceilings (review 2026-06-22 F-dom-conc-2 / F-sec-2/3) so a caller
        // cannot request an unbounded wall-clock stall or isolate heap. The executor
        // also clamps; these reject grossly-out-of-range values at the boundary.
        timeoutMs: z.number().int().positive().max(30_000).optional(),
        memoryLimitMb: z.number().int().positive().max(256).optional(),
        maxOutputBytes: z.number().int().positive().max(10_000_000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

/**
 * agentic-skill-execution-sandbox T2.3 — POST /v1/scopes/skill/:repoId/skills/:skillId/execute.
 *
 * Runs a stored skill inside the wired `SkillExecutor` sandbox. Gated/opt-in (ADR D3):
 * when no executor is configured the SDK throws `SkillExecutionNotConfiguredError` →
 * 501 here (honest "not implemented for this deployment", parity with the prior
 * `501 SKILL_LISTING_NOT_IMPLEMENTED` precedent). Error map: guard denial → 403
 * (with the denial `reason`); absent/cross-scope skill → 404 (no existence leak);
 * sandbox addon not installed → 503; invalid body → 422.
 */
export async function executeSkillHandler(c: Context, memory: Memory): Promise<Response> {
  const repoId = c.req.param('repoId');
  const skillId = c.req.param('skillId');
  if (repoId === undefined || repoId.length === 0 || skillId === undefined || skillId.length === 0) {
    return c.json(
      { code: 'INVALID_SCOPE', message: 'repoId and skillId path segments are required.' },
      400,
    );
  }

  const json = await safeJson(c);
  if (json === MALFORMED_BODY) {
    return c.json({ code: 'BAD_REQUEST', message: 'Malformed JSON body' }, 400);
  }
  // An empty body is allowed (defaults to args:{}); only a present-but-invalid body is 422.
  const candidate = json === EMPTY_BODY ? {} : json;
  const parsed = ExecuteSkillSchema.safeParse(candidate);
  if (!parsed.success) {
    return c.json(
      { code: 'INVALID_BODY', message: parsed.error.issues[0]?.message ?? 'Invalid execute body' },
      422,
    );
  }

  const scoped = workspaceBoundMemory(c, memory).skills(repoId);
  try {
    const result = await scoped.execute(
      skillId,
      parsed.data.args,
      // safe: the zod opts shape is a structural subset of SkillExecutionOptions
      // (all-optional bounded numbers); the cast only drops exactOptional `| undefined`.
      parsed.data.opts as SkillExecutionOptions | undefined,
    );
    return c.json(
      { output: result.output, truncated: result.truncated, elapsedMs: result.elapsedMs },
      200,
    );
  } catch (err) {
    if (err instanceof ToolInvocationDeniedError) {
      return c.json({ code: 'TOOL_INVOCATION_DENIED', reason: err.reason, message: err.message }, 403);
    }
    if (err instanceof MemoryNotFound) {
      return c.json({ code: 'NOT_FOUND', message: err.message }, 404);
    }
    if (err instanceof SkillExecutionNotConfiguredError) {
      return c.json({ code: 'SKILL_EXECUTION_NOT_CONFIGURED', message: err.message }, 501);
    }
    if (err instanceof SkillExecutorUnavailableError) {
      return c.json({ code: 'SKILL_EXECUTOR_UNAVAILABLE', message: err.message }, 503);
    }
    throw err;
  }
}
