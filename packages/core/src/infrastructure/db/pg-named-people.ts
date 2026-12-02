/**
 * Read side of the person partition (#338): which people a recall query names.
 *
 * Lives beside `pg-linked-keys.ts` for the same reason: it serves the hot READ path, not the
 * write path the rest of `PgMemoryEntityStore` serves.
 */
import type { Pool } from 'pg';

import { entityKeysNamedIn, normalizeEntityKey } from '../../domain/entity-key.js';
import type { Filters } from '../../domain/scope.js';

/**
 * Returns the `normalized_key` of every live PERSON entity in scope that `text` names.
 *
 * The database narrows to the keys that occur in the normalized text at all (`position`), so
 * the query is bounded by the text, not by the size of the scope's graph; the word rule
 * (`entityKeysNamedIn`) then decides, so `ana` does not match inside `mariana`. The scope
 * predicate is the COALESCE idiom of `queryLinkedKeysForMemories`, and superseded rows and the
 * speaker tokens are excluded for the same reasons it gives.
 */
export async function queryNamedPeople(pool: Pool, params: { text: string; filters: Filters }): Promise<readonly string[]> {
  const normalized = normalizeEntityKey(params.text);
  if (normalized.length === 0) {
    return [];
  }
  const { filters } = params;
  const { rows } = await pool.query<{ normalized_key: string }>(
    `SELECT DISTINCT normalized_key
       FROM entities
      WHERE workspace_id = $1
        AND COALESCE(user_id,'') = COALESCE($2,'')
        AND COALESCE(session_id,'') = COALESCE($3,'')
        AND COALESCE(agent_id,'') = COALESCE($4,'')
        AND superseded_by IS NULL
        AND upper(type) = 'PERSON'
        AND char_length(normalized_key) >= 2
        AND normalized_key NOT IN ('user', 'assistant')
        AND position(normalized_key in $5) > 0`,
    [filters.workspace_id ?? 'default', filters.user_id ?? null, filters.session_id ?? null, filters.agent_id ?? null, normalized],
  );
  return entityKeysNamedIn(params.text, rows.map((row) => row.normalized_key));
}
