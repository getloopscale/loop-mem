import type { Tracer } from '@opentelemetry/api';
import { describe, expect, it, vi } from 'vitest';

import type { LLM } from '../dip/llm.js';
import type { Message } from '../message.js';

import { dropWorldRemarks, WORLD_REMARK_CHECK_PROMPT } from './world-remark-check.js';

const mixed: Message = { role: 'user', content: 'I have worked as a nurse for ten years, and it is amazing how much medicine has changed.' };
const facts = [
  { id: '1', text: 'user has worked as a nurse for ten years' },
  { id: '2', text: 'user observes that medicine has changed a lot' },
];

function llmReturning(response: unknown): LLM {
  return { generateResponse: vi.fn(async () => response), generateChat: vi.fn(async () => ({ role: 'assistant' as const, content: '' })) };
}

interface Recorded { event: string; attributes: Record<string, unknown> }

function recordingTracer(sink: Recorded[]): Tracer {
  return {
    startActiveSpan(name: string, fn: (span: unknown) => void): void {
      const attributes: Record<string, unknown> = {};
      fn({ setAttribute: (k: string, v: unknown) => { attributes[k] = v; }, end: () => undefined });
      sink.push({ event: name, attributes });
    },
  } as unknown as Tracer;
}

describe('dropWorldRemarks', () => {
  it('drops the facts the check names as remarks about the world and keeps the others', async () => {
    const llm = llmReturning({ facts: [
      { n: 1, person: 'works as a nurse', remark: false },
      { n: 2, person: '', remark: true },
    ] });
    const events: Recorded[] = [];

    expect(await dropWorldRemarks(llm, [mixed], facts, recordingTracer(events))).toEqual([facts[0]]);
    expect(events).toEqual([{ event: 'extraction_world_remark_dropped', attributes: { facts: 1, kept: 1 } }]);
  });

  it('sends its own prompt, then the messages of the write and the numbered facts', async () => {
    const llm = llmReturning({ facts: [] });
    await dropWorldRemarks(llm, [{ role: 'assistant', content: 'How was work?' }, mixed], facts, undefined);

    const sent = vi.mocked(llm.generateResponse).mock.calls[0];
    expect(sent?.[0][0]?.content).toBe(WORLD_REMARK_CHECK_PROMPT);
    expect(sent?.[0][1]?.content).toBe([
      'Messages:',
      'assistant: How was work?',
      `user: ${mixed.content}`,
      '',
      'Facts:',
      '1. user has worked as a nurse for ten years',
      '2. user observes that medicine has changed a lot',
    ].join('\n'));
    expect(sent?.[1]).toEqual({ type: 'json' });
  });

  it('drops every fact when each one is a remark about the world', async () => {
    const remark: Message = { role: 'user', content: 'Apparently octopuses have three hearts, which is wild.' };
    const llm = llmReturning(JSON.stringify({ facts: [{ n: 1, person: '', remark: true }] }));
    expect(await dropWorldRemarks(llm, [remark], [{ id: '1', text: 'user finds it wild that octopuses have three hearts' }], undefined)).toEqual([]);
  });

  it('keeps every fact, and reports nothing, when the check names none', async () => {
    const events: Recorded[] = [];
    expect(await dropWorldRemarks(llmReturning({ facts: [] }), [mixed], facts, recordingTracer(events))).toEqual(facts);
    expect(events).toEqual([]);
  });

  it('keeps a fact the answer calls a remark when it also names something about the person', async () => {
    const taste: Message = { role: 'user', content: 'Vinyl records just sound warmer than streaming, I love them.' };
    const fact = { id: '1', text: 'user thinks vinyl records sound warmer than streaming and loves them' };
    const llm = llmReturning({ facts: [{ n: 1, person: 'loves vinyl records', remark: true }] });

    expect(await dropWorldRemarks(llm, [taste], [fact], undefined)).toEqual([fact]);
  });

  it('keeps a fact that names nothing about the person when the answer does not call it a remark', async () => {
    const llm = llmReturning({ facts: [{ n: 2, person: '', remark: false }] });

    expect(await dropWorldRemarks(llm, [mixed], facts, undefined)).toEqual(facts);
  });

  it('keeps a fact the answer leaves out', async () => {
    const llm = llmReturning({ facts: [{ n: 2, person: '', remark: true }] });

    expect(await dropWorldRemarks(llm, [mixed], facts, undefined)).toEqual([facts[0]]);
  });

  it('ignores a number that names no fact', async () => {
    expect(await dropWorldRemarks(llmReturning({ facts: [0, 3, 7].map((n) => ({ n, person: '', remark: true })) }), [mixed], facts, undefined)).toEqual(facts);
  });

  it('makes no call when there is no fact to check', async () => {
    const llm = llmReturning({ facts: [] });
    expect(await dropWorldRemarks(llm, [mixed], [], undefined)).toEqual([]);
    expect(llm.generateResponse).not.toHaveBeenCalled();
  });

  it('keeps every fact when the call fails or answers out of shape, and says so without throwing', async () => {
    const events: Recorded[] = [];
    const failing: LLM = { generateResponse: vi.fn(async () => { throw new TypeError('down'); }), generateChat: vi.fn(async () => ({ role: 'assistant' as const, content: '' })) };

    expect(await dropWorldRemarks(failing, [mixed], facts, recordingTracer(events))).toEqual(facts);
    expect(await dropWorldRemarks(llmReturning({ facts: [{ n: '2', person: '', remark: true }] }), [mixed], facts, recordingTracer(events))).toEqual(facts);
    expect(await dropWorldRemarks(llmReturning('not json'), [mixed], facts, recordingTracer(events))).toEqual(facts);
    expect(events).toEqual([
      { event: 'extraction_world_remark_check_failed', attributes: { error: 'TypeError' } },
      { event: 'extraction_world_remark_check_failed', attributes: { error: 'ZodError' } },
      { event: 'extraction_world_remark_check_failed', attributes: { error: 'SyntaxError' } },
    ]);
  });
});
