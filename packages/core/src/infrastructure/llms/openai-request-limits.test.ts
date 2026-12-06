/**
 * A provider that accepts the connection and never answers must not hold a call open.
 *
 * The real openai SDK talks to a local HTTP server that reads each request and never
 * responds. With the SDK default (10 minutes per attempt, 2 retries) the calls below would
 * outlive the test timeout; with explicit limits they fail with the SDK's timeout error.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { APIConnectionTimeoutError } from 'openai';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { OpenAIEmbedder } from '../embedders/openai.js';

import { OpenAILLM } from './openai.js';

let server: Server;
let requests = 0;
const pending: ServerResponse[] = [];

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    requests += 1;
    req.resume();
    pending.push(res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  vi.stubEnv('OPENAI_BASE_URL', `http://127.0.0.1:${String(port)}/v1`);
});

afterEach(() => {
  requests = 0;
  for (const res of pending.splice(0)) res.destroy();
  vi.unstubAllEnvs();
  const { port } = server.address() as AddressInfo;
  vi.stubEnv('OPENAI_BASE_URL', `http://127.0.0.1:${String(port)}/v1`);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const messages = [{ role: 'user' as const, content: 'hi' }];

describe('OpenAI request limits against a provider that never answers', () => {
  it('the LLM gives up after its per-attempt timeout and retries only as configured', async () => {
    const llm = new OpenAILLM({ apiKey: 'sk-test', timeoutMs: 200, maxRetries: 1 });
    const started = Date.now();
    await expect(llm.generateChat(messages)).rejects.toBeInstanceOf(APIConnectionTimeoutError);
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(requests).toBe(2);
  }, 8_000);

  it('the embedder gives up after its per-attempt timeout', async () => {
    const embedder = new OpenAIEmbedder({ apiKey: 'sk-test', timeoutMs: 200, maxRetries: 0 });
    await expect(embedder.embed('hi')).rejects.toBeInstanceOf(APIConnectionTimeoutError);
    expect(requests).toBe(1);
  }, 8_000);

  it('the limits can come from the environment, for the server and worker processes', async () => {
    vi.stubEnv('LOOPMEM_LLM_TIMEOUT_MS', '200');
    vi.stubEnv('LOOPMEM_EMBEDDING_TIMEOUT_MS', '200');
    vi.stubEnv('LOOPMEM_PROVIDER_MAX_RETRIES', '0');
    await expect(new OpenAILLM({ apiKey: 'sk-test' }).generateResponse(messages)).rejects.toBeInstanceOf(
      APIConnectionTimeoutError,
    );
    await expect(new OpenAIEmbedder({ apiKey: 'sk-test' }).embedBatch(['a'])).rejects.toBeInstanceOf(
      APIConnectionTimeoutError,
    );
    expect(requests).toBe(2);
  }, 8_000);
});
