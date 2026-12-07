<div align="center">

<img src="./assets/banner.svg" alt="LoopMem — the memory layer for AI agents" width="840" />

**Persistent and multi-tenant — your agents remember facts, conversations, and _executable skills_ across every user and session, on your own Postgres.**

`remember` · `recall` · `forget` · `reflect` — one TypeScript SDK, one REST API, one MCP server.
Works with any LLM. No graph DB. No lock-in.

[![License](https://img.shields.io/badge/license-proprietary-7C3AED?style=flat-square)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tests](https://img.shields.io/badge/tests-1%2C500%2B%20passing-brightgreen?style=flat-square)](#testing)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Docker](https://img.shields.io/badge/docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](#docker)
[![MCP](https://img.shields.io/badge/MCP-4%20tools-FF6B35?style=flat-square)](#agent-loops-via-mcp)
[![OpenAPI](https://img.shields.io/badge/OpenAPI-3.1-6BA539?style=flat-square&logo=openapiinitiative&logoColor=white)](#rest-api)
[![Status](https://img.shields.io/badge/status-pre--release-orange?style=flat-square)](#status)

**English** · [Português (BR)](./README.pt-BR.md)

**Part of [LoopScale](https://getloopscale.com) — the open platform for AI agents.** [Learn more →](https://getloopscale.com)

</div>

---

## Contents

**Start here** — [Why](#why-loopmem) · [Requirements](#requirements) · [Quickstart](#quickstart) · [Features](#features)

**Use it** — [SDK](#api) · [REST API](#rest-api) · [MCP](#agent-loops-via-mcp) · [CLI](#cli) · [Docker](#docker)

**Operate it** — [Multi-tenancy & RBAC](#multi-tenancy--rbac) · [CI/CD](#cicd) · [Architecture](#architecture) · [Testing](#testing)

**Decide** — [What's distinctive](#whats-distinctive) · [Roadmap](#roadmap) · [Status](#status) · [Support](#support) · [Contributing](#contributing) · [License](#license)

**Deeper documentation** — this README is the tour; these are the manuals:

| Document | What it covers |
|---|---|
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Layer boundaries, the DIP ports, write and search pipelines |
| [`docs/RUNBOOK.md`](./docs/RUNBOOK.md) | Deployment, migrations, key rotation, incident response |
| [`docs/EVALUATION.md`](./docs/EVALUATION.md) | How retrieval quality is measured, and against what |
| [`docs/adrs/`](./docs/adrs/) | Architecture decision records |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) · [`SECURITY.md`](./SECURITY.md) · [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md) | Contribution flow, vulnerability reporting, community rules |

---

## Why LoopMem?

**Every session starts from zero.** Your agent re-asks what the user already told it, forgets the
last support ticket, relearns the same procedure. LoopMem gives it **persistent, scoped,
searchable memory** in four verbs: `remember` · `recall` · `forget` · `reflect`.

So your agent can recall that Alice is vegetarian, that the last ticket was about billing, or that
the deploy script needs a `--force` flag on Tuesdays — across users, sessions, and even as
**reusable executable skills**.

- **Runs on your infra** — plain Postgres + pgvector, your LLM key. No graph DB, no vendor lock-in.
- **Three ways to plug in** — TypeScript SDK, REST API (OpenAPI 3.1), or MCP server (works with Claude, Cursor, and any MCP agent).
- **Multi-tenant from day one** — workspace isolation + `owner`/`admin`/`member` RBAC, in the **free** package (not a paid tier).

```ts
import { createLocalMemory, PgvectorStore } from 'loopmem';

const memory = await createLocalMemory({ vectorStore, embedder, llm });

// Your agent remembers
await memory.user('alice').remember('Prefers dark mode. Speaks Portuguese.');

// Your agent recalls
const facts = await memory.user('alice').recall('UI preferences');
// → [{ text: 'Prefers dark mode', score: 0.94 }]
```

## Features

For exact application records, contextual evidence, and asynchronous session extraction, see
[Memory semantics and session lifecycle](docs/memory-semantics.md),
[durable worker operations](docs/memory-jobs.md), and the
[runnable wishlist example](examples/wishlist/README.md).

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
- **OpenMemory drop-in** — `loopmem mcp --compat openmemory` serves the OpenMemory tool surface over SSE for Cursor / Claude Desktop / Windsurf / Cline
- **Selectable embedder** — `LOOPMEM_EMBEDDER=local` (on-device Xenova MiniLM) or `openai` (`text-embedding-3-small`, no on-device model)
- **Docker-ready** — distroless image (~170 MB compressed / ~541 MB uncompressed on disk) with healthcheck
- **Observable** — 56 typed OpenTelemetry events + per-handler spans
- **Tested** — ~970 contract/unit tests + 540+ integration tests against real pgvector, across 400+ test files

## Requirements

| | Version | Why |
|---|---|---|
| Node.js | ≥ 20 | Runtime |
| PostgreSQL | ≥ 14 with [`pgvector`](https://github.com/pgvector/pgvector) ≥ 0.5 | Storage and vector search. The compose file and CI use `pgvector/pgvector:0.8.7-pg18` |
| An LLM API key | — | Fact extraction and reflection. Any OpenAI-compatible endpoint works via `OPENAI_BASE_URL` |
| An embedder | — | On-device by default (no key needed); OpenAI embeddings optional — see [Quickstart](#quickstart) |

`pnpm` is required to build from source — this is a pnpm workspace, so `npm install` will not wire the packages correctly.

## Quickstart

> **How this ships today.** The **server, MCP server and `loopmem` CLI** ship in the
> **Docker image**; there is no npm binary for them, so `npx loopmem` does not exist.
> The **SDK is not on npm right now**: the `loopmem` name holds a `0.0.1` placeholder
> with no functionality (checked 2026-12-01), so `npm install loopmem` does not give you
> the SDK. Build it from a clone (`packages/core`) until a release is published. Run the
> server from the image, or from a clone. See [Contributing](#contributing).

```bash
# 1. Start Postgres + pgvector
docker run -d --name pgvector -e POSTGRES_USER=loopmem -e POSTGRES_PASSWORD=loopmem \
  -e POSTGRES_DB=loopmem -p 5432:5432 pgvector/pgvector:0.8.7-pg18

# 2. Start the server — it applies pending migrations before it binds the port
docker run -p 8080:8080 \
  -e LOOPMEM_PG_URI=postgresql://loopmem:loopmem@host.docker.internal:5432/loopmem \
  -e OPENAI_API_KEY=sk-... \
  -e LOOPMEM_EMBEDDER=openai \
  ghcr.io/getloopscale/loopmem:0.1.0-alpha
```

On Linux, replace `host.docker.internal` with the host IP or run both containers on one Docker
network. From a clone, the equivalent of step 2 is `pnpm run build && node dist/agent-tools/cli.js server`.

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

// Skills — executable code snippets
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

// Give each person the question names a share of top-K (needs the entity store)
await memory.user('alice').recall('my dentist, and the dentist of my aunt Philippa', { partitionByPerson: true });
```

## REST API

Built on [Hono](https://hono.dev) with auto-generated [OpenAPI 3.1](https://swagger.io/specification/) spec.

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/v1/remember` | Store a memory (LLM extracts facts) |
| `POST` | `/v1/recall` | Hybrid search — response envelope carries a `recallId` (see accountable forgetting) |
| `POST` | `/v1/forget` | Soft or hard delete |
| `POST` | `/v1/reflect` | Consolidate episodic → semantic |
| `GET` | `/v1/scopes/:type/:id/memories` | List with `?category=` filter |
| `GET` | `/v1/recall-traces/:recallId` | Why each candidate was **dropped** (accountable forgetting; opt-in, workspace-scoped) |
| `GET`/`POST`/`PATCH`/`DELETE` | `/v1/members` | Workspace member CRUD (role-gated: `admin`) |
| `GET` | `/v1/health` | Liveness (auth-exempt) |
| `GET` | `/v1/openapi.json` | Spec (auth-exempt) |

`POST /v1/remember` is synchronous: with inference on (the default) it calls the extraction model before answering, so a recall right after it finds the new facts. Each request waits on the model provider, so the provider's latency and rate limit bound how many writes per second the server takes. For high volume, enable durable extraction jobs and send the text to `POST /v1/memory-jobs`: it answers `202` once the job is stored and a worker extracts it later, so the facts appear in recall only after the job succeeds. See [`docs/memory-jobs.md`](docs/memory-jobs.md).

**Security** — Bearer auth (`LOOPMEM_API_KEY`), rate limiting (30 writes/min, 100 reads/min), CORS, 1 MB body cap, OIDC bridge for multi-tenant.

### Accountable forgetting (opt-in)

Every recall discards candidates — sub-threshold matches, redundant near-duplicates. The *reason* is normally lost. When you enable tracing (`LOOPMEM_RECALL_TRACE=true`), each recall persists one row per **dropped** candidate with its full score breakdown (semantic / bm25 / entity / composite / threshold) and the drop reason (`semantic_gate` / `sub_threshold` / `nan` / `mmr_redundant` / `superseded_recency` / `below_top_k`), keyed by the `recallId` the recall response returns:

```bash
# recall returns a recallId in its envelope …
curl -s $URL/v1/recall -H "Authorization: Bearer $KEY" \
  -d '{"userId":"alice","query":"preferences"}' | jq .recallId
# … then read WHY each candidate was dropped (workspace-scoped; 404 across tenants)
curl -s $URL/v1/recall-traces/<recallId> -H "Authorization: Bearer $KEY" | jq .drops
```

Default OFF (recall is byte-unchanged and writes nothing). The read is scoped to the caller's workspace at the store boundary — a `recallId` from another tenant returns `404`. Pre-release; the write cost is one row per dropped candidate per recall.

## Multi-tenancy & RBAC

Ship a multi-tenant product without bolting on a separate auth service. Two layers — **workspace isolation** and **role-based access** — are enforced server-side from the credential, never from the request body. Both live in the free package.

### Workspace isolation

Every API key resolves to a `workspace`. The `AuthVerifier` resolves a `Principal { workspaceId, userId, role, scopes }` from the credential, and **every** persistence query is scoped by `principal.workspaceId`:

- **Where the workspace comes from** — the credential, never the body. The three memory tiers (`user` / `session` / `agent`) are partitions *within* a workspace; `workspace_id` is the outer tenant anchor.
- **How isolation is enforced** — app-level: a denormalized `workspace_id` column on every directly-queried table (`memories`, `entities`, `history`, `recall_cache`, …), composed first in every `WHERE`. The `memories` dedup index leads with `workspace_id` (the same fact under the same user in two workspaces is two distinct rows).
- **Cross-tenant access is `404`, never `403`** — a by-id `forget`/`GET` for another workspace's row reveals nothing (no existence leak); the row is invisible because the `workspace_id` filter excludes it.
- **Every surface is covered** — the primary 4-verb path (`remember`/`recall`/`forget`/`reflect`) **and** the opt-in recall-cache (key is workspace-prefixed `ws:<id>|…` → no cross-workspace hit), skill store, and eviction passes (COUNT + candidates + nearest-neighbor are workspace-bound) are all isolated.
- **Legacy bridge** — no credential / the env `LOOPMEM_API_KEY` collapses to a single `default` workspace, so existing single-tenant deployments keep working unchanged.

```ts
// SDK: bind a workspace; every scoped op below is isolated to it.
const wsA = memory.withWorkspace('acme');
await wsA.user('alice').remember('Prefers dark mode');
await wsA.user('alice').recall('UI preferences'); // only ever sees 'acme' rows
```

### Members & roles (RBAC)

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

> **A database role for the admin API.** Set `LOOPMEM_ADMIN_PG_URI` to a connection authenticated as `loopmem_admin` and `/v1/admin/keys/*` runs on it instead of `LOOPMEM_PG_URI`. That role can mint keys and create the workspace a platform key targets, and it has no privilege on memory data. Unset, the admin API stays on the request connection. The server refuses to start when `LOOPMEM_ADMIN_PG_URI` is a superuser or a `BYPASSRLS` role. How to create and grant the role: [`docs/security/database-roles.md`](docs/security/database-roles.md).

## Agent loops via MCP

Works with [Claude Code](https://claude.ai/claude-code), Claude Desktop, Cursor, and any [MCP](https://modelcontextprotocol.io)-compatible agent. The MCP server wires the **real** providers (`LocalTransformerEmbedder` + `OpenAILLM`) — there are **no stubs in production path**, so `OPENAI_API_KEY` is required at boot.

Add `loopmem` to your project-local `.mcp.json` (Claude Code reads this file from the repo root — see [`.mcp.json.example`](./.mcp.json.example)):

```json
{
  "mcpServers": {
    "loopmem": {
      "command": "node",
      "args": ["/absolute/path/to/loopmem/dist/agent-tools/cli.js", "mcp"],
      "env": {
        "LOOPMEM_PG_URI": "postgresql://loopmem:loopmem@localhost:5432/loopmem",
        "OPENAI_API_KEY": "sk-..."
      }
    }
  }
}
```

The path points at a **build from a clone** (`pnpm install && pnpm run build`). There is no npm
binary to `npx` — see [Quickstart](#quickstart). To run the MCP server from the Docker image
instead, use the streamable-HTTP transport below rather than stdio.

`OPENAI_BASE_URL` is honored for OpenAI-compatible gateways — e.g. point at OpenRouter with `OPENAI_BASE_URL=https://openrouter.ai/api/v1` to use the free local-embedder + an OpenRouter chat model.

**Tools:** `remember` · `recall` · `forget` · `reflect`
**Transports:** stdio (default) · streamable-HTTP (auto-selects when `LOOPMCP_RESOURCE` is set)

#### streamable-HTTP as an OAuth 2.1 resource server

Over streamable-HTTP the server is an OAuth 2.1 resource server, per the MCP authorization
specification. Every request must carry `Authorization: Bearer <access token>` — an RS256 JWT
from your authorization server whose audience includes this server's resource URI. API keys
are **not** accepted on the MCP transport.

| Variable | Required | Meaning |
|---|---|---|
| `LOOPMCP_RESOURCE` | yes | The server's canonical URI, no trailing slash — e.g. `https://app.example.com/mcp/memory`. Tokens must carry it in `aud`. |
| `LOOPSCALE_OAUTH_ISSUER` | yes | Expected `iss`, compared exactly — e.g. `https://auth.example.com/`. |
| `LOOPSCALE_OAUTH_JWKS_URI` | no | Signing keys. Defaults to `<issuer>.well-known/jwks.json`. |
| `LOOPMCP_SCOPES_SUPPORTED` | no | Comma-separated, advertised in the metadata document. |
| `LOOPMCP_REQUIRED_SCOPES` | no | Comma-separated scopes every token must carry; otherwise `403 insufficient_scope`. |
| `LOOPMCP_TLS_TERMINATED_UPSTREAM` | no | `true` lets a non-localhost bind speak plain HTTP because a gateway or mesh in front terminates TLS. |

The token's top-level `tenant_id` claim scopes every operation (it is the workspace) and `sub`
is the user; a token without `tenant_id` is refused. The token's scopes decide the tools it sees
and may call, with the per-verb scopes of the REST API: `memory:read` for `recall`, `episodes`,
`search_messages`, `explain_recall`, `get_memory` and `list_entities`; `memory:write` for
`remember`, `reflect`, `add_skill` and `execute_skill`; `memory:delete` for `forget`,
`forget_skill`, `delete_entities` and `update_memory`, which forgets the memory it replaces. A
token without any of them sees no tool, and a call to a tool its scopes do not grant is refused
with a JSON-RPC error that names the scope. Every listed tool carries the `readOnlyHint` and
`destructiveHint` annotations. Over stdio, where no token exists, every tool is listed. The metadata document is served
unauthenticated at `/.well-known/oauth-protected-resource` and at the path-suffixed form
(`/.well-known/oauth-protected-resource/mcp/memory`), and every `401` points at it.

On this path the database connection must be the contained application role (`loopmem_app`):
the server refuses to start as a superuser or a `BYPASSRLS` role, because row-level security
is what confines each statement to the token's tenant. Point `LOOPMEM_MIGRATE_PG_URI` at the
schema owner for migrations.

```bash
LOOPMCP_RESOURCE=https://app.example.com/mcp/memory \
LOOPSCALE_OAUTH_ISSUER=https://auth.example.com/ \
LOOPMCP_TLS_TERMINATED_UPSTREAM=true \
loopmem mcp --transport streamable-http --auth oauth --host 0.0.0.0 --port 18091
```

Without a gateway terminating TLS, a non-localhost bind needs a cert/key pair
(`--tls-cert path/to/cert.pem --tls-key path/to/key.pem`, both together); binding a non-localhost host with
neither is refused. A localhost bind stays plain HTTP, and `--auth none` is for localhost
development only.

### OpenMemory-compatible mode

Run the server in OpenMemory drop-in mode so MCP clients already wired to the OpenMemory MCP Server (Cursor, Claude Desktop, Windsurf, Cline) work unchanged:

```bash
loopmem mcp --compat openmemory      # or env LOOPMEM_MCP_COMPAT=openmemory
```

This exposes the OpenMemory tool surface — `add_memories` · `search_memory` · `list_memories` · `delete_memories` — as an alias over the native verbs, served over the OpenMemory SSE convention at `http://localhost:8765/{client}/sse/{user}` (`LOOPMEM_MCP_HTTP_PORT` overrides the port). Scope is taken from the URL path (`{user}`); per-user isolation holds across all four tools, including delete (a user can only delete their own memories). No new dependency — it reuses the MCP SDK's `SSEServerTransport`. The native `loopmem mcp` is unchanged.

## Docker

```bash
docker pull ghcr.io/getloopscale/loopmem:0.1.0-alpha

docker run -p 8080:8080 \
  -e LOOPMEM_PG_URI=postgres://... \
  -e OPENAI_API_KEY=sk-... \
  -e LOOPMEM_EMBEDDER=openai \
  ghcr.io/getloopscale/loopmem:0.1.0-alpha
```

> The currently published tag is `0.1.0-alpha`; release tags are published to GHCR by CI on each version tag. The default image bundles the local embedder (Xenova/ONNX) — set `LOOPMEM_EMBEDDER=openai` to use the OpenAI embedding API instead (no on-device model, no HuggingFace download at runtime).

Distroless Node 22 image — ~170 MB compressed (what the registry reports) and ~541 MB uncompressed on disk (what `docker images` shows); measured 2026-07-28 on `:develop`. Trivy-gated (zero CRITICAL/HIGH CVE), healthcheck built in. The image has no shell, so one-shot subcommands like `migrate` / `health` run by overriding the entrypoint to invoke Node directly:

```bash
# Apply migrations (or `health`) against the distroless image
docker run --rm --entrypoint /nodejs/bin/node \
  -e LOOPMEM_PG_URI=postgres://... \
  ghcr.io/getloopscale/loopmem:0.1.0-alpha /app/dist/agent-tools/cli.js migrate
```

## CI/CD

Every published image is **cosign-signed (keyless)** and ships an **SBOM + SLSA provenance** — so you can verify what you pull. Images publish to GHCR automatically on each version tag. The signing identity is the org's shared build workflow:

```sh
cosign verify ghcr.io/getloopscale/loopmem:<tag> \
  --certificate-identity-regexp '^https://github\.com/getloopscale/loop-runtime/\.github/workflows/build-publish\.yml@' \
  --certificate-github-workflow-repository getloopscale/loop-mem \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

| Trigger | Channel | Result |
|---|---|---|
| push to `develop` | preview | `ghcr.io/getloopscale/loopmem:develop` (+ `:develop-<short>`) — **cosign-signed** + SBOM/SLSA |
| semver tag `v*` | release | `ghcr.io/getloopscale/loopmem:<version>` — **cosign-signed** + SBOM/SLSA attestations |
| manual dispatch | smoke | same build as `develop`, **cosign-signed** (signing is unconditional) |

Every build runs a **Trivy gate** (`severity: CRITICAL,HIGH`, `ignore-unfixed`, `exit-code: 1`,
SHA-pinned in the reusable): the job fails on any fixable CRITICAL/HIGH CVE in the image, so a
vulnerable image is never published. Exemptions go through [`.trivyignore`](./.trivyignore) with a
**mandatory sunset date** and justification — never a blanket ignore.

## CLI

`loopmem` ships **inside the Docker image**, not as an npm binary. Run it either from a clone
(`node dist/agent-tools/cli.js <subcommand>`) or against the image by overriding the entrypoint —
see [Docker](#docker). The commands below are written as `loopmem <subcommand>` for readability.

```bash
loopmem server                      # Start REST API
loopmem mcp                         # Start MCP server (native verbs)
loopmem mcp --compat openmemory     # OpenMemory-compatible MCP server over SSE (port 8765)
loopmem migrate                     # Apply pending migrations
loopmem health --deep               # Probe embedder + LLM + DB

loopmem keys create --name app --scope memory:read,memory:write
loopmem keys list
loopmem keys revoke <id>
loopmem keys rotate <id>
```

### Memory verbs

The four memory verbs are first-class subcommands — `remember`, `recall`, `forget`, `reflect`:

```bash
loopmem remember 'Likes espresso' --user alice
loopmem recall 'coffee' --user alice --top-k 5
loopmem forget <id> --hard
loopmem reflect --user alice
```

### API Key Rotation

Zero-downtime key rotation in 3 steps:

```bash
# 1. Create a new key (old key still works)
loopmem keys create --name app-v2 --scope memory:read,memory:write

# 2. Update your consumer to use the new key
#    (set LOOPMEM_API_KEY in your app's environment)

# 3. Revoke the old key once consumers are migrated
loopmem keys revoke <old-key-id>
```

Both keys are valid simultaneously between steps 1 and 3 — no downtime window. For atomic rotation (create + revoke in one call), use `loopmem keys rotate <id>`.

## Architecture

A pnpm workspace. `loopmem` (the SDK) is `packages/core`; everything else is internal.

```
packages/
├── core/              loopmem — the SDK (the only published package)
│   └── src/
│       ├── domain/dip/          23 DIP ports (one module per port)
│       ├── domain/extraction/   8-phase write pipeline
│       ├── domain/retrieval/    9-step hybrid search
│       └── infrastructure/db/   Postgres + pgvector (29 migrations)
├── api/               Hono REST + auth + rate-limit + CORS
├── mcp/               MCP server (stdio + HTTP + OpenMemory-compatible SSE)
├── cli/               loopmem CLI (shipped in the Docker image, not on npm)
├── agent-core/        Helpers shared by cli and mcp
└── eval/              Retrieval-quality harness
```

**Write path:**
```
Text → Context → Retrieve existing → LLM extract → Embed → Dedup → Persist → Audit
```

**Search path:**
```
Query → Embed → Semantic ANN → BM25 → Entity boost → Score → Threshold → Format
```

Layer boundaries, every DIP port and each pipeline phase are documented in
[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md). Decisions and their rationale live in
[`docs/adrs/`](./docs/adrs/).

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
| Test files | 400+ |
| Integration tests | 540+ (against `pgvector/pgvector:0.8.7-pg18`) |
| Source lines | ~20,000 |
| DIP interfaces | 13 |
| Migrations | 29 |

How retrieval quality is measured — datasets, judges, and what the numbers do and do not mean —
is in [`docs/EVALUATION.md`](./docs/EVALUATION.md). Deployment, migrations, key rotation and
incident response are in [`docs/RUNBOOK.md`](./docs/RUNBOOK.md).

## What's distinctive

There are several good Apache-2.0, self-hostable projects in this space. Rather than
score them against each other, here is what LoopMem itself commits to — verify each
one against the code:

| Capability | What ships in this repo |
|---|---|
| License | Proprietary ([LICENSE](./LICENSE)). No capability below is gated behind a hosted tier |
| Primary language | **TypeScript**, end to end |
| Default store | **Plain Postgres + pgvector** — no graph database to operate |
| Memory model | `user` · `session` · `agent` · **`skills`** |
| Hybrid retrieval | Semantic + BM25 + entity boost, additively scored |
| Point-in-time / temporal | Bi-temporal rows, queried with `recall({ asOf })` |
| **Code-as-skill memory** | An executable skill library — store *and* recall procedures, not just facts |
| MCP memory server | 4 native tools, plus an OpenMemory-shaped drop-in surface |
| REST API | Hono + OpenAPI 3.1, auto-derived from the zod schemas |
| Multi-tenant isolation + RBAC | Workspace boundary + `owner`/`admin`/`member`, in the free package |

<sub>The three we would point at first: **code-as-skill** memory (a tier for executable
procedures), **multi-tenancy with full RBAC in the package**, and a **plain-Postgres**
deployment. LoopMem itself is
**[pre-release](#status)** — see Status for exactly what that means.</sub>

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
| — | OpenMemory MCP-shape compatibility (drop-in over SSE) | **Shipped** |
| — | Selectable embedder (`LOOPMEM_EMBEDDER` local / OpenAI) | **Shipped** |
| v1.0 | Contract stable / production-ready | In progress |
| — | Skill execution in an isolated sandbox (opt-in, `LOOPMEM_SKILL_EXECUTION=true`) | **Shipped** |
| — | Layered config + `loopmem config` subcommand | **Shipped** |
| — | Optional reranker (`Reranker` DIP, `loopmem/reranker-local`) | **Shipped** |
| — | Embedder registry + Ollama, Voyage and Google providers | **Shipped** |
| — | Adaptive retrieval (`loopmem/adaptive-local`) | **Shipped** |
| — | External graph-database backend | Removed 2026-07-10: the entity graph stays in Postgres |

## Status

> **Pre-release, and honest about it.** Feature-complete for the core use case, covered by ~970 contract/unit tests and 540+ integration tests against a real pgvector, plus continuous real-usage evidence: our own team runs on it. The SDK is not on npm right now (the name holds a placeholder; see [Quickstart](#quickstart)), and the contract is not frozen yet, so treat minor versions as breaking. The `production-ready` label waits for v1.0, when we freeze the contract. Until then you can run it, self-host it, and build on it; we would just rather say that plainly than print a badge we can't defend yet.

## Support

| I want to… | Go to |
|---|---|
| Report a bug or request a feature | [GitHub Issues](https://github.com/getloopscale/loop-mem/issues) |
| Ask a question or show what you built | [Discord](https://discord.getloopscale.com/) |
| Report a **security vulnerability** | [`SECURITY.md`](./SECURITY.md) — please do not open a public issue |
| Understand a design decision | [`docs/adrs/`](./docs/adrs/) |

## Contributing

This is a **pnpm workspace** — `npm install` will not wire the packages correctly.

```bash
git clone https://github.com/getloopscale/loop-mem.git
cd loopmem
corepack enable          # pins the pnpm version from package.json
pnpm install
pnpm run build           # required on a fresh clone — packages resolve via dist/
docker compose up -d pgvector
pnpm test
```

We welcome issues, PRs, and feedback. See [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines,
[SECURITY.md](./SECURITY.md) for reporting a vulnerability, and
[CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).

## License

Proprietary. All rights reserved. See [LICENSE](./LICENSE). Third-party attributions are in [NOTICE](./NOTICE).

<div align="center">

[![Discord](https://img.shields.io/badge/Discord-join-5865F2?style=flat-square&logo=discord&logoColor=white)](https://discord.getloopscale.com/)
[![X](https://img.shields.io/badge/X-@getloopscale-000000?style=flat-square&logo=x&logoColor=white)](https://x.com/getloopscale)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-getloopscale-0A66C2?style=flat-square&logo=linkedin&logoColor=white)](https://linkedin.com/company/getloopscale)

</div>
