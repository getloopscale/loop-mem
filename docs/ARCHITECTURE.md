# LoopScale Architecture Standard

> Canonical reference for every project in the LoopScale ecosystem.
> All repos MUST conform. Deviations require an ADR.

## 1. Workspace Layout

Every project uses **pnpm 10+** workspaces.

```
<project-root>/
  pnpm-workspace.yaml          # packages: ["packages/*"]
  package.json                  # packageManager: pnpm@10.34.1, workspace scripts
  eslint.config.ts              # Single flat config at root (ESLint 9)
  tsconfig.json                 # Base config
  docker-compose.yaml
  Dockerfile
  CLAUDE.md
  CHANGELOG.md
  packages/
    core/                       # loopscale-<x>      — main library
    api/                        # loopscale-<x>-api   — REST server (Hono)
    cli/                        # loopscale-<x>-cli   — Commander CLI (if applicable)
    mcp/                        # loopscale-<x>-mcp   — MCP server (if applicable)
```

**Rationale:** pnpm is the community consensus for TypeScript monorepos (Inngest, Vite, Turborepo docs). Workspace packages map to deployment units: consumers install only what they need.

**Alternative rejected:** Single-package with subpath exports. It couples unrelated deps (Hono in core, Commander in core). Violates ISP.

## 2. Package Naming

| Suffix | Scope | Example |
|---|---|---|
| (none) | Core library | `loopmem`, `looprag` |
| `-api` | REST server | `loopmem-api`, `looprag-api` |
| `-cli` | CLI tool | `loopmem-cli` |
| `-mcp` | MCP server | `loopmem-mcp` |

Scope is always `loopscale-`. Suffix is kebab-case.

## 3. Internal Layout of Core Package

```
packages/core/src/
  contract/           # Zod schemas + pure types (zero logic, zero I/O)
  domain/             # Pure business logic + DIP interfaces (zero I/O)
    dip/              # Interface definitions
    <feature>/        # Feature-specific logic
  infrastructure/     # Adapters implementing domain interfaces (real I/O)
    db/               # Database schema, migrations, repositories
    embedders/        # Embedder implementations
    llm-providers/    # LLM provider implementations
    <adapter>/        # Other adapters
  index.ts            # Public barrel
```

**Dependency rule (DIP):**
- `contract/` depends on nothing
- `domain/` depends only on `contract/`
- `infrastructure/` implements interfaces from `domain/`, depends on `contract/` + `domain/`
- Never: `domain/` importing from `infrastructure/`

**Rationale:** Clean Architecture layer-based. Makes dependency direction explicit and enforceable.

**Alternative rejected:** Feature-based layout (`users/`, `collections/`): there are too few orthogonal features in domain-specific libs.

## 4. Test Convention

| Type | Location | Vitest Config |
|---|---|---|
| Unit | Co-located: `<name>.test.ts` next to source | `vitest.config.ts` (default) |
| Integration | `tests/integration/` at package root | `vitest.integration.config.ts` |
| E2E | `tests/e2e/` at package or workspace root | `vitest.e2e.config.ts` |

**Co-location rule:** Unit tests live beside their source. Moving a file = moving its test. No `__tests__/` directories.

**Rationale:** Inngest pattern. Co-location makes dead tests visible (orphan `.test.ts` next to deleted source is obvious).

**Alternative rejected:** All tests in `tests/`. It breaks refactor coupling; forgotten tests accumulate silently.

## 5. Build Tooling

| Concern | Tool | Config |
|---|---|---|
| TypeScript compilation | `tsc` | `tsconfig.build.json` per package |
| Test runner | Vitest 4 | 3 configs per package (see section 4) |
| Linting | ESLint 9 (flat config) | Single `eslint.config.ts` at workspace root |
| Package manager | pnpm 10+ | `packageManager` field in root `package.json` |
| Database ORM | Drizzle ORM | `drizzle.config.ts` in package with DB access |
| Container | Docker multi-stage | `Dockerfile` at workspace root |

**Scripts convention (root `package.json`):**
```json
{
  "scripts": {
    "test": "pnpm -r test",
    "test:integration": "pnpm -r test:integration",
    "typecheck": "pnpm -r typecheck",
    "build": "pnpm -r build",
    "lint": "pnpm -r lint",
    "compose:up": "docker compose up -d pgvector",
    "compose:down": "docker compose down"
  }
}
```

## 6. Naming Conventions

| Entity | Convention | Example |
|---|---|---|
| Directories | `kebab-case` | `llm-providers/`, `agent-tools/` |
| Files | `kebab-case.ts` | `memory-store.ts`, `extraction-pipeline.ts` |
| Classes/Types | `PascalCase` | `MemoryStore`, `ExtractionResult` |
| Functions/Variables | `camelCase` | `rememberFact`, `recallSemantic` |
| Constants | `UPPER_SNAKE_CASE` | `DEFAULT_TOP_K`, `MAX_EMBED_DIM` |
| Barrel exports | `index.ts` only when public surface exists | Avoid deep re-export chains |
| IDs | `@paralleldrive/cuid2` with entity prefix | `col_`, `doc_`, `mem_`, `chk_` |

**Reserved words:** Never use `type`, `from`, `delete`, `id` as parameter names. Prefer `kind`, `source`, `remove`, `entityId`.

## Where loopmem differs from this standard

Checked against the tree on 2026-12-01. None of these has an ADR yet; each is either adopted by one or brought in line with the standard.

| Section | Standard | loopmem today |
|---|---|---|
| 1 | Packages `core`, `api`, `cli`, `mcp` | Also `agent-core` (helpers shared by `cli` and `mcp`, to break their import cycle) and `eval` (unpublished eval harness). |
| 2 | "Scope is always `loopscale-`" | Package names follow the table above (`loopmem`, `loopmem-api`, ...) with no `loopscale-` prefix; the sentence contradicts the table's own examples. |
| 3 | `contract/`, `domain/`, `infrastructure/` | No `contract/` directory: the contract barrel is `domain/index.ts` (published as `loopmem/contract`). LLM adapters live in `infrastructure/llms/`, not `llm-providers/`. There is also an `application/` layer for background flows (memory job worker, session lifecycle). |
| 4 | Co-located unit tests, no `__tests__/`, three vitest configs per package | Most unit tests are co-located, but 9 `__tests__/` directories remain under `packages/`. Vitest configs sit at the workspace root (`vitest.contract.config.ts`, `vitest.integration.config.ts`, `vitest.e2e.config.ts`); only `packages/api` and `packages/eval` have their own `vitest.config.ts`. Integration and E2E tests live in the root `tests/`. |
| 5 | Root scripts delegate with `pnpm -r` | Root `test`, `typecheck`, `lint` and `build` run once over the whole workspace from the root configs; `pnpm test:all` is the recursive variant. Only `packages/core` has a `tsconfig.build.json`; the root `tsconfig.build.json` builds the other packages into a single `dist/`. |

## When this document is wrong

The code is authoritative. If this document disagrees with running code, update this document via PR with one-line rationale. Locked items (sections 1-6) require CTO sign-off to change.
