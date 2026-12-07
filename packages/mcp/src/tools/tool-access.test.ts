/**
 * #213: every tool says whether it only reads or may destroy memories, and the scope a token needs
 * to see and call it is the per-verb scope of the REST API (`memory:read`, `memory:write`,
 * `memory:delete`).
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';

import { McpServer } from '../server.js';

import { buildToolsListResponse } from './list-handler.js';
import { requiredScopeOf, toolsGrantedTo } from './tool-access.js';

async function listedAnnotations(toolset?: 'openmemory'): Promise<Record<string, unknown>> {
  const server = new McpServer({ name: 'loopmem', version: 'test', ...(toolset !== undefined ? { toolset } : {}) });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await server.start(serverSide);
  await client.connect(clientSide);
  try {
    const { tools } = await client.listTools();
    return Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
  } finally {
    await client.close();
    await server.stop();
  }
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false };
const WRITES = { readOnlyHint: false, destructiveHint: false };
const DESTROYS = { readOnlyHint: false, destructiveHint: true };

describe('tools/list annotations', () => {
  it('marks each native tool as read-only, writing or destructive', async () => {
    expect(await listedAnnotations()).toEqual({
      remember: WRITES,
      recall: READ_ONLY,
      forget: DESTROYS,
      reflect: WRITES,
      episodes: READ_ONLY,
      search_messages: READ_ONLY,
      add_skill: WRITES,
      forget_skill: DESTROYS,
      execute_skill: WRITES,
      explain_recall: READ_ONLY,
      get_memory: READ_ONLY,
      list_entities: READ_ONLY,
      update_memory: DESTROYS,
      delete_entities: DESTROYS,
    });
  });

  it('marks each OpenMemory tool the same way', async () => {
    expect(await listedAnnotations('openmemory')).toEqual({
      add_memories: WRITES,
      search_memory: READ_ONLY,
      list_memories: READ_ONLY,
      delete_memories: DESTROYS,
    });
  });
});

describe('requiredScopeOf', () => {
  it('asks memory:read to read, memory:write to write and memory:delete to destroy', () => {
    expect(requiredScopeOf('recall')).toBe('memory:read');
    expect(requiredScopeOf('remember')).toBe('memory:write');
    expect(requiredScopeOf('forget')).toBe('memory:delete');
    // update_memory forgets the memory it replaces.
    expect(requiredScopeOf('update_memory')).toBe('memory:delete');
  });

  it('has no scope for a tool it does not know', () => {
    expect(requiredScopeOf('drop_tables')).toBeUndefined();
  });
});

describe('toolsGrantedTo', () => {
  const tools = buildToolsListResponse().tools;

  it('keeps every tool when the request carries no token scopes', () => {
    expect(toolsGrantedTo(tools, undefined)).toEqual(tools);
  });

  it('keeps only the tools whose scope the token holds', () => {
    expect(toolsGrantedTo(tools, ['memory:read']).map((t) => t.name)).toEqual([
      'recall', 'episodes', 'search_messages', 'explain_recall', 'get_memory', 'list_entities',
    ]);
  });

  it('keeps no tool for a token without any memory scope', () => {
    expect(toolsGrantedTo(tools, [])).toEqual([]);
    expect(toolsGrantedTo(tools, ['openid', 'offline_access'])).toEqual([]);
  });
});
