-- Full-text index for the BM25 leg of recall (keywordSearch in pgvector-store.ts).
--
-- The search tokenized `to_tsvector('english', text)` for every row of the scope on each
-- recall, so its cost grew with the scope and no index could serve it. The tsvector and the
-- token count BM25 needs for document length are now stored with the row, and a GIN index
-- finds the rows that contain a query term.
--
-- Adding a stored generated column rewrites the table and computes the tsvector of every
-- existing row, under a lock that blocks writes to memories while it runs. On a large table,
-- schedule the deploy for it. The GIN index cannot be built CONCURRENTLY here (the migrator
-- runs in one transaction); on a large table, build it on a direct connection before the
-- deploy with the same name and `IF NOT EXISTS`, and this statement becomes a no-op.

-- Number of token occurrences in a tsvector: the BM25 document length. A lexeme stored
-- without positions counts once, as in the query that computed it before.
CREATE OR REPLACE FUNCTION loopmem_tsvector_token_count(tsv tsvector) RETURNS integer
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$ SELECT COALESCE(SUM(COALESCE(array_length(u.positions, 1), 1)), 0)::integer FROM unnest(tsv) AS u $$;
--> statement-breakpoint
-- The english lexemes of a query joined with OR, each one quoted so it is matched as is. It
-- is IMMUTABLE so the planner evaluates it once with the query text and can estimate how
-- many rows the GIN index returns; a subquery in its place hides that and gets a seq scan.
CREATE OR REPLACE FUNCTION loopmem_any_lexeme_tsquery(query text) RETURNS tsquery
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
  SELECT string_agg('''' || replace(replace(u.lexeme, '\', '\\'), '''', '''''') || '''', ' | ')::tsquery
    FROM unnest(to_tsvector('english'::regconfig, query)) AS u
$$;
--> statement-breakpoint
ALTER TABLE "memories" ADD COLUMN IF NOT EXISTS "search_tsv" tsvector
  GENERATED ALWAYS AS (to_tsvector('english'::regconfig, "text")) STORED;
--> statement-breakpoint
ALTER TABLE "memories" ADD COLUMN IF NOT EXISTS "search_token_count" integer
  GENERATED ALWAYS AS (loopmem_tsvector_token_count(to_tsvector('english'::regconfig, "text"))) STORED;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "memories_search_tsv_gin_idx" ON "memories" USING gin ("search_tsv");
