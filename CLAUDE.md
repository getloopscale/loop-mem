# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Read it together with the global engineering contract (`~/.claude/CLAUDE.md`). Decision and delivery history up to 2026-07 (the Priority 0 directive and its amendments, the full roadmap record, the feature snapshot, the resolved design questions) lives in [`docs/project-history.md`](docs/project-history.md). It is a record, not a rule set.

## Core principles of LoopMem

These three principles come before any schema, API contract, retrieval policy or scoring heuristic. When a principle and a technical decision pull apart, the principle wins.

### Principle 1: memories do not all weigh the same

Relevance is a continuous score, not a boolean. The system combines orthogonal signals:

- **Frequency / confirmation.** `confirmation_count` goes up when the same fact is asserted under the same scope (composite UPSERT, ADR D5; surfaced as `MemoryItem.confirmationCount`).
- **Recency.** `last_accessed_at` and `created_at` feed exponential decay through `half_life_seconds` (v0.4b forgetting pipeline).
- **Confidence.** `llm_importance_score`, cached by LLM extraction (v0.4a).
- **Semantic similarity.** Cosine over embeddings in the hybrid search.
- **BM25 + entity boost.** Lexical and structural signals, added on top.

A `remember` call is not an isolated event. When the same fact arrives from another source or at another time, the confirmation signal grows and is available for filtering (`WHERE confirmation_count > N`), ranking and audit.

### Principle 2: priority and diversity beat volume

Five right, varied memories are worth more than fifty near paraphrases. The recall pipeline is built that way:

- The **semantic threshold** gates candidates before the additive combination (`score = (semantic + bm25 + entity) / max_possible`). Anything under it is dropped, not down-weighted.
- A **top-K cap** bounds the raw result.
- **MMR diversification (opt-in).** `RecallOptions.diversify` reranks with Maximal Marginal Relevance between score combination and top-K (ADR D3; `lambda` must be in `[0, 1]`).
- **Three-signal eviction (v0.4b).** When capacity saturates, eviction combines Ebbinghaus decay, LRU and LLM importance, and protects the long tail (a rare, isolated memory survives at least 5 LRU passes).

The contract favors information density over raw coverage.

### Principle 3: memory must be auditable

Every decision to store, ignore, deduplicate, expire or replace a memory can be observed and traced. An ignore is never silent:

- **`MEMORY_EVENTS`** (`packages/core/src/domain/memory-event.ts`) is a typed union; each write, recall and reflect phase emits a typed OTel event through `emitEvent(tracer, ...)`. Among them are the three ignore decisions that used to be silent: `extraction_zero_facts`, `dedup_collision_confirmed` and `recall_threshold_filtered`.
- **`MemoryItem.rejectedAsDuplicate`** tells the consumer when `remember` returned the existing row after a dedup collision.
- **Audit tables.** `history` records remember/forget; `consolidation_history` records reflect, with an `ON DELETE SET NULL` FK so it survives GDPR deletion; `MemoryItem.derivedFrom` carries provenance for derived memories (v0.4a reflection, v0.7 distillation).
- **Bi-temporal `t_valid` + `t_invalid`.** `recall({ asOf })` returns the state that was valid at any past instant (v1.1).

## What this project is

LoopMem (`loopmem`) is the managed memory layer of the [LoopScale](https://getloopscale.com) ecosystem: vector search plus LLM fact extraction plus hybrid retrieval, with three scope tiers (User / Session / Agent) and a `Repo` tier for skills. It is designed for two runtimes: local Postgres + pgvector (shipped) and a LoopScaleCloud-managed one (not built). Apache-2.0. Native to LoopZero by design. It is a Community auxiliary of LoopScale, positioned as the memory line item on the LoopScaleCloud invoice (analog: Vercel KV and Vercel); the lock-in to LoopZero + LoopScaleCloud is deliberate.

Status: **pre-release**. Both technical v1.0 gates are resolved (`/dogfood` is `EVIDENCE_SUFFICIENT`; the comparative-benchmark gate was dropped by ADR-0020). Calling it production-ready and cutting `v1.0.0` is a release decision the owner has not made. The SDK is **not on npm** right now: `npm view loopmem versions` lists only `0.0.0-stage` and `0.0.1`, a name reservation with no functionality, created 2026-11-19 (checked 2026-12-01). The `0.2.0` and `0.3.0` published in July are no longer listed. `packages/core/package.json` declares `0.4.0`, and `.github/workflows/publish-npm.yml` publishes whatever version it declares when a `v*` tag is pushed; confirm the trusted-publisher setup on npmjs.com before the next publish (`docs/npm-trusted-publishing.md`). Never write "install from npm" in docs until a real version is listed.

## Development

pnpm workspace (`pnpm@10`, Node >= 20). Run `corepack enable && pnpm install && pnpm build` on a fresh clone: some packages resolve each other through `dist/`. `.npmrc` sets `node-linker=hoisted` on purpose, because the flattened `dist/` must resolve workspace runtime deps when run with `node dist/...`. Do not switch to the isolated layout.

### Commands

| Task | Command |
|---|---|
| Typecheck (contract tsconfig) | `pnpm typecheck` |
| Lint (all `packages/*/src`) | `pnpm lint` |
| Fast suite (unit + contract + `*.test-d.ts`, no DB) | `pnpm test` |
| Integration suite (real Postgres + pgvector, real OpenAI for some files) | `pnpm test:integration` |
| E2E (builds first via `pretest:e2e`) | `pnpm test:e2e` |
| Every package's own suite plus the root suite | `pnpm test:all` |
| `loopmem-api` suite alone | `pnpm --filter loopmem-api test` |
| Build `dist/` (core, then root tsc, then post-build steps) | `pnpm build` |
| Local Postgres + pgvector (`pgvector/pgvector:0.8.7-pg18`) | `pnpm compose:up` / `pnpm compose:down` |
| Eval harness | `pnpm eval`, `pnpm eval:forgetting`, `pnpm eval:distillation` |

Single file or single test:

```bash
pnpm vitest run --config vitest.contract.config.ts packages/core/src/domain/dedup.test.ts
pnpm vitest run --config vitest.contract.config.ts -t "name of the test"
LOOPMEM_PG_URI=postgres://loopmem:loopmem@localhost:5432/loopmem \
  pnpm vitest run --config vitest.integration.config.ts tests/integration/<file>.test.ts
```

Test setup facts that are easy to get wrong:

- The three vitest configs alias `loopmem`, `loopmem/*`, `loopmem-agent-core` and `loopmem-mcp` to their `src/` entries, so tests run against live source, never a stale `dist/`. A new subpath export needs an alias in each config that imports it.
- Without `LOOPMEM_PG_URI` the integration files skip (`describe.skipIf`) instead of failing. A green run with no URI proved nothing.
- `tests/integration/global-setup.ts` migrates a `loopmem_template` database and provisions the `loopmem_app` / `loopmem_worker` roles before any file runs (migrations 0029/0030/0032 only grant to roles that already exist). New DB tests should clone it with `createIsolatedDb()` instead of using the shared database. Files run serially (`fileParallelism: false`) and failed tests retry twice.
- The server refuses to boot as a Postgres superuser, because superusers bypass row level security. Point `loopmem server` at the `loopmem_app` role from `dev/roles.sql` (the compose mounts it on first volume init; run it by hand on an existing volume).
- A few files under `tests/integration/` are static checks on workflow YAML and are listed in the contract config instead.

### Architecture

Packages under `packages/`:

| Package | npm name | Role |
|---|---|---|
| `core` | `loopmem` | The SDK: domain, DIP interfaces, Postgres/pgvector adapters, embedders, LLMs, migrations. Every public subpath lives in its `package.json#exports`. |
| `api` | `loopmem-api` | Hono REST server (`/v1/*`, OpenAPI 3.1, auth, RBAC). |
| `mcp` | `loopmem-mcp` | MCP server: the native toolset plus the OpenMemory-compatible one, stdio / streamable-HTTP / SSE transports. |
| `agent-core` | `loopmem-agent-core` | Helpers shared by `cli` and `mcp`. Exists to break the cli/mcp import cycle. |
| `cli` | `loopmem-cli` | The `loopmem` binary: `server`, `mcp`, `migrate`, `health`, `worker`, `keys`, `config`, the 4 verbs, `import claude-code`, `reextract`. |
| `eval` | `loopmem-eval` | Quality eval stages (forgetting, consolidation, e2e QA, memory semantics) with baselines. Not published. |

Inside `packages/core/src`: `domain/` holds pure logic and the DIP interfaces (`domain/dip/`) with no I/O; `infrastructure/` holds the adapters (`db/`, `embedders/`, `llms/`, rerankers, recall cache); `application/` holds background flows such as the memory job worker. `domain/` must never import from `infrastructure/`. SQL migrations live in `packages/core/src/infrastructure/db/migrations/` and the build copies them into `dist/`, because `loopmem migrate` reads them at runtime.

The root `build` stitches the packages into one `dist/`: it moves the CLI to `dist/agent-tools/`, copies migrations and the import engine, rewrites workspace import aliases (`scripts/rewrite-dist-aliases.mjs`) and adds the shebang. The root `bin` points at `dist/agent-tools/cli.js`, which is also what the Docker image runs.

Tenancy: the REST and MCP layers resolve a `Principal { workspaceId, userId, role, scopes }` from the credential, and every query runs scoped to that workspace (set per transaction) with Postgres row level security behind it. Inside a workspace the memory tiers stay `User` / `Session` / `Agent` (+ `Repo` for skills); see ADR-0021 for how `userId` is bound into session and agent scopes.

Decisions from ADR-0016 on live in `docs/adrs/`; `docs/ARCHITECTURE.md` describes the workspace layout and test conventions.

## Quality bar (from the Priority 0 directive)

The feature freeze of 2026-06-04 was lifted in full on 2026-06-21, but its three sub-goals stay the bar for everything that ships, and hardening wins when it conflicts with a new feature:

1. **Public APIs correct.** Every export in `packages/core/src/index.ts`, `packages/core/src/domain/index.ts` and every subpath in `packages/core/package.json#exports` is documented, typed, has a contract test and no `any`. `pnpm typecheck` and `pnpm lint` are clean. No `// TODO` / `// FIXME` and no paper names in `packages/*/src`.
2. **SDK functional.** Every shipped feature has an integration test against real Postgres + pgvector. Every subpath has a passing smoke import test, bundle isolation tests pass (the default barrel does not pull subpath implementations), and `npm pack --dry-run` ships every needed file and no `__tests__`.
3. **MCP available.** `loopmem mcp` boots deterministically with stable tool names and schema validation, from the published package or the published image (`ghcr.io/getloopscale/loopmem`), and a third party can set it up from the README alone.

## Open work (as last recorded, 2026-07)

Shipped work is in `CHANGELOG.md`; several items marked planned in the history file have shipped since (see the note at its top). Still open per the record:

- **Item 11, v1.0 label.** Owner release decision; flip README Status to `Production-ready` in the same PR that cuts `v1.0.0`.
- **Item 7, LoopScaleCloud runtime** (`loopmem/cloud`, multi-region). Recorded as blocked on LoopScale GA; not built.
- **Item 3 PR-B, scaffolded LoopZero templates with memory on by default.** Partly done in the `loopzero` repo: the `assistant` preset of `create-loopzero` wires memory through `loopzero-memory-loopmem` (`framework/loopzero-sdk/packages/memory-loopmem`) when a LoopMem server URL and key are configured. It is opt-in by configuration, not on by default, and it goes through the REST server, not `memoryFromCtx`.
- **M30 candidate.** Do not store meta-descriptions ("the user asked X", the assistant echoing the user); store the durable content. Deferred from M29 until dogfooding shows residual noise.
- **Item 28 (edge-level validity windows)** and **Item 29 (evolving entity summaries)**. Do not build speculatively: Item 27 already covers about 80% of Item 28, and Item 29 is on-demand only, never an LLM call per write.
- **Item 14, external graph-database backend.** Declined; the entity graph stays in Postgres (`entities`, `memory_entities`, `entity_edges`).

`ROADMAP.md` (milestones M0 to M29, all checked) was deleted from the repository in `c308e3e3` on 2026-07-27; read it with `git show c308e3e3^:ROADMAP.md`. Milestone ids also appear in `CHANGELOG.md`.

## Locked names

Changing any of these requires a CLAUDE.md update, a CHANGELOG entry and a strategic review.

| Item | Value |
| --- | --- |
| npm package | `loopmem` |
| Marketing name | **LoopMem** |
| Repository directory | `loopmem` |
| Canonical install command | `npm install loopmem` (installs a placeholder until a real release is published) |
| License | **Apache-2.0** (realigned with the ecosystem standard 2026-06-09, reverting the MIT carve-out of 2026-05-21) |
| Tier | Community auxiliary (OSS) |
| Memory tiers | `User` · `Session` · `Agent` (+ `Repo` for skills only, ADR-0010) |
| API verbs | `remember` / `recall` / `forget` / `reflect` |
| Two runtimes | `local` (Postgres + pgvector) + `cloud` (LoopScaleCloud-managed, not built) |
| Subpath exports | `loopmem` (local default) + `loopmem/cloud` (managed, not built) |
| CLI verbs | `remember <text>` / `recall <query>` / `forget <id>` / `reflect`, plus `import claude-code` (M12; ships only the claude-code source) and `reextract` (M13; LLM backfill of semantic entities, #111) |
| CLI flags (stable) | `--user` / `--session` / `--agent` / `--top-k` / `--threshold` / `--diversify` / `--hard` / `--json` / `--text`, guarded by `packages/core/src/cli-locked-names.test.ts` |

## Voice and tone

Public copy uses the voice LoopMem adopted from LoopZero on 2026-05-21: three layers (HERO / BODY / DEEP DIVE), outcome first. It applies to the README above `## How it works`, a future `PITCH.md`, site copy on `getloopscale.com` / `docs.getloopscale.com`, and launch material. Everything else (README from `## How it works` down, this file, `CHANGELOG.md`, code, JSDoc, ADRs, runbooks) stays technical and direct.

The operational guide (vocabulary, banned terms, examples) was cited as `loopzero-framework/loopzero/CLAUDE.md`. It is not in any checkout under `~/Projetos/loopscale`, and no commit in the `loopzero` or `loopzero-framework` history contains it (searched 2026-12-01), so it was never versioned and cannot be restored. These anchors are the whole contract:

- **Managed memory of LoopScaleCloud, optimized for LoopZero.** Comparable: Vercel KV and Vercel.
- **Lock-in is a feature, owned explicitly.** The LoopZero binding and the managed runtime are deep coupling by design; local mode stays open for anyone who wants to leave.
- **Hybrid architecture.** Vector + LLM extraction + hybrid retrieval (semantic + BM25 + entity matching); two-stage write pipeline; ADD-only.
- **Three tiers.** User / Session / Agent map internally to a `user_id` / `agent_id` / `run_id` filter shape; the public API uses scoped sub-objects (`memory.user(id).remember(...)`) for type narrowing.
- **Pre-release is honest.** No production-ready claim until the owner declares v1.0, and no comparative "faster-than" claim without a reproducible benchmark, independent reproduction and the link in the same paragraph.
- **Cloud abstraction.** Cloud-runtime copy says `memory store`, never a vendor name, `pgvector` or "vector engine".

## Architectural decisions locked

ADR-0016 onward live in [`docs/adrs/`](docs/adrs/). ADR-0001 to ADR-0015 were written in a working directory that was never committed; their summaries below and in `docs/project-history.md` are the only record, cited as plain `ADR-00NN`.

| ADR | Decision |
|---|---|
| ADR-0001 to ADR-0009 | Locked in v0.0 (2026-05-22) and listed in this order in the record: hybrid vector architecture, three-scope tiers, ADD-only, API verbs, reflection trigger, bi-temporal local schema, entity-store opt-out, DIP method counts, cloud auth. Confirmed by number: ADR-0002 three tiers; ADR-0003 ADD-only (no public `update`; mutation is `forget` + `remember`; `history(memoryId)` for audit); ADR-0005 reflection explicit-only at v0.0, with threshold and sleep-time policies behind the same DIP; ADR-0006 bi-temporal columns; ADR-0007 `MemoryConfig.entityBoost` (default `true`; ADR-0023 made the flag gate the read path too); ADR-0008 DIP method counts; ADR-0009 reuse `LOOPZERO_API_KEY` for cloud SDK auth (the REST server uses `LOOPMEM_API_KEY` for bearer auth). |
| ADR-0010 | `RepoScope` for skill memory: `Memory.skills(repoId)` returns a `ScopedSkillMemory` bound to `{ kind: 'repo', repoId }`, exposed only through `Memory.skills(...)`, mapped internally to `filters.agent_id`. Extends ADR-0002. |
| ADR-0011 | Lifts the ADR-0006 runtime clause: local `recall({ asOf })` uses `(t_valid IS NULL OR t_valid <= asOf) AND (t_invalid IS NULL OR t_invalid > asOf)`. `BiTemporalNotSupportedLocally` stays exported, deprecated for local. Skill-scope `asOf` was deferred. |
| ADR-0013 / 0014 / 0015 | OIDC bridge (supersedes an ADR-0009 alternative), OSS auth-lifecycle parity, MCP HTTP auth (no non-localhost MCP HTTP without TLS). |
| ADR-0012 | No summary survives. |
| ADR-0021 | `(workspace, user)` isolation is enforced at the scope-resolution boundary: `Memory.session(sessionId, userId?)` / `Memory.agent(agentId, userId?)` take an optional `userId`; REST/MCP bind `Principal.userId` into every session/agent scope, while a workspace-admin credential (`userId === null`) stays workspace-scoped. Backed by composite index `memories_ws_user_session_idx` (migration 0024). |

Three overrides of the old ecosystem-root contract, confirmed by the owner on 2026-05-21; reopening any needs a new strategic review:

- **Vendor lock-in exception.** LoopZero + LoopMem + LoopScaleCloud is a deliberate single-platform consolidation; leaving it costs a memory migration, and the local runtime stays open.
- **Phase 1 scope.** LoopMem entered Phase 1 as LoopScaleCloud capacity, not as a separate vertical product.
- **License.** Apache-2.0, aligned with the ecosystem standard (the MIT carve-out was reverted on 2026-06-09).

## Relationship to other pillars

Paths are relative to this repo (`~/Projetos/loopscale/platform/loopmem`), checked 2026-12-01.

| Pillar | Location | Integration |
| --- | --- | --- |
| Runtime (LoopScaleCloud) | `../loop-runtime` | Cloud runtime for LoopMem not built (Item 7). |
| Framework (LoopZero) | `../../framework/loopzero` | `loopmem/loopzero` ships `memoryFromCtx(ctx, memory)`, structurally typed, no peer dependency. `create-loopzero` templates reference `loopmem`. |
| SDK | `../../framework/loopzero-sdk` | Has its own `MemoryAdapter` surface; LoopMem is the runtime, not an adapter. |
| UI | `../../framework/loopzero-ui` | Ships a `memory-editor` registry entry; no wiring to LoopMem verified. |
| Coding assistant (LoopCode) | `../../loopzero-framework/apps/loopcode` | Separate memory subsystem; no shared code. |

Verify the actual import or dependency before claiming wiring in any copy.

## Role in the LoopScale platform

loopmem is the reference implementation of the platform's data-plane capability pattern: it is exposed at the Traefik edge as `/v1/memory` with ForwardAuth per-tenant isolation (Model B: the gateway mints a per-tenant key and injects it upstream, so the module never sees the client's key; CWE-441 closed). Other modules, looprag among them, copy this pattern.

To run the whole platform locally, use `../dev-environment` (`getloopscale/dev-environment`):

- `make memory-up MODE=--host` provisions Model B against a loopmem you run from this source (`node dist/agent-tools/cli.js server`); `MODE=--mcp` also starts the MCP listener. See its `Makefile`.
- `docs/guides/adding-a-microservice.md` there describes the capability pattern this module defines.

From the live validation of 2026-06-25/26: the host run needs `node-linker=hoisted`; the LLM provider is always the real OpenAI API; the gateway's platform-admin credential must carry the `memory:platform-admin` scope to mint per-tenant keys.

## Honesty discipline

- No production claim until the owner declares v1.0. The README Status section is the authoritative declaration; weakening it is a PR-level decision.
- No `production-ready` badge in the README or marketing.
- Roadmap items move backward only through a PR with a one-line rationale; removed items are marked `Removed` with date and reason, never deleted silently.
- Every shipped feature states its caveats (CHANGELOG entry, README, or ADR).

## Inviolable rules

1. **95% confidence gate.** Ask when unsure. The locked overrides exist because the owner confirmed them, not because someone inferred them.
2. **Task completion gate.** Finish before starting the next task.
3. **Extreme honesty.** The biggest risks here are claiming production-ready before the owner cuts v1.0 and making a comparative claim without the evidence above.
4. **Git.** Work on `workspace`; no `git checkout`, no `git revert`, no direct work on `develop` or `main`.
5. **TDD.** Test first; bug fixes start with a failing regression test. For the LLM extraction pipeline, write the prompt-output assertion first.
6. **Changelog.** Every consumer-visible code change updates `CHANGELOG.md` `[Unreleased]`.
7. **Don't reinvent.** `pgvector`, `pg` and `zod` for the schema layer; the two-stage extract-then-update write pipeline is the proven shape, so adopt it rather than redesign it.
8. **No emojis** in code, READMEs, CHANGELOGs or this file unless explicitly requested.
9. **No paper names in code.** Research papers may be cited in docs, never in identifiers or tests under `packages/`; `packages/core/src/domain/reflection/prompt.test.ts` enforces it for the reflection prompt.
10. **Quality bar.** The three sub-goals in § Quality bar take precedence over new features.

## When this file is wrong

The code and the README win. Update this file through a PR with a one-line rationale in the commit message. Locked items (the names table, voice and tone, the three overrides, ADR-0010 and ADR-0011) need owner sign-off; surface the conflict to the owner instead of editing them silently.
