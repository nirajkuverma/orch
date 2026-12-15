import type { BuiltinRegistry, BuiltinHandler } from './types.js';
import type { ToolInput } from './service.js';

/**
 * Built-in tool definitions (spec §9.1). Handlers ship in code and are
 * registered by later milestones (search/get_document_section in M4,
 * create_lead in M5). Admins may edit description/enabled/gating but not the
 * handler.
 */
export const BUILTIN_DEFINITIONS: Record<string, ToolInput> = {
  search_knowledge: {
    name: 'search_knowledge',
    description:
      'Search the knowledge base for passages relevant to the visitor question. Returns up to 5 short excerpts with citations, or decision "none".',
    kind: 'builtin',
    builtinHandler: 'search_knowledge',
    parametersSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 2, maxLength: 300 },
        collection: { type: 'string' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  get_document_section: {
    name: 'get_document_section',
    description:
      'Read the full text around a chunk returned by a previous search_knowledge result.',
    kind: 'builtin',
    builtinHandler: 'get_document_section',
    parametersSchema: {
      type: 'object',
      properties: { chunk_id: { type: 'string' } },
      required: ['chunk_id'],
      additionalProperties: false,
    },
  },
  create_lead: {
    name: 'create_lead',
    description:
      'Save the visitor contact details after they clearly agree to be contacted. Only use details the visitor provided.',
    kind: 'builtin',
    builtinHandler: 'create_lead',
    sideEffects: true,
    receivesPii: true,
    parametersSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 190 },
        email: { type: 'string' },
        phone: { type: 'string' },
        note: { type: 'string', maxLength: 1000 },
        consent: { type: 'boolean' },
      },
      required: ['name', 'consent'],
      additionalProperties: false,
    },
  },
};

/**
 * The runtime registry of built-in handlers. Milestones register their handlers
 * here. A handler that is not registered yet yields a tool_exception at runtime.
 */
const registry: BuiltinRegistry = {};

export function registerBuiltin(name: string, handler: BuiltinHandler): void {
  registry[name] = handler;
}

export function getBuiltins(): BuiltinRegistry {
  return registry;
}
