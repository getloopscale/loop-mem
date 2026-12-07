/**
 * What each MCP tool does to memories, and the scope a token needs to see and call it (#213).
 *
 * The scopes are the per-verb scopes of the REST API (`packages/api/src/server/routes/
 * register-routes.ts`, loop-mem#77): reading needs `memory:read`, writing `memory:write`, and
 * removing anything `memory:delete`. None of the three implies another
 * (`packages/api/src/server/auth/scope-hierarchy.ts`), so a token holds a scope only by naming
 * it. The loop-console gateway maps the same scopes to tool names before a call reaches this
 * server; this map is the check that holds when a client reaches the server directly.
 */
import type { ListToolsResult } from '@modelcontextprotocol/sdk/types.js';

import { ADD_MEMORIES, DELETE_MEMORIES, LIST_MEMORIES, SEARCH_MEMORY } from '../openmemory/tools.js';

import { TOOL_NAME as ADD_SKILL } from './add-skill-schema.js';
import { TOOL_NAME as DELETE_ENTITIES } from './delete-entities-schema.js';
import { TOOL_NAME as EPISODES } from './episodes-schema.js';
import { TOOL_NAME as EXECUTE_SKILL } from './execute-skill-schema.js';
import { TOOL_NAME as EXPLAIN_RECALL } from './explain-recall-schema.js';
import { TOOL_NAME as FORGET } from './forget-schema.js';
import { TOOL_NAME as FORGET_SKILL } from './forget-skill-schema.js';
import { TOOL_NAME as GET_MEMORY } from './get-memory-schema.js';
import { TOOL_NAME as LIST_ENTITIES } from './list-entities-schema.js';
import { TOOL_NAME as RECALL } from './recall-schema.js';
import { TOOL_NAME as REFLECT } from './reflect-schema.js';
import { TOOL_NAME as REMEMBER } from './remember-schema.js';
import { TOOL_NAME as SEARCH_MESSAGES } from './search-messages-schema.js';
import { TOOL_NAME as UPDATE_MEMORY } from './update-memory-schema.js';

export type MemoryScope = 'memory:read' | 'memory:write' | 'memory:delete';

const TOOL_SCOPES: ReadonlyMap<string, MemoryScope> = new Map<string, MemoryScope>([
  [RECALL, 'memory:read'],
  [EPISODES, 'memory:read'],
  [SEARCH_MESSAGES, 'memory:read'],
  [EXPLAIN_RECALL, 'memory:read'],
  [GET_MEMORY, 'memory:read'],
  [LIST_ENTITIES, 'memory:read'],
  [SEARCH_MEMORY, 'memory:read'],
  [LIST_MEMORIES, 'memory:read'],
  [REMEMBER, 'memory:write'],
  [REFLECT, 'memory:write'],
  [ADD_SKILL, 'memory:write'],
  [EXECUTE_SKILL, 'memory:write'],
  [ADD_MEMORIES, 'memory:write'],
  [FORGET, 'memory:delete'],
  [FORGET_SKILL, 'memory:delete'],
  [DELETE_ENTITIES, 'memory:delete'],
  [DELETE_MEMORIES, 'memory:delete'],
  // update_memory writes the new memory and forgets the one it replaces.
  [UPDATE_MEMORY, 'memory:delete'],
]);

type Tool = ListToolsResult['tools'][number];

/** The scope a token needs to see and call `toolName`, or `undefined` for a tool this map lacks. */
export function requiredScopeOf(toolName: string): MemoryScope | undefined {
  return TOOL_SCOPES.get(toolName);
}

/**
 * The MCP annotations of a tool: read-only when it needs `memory:read`, destructive when it needs
 * `memory:delete`. A tool the map lacks claims neither.
 */
export function annotationsOf(toolName: string): NonNullable<Tool['annotations']> {
  const scope = requiredScopeOf(toolName);
  return { readOnlyHint: scope === 'memory:read', destructiveHint: scope === 'memory:delete' };
}

/** Adds the annotations of each tool to a `tools/list` result. */
export function withAnnotations(result: ListToolsResult): ListToolsResult {
  return { ...result, tools: result.tools.map((tool) => ({ ...tool, annotations: annotationsOf(tool.name) })) };
}

/**
 * The tools a request may see. `granted` is the scope list of the request's access token;
 * `undefined` means the request carried no token (stdio, or the unauthenticated localhost
 * listener), and then every tool is listed. A token sees only the tools whose scope it names.
 */
export function toolsGrantedTo<T extends { readonly name: string }>(
  tools: readonly T[],
  granted: readonly string[] | undefined,
): T[] {
  if (granted === undefined) return [...tools];
  return tools.filter((tool) => {
    const scope = requiredScopeOf(tool.name);
    return scope !== undefined && granted.includes(scope);
  });
}
