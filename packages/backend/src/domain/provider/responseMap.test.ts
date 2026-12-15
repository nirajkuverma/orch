import { describe, it, expect } from 'vitest';
import { parseResponse } from './responseMap.js';
import { chatPreset, responsesPreset, messagesPreset } from './presets.js';

const meta = { httpStatus: 200, latencyMs: 12 };

describe('response mapping — 3 presets parse recorded responses', () => {
  it('chat completions style', () => {
    const raw = {
      id: 'chatcmpl-1',
      choices: [
        {
          message: {
            content: 'Hello there',
            tool_calls: [
              {
                id: 'call_1',
                function: { name: 'search_knowledge', arguments: '{"query":"x"}' },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    };
    const r = parseResponse(chatPreset.responseMap, raw, meta);
    expect(r.text).toBe('Hello there');
    expect(r.calls).toEqual([
      { call_id: 'call_1', name: 'search_knowledge', arguments: '{"query":"x"}' },
    ]);
    expect(r.usage_in).toBe(10);
    expect(r.usage_out).toBe(5);
    expect(r.usage_estimated).toBe(false);
  });

  it('responses style (with reasoning + function_call)', () => {
    const raw = {
      id: 'resp_1',
      output: [
        { type: 'reasoning', id: 'rs_1' },
        { type: 'function_call', call_id: 'call_1', name: 'search_knowledge', arguments: '{}' },
        { type: 'message', content: [{ type: 'output_text', text: 'Answer' }] },
      ],
      usage: { input_tokens: 7, output_tokens: 3 },
    };
    const r = parseResponse(responsesPreset.responseMap, raw, meta);
    expect(r.text).toBe('Answer');
    expect(r.calls).toEqual([
      { call_id: 'call_1', name: 'search_knowledge', arguments: '{}' },
    ]);
    expect(r.reasoning).toHaveLength(1);
    expect(r.usage_in).toBe(7);
    expect(r.usage_out).toBe(3);
  });

  it('messages style (Anthropic-like, object tool input)', () => {
    const raw = {
      id: 'msg_1',
      content: [
        { type: 'text', text: 'Hi' },
        { type: 'tool_use', id: 'tu_1', name: 'search_knowledge', input: { query: 'x' } },
      ],
      usage: { input_tokens: 4, output_tokens: 2 },
    };
    const r = parseResponse(messagesPreset.responseMap, raw, meta);
    expect(r.text).toBe('Hi');
    expect(r.calls[0]).toEqual({
      call_id: 'tu_1',
      name: 'search_knowledge',
      arguments: '{"query":"x"}',
    });
    expect(r.usage_in).toBe(4);
  });

  it('estimates usage when the provider returns none', () => {
    const raw = { choices: [{ message: { content: 'abcdefgh' } }] };
    const r = parseResponse(chatPreset.responseMap, raw, meta);
    expect(r.usage_estimated).toBe(true);
    expect(r.usage_out).toBe(2); // 8 chars / 4
  });

  it('extracts an error message', () => {
    const raw = { error: { message: 'rate limited' } };
    const r = parseResponse(chatPreset.responseMap, raw, meta);
    expect(r.error).toBe('rate limited');
  });
});
