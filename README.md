<div align="center">

<img src="https://getloopscale.com/logo.png" alt="LoopMem" width="128" height="128" />

# LoopMem

**Persistent memory for AI agents — remember, recall, forget, reflect.**

Give your agent long-term memory across users, sessions, and skills.
Drop-in TypeScript SDK. Postgres + pgvector. Works with any LLM.

[![License](https://img.shields.io/badge/license-Apache--2.0-7C3AED?style=flat-square)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tests](https://img.shields.io/badge/tests-1%2C500%2B%20passing-brightgreen?style=flat-square)](#testing)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Docker](https://img.shields.io/badge/docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](#docker)
[![MCP](https://img.shields.io/badge/MCP-4%20tools-FF6B35?style=flat-square)](#mcp-server)
[![OpenAPI](https://img.shields.io/badge/OpenAPI-3.1-6BA539?style=flat-square&logo=openapiinitiative&logoColor=white)](#rest-api)
[![Status](https://img.shields.io/badge/status-pre--release-orange?style=flat-square)](#status)

[Quickstart](#quickstart) · [Features](#features) · [API](#api) · [REST](#rest-api) · [MCP](#mcp-server) · [Docker](#docker) · [CLI](#cli) · [Architecture](#architecture) · [Contributing](#contributing)

**Part of [LoopScale](https://getloopscale.com) — the open platform for AI agents.** [Learn more →](https://getloopscale.com)

</div>

---

## Why LoopMem?

Most agents forget everything between sessions. LoopMem gives them persistent, scoped, searchable memory — so your agent can recall that Alice is vegetarian, that the last support ticket was about billing, or that the deploy script needs a `--force` flag on Tuesdays.

```ts
import { createLocalMemory, PgvectorStore } from 'loopmem';

const memory = await createLocalMemory({ vectorStore, embedder, llm });

// Your agent remembers
await memory.user('alice').remember('Prefers dark mode. Speaks Portuguese.');

// Your agent recalls
const facts = await memory.user('alice').recall('UI preferences');
// → [{ text: 'Prefers dark mode', score: 0.94 }]
```

**No vendor lock-in.** Runs on your Postgres. Uses your LLM key. Apache-2.0 licensed.

## Features

- **Three-tier scope** — `user` (cross-session) · `session` (conversation) · `agent` (procedural) + `skills` (code-as-skill library)
- **4-verb API** — `remember` · `recall` · `forget` · `reflect` — consistent across all tiers
- **Hybrid retrieval** — semantic (cosine) + BM25 (lexical) + entity boost with threshold gating
- **LLM fact extraction** — 8-phase pipeline extracts structured facts from free-form text
- **Bi-temporal queries** — `recall({ asOf })` for point-in-time memory snapshots
- **Multi-peer attribution** — track who said what with `{ attributedTo: 'bob' }`
- **Category filtering** — server-side `?category=` filter with btree index
- **Semantic recall cache** — near-duplicate queries reuse cached results (cosine similarity)
- **MMR diversification** — opt-in reranking for result diversity
- **Auth lifecycle** — bearer tokens, Stripe-shape API keys, OIDC bridge
- **Multi-tenant + RBAC** — workspace isolation (cross-tenant access is `404`, never `403`) + members/roles (`owner`/`admin`/`member`) with last-owner & anti-escalation guards — see [Multi-tenancy & RBAC](#multi-tenancy--rbac)
- **Three surfaces** — REST API (Hono + OpenAPI 3.1) · MCP server · CLI
- **OpenMemory drop-in** — `themory mcp --compat openmemory` serves the OpenMemory tool surface over SSE for Cursor / Claude Desktop / Windsurf / Cline
- **Selectable embedder** — `LOOPMEM_EMBEDDER=local` (on-device Xenova MiniLM) or `openai` (`text-embedding-3-small`, no on-device model)
- **Docker-ready** — distroless image < 200 MB with healthcheck
- **Observable** — 16 OpenTelemetry events + per-handler spans
- **Tested** — ~970 contract/unit tests + 540+ integration tests against real pgvector, across 270+ test files

## Quickstart

```bash
# 1. Install
npm install loopmem

# 2. Start Postgres + pgvector
docker run -d --name pgvector -e POSTGRES_USER=themem -e POSTGRES_PASSWORD=themem \
  -e POSTGRES_DB=themem -p 5432:5432 ankane/pgvector:v0.5.1

# 3. Configure
cp .env.example .env
# Set OPENAI_API_KEY (required) and THEMEMORY_API_KEY (optional, enables auth)

# 4. Apply schema
export LOOPMEM_PG_URI=postgresql://themem:themem@localhost:5432/themem
npm run db:push

# 5. Start
npx themory server
```

**Embedder selection** — set `LOOPMEM_EMBEDDER`:

- `local` (default) — Xenova MiniLM, 384-dim, no API key. Downloads the model on first use.
- `openai` — OpenAI `text-embedding-3-small`, 1536-dim. Requires `OPENAI_API_KEY`; needs no on-device model and makes no HuggingFace download. Recommended for server/Docker deployments.

The migration dimension follows the selected embedder, so set `LOOPMEM_EMBEDDER` before the first `db:push` / startup migration.

Try it:

```bash
# Write a memory
curl -X POST http://localhost:8080/v1/remember \
  -H "Content-Type: application/json" \
  -d '{"userId":"alice","text":"I drink espresso every morning"}'

# Query it
curl -X POST http://localhost:8080/v1/recall \
  -H "Content-Type: application/json" \
  -d '{"userId":"alice","query":"coffee"}'
```

## API

### Scopes

```ts
// User — persists across sessions
await memory.user('alice').remember('Allergic to peanuts');

// Session — scoped to a conversation
await memory.session('conv-42').remember('Discussed pricing tier B');

// Agent — learned procedures
await memory.agent('support-bot').remember('Check invoices before opening a refund');

// Skills — executable code snippets ()
await memory.skills('my-repo').add({
  description: 'Deploy to staging',
  code: 'sh("kubectl apply -f k8s/")',
  codeLanguage: 'typescript',
});
```

### Recall options

```ts
// Filter by category
await memory.user('alice').recall('preferences', { category: 'food' });

// Point-in-time query
await memory.user('alice').recall('address', { asOf: new Date('2025-01-15') });

// Filter by who said it
await memory.user('alice').recall('updates', { attributedTo: 'manager-bob' });

// Diversify results (MMR)
await memory.user('alice').recall('interests', { diversify: { lambda: 0.7 } });
```

## REST API

Built on [Hono](https://hono.dev) with auto-generated [OpenAPI 3.1](https://swagger.io/specification/) spec.

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/v1/remember` | Store a memory (LLM extracts facts) |
| `POST` | `/v1/recall` | Hybrid search |
| `POST` | `/v1/forget` | Soft or hard delete |
| `POST` | `/v1/reflect` | Consolidate episodic → semantic |
| `GET` | `/v1/scopes/:type/:id/memories` | List with `?category=` filter |
| `GET`/`POST`/`PATCH`/`DELETE` | `/v1/members` | Workspace member CRUD (role-gated: `admin`) |
| `GET` | `/v1/health` | Liveness (auth-exempt) |
| `GET` | `/v1/openapi.json` | Spec (auth-exempt) |

**Security** — Bearer auth (`THEMEMORY_API_KEY`), rate limiting (30 writes/min, 100 reads/min), CORS, 1 MB body cap, OIDC bridge for multi-tenant.

## Multi-tenancy & RBAC

Two orthogonal layers turn the single-tenant memory store into a multi-tenant, role-gated one. Both are enforced **server-side from the credential** — never from the request body.

### Slice 1 — Workspace isolation (the tenant boundary)

Every API key resolves to a `workspace`. The `AuthVerifier` resolves a `Principal { workspaceId, userId, role, scopes }` from the credential, and **every** persistence query is scoped by `principal.workspaceId`:

- **Where the workspace comes from** — the credential, never the body. The three memory tiers (`user` / `session` / `agent`) are partitions *within* a workspace; `workspace_id` is the outer tenant anchor.
- **How isolation is enforced** — app-level: a denormalized `workspace_id` column on every directly-queried table (`memories`, `entities`, `history`, `recall_cache`, …), composed first in every `WHERE`. The `memories` dedup index leads with `workspace_id` (the same fact under the same user in two workspaces is two distinct rows).
- **Cross-tenant access is `404`, never `403`** — a by-id `forget`/`GET` for another workspace's row reveals nothing (no existence leak); the row is invisible because the `workspace_id` filter excludes it.
- **Every surface is covered** — the primary 4-verb path (`remember`/`recall`/`forget`/`reflect`) **and** the opt-in recall-cache (key is workspace-prefixed `ws:<id>|…` → no cross-workspace hit), skill store, and eviction passes (COUNT + candidates + nearest-neighbor are workspace-bound) are all isolated.
- **Legacy bridge** — no credential / the env `THEMEMORY_API_KEY` collapses to a single `default` workspace, so existing single-tenant deployments keep working unchanged.

```ts
// SDK: bind a workspace; every scoped op below is isolated to it.
const wsA = memory.withWorkspace('acme');
await wsA.user('alice').remember('Prefers dark mode');
await wsA.user('alice').recall('UI preferences'); // only ever sees 'acme' rows
```

### Slice 2 — Members & roles (RBAC)

A workspace has members (`users` ↔ `workspace_users`, M:N) each holding one role: `owner` ⊇ `admin` ⊇ `member`.

- **Role resolution** — an API key *acts as* a member; its role is resolved by joining the key to its membership. **Default-deny:** a key with no membership row resolves to the least-privileged `member`, never `owner`.
- **Route gating** — management routes (`/v1/members`, `/v1/admin/keys`) require `requireRole('admin')` (401 precedes 403); the RAG verbs stay open to any member.
- **Last-owner invariant** — a workspace can **never lose its last owner**: demote/remove runs in a transaction with a workspace-wide `SELECT … FOR UPDATE` before the owner-count guard, so two concurrent demotions can't race to zero owners (the second returns `409`).
- **Anti-escalation** — an admin **cannot mint a key that outranks itself**: binding a key to a higher-ranked member is `403`, to a non-member `422`, to a lower/equal member `200`. A minted key carries the minter's `workspace_id`.
- **Fail-closed** — if the auth backend errors during role resolution, the request gets an explicit `503` — never a privileged default.

```bash
# Add a member by email (admin-gated). Creates the global user if new.
curl -X POST $BASE/v1/members \
  -H "Authorization: Bearer $ADMIN_KEY" -H "Content-Type: application/json" \
  -d '{"email":"bob@acme.com","role":"member"}'
# → 201 { "member": { "userId": "...", "email": "bob@acme.com", "role": "member", ... } }

# Promote to admin (last-owner-safe → 409 if it would orphan the workspace).
curl -X PATCH $BASE/v1/members/$USER_ID \
  -H "Authorization: Bearer $ADMIN_KEY" -H "Content-Type: application/json" \
  -d '{"role":"admin"}'

# Mint an API key bound to a member (anti-escalation: 403 if the target outranks you).
curl -X POST $BASE/v1/admin/keys \
  -H "Authorization: Bearer $ADMIN_KEY" -H "Content-Type: application/json" \
  -d '{"name":"bob-agent","scopes":["memory:read","memory:write"],"user_id":"'$USER_ID'"}'
# → 200 { "id": "apk-…", "secret": "loopscale_live_…" }  (secret shown once)
```

> **Pre-release breaking change.** `AuthVerifier` evolves from `verify(token): Promise<boolean>` ("is this key valid?") to resolving `resolvePrincipal(token): Promise<Principal | null>` ("whose key is this?") — the `Principal` carries `{ workspaceId, userId, role, scopes }`. `verify` stays during the migration window; custom verifier implementations should add `resolvePrincipal`.

> **Admin key management is deployment-level.** The `/v1/admin/keys/*` endpoints (gated by the `memory:admin` scope) manage keys at the deployment level; per-workspace member administration is the `/v1/members` surface above. Treat `memory:admin` as a deployment-operator privilege. The MCP transport currently binds the `default` workspace; per-workspace MCP is a tracked follow-up.

## Agent loops via MCP

Works with [Claude Code](https://claude.ai/claude-code), Claude Desktop, Cursor, and any [MCP](https://modelcontextprotocol.io)-compatible agent. The MCP server wires the **real** providers (`LocalTransformerEmbedder` + `OpenAILLM`) — there are **no stubs in production path**, so `OPENAI_API_KEY` is required at boot.

Add `themory` to your project-local `.mcp.json` (Claude Code reads this file from the repo root — see [`.mcp.json.example`](./.mcp.json.example)):

```json
{
  "mcpServers": {
    "themory": {
      "command": "npx",
      "args": ["loopmem", "mcp"],
      "env": {
        "LOOPMEM_PG_URI": "postgresql://themem:themem@localhost:5432/themem",
        "OPENAI_API_KEY": "sk-..."
      }
    }
  }
}
```

`OPENAI_BASE_URL` is honored for OpenAI-compatible gateways — e.g. point at OpenRouter with `OPENAI_BASE_URL=https://openrouter.ai/api/v1` to use the free local-embedder + an OpenRouter chat model.

**Tools:** `remember` · `recall` · `forget` · `reflect`
**Transports:** stdio (default) · streamable-HTTP (auto-selects when `THEMEMORY_API_KEY` is set)

#### streamable-HTTP over TLS (non-localhost binds — ADR-0015 #3)

When the MCP server must listen on a **non-localhost** host (e.g. so a container reaches it
over `host.docker.internal`), HTTPS is required. Pass a cert/key pair:

```bash
themory mcp --transport streamable-http --host 0.0.0.0 --port 18091 \
  --auth api-keys --tls-cert path/to/cert.pem --tls-key path/to/key.pem
```

Both flags are required together (one alone fails fast); binding a non-localhost host without
them is refused. A localhost bind stays plain HTTP. This is what the **loopscale-workspace**
local stack uses to front the host themory MCP from the containerized LoopScale MCP Gateway
(`make memory-up MODE=--mcp` — it runs `themory` from this repo's built `dist/`, so **rebuild
after updating to ≥ v0.25.0**: `npm run build`).

### OpenMemory-compatible mode

Run the server in OpenMemory drop-in mode so MCP clients already wired to the [OpenMemory MCP Server](https://github.com/vendor SDK/REDACTED/tree/main/openmemory) (Cursor, Claude Desktop, Windsurf, Cline) work unchanged:

```bash
themory mcp --compat openmemory      # or env LOOPMEM_MCP_COMPAT=openmemory
```

This exposes the OpenMemory tool surface — `add_memories` · `search_memory` · `list_memories` · `delete_memories` — as an alias over the native verbs, served over the OpenMemory SSE convention at `http://localhost:8765/{client}/sse/{user}` (`LOOPMEM_MCP_HTTP_PORT` overrides the port). Scope is taken from the URL path (`{user}`); per-user isolation holds across all four tools, including delete (a user can only delete their own memories). No new dependency — it reuses the MCP SDK's `SSEServerTransport`. The native `themory mcp` is unchanged.

## Docker

```bash
docker pull ghcr.io/getloopscale/themory:0.1.0-alpha

docker run -p 8080:8080 \
  -e LOOPMEM_PG_URI=postgres://... \
  -e OPENAI_API_KEY=sk-... \
  -e LOOPMEM_EMBEDDER=openai \
  ghcr.io/getloopscale/themory:0.1.0-alpha
```

> The currently published tag is `0.1.0-alpha`; release tags are published to GHCR by CI on each version tag. The default image bundles the local embedder (Xenova/ONNX) — set `LOOPMEM_EMBEDDER=openai` to use the OpenAI embedding API instead (no on-device model, no HuggingFace download at runtime).

Distroless Node 22 image, < 200 MB, Trivy-gated (zero CRITICAL/HIGH CVE), healthcheck built in. The image has no shell, so one-shot subcommands like `migrate` / `health` run by overriding the entrypoint to invoke Node directly:

```bash
# Apply migrations (or `health`) against the distroless image
docker run --rm --entrypoint /nodejs/bin/node \
  -e LOOPMEM_PG_URI=postgres://... \
  ghcr.io/getloopscale/themory:0.1.0-alpha /app/dist/agent-tools/cli.js migrate
```

## CI/CD

`publish.yml` — a thin caller of the shared reusable `loopscale/build-publish.yml` — runs on a
**self-hosted runner** (the `getloopscale` org's GitHub-hosted minutes are currently billing-blocked;
runner `loopscale-ci-loopmem`, cross-repo runbook in the `loopscale-data` workspace).

| Trigger | Channel | Result |
|---|---|---|
| push to `develop` | preview | `ghcr.io/getloopscale/themory:develop` (+ `:develop-<short>`) |
| semver tag `v*` | release | `ghcr.io/getloopscale/themory:<version>` — **cosign-signed + identity-pinned verify** + SBOM/SLSA (+ Docker Hub `getloopscale/themory` when `DOCKERHUB_TOKEN` is set) |
| manual dispatch | smoke | unsigned build |

Every build runs a **Trivy gate** (`severity: CRITICAL,HIGH`, `ignore-unfixed`, `exit-code: 1`,
SHA-pinned in the reusable): the job fails on any fixable CRITICAL/HIGH CVE in the image, so a
vulnerable image is never published. Exemptions go through [`.trivyignore`](./.trivyignore) with a
**mandatory sunset date** and justification — never a blanket ignore.

## CLI

```bash
themory server                      # Start REST API
themory mcp                         # Start MCP server (native verbs)
themory mcp --compat openmemory     # OpenMemory-compatible MCP server over SSE (port 8765)
themory migrate                     # Apply pending migrations
themory health --deep               # Probe embedder + LLM + DB

themory keys create --name app --scope memory:read,memory:write
themory keys list
themory keys revoke <id>
themory keys rotate <id>
```

## CLI verbs

The four memory verbs are first-class subcommands — `remember`, `recall`, `forget`, `reflect`:

```bash
themory remember 'Likes espresso' --user alice
themory recall 'coffee' --user alice --top-k 5
themory forget <id> --hard
themory reflect --user alice
```

### API Key Rotation

Zero-downtime key rotation in 3 steps:

```bash
# 1. Create a new key (old key still works)
themory keys create --name app-v2 --scope memory:read,memory:write

# 2. Update your consumer to use the new key
#    (set THEMEMORY_API_KEY in your app's environment)

# 3. Revoke the old key once consumers are migrated
themory keys revoke <old-key-id>
```

Both keys are valid simultaneously between steps 1 and 3 — no downtime window. For atomic rotation (create + revoke in one call), use `themory keys rotate <id>`.

## Architecture

```
src/
├── core/              Contracts + types (no I/O)
│   ├── dip/           13 DIP interfaces
│   ├── extraction/    8-phase write pipeline
│   └── retrieval/     9-step hybrid search
├── local/             Postgres + pgvector (15 migrations)
├── server/            Hono REST + auth + rate-limit + CORS
├── agent-tools/       MCP server (stdio + HTTP)
├── embedders/         Local transformer (MiniLM, 384-dim)
└── llms/              OpenAI-compatible client
```

**Write path:**
```
Text → Context → Retrieve existing → LLM extract → Embed → Dedup → Persist → Audit
```

**Search path:**
```
Query → Embed → Semantic ANN → BM25 → Entity boost → Score → Threshold → Format
```

## Testing

```bash
npm test                    # ~970 contract/unit tests
npm run test:integration    # 540+ integration tests (real pgvector)
npm run typecheck           # Zero errors
npm run lint                # Zero warnings
```

| Metric | Value |
|---|---|
| Contract / unit tests | ~970 passing |
| Test files | 270+ |
| Integration tests | 540+ (against `ankane/pgvector:v0.5.1`) |
| Source lines | ~20,000 |
| DIP interfaces | 13 |
| Migrations | 18 |

## Comparison

How LoopMem positions against direct alternatives in the agent-memory space:

| | **LoopMem** | REDACTED (`vendor SDK`) | REDACTED (ex-REDACTED) | REDACTED / REDACTED |
|---|---|---|---|---|
| Open source | ✅ Apache-2.0 | ✅ Apache-2.0 | ✅ Apache-2.0 | ✅ Apache-2.0 |
| Self-hosted | ✅ | ✅ | ✅ | ✅ |
| Primary language | **TypeScript** | Python | Python | Python |
| Default vector store | Postgres + pgvector | REDACTED (pgvector optional) | Postgres + pgvector | a graph database (graph) |
| Memory model | `user` · `session` · `agent` · `skills`, inside a **workspace** | `user`/`agent`/`run` filters | core / recall / archival blocks | episodes → temporal graph |
| Hybrid retrieval | ✅ semantic + BM25 + entity | ✅ semantic + BM25 + entity | ✅ vector + full-text | ✅ semantic + BM25 + graph |
| Bi-temporal `asOf` | ✅ `recall({ asOf })` | ❌ ¹ | ❔ n/d | ✅ |
| Procedural / skill memory | ✅ code-as-skill library | partial · summarized text | ❌ | ❌ |
| Read-side recall cache | ✅ query-embedding cosine | ❌ | ❌ | ❌ |
| MCP memory server | ✅ 4 tools | partial · plugin, not core lib ⁴ | ❌ host/client only ³ | ✅ |
| REST API | ✅ Hono + OpenAPI 3.1 | partial · OpenMemory server ⁴ | ✅ | ❌ engine lib ⁵ |
| Multi-tenant isolation | ✅ workspace · 404 cross-tenant | Cloud-only ⁴ | Cloud-only ² | Cloud-only ⁵ |
| Role-based access control | ✅ owner / admin / member | ❌ (Platform) ⁴ | Cloud-only ² | ❌ (REDACTED Cloud) ⁵ |
| API-key auth (hashed at rest) | ✅ SHA-256 | partial ⁴ | ✅ bearer / password | ❌ ⁵ |

<sub>Best-effort capability comparison from each project's public repo + docs as of June 2026 — **open-source surfaces only** (vendors' hosted tiers differ) and **not a performance benchmark**. ✅ = present in the OSS project · ❌ = absent · partial = qualified · `Cloud-only` = exists only in the proprietary managed tier · `❔ n/d` = could not verify in source/docs. LoopMem tracks feature parity with managed memory APIs while keeping your data — **and your authorization layer** — on infrastructure you own: the differentiator is a complete `owner`/`admin`/`member` model with workspace isolation (cross-tenant access is `404`, an admin can't mint a key that outranks itself, a workspace can't lose its last owner) running on **your** Postgres in TypeScript, where the others gate equivalent tenancy/RBAC to their hosted tiers. LoopMem itself is still **pre-release** — see [Status](#status).
<br>¹ REDACTED removed its graph store + temporal columns in the v3 algorithm ([migration doc](https://docs.REDACTED.ai/migration/oss-v2-to-v3)).
² REDACTED self-hosting is single-user; RBAC + multi-tenancy are REDACTED Cloud ([RBAC docs](https://docs.REDACTED.com/guides/cloud/rbac/), [self-host gap #2887](https://github.com/REDACTED-ai/REDACTED/issues/2887)).
³ REDACTED consumes MCP servers as a host; it is not itself a memory-tools MCP server in core.
⁴ REDACTED's importable core (`vendor SDK`) is an in-process library; REST + API-key auth live in the separate OpenMemory server, and multi-tenancy/RBAC in the hosted REDACTED Platform.
⁵ REDACTED cells reflect the open-source REDACTED engine; the hosted API, auth, multi-tenancy, and RBAC are REDACTED Cloud.
<br>Sources: [REDACTED](https://github.com/vendor SDK/REDACTED) · [REDACTED](https://github.com/REDACTED-ai/REDACTED) · [REDACTED](https://github.com/REDACTED/REDACTED) repos + docs. Spot an error? Open a PR.</sub>

## Roadmap

| Version | Milestone | Status |
|---|---|---|
| v0.1 | Core + local runtime | **Shipped** |
| v0.3 | MCP agent tools | **Shipped** |
| v0.4 | Reflection + forgetting pipelines | **Shipped** |
| v0.6 | Skill library | **Shipped** |
| v0.7 | Episodic → semantic distillation | **Shipped** |
| v1.1 | Multi-peer + bi-temporal | **Shipped** |
| v1.5 | Semantic recall cache | **Shipped** |
| v0.5 | OpenMemory MCP-shape compatibility (drop-in over SSE) | **Shipped** |
| v0.6 | Selectable embedder (`LOOPMEM_EMBEDDER` local / OpenAI) | **Shipped** |
| v1.0 | Contract stable / production-ready | In progress |
| — | Agentic tool-use + injection/command safety sandbox | Planned (post-P0) |
| — | Layered config + `themory config` subcommand | Planned (post-P0) |
| — | Optional cross-encoder reranker (`Reranker` DIP) | Planned (post-P0) |
| — | Embedder registry + additional providers | Planned (post-P0) |
| v2.0 | Adaptive retrieval + graph backend | Planned |

## Status

> **Pre-release.** Feature-complete for the core use case. Validated across 107 end-to-end scenarios (REST, MCP, CLI, browser). Not yet published to npm. The internal dogfood-usage evidence gate is satisfied; the `production-ready` label remains gated on one item — an independent reproduction of the v0.8 benchmark.

## Contributing

```bash
git clone https://github.com/getloopscale/loop-mem.git
cd loopmem
npm install
docker compose up -d pgvector
npm test
```

We welcome issues, PRs, and feedback. See [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines.

## License

[Apache-2.0](./LICENSE) — [getloopscale.com](https://getloopscale.com)

<div align="center">

[![Discord](https://img.shields.io/badge/Discord-join-5865F2?style=flat-square&logo=discord&logoColor=white)](https://discord.getloopscale.com/)
[![X](https://img.shields.io/badge/X-@getloopscale-000000?style=flat-square&logo=x&logoColor=white)](https://x.com/getloopscale)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-getloopscale-0A66C2?style=flat-square&logo=linkedin&logoColor=white)](https://linkedin.com/company/getloopscale)

</div>
