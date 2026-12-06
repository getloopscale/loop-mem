# Filtered vector lookups on a skewed table (#192)

Issue #192 says the HNSW indexes are global, so a workspace that holds a small share of a table
gets worse search results as the table grows. This page measures that on the three places where a
scoped query orders by vector distance with a LIMIT, before and after the fix.

Reproduce (the bench creates and drops its own database next to the one in the URI):

```bash
LOOPMEM_PG_URI=postgres://loopmem:loopmem@localhost:5432/loopmem \
  BENCH_OUT=docs/benchmarks/tenant-skew-ann-after.json \
  pnpm exec tsx benchmarks/tenant-skew-ann.bench.ts
```

Defaults: 100,000 rows, 128 dimensions, 100 queries per workspace, seed 20261206, 64 hash buckets.
`tenant-skew-ann-before.json` is the same command on the code before the fix;
`tenant-skew-ann-after.json` is the run the tables below come from.

## Results

### Search (`memories`, what recall reads)

recall@10 against an exact top 10 of the workspace, then p95 latency in ms. Columns are the share
of the table the workspace holds.

| arm | 50% | 5% | 2% | 1% | 0.5% | 0.2% | 0.05% |
|---|---|---|---|---|---|---|---|
| **`PgvectorStore.search` (unchanged)** | 1.000 / 205.6 | 1.000 / 35.7 | 1.000 / 16.7 | 1.000 / 6.0 | 1.000 / 3.2 | 1.000 / 4.5 | 1.000 / 3.4 |
| plain query, planner free | 0.914 / 97.8 | 0.191 / 10.8 | 0.076 / 8.3 | 0.037 / 61.9 | 1.000 / 2.2 | 1.000 / 1.7 | 1.000 / 1.1 |
| HNSW, ef_search 40 | 0.914 / 2.7 | 0.191 / 6.0 | 0.076 / 4.3 | 0.037 / 3.1 | 0.019 / 7.9 | 0.011 / 3.8 | 0.001 / 8.7 |
| HNSW, ef_search 100 | 0.960 / 5.6 | 0.483 / 9.1 | 0.208 / 31.2 | 0.101 / 7.0 | 0.038 / 3.3 | 0.027 / 4.7 | 0.005 / 3.9 |
| HNSW + relaxed_order | 0.914 / 3.9 | 0.971 / 55.7 | 0.984 / 43.4 | 0.985 / 16.5 | 0.938 / 21.6 | 0.917 / 55.0 | 0.706 / 155.2 |
| HNSW + strict_order | 0.914 / 4.9 | 0.920 / 8.9 | 0.937 / 13.1 | 0.958 / 15.1 | 0.848 / 26.7 | 0.763 / 70.8 | 0.651 / 100.5 |
| HNSW + strict_order, max_scan_tuples 100000 | 0.914 / 4.3 | 0.920 / 6.4 | 0.937 / 13.9 | 0.958 / 23.1 | 0.848 / 25.5 | 0.763 / 58.0 | 0.809 / 328.7 |
| plain query + strict_order, planner free | 0.914 / 2.2 | 0.920 / 4.6 | 0.937 / 10.5 | 0.958 / 28.6 | 1.000 / 1.7 | 1.000 / 1.5 | 1.000 / 1.1 |
| 64 hash partitions, HNSW each | 0.977 / 10.5 | 1.000 / 34.1 | 1.000 / 3.9 | 1.000 / 3.6 | 0.995 / 1.7 | 0.020 / 57.5 | 0.258 / 1.8 |
| 64 hash partitions + strict_order | 0.977 / 1.7 | 1.000 / 0.9 | 1.000 / 1.2 | 1.000 / 2.6 | 0.997 / 1.0 | 0.774 / 35.2 | 0.990 / 3.0 |

### Eviction nearest neighbour (`PgNearestNeighborProvider.nearest`)

Share of 100 anchors of the workspace for which the lookup returned the exact nearest row of the
same scope, then p95 in ms.

| arm | 50% | 5% | 2% | 1% | 0.5% | 0.2% | 0.05% |
|---|---|---|---|---|---|---|---|
| before the fix (plain HNSW) | 0.980 / 4.6 | 0.860 / 3.9 | 1.000 / 7.7 | 1.000 / 5.3 | 1.000 / 2.0 | 1.000 / 1.4 | 1.000 / 1.6 |
| **after the fix** | 0.980 / 6.2 | 1.000 / 15.4 | 1.000 / 6.1 | 1.000 / 4.7 | 1.000 / 4.7 | 1.000 / 2.1 | 1.000 / 3.6 |
| scope first, exact | 1.000 / 111.0 | 1.000 / 18.0 | 1.000 / 8.4 | 1.000 / 3.9 | 1.000 / 2.9 | 1.000 / 1.3 | 1.000 / 1.1 |

### Recall cache (`PgvectorRecallCacheStore.get`)

A cache scope holds at most 1000 rows, so the table is split into scopes of up to 1000 rows: the
measured scope has 1000 rows (1% of the cache) for the 50% to 1% workspaces, then 500, 200 and 50.
Hits are a cached embedding plus small noise; the value is the share of hits that returned the
best entry above the 0.8 threshold. Then hit p95 and miss p95 in ms.

| arm | 50% | 5% | 2% | 1% | 0.5% | 0.2% | 0.05% |
|---|---|---|---|---|---|---|---|
| before the fix (plain HNSW) | 0.960 / 2.7 / 3.1 | 0.980 / 3.3 / 3.3 | 0.960 / 2.4 / 2.4 | 1.000 / 2.9 / 2.7 | 1.000 / 2.6 / 1.9 | 1.000 / 2.7 / 1.7 | 1.000 / 5.8 / 4.2 |
| **after the fix** | 1.000 / 3.1 / 3.0 | 1.000 / 2.5 / 3.0 | 1.000 / 4.0 / 3.2 | 1.000 / 3.0 / 2.9 | 1.000 / 3.0 / 3.3 | 1.000 / 3.2 / 3.3 | 1.000 / 1.0 / 1.1 |
| HNSW + strict_order | 0.960 / 9.1 / 85.3 | 0.980 / 7.9 / 100.8 | 0.960 / 6.9 / 91.9 | 1.000 / 5.8 / 100.7 | 1.000 / 3.7 / 3.1 | 1.000 / 1.4 / 2.3 | 1.000 / 1.6 / 1.3 |

## What the numbers say

Search did not degrade. Since EG-6 (June 2026, before the build the issue audited)
`PgvectorStore.search` reads the scope's rows through the btree in a materialized CTE and sorts them
exactly, so it never walks the HNSW index when a scope filter is present. recall@10 is 1.000 at every
share. What it pays is latency that grows with the scope: 205 ms p95 for a 50,000-row workspace
here, at 128 dimensions. The plain query the issue describes is what the planner would run without
that CTE, and it shows the failure the issue predicted: 0.191 at 5%, 0.037 at 1%.

The two lookups that did not have the CTE degraded:

- The recall cache missed entries it held when the planner served it from the global HNSW index (a
  1000-row scope in a 100,000-row cache): 0.96 to 0.98 of hits in this run, 0.94 to 0.98 in the
  run before the fix.
- The eviction nearest-neighbour lookup returned the wrong neighbour for 14% of the anchors of a
  workspace holding 5% of the table. When none of its scope comes back the provider reports the
  memory as fully isolated (distance 1), which gives it the strongest long-tail protection.

`entities` has an HNSW index and no query that orders by its embedding, so there is nothing to fix
there.

## The fix and the alternatives measured

Recall cache: the lookup reads the scope first through the `scope_key` btree and sorts it exactly,
like search. A scope is capped at `maxSizePerScope` rows (1000 by default), so the exact sort has a
fixed bound. Hits went to 1.000 at every share and p95 stayed at 1 to 4 ms for hits and misses. The
iterative scan was the worse option here: it kept the misses (no entry above the threshold) walking
the index until `max_scan_tuples`, 85 to 101 ms p95 against 3 ms.

Nearest neighbour: `hnsw.iterative_scan = strict_order` with `hnsw.ef_search = 100`, set per
transaction (`set_config(..., true)`, never on the server). The planner still picks the btree for a
small scope, keeps HNSW for the 50% scope, and with the wider search it priced the 5% scope onto the
exact path: exact answers at 5% went from 0.860 to 1.000. At 50% the lookup stays approximate and
answers 0.980 exactly, the same as before. Exact search for every lookup was not
chosen because an eviction pass asks for the nearest neighbour of every memory in the scope, and
for the 50% workspace one exact lookup costs 111 ms p95 against 6 ms.

Search: left as it is. The candidates that make it faster for large workspaces lose recall for
someone. Plain query with `strict_order` keeps 1.000 below 0.5% and drops to 0.848 at 0.5%;
`relaxed_order` drops to 0.706 at 0.05%. Raising `max_scan_tuples` to 100,000 buys 0.809 at 0.05%
for 329 ms p95.

Hash partitioning (64 buckets, HNSW per partition) was measured on a copy of the rows and rejected.
The 0.2% workspace landed in the same bucket as the 50% one and got 0.020 (0.774 with
`strict_order`): a small tenant that shares a bucket with a large one is back to the global-index
case, and which bucket a tenant lands in is not under anyone's control. `memories` also has seven
foreign keys pointing at `memories(id)`; a partitioned table needs the partition key in its primary
key, so each of them would have to change.

## Method and limits

- Postgres 18.6 with pgvector 0.8.7, the image the CI uses
  (`pgvector/pgvector:0.8.7-pg18`); staging reported pgvector 0.8.7 on Postgres 19.0 on 2026-12-06.
  One container limited to 1 GB of memory, `shared_buffers=256MB`, on a laptop (i7-1355U) shared
  with other work. Latencies from different runs of the same arm differed by up to 2x; compare
  rows within one table.
- Rows: a Gaussian mixture of 64 shared centers (noise 0.05 per dimension), so every workspace's
  rows are spread over the same regions as everyone else's. Workspaces at 50, 5, 2, 1, 0.5, 0.2 and
  0.05% of the rows, and 50-row filler workspaces for the rest, inserted in random order.
- 128 dimensions instead of the 1536 of `text-embedding-3-small`: 100,000 rows at 1536 dimensions
  is about 600 MB of vectors plus a graph of similar size, which does not fit the 1 GB container.
  The failure depends on the share of the table a scope holds, not on the dimension; the exact
  paths will cost more per row at 1536 dimensions. Not measured.
- HNSW builds are not deterministic in pgvector, so recall of the HNSW arms moves by about 0.01
  between runs (0.914 and 0.925 at 50% for the same arm).
- The bench connects as a superuser, so row level security is off; the workspace filter is the
  explicit predicate the stores already add. Production applies the same predicate through RLS too.
