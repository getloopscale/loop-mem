# TheMemory · Chat that remembers — professional demo

A Next.js 15 chat app that combines all three OSS products of the getloopscale
ecosystem to demonstrate **persistent semantic memory in an agent loop**,
**code-as-skill procedural memory**, **session vs user scoping**, and the
**audit-trail invariant** — all live, side-by-side with the agent itself:

- **`loopscale-sdk`** — agent harness (`Agent.create` + streaming `Run`)
- **`loopmem`** — four Scope tiers (`User` / `Session` / `Agent` /
  `Repo` for skills) + reflection (v0.4a) + code-as-skill procedural memory
  (v0.6 / v0.6.1) + ADD-only semantics + bi-runtime (in-memory + pgvector)
- **`@getloopscale/ui`** — `ChatThread`, `ChatMessage`, `Card`, `Button`, theme
  system, tabbed sidebar primitives

The chat surface lets you talk to an agent that **remembers facts across
sessions** AND **lets you build a per-repo skill library** consumed by code
agents. The right-side panel surfaces every layer the system exposes.

## What's demonstrated

| Layer | Tab | API verbs in play | What you can do |
|---|---|---|---|
| **User scope** (long-lived, cross-session) | `User` | `memory.user(id).remember/recall/forget/reflect/history/getAll` | Watch facts about you accumulate. Refresh — they stay. Manually fire reflection to consolidate noise into higher-order facts. Inspect any fact's history. |
| **Session scope** (mid-lived, this conversation) | `Session` | `memory.session(id).remember/recall/getAll` | See which facts the agent stored ONLY for this conversation. Open a new session (top-right button) to confirm isolation. |
| **Repo scope / Skills** (v0.6, per-repo procedural memory) | `Skills` | `memory.skills(repoId).add/recall/consolidate/forget` | Add code snippets as skills. Recall by semantic query. Run the 4-phase consolidate orchestrator to derive higher-order skills with `derived_from` provenance + supersession chains. |
| **History / audit trail** | `History` | `memory.history(memoryId)` | Click the history icon on any memory in User/Session tabs. See every `remember` / `forget` / `reflect` event that touched it. ADD-only in action. |

## How it wires together

```
┌────────────────────────────────────────────────────────────────────────┐
│ Browser — ChatSurface + tabbed MemorySidebar (User/Session/Skills/    │
│                                                History)                │
└─────────────────────┬──────────────────────────────────────────────────┘
                      │ POST /api/chat { userId, sessionId, message }
                      ▼
┌────────────────────────────────────────────────────────────────────────┐
│ Next.js route handlers (server-only)                                   │
│                                                                        │
│   ┌──────────────────────────────────────────────────────────────┐    │
│   │ /api/chat  · loopscale-sdk Agent.create({ systemPrompt })     │    │
│   │   resolver → memory.user(id).recall + memory.session(id).    │    │
│   │              recall (parallel) → <memory-context> with       │    │
│   │              <user-facts> + <session-facts>                  │    │
│   │   after wait → memory.user(id).remember + memory.session     │    │
│   │              (id).remember (parallel) + threshold-based      │    │
│   │              memory.reflect()                                │    │
│   ├──────────────────────────────────────────────────────────────┤    │
│   │ /api/memory/recall          · user scope recall              │    │
│   │ /api/memory/forget          · user scope forget              │    │
│   │ /api/memory/reflect         · manual reflection trigger      │    │
│   │ /api/memory/session         · session scope recall           │    │
│   │ /api/memory/history         · audit trail viewer             │    │
│   │ /api/memory/reflections     · list derived rows + provenance │    │
│   │ /api/skills (GET/POST)      · recall + add (RepoScope)       │    │
│   │ /api/skills/consolidate     · 4-phase orchestrator           │    │
│   │ /api/skills/forget          · scope-isolated forget          │    │
│   │ /api/info                   · backend + threshold metadata   │    │
│   └──────────────────────────────────────────────────────────────┘    │
└────────────────────────────────────────────────────────────────────────┘
```

## Backend auto-detect

The demo boots **in-memory by default** (zero infra). Set `LOOPMEM_PG_URI`
and it transparently swaps to `PgvectorStore` + runs migrations on boot —
the same contract, persisted state, cross-restart survival. The badge in
the sidebar header shows which runtime is active.

## Backend modes (adapter selection)

The demo supports 3 adapter modes selected by `LOOPMEM_DEMO_BACKEND`. The
sidebar header shows the active mode next to the persistence badge.

| Mode | Embedder | LLM | Network | Dim |
|---|---|---|---|---|
| `stub` | `DeterministicStubEmbedder` (hash-based) | `DeterministicStubLLM` (canned response) | none | 1536 |
| `openai` (default) | `OpenAIEmbedder` (`text-embedding-3-small`) | `OpenAILLM` (`gpt-4o-mini`) | OpenAI API | 1536 |
| `local-openrouter` | `LocalTransformerEmbedder` (Xenova MiniLM, local Wasm) | `OpenAILLM` routed via `OPENAI_BASE_URL` | OpenRouter for chat; LOCAL for embed | 384 |

Selection precedence (per ADR D6):

1. `LOOPMEM_DEMO_BACKEND` — canonical signal (values: `stub`, `openai`, `local-openrouter`)
2. Legacy `LOOPMEM_USE_STUB_ADAPTERS=1` → `stub` (sunset 2026-09-01)
3. Default → `openai`

Unknown `LOOPMEM_DEMO_BACKEND` values (e.g., underscore typo `local_openrouter`)
throw an explicit error at boot listing the 3 valid values — silent fallthrough
would mislead the operator about which mode actually loaded (per EC-11
absorption of plan v1.1).

### OpenRouter recipe — `local-openrouter` mode

Use this mode when you have an OpenRouter key (`sk-or-v1-...`) but NO OpenAI
key. Chat completions route through OpenRouter; embeddings run locally via
Wasm (OpenRouter does not proxy `/v1/embeddings`).

```bash
# in .env.local (or .env):
OPENAI_API_KEY=sk-or-v1-...your-openrouter-key
OPENAI_BASE_URL=https://openrouter.ai/api/v1
LOOPMEM_DEMO_BACKEND=local-openrouter
LOOPMEM_PG_URI=postgresql://themem:themem@localhost:5432/themem
```

The OpenAI Node SDK natively reads `OPENAI_BASE_URL` env var (verified at
`node_modules/openai/index.mjs:46`) — no SDK code change required for
OpenRouter chat routing.

### First-use embedder cache (`local-openrouter` mode)

The first `embed()` call downloads the Xenova/all-MiniLM-L6-v2 ONNX model
(~22 MB) from `huggingface.co/Xenova/all-MiniLM-L6-v2` and caches it under
`~/.cache/transformers-js/`. Requires internet at warmup; subsequent calls
are offline. CI environments without internet must warm the cache OR accept
the one-time network cost on first run.

### Destructive dim change caveat (UPDATED — plan v1.2 ADR D3 + EC-B amendment)

If you previously ran with `LOOPMEM_DEMO_BACKEND=openai` (1536-dim
embeddings persisted) and switch to `local-openrouter` (384-dim), the
next demo boot calls `runMigrations(pool, { embeddingDim: 384 })`
which executes a destructive sequence inside a single atomic
transaction (`BEGIN/COMMIT/ROLLBACK`):

```sql
DROP INDEX IF EXISTS memories_embedding_hnsw_idx;
DROP INDEX IF EXISTS entities_embedding_hnsw_idx;
DELETE FROM memories;     -- + cascade collateral, see below
DELETE FROM entities;     -- + cascade collateral, see below
ALTER TABLE memories ALTER COLUMN embedding TYPE vector(384);
ALTER TABLE entities ALTER COLUMN embedding TYPE vector(384);
CREATE INDEX memories_embedding_hnsw_idx ON memories USING hnsw (embedding vector_cosine_ops);
CREATE INDEX entities_embedding_hnsw_idx ON entities USING hnsw (embedding vector_cosine_ops);
```

**Cascade collateral (full data-loss envelope):**

The `DELETE FROM memories` triggers the following FK cascades from
`src/local/migrations/0000_crazy_mimic.sql`:

1. **`history` table** — `ON DELETE CASCADE` — the **entire history
   audit trail is wiped**. Provenance for every past memory mutation
   is gone.
2. **`consolidation_history.kept_memory_id`** — `ON DELETE SET NULL` —
   v0.7 distillation provenance pointers nullified; consolidation
   audit rows survive but lose the FK back to the (now-deleted)
   `kept_memory`.
3. **`memories.superseded_by`** self-FK — `ON DELETE SET NULL` —
   v0.6 REDACTED skill supersession chains broken; supersession
   pointers nullified.

The pgvector ALTER recipe locked in plan v1.0/v1.1 ADR D3 (`USING NULL`)
was empirically rejected by the live `NOT NULL` constraint on the
embedding column; plan v1.2 amendment documents the substitution.

**Operator action required before flipping modes:** either start with
a fresh DB (drop schema + recreate) or accept the entire `memories`
+ `entities` + `history` table wipe + the two SET NULL effects on
`consolidation_history` + `superseded_by`.

## Quick start

Prerequisites: **Node ≥ 22.12** (SDK requirement). The repo uses nvm — run
`nvm use` from this directory if you have it installed.

```bash
cd examples/chat-with-memory
cp .env.example .env
# Edit .env: set OPENAI_API_KEY + LOOPZERO_API_KEY

npm install
npm run dev
# → http://localhost:3000
```

## Required env

| Var | What it powers | Where to get it |
|---|---|---|
| `OPENAI_API_KEY` | Embeddings (`text-embedding-3-small`) + extraction LLM (`gpt-4o-mini`) inside loopmem | [platform.openai.com](https://platform.openai.com) |
| `LOOPZERO_API_KEY` | `loopscale-sdk` `Agent.create()` — the agent loop itself | [getloopscale.com](https://getloopscale.com) (public beta) |

## Optional env

| Var | Default | What it does |
|---|---|---|
| `NEXT_PUBLIC_AGENT_MODEL_ID` | `composer-2` | Model id passed to `Agent.create` |
| `LOOPMEM_REFLECTION_THRESHOLD` | `10` | Auto-fire `memory.reflect()` every N turns. Set `0` to disable |
| `LOOPMEM_PG_URI` | _(unset)_ | When set, swap `InMemoryVectorStore` → `PgvectorStore` + run migrations automatically |
| `LOOPMEM_EVICTION_DEMO` | _(unset)_ | When set to `1` AND `LOOPMEM_PG_URI` is set, opt in to the v0.4b capacity-trigger eviction pipeline (`maxMemoriesPerScope: 10` — low cap chosen so a normal demo session triggers eviction). The `Eviction` tab surfaces live state. Strict equality with `1` (POSIX convention); other truthy values are ignored. |
| `LOOPMEM_USE_STUB_ADAPTERS` | _(unset)_ | _Legacy — superseded by `LOOPMEM_DEMO_BACKEND=stub` (sunset 2026-09-01)._ When set to `1`, swap `OpenAIEmbedder` + `OpenAILLM` for `DeterministicStubEmbedder` + `DeterministicStubLLM` from `loopmem/embedders/stub` + `loopmem/llms/stub`. Useful when OpenAI quota is exhausted OR for offline/CI runs requiring 100% reproducible adapter behavior. Strict equality with `1`. Note: the demo singleton is read at first request — set the var before `npm run dev` (Next.js dev mode does not re-read env mid-session). |
| `LOOPMEM_DEMO_BACKEND` | _(unset → `openai`)_ | Canonical adapter selector. Values: `stub`, `openai`, `local-openrouter`. See **Backend modes** section above. Unknown values throw at boot. |
| `OPENAI_BASE_URL` | _(unset → `https://api.openai.com/v1`)_ | Override OpenAI SDK base URL — set to `https://openrouter.ai/api/v1` for OpenRouter routing. Read natively by the OpenAI Node SDK. |

## Distillation tab — v0.7 ConflictResolutionPolicy demo

The `Distillation` tab (6th tab, after `Eviction`) wires the v0.7 episodic→semantic distillation pipeline into the demo. Pick one of 3 conflict-resolution policies, click `Distill now`, and watch the `consolidation_history` audit table populate.

**Policies** (per ADR D2 of the v0.7 SDK cycle):

- **Noop (DEFAULT)** — returns empty array; preserves ADD-only invariant (matches the SDK's silent default behavior).
- **Last-Write-Wins** — deterministic: picks the most recent `created_at` per cluster; ties broken by lexicographic-DESC `memory_id` (EC-1 absorbed for batch-persist scenarios).
- **LLM-Judged-Merge** — one LLM call per cluster via the OpenAI adapter; emits 4 OTel counters (`distillation.consolidation.{kept,rejected,abstain,cluster_too_large}`).

**HTTP contract:**

- `POST /api/memory/distill` — body `{userId, policy}`; returns `{derivedMemoriesCreated, reason, invocationId}`. Validates the policy enum **before** invoking the factory (EC-3 absorbed → 400, not 500). Returns `422 { code: 'OPENAI_API_KEY_MISSING' }` when LJM + no key (EC-B / Rule 3: no silent fallback). Returns `422 { code: 'STUB_LLM_NOT_USABLE_FOR_LJM' }` when LJM + `LOOPMEM_USE_STUB_ADAPTERS=1` (EC-1 absorbed; stub returns empty `{}` → policy would abstain silently).
- `GET /api/memory/consolidation-history?userId=...&limit=N&offset=M` — paginates (default 50, max 200); returns `{rows, total}` ordered by `created_at DESC`.

**Operator walk-through** (after `npm run dev`):

1. Seed two contradictory memories via chat: "I like oat milk in coffee" → wait → "Actually I switched back to whole milk".
2. Click the `Distillation` tab.
3. Pick `last-write-wins` → click `Distill now`.
4. Watch the result: the older fact's row gets `t_invalid = NOW()` (visible by re-querying); the `Consolidation history` panel below shows the new audit row with `policy_name=last-write-wins`, `kept_memory_id` pointing at the newer fact, `rejected_memory_ids` listing the older.

**EC-7 (idempotency expectation):** every `Distill now` click writes new `consolidation_history` rows by design (matches v0.7 SDK T2.1 contract; no client-side dedup). The audit-history list paginates so the UI never tries to render thousands of rows.

**EC-8 (post-GDPR orphan audit rows):** when a memory is hard-deleted via `forget(memId, { hard: true })`, the v0.7 SDK migration 0007 declares `ON DELETE SET NULL` on `consolidation_history.kept_memory_id`. The audit row is preserved in DB (regulatory) but excluded from the `Distillation` tab view because the route uses `INNER JOIN memories ON ch.kept_memory_id = m.id`. Operators can query raw SQL for orphan audit rows:

```sql
SELECT * FROM consolidation_history WHERE kept_memory_id IS NULL ORDER BY created_at DESC;
```

A future cycle can add a separate `/api/memory/consolidation-history/orphans` view if needed.

**UI verification status:** automated UI scenarios for the `Distillation` tab are BLOCKED-pending-Chrome-MCP-lift per the existing `F-T4.1-1` note in CHANGELOG. The HTTP-layer integration test at `tests/integration/examples/chat-with-memory-distillation.test.ts` (9 scenarios) is the load-bearing regression guard.

@see plan `.claude/knowledge-base/plans/examples-chat-with-memory-v0-7-distillation-plan.md` + v0.7 SDK commit `7dc06f9` (shipped 2026-06-01).

## Walk-through

1. **Send a few messages.** Tell it your name and something you're working
   on. Watch the **User** tab populate with extracted facts; watch the
   **Session** tab populate IN PARALLEL with the same facts scoped to this
   conversation.

2. **Open a new session** (button top-right). User-tab facts persist;
   Session-tab is empty. Same model, same OpenAI key — different scope.

3. **Refresh the page.** Browser state is wiped. Ask "What am I working on?"
   The agent answers because the `systemPromptResolver` pulled your User
   facts into `<memory-context>`.

4. **Inspect history.** Click the history icon on any User/Session fact.
   The History tab opens and shows every event that touched that memory
   id. (In-memory backend has no HistoryManager wired by default — see the
   tab's note. Wire a `DrizzleHistoryManager` with the pgvector backend
   to see real chains.)

5. **Add a skill.** Switch to the **Skills** tab. Add a code snippet with
   a description like _"retry HTTP fetch with exponential backoff"_. Add a
   semantically-similar second skill (e.g. _"axios-based retry with backoff"_).
   Hit **Consolidate** — the 4-phase orchestrator clusters both, produces a
   derived skill, and surfaces `derived_from` pointing at both source ids
   plus the supersession marker on the originals.

6. **Test scope isolation.** Change the `repoId` to something else (e.g.
   `repo-other`). The skill list resets. Try the same forget on a foreign
   skill id (it'll 404 — `MemoryNotFound`, information-leak-safe per
   v0.6.1 T4.1 EC-2).

7. **Watch the reflection stat.** The top bar tracks
   `writes-since-last-reflection / threshold`. When it crosses the
   threshold, a banner flashes "reflect() fired" and the derived row
   appears in the User tab on the next reload.

## Persistent storage (real pgvector)

```bash
# from the monorepo root:
docker compose up -d pgvector
# in examples/chat-with-memory/.env:
LOOPMEM_PG_URI=postgresql://postgres:postgres@localhost:5432/postgres
npm run dev
```

Migrations run automatically on boot. The badge in the sidebar header
will turn green and read `pgvector`. Memories now survive `npm run dev`
restarts AND can be inspected directly via `psql`.

## Layout

```
examples/chat-with-memory/
├── app/
│   ├── api/
│   │   ├── chat/route.ts            # POST → SSE stream + reflection event
│   │   ├── info/route.ts            # GET backend metadata
│   │   ├── memory/
│   │   │   ├── recall/route.ts      # GET ?userId&q&limit
│   │   │   ├── forget/route.ts      # POST { userId, id }
│   │   │   ├── reflect/route.ts     # POST { userId }
│   │   │   ├── session/route.ts     # GET ?sessionId&q&limit  ← NEW
│   │   │   ├── history/route.ts     # GET ?memoryId           ← NEW
│   │   │   └── reflections/route.ts # GET ?userId             ← NEW
│   │   └── skills/                  # ← NEW (v0.6 RepoScope)
│   │       ├── route.ts             # GET (recall) + POST (add)
│   │       ├── consolidate/route.ts # POST { repoId }
│   │       └── forget/route.ts      # POST { repoId, skillId }
│   ├── layout.tsx
│   └── page.tsx
├── components/
│   ├── chat-surface.tsx             # ChatThread + composer + session control
│   ├── memory-sidebar.tsx           # tabbed orchestrator (User/Session/Skills/History)
│   └── memory-tabs/                 # ← NEW
│       ├── user-tab.tsx
│       ├── session-tab.tsx
│       ├── skills-tab.tsx
│       └── history-tab.tsx
├── lib/
│   ├── agent.ts                     # lazy SDKAgent per (userId, sessionId)
│   ├── memory.ts                    # backend auto-detect; imports Embedder + LLM DIPs
│   │                                #   from loopmem/embedders/openai
│   │                                #   + loopmem/llms/openai (adapters-cycle-2)
│   └── loopmem-plugin.ts         # systemPromptResolver + rememberTurn (dual-scope)
└── README.md
```

## Notes on the integration

- **Dual-scope writes.** Every chat turn writes the same conversation into
  the User scope (long-lived) AND the Session scope (this conversation only).
  The two-stage extraction pipeline runs twice — independently per scope —
  per ADR-0003 (ADD-only).

- **RepoScope is the 4th tier (ADR-0010).** Exposed ONLY through
  `memory.skills(repoId)`. Maps to the `agent_id` column internally per
  EC-4. The Skills tab demonstrates per-repo isolation, derived_from
  provenance, and the v0.6.1 T1.2 `hashFact(description)` collision
  invariant — you'll see the 409 surface if you try to add two skills
  with the same description.

- **Why not `kind: "memory"` plugin?** `loopscale-sdk` v1.3.0's published
  `.d.ts` references a `MemoryProviderFactory` type alias not exported.
  Wired via the SDK's stable `systemPromptResolver` lever + server-side
  `rememberTurn()` after `run.wait()`. Same observable behaviour.

- **Why `userId` in localStorage and `sessionId` in sessionStorage?**
  Demo, not auth. Per-tab session model matches the Scope semantics: open
  a new tab → fresh session_id. Production deployments should derive
  `userId` from real auth (NextAuth, Clerk) and `sessionId` from your
  conversation-thread model.

- **Why `clusterThreshold = 0.6` in the Skills consolidate route?** The
  core `ConsolidateOptions.clusterThreshold` default is `0.85` — calibrated
  to favor precision against typical embedding pairs. Real OpenAI
  `text-embedding-3-small` vectors for natural-language skill descriptions
  sit around 0.65-0.78 (empirical), so the demo lowers the threshold to
  `0.6` to make the showcase observable. Production users should leave the
  `0.85` default OR tune empirically against their corpus + benchmarks
  (NOT against ad-hoc demo descriptions). See `app/api/skills/consolidate/
  route.ts` `DEMO_DEFAULT_CLUSTER_THRESHOLD` for the call-site rationale.

- **Why `writeCounts` lives on `globalThis`?** Same pattern as the memory
  singleton in `lib/memory.ts` (`globalThis._themory_demo_singleton`).
  Next.js dev-mode HMR rebuilds modules on file changes, which would reset
  a module-scoped `Map` and skip the reflection-threshold trigger between
  edits. Lifting the counter to `globalThis._themory_demo_writeCounts`
  shares state across HMR rebuilds within the same Node process.
  Production deployments should prefer `ThresholdReflectionPolicy` (v0.4a),
  which persists the counter in the `reflection_counters` Postgres table
  for cross-process durability.

- **TheMemory is pre-release.** Resolved via `file:../..` workspace link
  from this `package.json`. `npm publish` is a v1.0 milestone gated by
  `/dogfood` per `dogfood-golden-rule.md`.
