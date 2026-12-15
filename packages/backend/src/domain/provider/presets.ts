import type { ResponseMap } from './types.js';

export interface Preset {
  style: 'responses' | 'chat' | 'messages';
  bodyTemplate: string;
  responseMap: ResponseMap;
}

/** Responses style (OpenAI Responses API). */
export const responsesPreset: Preset = {
  style: 'responses',
  bodyTemplate: JSON.stringify(
    {
      model: 'MODEL_NAME',
      instructions: '{{instructions}}',
      input: '{{input}}',
      tools: '{{tools}}',
      tool_choice: 'auto',
      max_output_tokens: '{{max_output_tokens}}',
      stream: false,
    },
    null,
    2,
  ),
  responseMap: {
    style: 'responses',
    id: ['id'],
    text: ['output[type=="message"].content[type=="output_text"].text', 'output_text'],
    calls: ['output[type=="function_call"]'],
    call_id: 'call_id',
    call_name: 'name',
    call_arguments: 'arguments',
    reasoning: ['output[type=="reasoning"]'],
    usage_in: ['usage.input_tokens', 'usage.prompt_tokens'],
    usage_out: ['usage.output_tokens', 'usage.completion_tokens'],
    error: ['error.message', 'error'],
  },
};

/** Chat Completions style (OpenAI-compatible, most gateways). */
export const chatPreset: Preset = {
  style: 'chat',
  bodyTemplate: JSON.stringify(
    {
      model: 'MODEL_NAME',
      messages: '{{input}}',
      tools: '{{tools}}',
      tool_choice: 'auto',
      max_tokens: '{{max_output_tokens}}',
    },
    null,
    2,
  ),
  responseMap: {
    style: 'chat',
    id: ['id'],
    text: ['choices[0].message.content'],
    calls: ['choices[0].message.tool_calls'],
    call_id: 'id',
    call_name: 'function.name',
    call_arguments: 'function.arguments',
    reasoning: ['choices[0].message.reasoning_content'],
    usage_in: ['usage.prompt_tokens', 'usage.input_tokens'],
    usage_out: ['usage.completion_tokens', 'usage.output_tokens'],
    error: ['error.message', 'error', 'message', 'detail'],
  },
};

/** Messages style (Anthropic-like). */
export const messagesPreset: Preset = {
  style: 'messages',
  bodyTemplate: JSON.stringify(
    {
      model: 'MODEL_NAME',
      system: '{{instructions}}',
      messages: '{{input}}',
      tools: '{{tools}}',
      max_tokens: '{{max_output_tokens}}',
    },
    null,
    2,
  ),
  responseMap: {
    style: 'messages',
    id: ['id'],
    text: ['content[type=="text"].text'],
    calls: ['content[type=="tool_use"]'],
    call_id: 'id',
    call_name: 'name',
    call_arguments: 'input',
    reasoning: ['content[type=="thinking"]'],
    usage_in: ['usage.input_tokens'],
    usage_out: ['usage.output_tokens'],
    error: ['error.message', 'error'],
  },
};

export const PRESETS: Record<string, Preset> = {
  responses: responsesPreset,
  chat: chatPreset,
  messages: messagesPreset,
};
