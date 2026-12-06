# Os papéis do banco, e por que o serviço não usa o dono

Este documento existe porque a mudança tem consequência operacional imediata: a
partir da migration 0032 e do guard de boot, **`loopmem server` se recusa a subir
com uma conexão de superusuário**, e o `LOOPMEM_PG_URI` do seu ambiente
provavelmente é uma.

## O problema que os papéis resolvem

A migration 0029 pôs `ENABLE` + `FORCE ROW LEVEL SECURITY` em toda tabela
escopada e não deu ao dono nenhuma policy de manutenção — o dono é contido como
qualquer um. Está certo, e mesmo assim não bastava:

> **Superusuário ignora row level security por completo.** Sobre ele, `FORCE` não
> faz nada, o `WITH CHECK` não recusa nada, e um vazamento entre inquilinos não
> produz erro algum.

O ambiente de desenvolvimento conecta exatamente assim, e a suíte também
conectava. Ou seja: a isolação estava instalada e **medida no único papel onde
ela não vale** — o mesmo modo de falha que este trabalho encontrou no engine e
depois repetiu aqui. O serviço deixou de fazer isso no #195; a suíte, no #196
(ver § A suíte roda nos mesmos papéis).

## Os papéis

| Papel | Quem usa | Alcance | Como alcança |
|---|---|---|---|
| dono (ex.: `loopmem`) | migrations, DDL | tudo | posse das tabelas; **não** deve atender requisição |
| `loopmem_app` | `loopmem server` | um workspace por vez | contido pelas policies da 0029, via `app.workspace_id` |
| `loopmem_worker` | retenção e manutenção | todos os workspaces | policy **nomeada** `*_worker_cross_workspace` |
| `loopmem_admin` | the admin key API (`LOOPMEM_ADMIN_PG_URI`) | the key table, plus creating a workspace row | migration 0042 grants; no privilege on memory data (see § The admin role) |

O papel de travessia recebe privilégio de tabela na 0030 e de **sequência** na
0033 — sem a segunda, qualquer `INSERT` atravessando falha com `permission denied
for sequence`, porque a chave surrogate é `bigserial` e a sequência é um objeto
com privilégio próprio. A retenção só apaga, então nunca encostou nisso; o
harness de integração encostou no primeiro dia.

A diferença entre a terceira linha e um `BYPASSRLS` é o ponto: uma policy nomeada
aparece em `pg_policies`, é revogável por tabela e é auditável. `BYPASSRLS` é um
atributo do papel que nenhuma auditoria de policies mostraria.

## Como criar

Local, via compose — já montado em `/docker-entrypoint-initdb.d/`, roda na
primeira subida do volume:

```
dev/roles.sql
```

Volume já existente (o arquivo é idempotente):

```bash
psql "$LOOPMEM_PG_URI" -f dev/roles.sql
```

Os **privilégios** não estão nesse arquivo. Quem concede são as migrations, e só
se o papel existir: `0032`/`0034` para `loopmem_app`, `0030` para `loopmem_worker`.
Criar num lugar e conceder no outro mantém uma verdade só sobre o que cada papel
alcança — e é por isso que a ordem importa: **crie o papel antes de migrar**, ou
rode as migrations de novo depois de criá-lo.

## Como apontar

```bash
# atende requisição — contido pelas policies
export LOOPMEM_PG_URI="postgres://loopmem_app:loopmem_app@localhost:5432/loopmem"

# atravessa workspaces de propósito (retenção); só quando a retenção está ligada
export LOOPMEM_WORKER_PG_URI="postgres://loopmem_worker:loopmem_worker@localhost:5432/loopmem"

# the admin key API (/v1/admin/keys/*); optional, see § The admin role
export LOOPMEM_ADMIN_PG_URI="postgres://loopmem_admin:loopmem_admin@localhost:5432/loopmem"
```

Migrations continuam sendo aplicadas **pelo dono** — DDL não é afetado por RLS, e
o papel de aplicação deliberadamente não tem DDL.

## O que acontece se você não fizer

O boot recusa, com a mensagem dizendo qual papel usar:

```
loopmem server: a conexão de requisição autentica como "loopmem", que é SUPERUSUÁRIO —
e nesse papel a segurança de linha da migration 0029 NÃO VALE: `FORCE ROW LEVEL
SECURITY` é ignorado, o `WITH CHECK` não recusa nada, e um vazamento entre
inquilinos não produziria erro algum. Aponte LOOPMEM_PG_URI para um papel de
aplicação (`loopmem_app`) [...]
```

Recusar é deliberado. Um serviço que sobe sobre um papel que ignora as policies
não degrada: ele funciona perfeitamente, e a isolação simplesmente não existe.

## A suíte roda nos mesmos papéis

Isto era, até o #196, a lacuna declarada desta página: a suíte inteira conectava
como superusuário, e portanto media a isolação no único papel onde ela não vale.
Não mede mais. `createIsolatedDb()` entrega quatro pools, e o **padrão é o papel
contido**:

| Pool | Papel | Alcance |
|---|---|---|
| `pool` | `loopmem_app` | um workspace por vez — **o padrão** |
| `poolPinnedTo(ws)` | `loopmem_app` | idem, com `app.workspace_id` já fixado na conexão |
| `crossWorkspacePool(motivo)` | `loopmem_worker` | todos os workspaces, por policy nomeada |
| `adminPool` | `loopmem_admin` | the admin key API: keys, workspace creation, no memory data |
| `setupPool` | o papel do `LOOPMEM_PG_URI` | DDL, `TRUNCATE`, `admin_config` — **ignora RLS** |

`setupPool` tem o nome honesto: não é "o dono", é o papel que o ambiente aponta,
e aqui ele é superusuário. Uma asserção de isolamento que passa sobre ele não
prova nada.

### Qual pool para qual asserção

A regra que a migração dos ~40 arquivos seguiu, e que vale para teste novo:

| A asserção é sobre… | Pool | Por quê |
|---|---|---|
| quem enxerga ou grava o quê | `pool` / `poolPinnedTo` | é o que a policy governa; qualquer outro papel responde por ela |
| comportamento dentro de um workspace (ranking, consolidação, boost) | `poolPinnedTo('default')` | postura de produção sem reescrever o arquivo; a policy segue viva por baixo |
| forma do schema, DDL, migration | `setupPool` | é o domínio do papel de setup; não é asserção de isolamento |
| o filtro da APLICAÇÃO entre workspaces | `crossWorkspacePool(motivo)` | ver abaixo — não é a mesma coisa que a policy |

O quarto caso é o que mais engana. Um teste que prova que o `WHERE workspace_id`
de um store isola **precisa de uma conexão capaz de vazar** — rodá-lo sobre o
pool contido faz a policy responder pelo store, e o teste passaria mesmo se o
filtro fosse removido. São duas camadas independentes, e a asserção de uma não
pode ser satisfeita em silêncio pela outra. O mesmo vale para o eixo de
**usuário**: dois usuários do mesmo workspace têm a mesma policy, então só o
código os separa.

O motivo passado ao `crossWorkspacePool` não é decoração: é o que faz a travessia
aparecer na review em vez de acontecer por acidente.

### Onde os papéis nascem, na suíte

`tests/integration/global-setup.ts`, **antes** do template ser migrado — porque
0029/0030/0032 só criam policy e concedem privilégio para papel que já existe. Um
arquivo de teste **não** cria nem remove esses papéis: eles são do cluster e
compartilhados, e um `DROP ROLE` de um arquivo derruba a conexão de outro rodando
em paralelo.

## The admin role (`loopmem_admin`)

`POST /v1/admin/keys` with a target `workspace_id` (the platform mint the gateway
uses, Model B) writes two tables in one transaction: it creates the target row in
`workspaces`, which is under `FORCE ROW LEVEL SECURITY`, and it inserts the key into
`loopscale_api_keys`, which has no row level security. `loopmem_admin` is the role
for that path. It exists so the connection that mints credentials is not the one
that serves memory reads and writes.

### What it is granted (migration 0042)

| Table | Privilege | Used by |
|---|---|---|
| `loopscale_api_keys` | `SELECT`, `INSERT`, `UPDATE` | caller lookup, mint, list, lineage, rotate, revoke |
| `workspaces` | `INSERT`, `SELECT (id)` | provisioning the target with `INSERT ... ON CONFLICT (id) DO NOTHING` |
| `workspace_users` | `SELECT` | the anti-escalation guard reads the caller's and the bound member's role |
| `admin_config` | `SELECT`, `UPDATE (bootstrap_consumed, consumed_at)` | the bootstrap token flow, as 0034 grants `loopmem_app` |

Nothing else: no `DELETE` anywhere, no sequence, no named cross-workspace policy, no
`BYPASSRLS`. The role stays subject to the 0029 policies. It reaches a workspace row
only after the handler sets `app.workspace_id` to that workspace for the
transaction. `SELECT (id)` is there because a conflict target needs `SELECT` on the
columns it names; without it the insert fails with `permission denied for table
workspaces`.

What it cannot do is the point of the role: it has no privilege on `memories` or on
any other tenant data table, so a `SELECT` from `memories` fails with `permission
denied` even with `app.workspace_id` set. The integration test
`tests/integration/auth/admin-keys-platform.test.ts` asserts the exact set of
tables the role can touch.

### How a deployment provisions it

1. Create the role before migrating (the migration grants only to a role that
   exists, like 0030 and 0032):

   ```sql
   CREATE ROLE loopmem_admin LOGIN PASSWORD '<secret>' NOSUPERUSER NOBYPASSRLS;
   ```

   Locally, `dev/roles.sql` does this on the first start of the compose volume.
   On an existing volume, run it by hand.
2. Run the migrations as the schema owner (`LOOPMEM_MIGRATE_PG_URI`). If the role
   was created after the database was migrated, run the migrations again: 0042 is
   idempotent.
3. Set `LOOPMEM_ADMIN_PG_URI` on `loopmem server` to a connection string for
   that role. It is read only when `LOOPMEM_ADMIN_BOOTSTRAP_TOKEN` mounts the admin
   API.

At boot the server measures the role behind `LOOPMEM_ADMIN_PG_URI` and refuses to
start when it is a superuser or has `BYPASSRLS`, and it logs `admin key API runs
as "<role>"` otherwise. Without the variable the admin API keeps running on
`LOOPMEM_PG_URI`, which is how every deployment ran before this role existed. The
member routes (`/v1/members`) serve ordinary workspace requests and stay on the
request connection in both cases.

## Relacionado

- `packages/core/src/infrastructure/db/request-pool-guard.ts` — o guard e a medida
- `packages/core/src/infrastructure/db/background-pool-reach.ts` — a metade simétrica
- `packages/core/src/infrastructure/db/migrations/0029_rls_fail_closed.sql` — as policies
- `tests/integration/_helpers/isolated-db.ts` — os três pools da suíte
- `tests/integration/global-setup.ts` — onde os papéis são provisionados
- `packages/core/src/infrastructure/db/migrations/0042_admin_role_grants.sql`: the admin role's grants
- `packages/cli/src/admin-api-pool.ts`: which connection the admin key API runs on
