import AjvModule, { type ValidateFunction } from 'ajv';
import addFormatsModule from 'ajv-formats';

// CJS/ESM interop under NodeNext: the runtime value may be wrapped in .default,
// while the precise constructor/function types come from the module's default.
type AjvCtor = typeof import('ajv').default;
type AddFormats = typeof import('ajv-formats').default;
const Ajv = ((AjvModule as unknown as { default?: unknown }).default ??
  AjvModule) as AjvCtor;
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ??
  addFormatsModule) as AddFormats;

/**
 * Model-facing tool argument validation (spec §9.3), a strict subset of JSON
 * Schema with NO type coercion ("5" is not an integer). Unknown properties are
 * dropped unless the schema allows them (removeAdditional). `default` fills
 * missing values.
 */
const ajv = new Ajv({
  coerceTypes: false, // "5" !== 5 (spec requirement)
  removeAdditional: true, // drop unknown props unless schema allows
  useDefaults: true, // apply `default`
  allErrors: true,
  strict: false, // tolerate the subset without throwing on meta
});
addFormats(ajv);

const cache = new Map<string, ValidateFunction>();

function compile(schema: object): ValidateFunction {
  const key = JSON.stringify(schema);
  const existing = cache.get(key);
  if (existing) return existing;
  const fn = ajv.compile(schema);
  cache.set(key, fn);
  return fn;
}

export interface ValidationResult {
  ok: boolean;
  /** The mutated data (defaults applied, unknown props removed) on success. */
  value?: unknown;
  errors?: string[];
}

/** Validate `data` against a tool parameters schema. Mutates a copy of data. */
export function validateArgs(schema: object, data: unknown): ValidationResult {
  // Clone so removeAdditional/useDefaults don't mutate the caller's object.
  const copy = structuredClone(data);
  const validate = compile(schema);
  const valid = validate(copy);
  if (valid) return { ok: true, value: copy };
  const errors = (validate.errors ?? []).map((e) => {
    const field = e.instancePath.replace(/^\//, '').replace(/\//g, '.') || e.params?.['missingProperty'] || '(root)';
    return `${field}: ${e.message}`;
  });
  return { ok: false, errors };
}
