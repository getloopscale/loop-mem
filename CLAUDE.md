# CLAUDE.md — TheMemory

Contract between Claude and the **TheMemory / `loopmem`** project (the **managed memory** community auxiliary of [getloopscale](../CLAUDE.md)). Read this file **and** the root `CLAUDE.md` before editing anything here.

This file complements `<HOME>/Projetos/getloopscale/CLAUDE.md` and `<HOME>/.claude/CLAUDE.md`. Root rules apply unconditionally. TheMemory-specific rules layer on top.

---

## What this project is

`loopmem` (TheMemory) is the **managed three-tier memory layer** of the [getloopscale](https://getloopscale.com) ecosystem. **vector-based hybrid architecture** (vector + LLM fact extraction + hybrid retrieval), with three scope tiers (**User / Session / Agent**), shipping in two runtimes (**local** Postgres + pgvector for dev/CI, **LoopScaleCloud-managed** for production). **MIT-licensed.** Native to [LoopZero](../loopzero) by design.

Positioned as a **Community auxiliary** of getloopscale, alongside [`loopscale-sdk`](../loopzero-sdk) and [`@getloopscale/ui`](../loopscale-ui). **Pre-release** (contract being locked; no package published yet) — single exception to the monorepo's "every product is production-ready" claim (2026-05-15 lock).

**Strategic positioning:** the managed memory line item on the LoopScaleCloud invoice. Analog: Vercel KV ↔ Vercel. Lock-in to LoopZero + LoopScaleCloud is a deliberate feature, not an accident — see `## Architectural Decisions Locked` below.

## Locked names

(Decisions documented; changing requires a CLAUDE.md update + CHANGELOG entry + strategic review for items marked `strategic`.)

| Item | Value | Strategic? |
| --- | --- | --- |
| npm package | `loopmem` | strategic |
| Marketing name | **TheMemory** | strategic |
| Repository directory | `loopmem` | strategic |
| Canonical install command | `npm install loopmem` (reserved; not yet published) | strategic |
| License | **MIT** | strategic — root override 2026-05-21 |
| Tier | Community auxiliary (OSS) | strategic |
| Memory tiers | `User` · `Session` · `Agent` (+ `Repo` for skills only, v0.6, [ADR-0010](.claude/knowledge-base/adrs/ADR-0010-repo-scope-fourth-tier.md)) | strategic |
| API verbs | `remember` / `recall` / `forget` / `reflect` | strategic |
| Two runtimes | `local` (Postgres + pgvector) + `cloud` (LoopScaleCloud-managed) | strategic |
| Subpath exports | `loopmem` (local default) + `loopmem/cloud` (managed) | strategic |

## Voice and Tone

**Locked 2026-05-21** (Option A strategic review — 7th OSS adopter, completing the monorepo's voice contract). TheMemory has adopted the aspirational voice originally scoped to LoopZero. The operational guide — three communication layers (HERO / BODY / DEEP DIVE), vocabulary translation, banned terms list, storytelling rules, before/after examples — lives in [`../loopzero/CLAUDE.md`](../loopzero/CLAUDE.md). Read it before writing any public copy for this project. This file does not duplicate it.

**Applies to:**

- `README.md` HERO + BODY + "Why" + "What you'd ship" sections (everything above the `## How it works` delimiter)
- Future `PITCH.md` if added
- Site copy referencing TheMemory on `getloopscale.com` and `docs.getloopscale.com`
- Launch material, blog posts

**Does NOT apply to (stays technical-direct):**

- `README.md` from `## How it works` downward — Status section, Planned API contract, Architecture, Foundation, Roadmap, Where this fits
- This `CLAUDE.md`, `CHANGELOG.md` (when created), source code, JSDoc, inline comments
- Migration guides, runbooks, ADRs (when created)

**Cross-project narrative anchors that must hold (regardless of voice):**

- **Managed memory of LoopScaleCloud, optimized for LoopZero** — the consolidation pitch. Comparable: Vercel KV ↔ Vercel.
- **Lock-in is a feature, owned explicitly** — not apologized for. The LoopZero-native binding + LoopScaleCloud managed runtime are designed as deep coupling. Local mode stays open for users who want to walk away.
- **vector-based hybrid architecture** — vector + LLM extraction + hybrid retrieval (semantic + BM25 + entity matching). Two-stage write pipeline. ADD-only.
- **Three tiers (User / Session / Agent)** — mapped 1:1 onto REDACTED's `user_id` / `agent_id` / `run_id` filter shape internally. Public API uses scoped sub-object form (`memory.user(id).remember(...)`) for type narrowing.
- **MIT license is intentional** — explicit exception to the monorepo Apache-2.0 standard (locked 2026-05-14). For maximum permissiveness in a memory primitive consumers embed deeply into proprietary systems.
- **Pre-release is honest** — never claim production-ready until v1.0 with reproduced benchmarks. Breaks the consistency with the other 6 sub-projects' "production" status deliberately.
- **Cross-Project Rule 9 (Cloud abstraction)** — cloud runtime user-copy says `memory store`, NEVER `REDACTED` / `pgvector` / `vector engine` / `vector store engine` etc.

If a piece of TheMemory copy contradicts the locked narrative in [`../CLAUDE.md`](../CLAUDE.md) or the operational rules in [`../loopzero/CLAUDE.md`](../loopzero/CLAUDE.md), the root and LoopZero rules win — surface the conflict before publishing.

## Architectural Decisions Locked

Decisions taken during the project's design phase that override root contract defaults.

### Three explicit overrides of root `CLAUDE.md` (2026-05-21)

The strategic review of 2026-05-21 documented three explicit overrides of the root meta-contract. **All three confirmed by the project owner.** Re-opening any requires a new strategic review.

- **Cross-Project Rule 6 — vendor lock-in exception.** LoopZero + TheMemory + LoopScaleCloud is a deliberate single-platform consolidation. Walk-away from this specific combination costs a memory migration. Local OSS runtime stays open; the rest of the funnel remains lock-in-free. Source: root `CLAUDE.md` § Cross-Project Rules 6.
- **Phase 1 scope expansion — LoopScaleCloud completeness.** TheMemory enters Phase 1 as expansion of LoopScaleCloud capacity, NOT as a 7th vertical productization. Classified as "line item on the LoopScaleCloud invoice", analog Vercel KV. Source: root `CLAUDE.md` § Phase (now), "Expanded into scope 2026-05-21".
- **License standardization exception — MIT instead of Apache-2.0.** The 2026-05-14 license standardization mandates Apache-2.0 for every OSS product. TheMemory is the explicit MIT exception, for maximum permissiveness in proprietary embeds. Source: root `CLAUDE.md` § Product Hierarchy footnote.

### Fourth scope tier — RepoScope (2026-05-30, v0.6)

- **ADR-0010 — `RepoScope` for skill memory.** `Memory.skills(repoId)` returns a `ScopedSkillMemory` bound to `RepoScope{ kind: 'repo', repoId }`. Exposed ONLY through `Memory.skills(...)` (not on the public 4 verbs); maps internally to `filters.agent_id` per EC-4. Extends ADR-0002's 3-tier contract; does not soften it. Source: [`ADR-0010-repo-scope-fourth-tier.md`](.claude/knowledge-base/adrs/ADR-0010-repo-scope-fourth-tier.md).

## Relationship to other pillars

| Pillar | Project | Current integration (verify before claiming) |
| --- | --- | --- |
| Apex (runtime) | [LoopScaleCloud](../loopscale) | Cloud runtime depends on LoopScale GA. No code today. v0.5 milestone. |
| Framework | [LoopZero](../loopzero) | `loopmem/loopzero` subpath ships v0.2 PR-A (PR #11 merged 2026-05-23). `memoryFromCtx(ctx, memory)` auto-scopes `user_id` from `ctx.session.userId` via structural typing (zero peer-dep on `loopzero`, ADR D1). T4.1-T4.4 + T5.1 (scaffolded `create-loopscale` templates + E2E) live in sibling `loopzero` repo PR-B per ADR D7 — pending. |
| Harness | [`loopscale-sdk`](../loopzero-sdk) | `loopmem/agent-tools` exposes `remember`/`recall`/`forget`/`reflect` as MCP tools (stdio + streamable-HTTP transports, AsyncLocalStorage scope binding via `memoryFromCtx`) consumable by any MCP-aware agent loop including `loopscale-sdk` agents. Shipped 2026-05-25 (PR #17 + hardening #18, v0.3 milestone). **Note:** `loopscale-sdk` already ships its own `MemoryAdapter` interface + 3 adapter packages (`loopmem-redacted-vendor`, `loopmem-REDACTED`, `loopmem-REDACTED`, shipped 2026-05-20). TheMemory does **not** consume those — they are SDK-shape; TheMemory is the runtime. Future: `loopscale-sdk` will accept TheMemory as one of the adapter targets via `MemoryAdapter`. |
| UI | [`@getloopscale/ui`](../loopscale-ui) | `MemoryEditor` primitive already exists in `@getloopscale/ui` (one of the 81 primitives). Natural consumer of TheMemory's API for dashboard surfaces. No wiring today. |
| Coding assistant | [`loopcode`](../loopcode) | LoopCode has its own memory subsystem (`crates/loopscale-infra-memory/`). Different domain (coding agent project memory) — no shared code planned. |

> "Do not invent integration that does not exist yet." (Root `CLAUDE.md` Cross-Project Rule 2.) Verify the actual import / dependency before claiming wiring exists in copy.

## Reference projects (study material)

The `.claude/knowledge-base/references/` directory contains three clones (`--depth 1`, 2026-05-21) used for design study. **Read-only — never `npm install`, `pip install`, or edit them.**

| Project | Tamanho | License | Status of exploration |
|---|---|---|---|
| [`REDACTED`](./.claude/knowledge-base/references/REDACTED/) | 78 MB | Apache-2.0 | Pending exploration — primary architectural reference (vector + LLM extraction + hybrid retrieval) |
| [`REDACTED`](./.claude/knowledge-base/references/REDACTED/) | 34 MB | Apache-2.0 | Pending exploration — relevant for Postgres + pgvector schema, Alembic migrations, sleep-time agents (reflection design) |
| [`REDACTED`](./.claude/knowledge-base/references/REDACTED/) | 3.9 MB | MIT | Pending exploration — relevant for procedural memory via prompt rewriting |

The directory is **gitignored** (see `.gitignore`) — clones never enter git.

## Roadmap

The roadmap below mirrors the consolidated view in the root `CLAUDE.md § Roadmap por Domínio` for loopmem. Source of truth for status changes: this file + `README.md` § Status + `README.md` § Roadmap. **If this file and the root disagree, update both in the same PR.**

### Foundation artifacts (shipped)

| Artifact | Status |
|---|---|
| `.claude/knowledge-base/references/` clones (REDACTED + REDACTED + REDACTED, `--depth 1`, gitignored) | Shipped 2026-05-21 |
| `README.md` + strategic placement (Community auxiliary MIT, LoopZero-native, vector-based hybrid, two runtimes) | Shipped 2026-05-21 |
| This `CLAUDE.md` (3 root overrides documented + RepoScope 4th tier ADR-0010) | Shipped 2026-05-21 (updated 2026-05-30 for RepoScope) |
| `examples/chat-with-memory/` Next.js demo (4 tabs over User/Session/Skills/History + auto-detect pgvector/in-memory backend) | Shipped 2026-05-30 (commit `22f148b`) |
| `.claude/skills/test-chat-with-memory/` exhaustive E2E skill (30 scenarios via Chrome DevTools MCP) | Shipped 2026-05-30 (commit `069a257`) |
| v0.6.1 skill-library-fixes cycle (14 commits closing 2 CRITICAL + 8 MAJOR + 13 MINOR findings from the first-pass `/review`; verdict `READY_TO_MERGE`) | Shipped 2026-05-30 (commit `b6aead6`) |
| `chat-with-memory-e2e-fixes` cycle (4 commits closing 2 demo-environment FAILs: D4 cluster threshold + F3 HMR-safe writeCounts; `/test-chat-with-memory` verdict `READY 30/30`) | Shipped 2026-05-30 (commit `9e09bb9`) |
| **PR #24 — Release `develop` → `main` covering v0.4b-fixes-cycle + v0.6 + v0.6.1 + chat-with-memory-e2e-fixes + v0-4b-forgetting-pipeline** (85 commits; verdict `READY_TO_MERGE` via /review with 7 spawned agents). | Shipped 2026-05-31 (merge commit `9a8bca3`) |
| `examples-chat-with-memory-v0-4b-expansion` cycle (12 commits T0.1 → T6.1 + scaffolding + SEPA iter logs; closes the 3-gap post-PR-#24 honest review: demo doesn't exercise `createLocalMemory({ eviction })`, forget endpoints lack `{ hard }` opt-in, `/test-chat-with-memory` baseline stale + dogfood evidence dir empty). | Shipped 2026-05-31 (commits `05a0ce6` → `1d7aa50`); **REGRESSION HOTFIXED** `b2909ff` (F-T4.1-2 — see roadmap Item 6 nota) |
| `/dogfood` first full persistent audit (verdict `EVIDENCE_INSUFFICIENT`; 2 hard caps firing: `anchor_not_running` + `no_anchor_evidence`; gate correctly blocks any production-ready claim). | Shipped 2026-05-31 (commit `6f7ff87`) |
| `adapters-openrouter-local-embedder` cycle — unblocks demo testing for users with an OpenRouter API key (no OpenAI quota needed). Composed of (a) **SDK additions**: `LocalTransformerEmbedder` (Xenova `all-MiniLM-L6-v2`, 384-dim, L2-normalized) at `src/embedders/local.ts` + subpath `loopmem/embedders/local`; parametric `embeddingDim` widening on `LocalMemoryConfig` / `PgvectorStore({ embeddingDim })` / `runMigrations(pool, { embeddingDim })`; atomic `DROP+DELETE+ALTER+RECREATE` HNSW dim-change pipeline inside BEGIN/COMMIT with post-ALTER value-based canary; `OpenAILLM.resolveChatModel()` env-bridge to `OPENAI_CHAT_MODEL` for OpenRouter provider/model ids; new `InvalidEmbeddingDim` typed error class. (b) **Demo wiring**: `examples/chat-with-memory/lib/memory.ts` env-shift (`OPENROUTER_(API_)KEY` → `OPENAI_API_KEY` override, `OPENAI_BASE_URL` default to `openrouter.ai/api/v1`, `OPENAI_CHAT_MODEL` default to `openai/gpt-4o-mini`), `DrizzleHistoryManager` wired so History tab shows event chains, and LoopZero Agent fallback to `OpenAILLM.generateChat` when `status: error` (random `LOOPZERO_API_KEY` no longer blocks chat replies). (c) **Discipline**: full cycle-plan + cycle-implement + cycle-review pipeline with 7 spawned reviewer agents; 28 original findings (1 CRITICAL + 15 MAJOR + 12 MINOR) + 5 re-review findings closed via 14 fix-up commits; `/review` re-run returned `READY_TO_MERGE` (0 BLOCKER / 0 CRITICAL / 0 MAJOR / 0 actionable MINOR / 0 deferred MINOR). (d) **THE GOAL TEST**: real-user E2E in browser via chrome-devtools MCP against a running pgvector + OpenRouter — `/api/info` returns `{adapterSource: local-openrouter, embedderDim: 384}`, multi-turn chat extracts facts via OpenRouter LLM into `vector(384)`, semantic recall ranqueia hits, Inspect history surfaces REMEMBER events. Contract suite **669/669 PASS**, integration dim-change **9/9 PASS**. **Caveat**: LoopZero Agent itself still requires valid `LOOPZERO_API_KEY` (fallback path is the demo-time mitigation; not a LoopZero fix). | Shipped 2026-06-02 (commits `4b5b0e7` → `aec5c33`) |

### Macro roadmap — competitive positioning

Premise: ship vector-based hybrid commodity + **attack the 3 open problems** (long-tail forgetting,  skill libraries, episodic→semantic distillation) + lock-in deliberato via LoopZero/LoopScaleCloud. Each item below carries `Nº` (sequence), `Name` (semver + descriptor), `Description` (concrete scope), `Acceptance` (binary test + `Depends`), `Status`.

**Reading the Acceptance column:** Every item declares (a) one or more **binary tests** the implementation must pass, (b) **numeric thresholds** marked `TBD (lock by v0.X kickoff)` for criteria that need calibration, (c) explicit **`Depends:`** prerequisites by item number. An item is NOT considered done until its Acceptance row passes verifiably; "looks right" is not acceptable per Inquebrável Rule 5 (TDD) + Rule 7 (testes não negociáveis).

#### Phase I — Foundation (vector-based hybrid, do not reinvent)

| Nº | Name | Description | Acceptance | Status |
|---|---|---|---|---|
| 1 | **v0.0 — Contract design** | Type contract for `Memory`, `MemoryStore`, **five DIPs** (`VectorStore`, `LLM`, `Embedder`, `HistoryManager`, `ReflectionPolicy`), three-scope `user_id`/`agent_id`/`session_id`, API verbs `remember/recall/forget/reflect` (ADD-only). Implementation under `src/core/`; ADRs under `.claude/knowledge-base/adrs/`. | `tsc --noEmit` passes on `src/core/**/*.ts`. 5 DIP interfaces declared with method counts per ADR-0008. Nine ADRs locked (ADR-0001 through ADR-0009) covering vector-based hybrid, three-scope, ADD-only, API verbs, reflection trigger, bi-temporal local schema, entity-store opt-out, DIP method counts, cloud auth. **Depends:** — | **Shipped 2026-05-22** (PR #4) |
| 2 | **v0.1 — Core + local runtime** | **Eight-phase write pipeline** (per blueprint D1 / ADR-0001 implementation note; ADR-0001 narrates it as six — Phase 0 context + Phase 1 existing retrieval + UUID→int + Phase 2 LLM extraction + Phase 3 batch embed + Phase 4-5 hash dedup + payload + Phase 6 batch persist + Phase 6.5 history persist + Phase 7+8 entity linking + save messages scaffolded for v0.2) + 9-step search with additive scoring `(semantic + bm25 + entity_boost) / max_possible` + over-fetch `max(topK*4, 60)` + per-row fallback at every I/O boundary + auto-detected embedding dim (1536 cap at v0.1 per plan ADR D1.7 due to pgvector 0.5.1 HNSW limit). Backend: Postgres + pgvector + Drizzle ORM. Two adapters ship: in-memory (Map-backed, for unit tests + dev quickstart) + pgvector (raw SQL via `pg`). `createMemory` factory + `runMigrations` helper + public barrel + `docker-compose.yaml` + integration test suite. | Integration test (`tests/integration/local-runtime.test.ts`): `remember("Paulo likes coffee", {userId:"alice"})` → `recall("beverages", {userId:"alice"})` returns the memory in top-3 against real `ankane/pgvector:v0.5.1`. OTel spans observed via in-memory exporter for write+search flow. `drizzle-kit push` applies pgvector schema to a fresh database WITHOUT manual `psql -c "CREATE EXTENSION"` step (npm script runs it inline). Fallback path tested: simulated batch-embed failure completes via per-item fallback. Total tests: **229 contract + 28 integration = 257**. Zero CRITICAL/HIGH CVE (4 MODERATE allowlisted with sunset 2026-08-23 — dev-only `esbuild` chain via drizzle-kit). **Depends:** Item 1 | **Shipped 2026-05-23** (PR #8) |
| 3 | **v0.2 — LoopZero binding** | Subpath `loopmem/loopzero` resolves `user_id` from `ctx.session.userId` via `memoryFromCtx(ctx, memory)` per ADR D4 3-state resolver; `sessionId` / `agentId` reserved on the `ScopedContext` interface (v0.3+ deferral, EC-11). Structural typing with ZERO peer-dep on `loopzero` (ADR D1). Stub adapters (`StubEmbedder` + `StubLLM`) ship for scaffold-demo defaults so `npm install && npm run dev` boots probe-safely (ADR D8). Default-on memory in scaffolded LoopZero apps deferred to PR-B in sibling `loopzero` repo per ADR D7 (T4.1-T4.4 + T5.1). **This is the deliberate lock-in surface** (override of Cross-Project Rule 6). | Isolation test (`tests/integration/loopzero-binding.test.ts`): two distinct `ctx.session.userId` values produce DISJOINT `recall()` result sets — `expect(intersect).toEqual([])` against real `ankane/pgvector:v0.5.1`. ✓ PR-A verified. E2E test in scaffolded LoopZero app + template snapshot test deferred to PR-B per ADR D7 cross-repo coordination. Total tests at PR-A merge: **258 contract + 46 integration = 304**. **Depends:** Item 2 | **PR-A shipped 2026-05-23** (PR #11); PR-B pending in sibling `loopzero` repo |
| 4 | **v0.3 — Agent tools (MCP)** | Subpath `loopmem/agent-tools` exposes `remember/recall/forget/reflect` as MCP tools for `loopscale-sdk` agents. Function-calling-driven memory ops (lesson from REDACTED/REDACTED) without inheriting the agent-loop lock-in. 6 ADRs locked (D1-D6) + ADR D9 (JSON Schema dialect 2020-12). Per-plan paired knowledge skill at `.claude/skills/implement-v0-3-agent-tools-mcp-sepa-knowledge/` (PR #19). | MCP server boots; `tools/list` returns exactly 4 tools with stable names. End-to-end via `loopscale-sdk` agent: each verb invoked successfully with valid payload; schema validation rejects malformed payloads with structured error. JSON-RPC trace test confirms no cross-tool state leakage. ✓ THE GOAL METRIC OBSERVED via `tests/e2e/agent-tools/round-trip.test.ts` (subprocess stdio + JSON-RPC handshake + cross-userId isolation). **Depends:** Item 2 | **Shipped 2026-05-25** (discovery PRs #14-#15, plan PR #16, implementation PR #17, hardening PR #18) |

#### Phase II — Consolidation infrastructure + cloud foundation

> Items 5+6 deliver the consolidation primitive (reflection unlocks forgetting). Item 7 lands the cloud runtime that also exposes the bi-temporal moat. These three items are the bedrock for Phase III differentiation.

| Nº | Name | Description | Acceptance | Status |
|---|---|---|---|---|
| 5 | **v0.4a — Reflection pipeline** | `reflect()` async via sleep-time worker (REDACTED pattern). Scoring tier opcional behind strategy interface: additive REDACTED (default) OR multiplicative Generative Agents (`recency × importance × relevance`). LLM-importance cached at write to avoid per-query cost. | Test: seed 50 memories in a scope; trigger `reflect()`; assert ≥ 1 higher-order memory exists with `derived_from: string[]` provenance linking source memory IDs. Both scoring strategies pass identical recall-shape contract test (interface compliance). Sleep-time worker test: background trigger fires within TBD seconds (lock by v0.4a kickoff) when threshold of N new memories crossed. LLM-importance score persisted on first write; second-write same content does NOT re-invoke LLM. **Depends:** Item 2 | **Shipped 2026-05-23** (`develop` commit `494bceb` — THE GOAL TEST landed: 50 memories → reflect() → ≥ 1 derived row with provenance; `ManualReflectionPolicy` + `ThresholdReflectionPolicy` + `SleepTimeReflectionPolicy` all behind the `ReflectionPolicy` DIP) |
| 6 | **v0.4b — Forgetting with long-tail preservation** | **OPEN PROBLEM #1 — no competitor solved this.** Triadic signal (Ebbinghaus time decay + LRU/LFU + LLM-judged importance) WITH explicit anti-long-tail guardrail: rare-but-semantically-isolated memories receive a protection multiplier to defeat frequency bias. | Curated test set: 1000 memories with 50 rare-query targets seeded. After `forget()` cycle removing 30% by triadic score: `recall@10` on rare-query set ≥ TBD (lock by v0.4b kickoff). Guardrail unit test: a rare-but-isolated memory survives ≥ 5 consecutive LRU eviction passes against frequent siblings. Evaluation matrix published at `docs/forgetting-evaluation.md` (artifact must exist + be reproducible). **Depends:** Item 5 | **Shipped 2026-05-31** (PR #24 merge `9a8bca3` covering v0-4b-forgetting-pipeline + v0-4b-fixes-cycle). **THE GOAL TEST**: `recall@10 = 1.000` against the 1000-memory × 50-rare-query seeded set; `TriadicScoringPolicy` (Ebbinghaus half-life + LRU access + LLM-judged importance) wired via `EvictionPolicy` DIP per ADR D12; `CapacityBasedTrigger` (post-remember) + `TimeBasedTrigger` (cron) + `PgEvictor` (soft-delete via `t_invalid`) compose the pipeline; **T7.1 PUBLIC API BREAKING**: `Memory.forget(memoryId, options?: ForgetOptions)` widens with `hard?: boolean` for GDPR escape hatch (CHANGELOG `**BREAKING**:` prefix); integration suite 67/67 PASS against `ankane/pgvector:v0.5.1`; v0.4b-fixes-cycle closed 11 EC findings + 2 BLOCKER + 8 CRITICAL pre-merge. **CAVEAT (consumer-demo regression)**: the `examples-chat-with-memory-v0-4b-expansion` cycle attempted to wire `createLocalMemory({ eviction })` into the demo singleton, BUT empirical isolation 2026-05-31 confirmed a regression: when eviction is enabled AND `rememberTurn` calls `Promise.all([userScoped.remember, sessionScoped.remember])` in parallel, the `postRememberHook` + `CapacityBasedTrigger.fire` pipeline consumes the user-scope rows even with scope size 0 (far below cap=10). Hotfix `b2909ff` disables `resolveEviction` in demo `lib/memory.ts` until the race is debugged. Eviction WORKS via direct SDK path (integration tests confirm); the CONSUMER-FACING demo wiring is on hold for a follow-up cycle. Evaluation matrix `docs/forgetting-evaluation.md` (artifact reproducible) still pending. |
| 7 | **v0.5 — LoopScaleCloud runtime + bi-temporal premium** | `cloud/` package + LoopScaleCloud-managed backend. Bi-temporal `t_valid`/`t_invalid` columns + audit history exposed in paid tier (**REDACTED's only real moat — we match it bundled**). Multi-region replication, managed embedding pricing. (Graph backend explicitly NOT in this item — see Item 14.) | Bi-temporal test: `remember(fact)` at t1; `forget(id)` at t2; `recall(query, {asOf: t1})` returns the fact; `recall(query, {asOf: t2})` does NOT. `loopmem/cloud` subpath imports the cloud client and does NOT pull local runtime deps (bundle-size assertion). `LOOPZERO_API_KEY` auth flow passes against staging environment (CI secret). Multi-region failover: write in region A, read in region B succeeds within TBD seconds (lock by v0.5 kickoff). **Depends:** Item 2, LoopScale GA | Planned (depends on PaaS GA) |

#### Phase III — Differentiation (open problems #2 + #3) and v1.0 gate

| Nº | Name | Description | Acceptance | Status |
|---|---|---|---|---|
| 8 | **v0.6 —  skill library** | **OPEN PROBLEM #2 — only the paper exists.** Procedural memory for coding agents: stores executable reusable code/playbooks indexed by retrieval; reflection refactors + dedups skills periodically (no one shipped this as infra). Natural alignment with LoopCode. Opt-in tier `memory.skills(repoId)`. | LoopCode integration test: a successful run produces ≥ 1 skill artifact in `memory.skills(repoId)`. Subsequent run with semantically-similar prompt retrieves + reuses the skill (cache-hit metric > 0). Refactoring test: feed 2 syntactically-different but semantically-equivalent skills; reflection consolidates to 1 with both source IDs in `derived_from`. **Depends:** Item 5 | **Shipped 2026-05-30** on `feat/v0-6-skill-library`. **THE GOAL TEST** `tests/integration/skills/consolidate-two-skills.test.ts` PASS against real `ankane/pgvector:v0.5.1`: 2 semantically-equivalent skills → consolidate() → 1 derived skill with `derivedFrom` carrying BOTH source ids + scope isolation across `repo-A` / `repo-B`. **v0.6.1 fixes cycle** (commit `b6aead6`) closed 2 CRITICAL + 8 MAJOR + 13 MINOR `/review` findings: ADR-0010 `RepoScope` 4th tier; `LocalScopedSkillMemory.forget` scope-isolated (v0.6.1 T4.1 EC-2); `hashFact(description)` identity (v0.6.1 T1.2 / F7); `PgvectorStore` split via composition into `PgvectorSkillStore` (497 LoC ≤ 500 budget); 490 contract tests PASS; `/review` re-run `READY_TO_MERGE` (0 BLOCKER / 0 CRITICAL / 0 MAJOR). **Demo** at `examples/chat-with-memory/` + `chat-with-memory-e2e-fixes` cycle (commit `9e09bb9`) `/test-chat-with-memory READY 30/30`. LoopCode integration test (cache-hit metric > 0) **still pending** — needs LoopCode wiring against `memory.skills(repoId)`. |
| 9 | **v0.7 — Episodic→Semantic distillation pipeline** | **OPEN PROBLEM #3 — REDACTED/REDACTED try, quality remains open.** Managed pipeline: raw episodes → entity extraction → conflict resolution (LLM-judged) → semantic facts with provenance link back to source episodes. | Gold set: 200 manually-labeled raw episodes committed under `tests/fixtures/distillation/`. Entity-extraction precision ≥ TBD (lock by v0.7 kickoff); recall ≥ TBD (lock by v0.7 kickoff). Conflict-resolution test: two contradictory facts → pipeline resolves to one + history records rejected alternative with reason. Every persisted semantic fact has non-empty `derived_from: episodeId[]`. Metrics published at `docs/distillation-evaluation.md`. **Depends:** Item 5 | **Shipped 2026-06-02 + fix-up cycle plan v1.2 closing 3 CRITICAL findings from `/review`**. SDK: `ConflictResolutionPolicy` 9th DIP (commit `77f3be4`) + 3 implementations (`Noop` / `LastWriteWins` / `LlmJudgedMergeConflictPolicy` per ADR D2-D5 — commits `92334e0`, `6b5ca31`) + reflect() wiring (`8b4e4d1`) + migration `0007_distillation_columns.sql` adding `consolidation_history` table with `ON DELETE SET NULL` FK for GDPR survival (`bab7a02`). Eval: gold-set 200 fixtures (50 hand + 150 procedural per ADR D4, commit `8756fd2`) + reproducible harness `docs/distillation-evaluation/run.ts` + matrix (`b4fc509`). Validation: T3.3 THE GOAL TEST harness-correctness via LWW oracle + EC-5 stability (commit `f7262ed`); LLM-MEASURED follow-up `v0.7.1` against `openai/gpt-4o-mini` via OpenRouter (2026-06-02) on 10 hand-authored contradiction-pair fixtures: **precision=1.000, recall=1.000, conflict-resolution accuracy=1.000 (10/10 attempted, ~21s, ~$0.01-0.05)** — closes ADR-EC-B deferral; reproducible via `tests/integration/distillation/the-goal-test-llm-measured.test.ts` (gated on OPENROUTER_(API_)KEY). Demo: `DistillationTab` + `/api/memory/distill` + `/api/memory/consolidation-history` (cycle `examples-chat-with-memory-v0-7-distillation`, commits `039aacb` → `2811dfe`). **Caveat:** the 1.000 numbers reflect 10/10 unambiguous hand-authored contradictions; the broader procedural-fixture quality remains untested at the LLM-measured surface (deferred to v0.7.2 if needed). **`/review` formal pass landed 2026-06-02 (HEAD `83a8eb5`):** initial `/review` returned NEEDS_FIXES (0 BLOCKER / 3 CRITICAL / 11 MAJOR / 12 MINOR); fix-up cycle #1 closed the 3 CRITICAL (F-C1 mass-tombstone guard, F-C2 episodic↔semantic boundary via `kind='extracted'` filter, F-C3 `consolidation_history` declared in `schema.ts` + parity sentinel); `/review` re-run #2 returned READY_TO_MERGE_WITH_CAVEATS (2 MAJOR honesty gaps — atomicity rationale + ADR D1 wiring locus); fix-up #2 (`f68727d`) added ADR D7 (4-step SQL recovery procedure for outer-flow partial-commit window) + ADR D1 v1.2 amendment block; `/review` re-run #3 returned READY_TO_MERGE_WITH_CAVEATS (2 actionable MINOR paper-name violations introduced by fix-up #1 commits, post `no-paper-names-in-code.md` rule promotion); fix-up #3 (`f7f14e6`) cleaned 5 paper-name hits (2 NEW post-rule + 3 opportunistic pre-rule in `src/local/index.ts` including a consumer-visible error message). **Final verdict: READY_TO_MERGE clean** (0 BLOCKER / 0 CRITICAL / 0 MAJOR / 0 actionable MINOR / 2 deferred-acceptable MINOR — consistent v0.4a type-cast precedent + F-wire-1/F-wire-2 v1.0 benchmark-cycle bundling per plan v1.2). 685 contract PASS + integration distillation 7/7 + skill-isolation 2/2 across all 3 /review runs. **Independent `/dogfood` gate** (`dogfood-golden-rule.md`) remains EVIDENCE_INSUFFICIENT per audit 2026-05-31 (`6f7ff87`) and continues to block any production-ready claim regardless of /review outcome until anchor scenario "Claude Code auto-memory backed by TheMemory" runs ≥ 30 days with evidence logs. |
| 10 | **v0.8 — Independent benchmark reproduction** | Reproduce LongMemEval + LoCoMo + DMR **independently**. Compare against REDACTED/REDACTED/REDACTED on real fixtures. Publish matrix: P95 latency, recall@10, cost/session, temporal accuracy. **Zero benchmark theater** — methodology + raw fixtures published alongside numbers. | All 3 benchmarks run in CI against TheMemory v0.7 + REDACTED v3 + REDACTED + REDACTED on identical fixtures (committed under `benchmarks/fixtures/`). Matrix published at `docs/benchmarks/v0.8.md` with 4 columns: P95 latency, recall@10, cost/session, temporal accuracy. Reproducibility: a third party running `pnpm bench` produces matching numbers within TBD% tolerance (lock by v0.8 kickoff). Target: TheMemory ≥ REDACTED on at least TBD of TBD metrics (lock by v0.8 kickoff); shortfalls documented honestly. **Depends:** Items 6, 8, 9 | Planned |
| 11 | **v1.0 — Contract stable** | Contract frozen. `production-ready` claim permitted ONLY after: (a) Item 10 reproduced independently with verifiable artifacts, (b) `/dogfood` returns `EVIDENCE_SUFFICIENT` (anchor scenario "Claude Code auto-memory backed by TheMemory" `running` ≥ 30 days). | (a) `docs/benchmarks/v0.8.md` exists + at least one external reproduction logged in `benchmarks/reproductions/`. (b) `/dogfood` returns `EVIDENCE_SUFFICIENT` (per `dogfood-golden-rule.md`). README Status section flipped to `Production-ready` in the same PR that bumps to v1.0. No `production-ready` token appears anywhere in repo before this PR (grep gate). **Current `/dogfood` state (2026-05-31, persistent audit `6f7ff87`)**: `EVIDENCE_INSUFFICIENT`. Hard caps firing: `anchor_not_running` (S1 status = `planned`) + `no_anchor_evidence` (0 files with `scenario: claude-code-auto-memory`). Vocabulary lock grep returned 104 hits across the repo but all sampled occurrences are negation/gate-describing contexts (no actual production-ready claims detected). The gate is correctly blocking. **Depends:** Item 10 + `/dogfood` infra (already shipped 2026-05-22) | Planned |

#### Phase IV — Post v1.0 (competitive expansion)

| Nº | Name | Description | Acceptance | Status |
|---|---|---|---|---|
| 12 | **v1.1 — Multi-peer / `attributed_to`** | Memories carrying perspective ("memory A is about user X, said by user Y") via `attributed_to` field in payload. Delivers hypothesis-of-mind-style perspective filtering WITHOUT inheriting REDACTED's AGPL restriction. *(Decision 2026-05-22: NOT day-0 — see `## Open questions` § 1, now resolved.)* | Test: `remember(text, {userId:"x", attributedTo:"y"})` persists with both fields. `recall(query, {userId:"x", attributedTo:"y"})` returns it; `recall(query, {userId:"x"})` (no filter) also returns it under x's scope. Schema migration adds optional `attributed_to` column; existing rows remain valid (NULL). Backward-compat test: pre-v1.1 caller code keeps working unchanged. **Depends:** Item 2 | Planned |
| 13 | **v1.2 — Adaptive retrieval** | "Should I retrieve?" + "Was it good?" decision hooks (Self-RAG / CRAG / Adaptive-RAG patterns — arxiv 2310.11511, 2401.15884, 2403.14403). Retrieval as policy, not constant — reduces token cost and ranking noise. | Baseline measurement: N test queries → N retrievals (M2 = no hook). With `shouldRetrieve` hook installed: M < N retrievals AND recall on emitted retrievals ≥ baseline recall (no quality regression). `wasRetrievalGood` callback receives `{score, query, results}` post-recall and consumer can mutate downstream behavior (test via state-mutation spy). **Depends:** Item 2 | Planned |
| 14 | **v1.3 — Optional graph backend** | Adapter `loopmem/graph` for KG-style queries (REDACTED/REDACTED use cases). **Composition** via interface, NOT replacement of vector core. Backend: Postgres + Apache AGE OR a graph database. | Shape-shared test suite: same `MemoryStore` interface, same assertions, runs green against (a) pgvector backend AND (b) AGE backend. Graph-specific API: `memory.traverse(entityId, {depth: 2})` returns correct neighborhood verified against seeded fixture. Bundle gate: importing `loopmem` (default) does NOT pull graph deps. **Depends:** Item 2 | Planned |
| 15 | **v1.4 — Domain ontologies** | Typed schemas per domain (medical, legal, code, support) layered over LLM extraction. Attacks REDACTED's pitch WITHOUT replicating its poly-store complexity. | Pilot domain (medical) ships with declared TypeScript schema. Extraction over domain-relevant fixture text produces entities conforming to schema (Zod validation passes). Consumer code: `recall<MedicalSchema>(...)` narrows return type at compile time (`tsc --noEmit` test). At least 1 cross-domain conflict caught at write time (e.g., medical-domain memory rejected from legal scope). **Depends:** Item 9 (distillation pipeline feeds typed extraction) | Planned |

### Items cut / deferred

| Item | Status | Rationale |
|---|---|---|
| Adapters (REDACTED, REDACTED, REDACTED) | Out of scope (cut 2026-05-21) | Focus on being native backend, not wrapper. `loopscale-sdk` already ships 3 `MemoryAdapter` packages (2026-05-20) for that use case. |
| Recency × importance × relevance scoring | Deferred to v0.4a behind strategy interface | README v1 promised; locked 2026-05-21 — v0.1 ships additive REDACTED-style (production-tested). Multiplicative becomes opt-in strategy at v0.4a. |
| Demo `examples/chat-with-memory` eviction wiring via `createLocalMemory({ eviction })` | Deferred to follow-up cycle (paused 2026-05-31 via hotfix `b2909ff`) | F-T4.1-2 regression: when eviction is enabled AND `rememberTurn` calls `Promise.all([userScoped.remember, sessionScoped.remember])` in parallel, the `postRememberHook` + `CapacityBasedTrigger.fire` pipeline consumes user-scope rows even with scope size 0 (far below cap=10). Race-condition root cause; debugging deferred to a follow-up cycle. Core eviction WORKS via the SDK direct path (integration suite 67/67 PASS); the disabled wiring is consumer-demo-only. `/api/memory/eviction-status` route + `EvictionTab` UI + `forget({ hard })` opt-in remain shipped — they render the disabled hint correctly. `/test-chat-with-memory` Group H 3/3 PASS at API+SQL layer pre-hotfix; UI re-verification deferred to next /test-chat-with-memory run. |

### Competitive superiority matrix

How each roadmap item maps to a specific competitor weakness.

| Competitor | Their moat | Our attack | Roadmap item(s) |
|---|---|---|---|
| **REDACTED** ($24M) | Drop-in simplicity, vector-centric, large provider catalog | Same architecture + reflection + long-tail forgetting + REDACTED skill library + bi-temporal cloud + LoopZero-native default-on | 2, 5, 6, 7, 8, 3 |
| **REDACTED** ($10M) | Function-calling memory + sleep-time agents | Function-calling memory **without** agent-loop lock-in (we are primitive, not framework) | 4, 5 |
| **REDACTED/REDACTED** (YC W24) | Bi-temporal knowledge graph with audit | Bi-temporal in paid tier bundled with LoopScaleCloud (no a graph database operations for consumer) | 7 |
| **REDACTED** ($5.35M) | Hypothesis-of-mind / identity modeling | Multi-peer `attributed_to` **without** AGPL restriction (MIT) | 12 |
| **REDACTED** | Ontologies + poly-store | Typed domain ontologies without poly-store complexity | 15 |
| **REDACTED** | Procedural memory via prompt rewriting | Procedural skill library **with** automatic refactoring (, ships executable code not just prompts) | 8 |
| **REDACTED Memory** | Block composition with priority truncation | Three-scope tier model + reflection + skill library (their blocks have no identity, no procedural) | 1, 5, 8 |
| **Vector DBs** (REDACTED/REDACTED/REDACTED/etc.) | Multi-tenancy at scale | Real semantic memory primitives (extraction, consolidation, scoring, forgetting) on top of pgvector | 2, 5, 9 |

**Honesty discipline (Inquebrável Rule #3):**

- **No production claims** until v1.0 with benchmarks reproduced independently. The README's Status section is the authoritative declaration; never weaken it without a PR-level decision.
- **No `production-ready` badge** in the README or marketing — TheMemory is the explicit exception to the monorepo "production-ready" claim (2026-05-15 lock).
- **Roadmap moves backward via PR with one-line rationale.** Items don't disappear silently. Removed items appear as `Removed` with date and reason.

## Open questions for the contract design

**Lock before v0.0 contract ships:**

1. ~~**Multi-peer / `attributed_to` support.** REDACTED has the field as opt-in. Day-one for TheMemory?~~ **RESOLVED 2026-05-22:** deferred to v1.1 (roadmap Item 12). Rationale: keeps v0.0 contract minimal; no consumer asked for day-0; backward-compat path via optional column.
2. **`update()` semantics inside ADD-only.** REDACTED has `update()`; we hold the line. Edge case: should it ever exist? **RESOLVED 2026-05-22 → [ADR-0003](.claude/knowledge-base/adrs/ADR-0003-add-only-public-api.md):** ADD-only. No public `update()`. Mutation = `forget(id) + remember(newText)`. `history(memoryId)` exists for audit.
3. **Reflection trigger.** Background scheduler? Explicit call? Threshold-based? Shapes the storage layer. **RESOLVED 2026-05-22 → [ADR-0005](.claude/knowledge-base/adrs/ADR-0005-reflection-trigger.md):** Explicit-only at v0.0. `ReflectionPolicy` DIP declared; `ManualReflectionPolicy` is the only v0.0 impl. Threshold + sleep-time policies land at v0.4a (roadmap Item 5) behind the same DIP — zero contract change.
4. **Bi-temporal `t_valid` / `t_invalid` columns on local.** Always there (cloud exposes them), or schema differs? **RESOLVED 2026-05-22 → [ADR-0006](.claude/knowledge-base/adrs/ADR-0006-bi-temporal-local-schema.md):** Local schema HAS the columns from v0.1; local `recall()` does NOT accept `asOf` until v0.5+ backports (throws `BiTemporalNotSupportedLocally`). Cloud (v0.5) is the first to honor `asOf` in queries. Contract types are uniform across runtimes; divergence is a runtime error, not a type error.
5. **Entity store opt-out.** Doubles storage cost. Configurable flag `entityBoost: false`? **RESOLVED 2026-05-22 → [ADR-0007](.claude/knowledge-base/adrs/ADR-0007-entity-store-opt-out.md):** Constructor-level flag `MemoryConfig.entityBoost?: boolean` defaults to `true` (REDACTED parity). When `false`, no entity vector store instantiated; recall's entity-boost score component is zero.
6. **`LOOPZERO_API_KEY` reuse** — confirm with `loopscale-sdk` that cloud auth path is shared. **RESOLVED 2026-05-22 → [ADR-0009](.claude/knowledge-base/adrs/ADR-0009-cloud-auth-loopzero-api-key.md):** Reuse `LOOPZERO_API_KEY` env var with optional explicit `apiKey` constructor parameter override. No separate `THEMEMORY_API_KEY`. Matches the locked consolidation pattern per Cross-Project Rule 6 exception.

## Inviolable rules (from root and global)

1. **95% confidence gate.** Ask if uncertain. Especially load-bearing for loopmem — the 4 root overrides are documented because they came from confirming with the project owner explicitly, not from inference.
2. **Task completion gate.** Finish before starting a new task.
3. **Extreme honesty.** Admit ignorance. Surface risks. The single biggest honesty risk here is claiming production-ready before v1.0 + reproduced benchmarks.
4. **Git rules.** No `git checkout` or `git revert`. No direct work on `main`.
5. **TDD.** Tests before production code; bug fixes start with a regression test. Especially critical for the LLM-extraction pipeline — write the prompt-output assertion test first.
6. **Changelog discipline.** Every code change updates `CHANGELOG.md` (when created — does not exist yet).
7. **Don't reinvent.** `pgvector`, `pg`, `zod` for the schema layer. `loopscale-sdk`'s LLM client + `MemoryAdapter` for ecosystem reuse. REDACTED's two-stage pipeline is the proven shape — adopt, don't redesign.
8. **No emojis** in code, READMEs, CHANGELOGs, or CLAUDE.md files unless explicitly requested.

Full text: `<HOME>/.claude/CLAUDE.md`. Cross-project rules: `<HOME>/Projetos/getloopscale/CLAUDE.md`.

## When this file is wrong

The code (when it lands) and the README are authoritative. If this file disagrees with them, the code/README win — update this file via PR with a one-line rationale in the commit message.

**Locked items** require explicit strategic review:

- **Locked names** (npm package, license MIT exception, tier, memory tiers, API verbs, two runtimes, subpath exports) — root-level strategic review.
- **Voice and tone** — root-level strategic review per Voice and Tone section.
- **Three root overrides** (Cross-Project Rule 6 exception, Phase 1 scope, MIT license exception) — root-level strategic review.

Do not edit any of the above silently. Surface the conflict to the user first.
