import { franc } from 'franc-min';

/** ISO 639-3 → Postgres text-search dictionary (default: english). */
const DICTIONARY: Record<string, string> = {
  eng: 'english',
  fra: 'french',
  deu: 'german',
  spa: 'spanish',
  por: 'portuguese',
  ita: 'italian',
  nld: 'dutch',
  rus: 'russian',
  swe: 'swedish',
  nor: 'norwegian',
  dan: 'danish',
  fin: 'finnish',
};

/**
 * Detect the document language and map it to a Postgres FTS dictionary.
 * Falls back to the workspace default on low confidence.
 */
export function detectLanguage(text: string, fallback = 'english'): string {
  const sample = text.slice(0, 4000);
  if (sample.trim().length < 20) return fallback;
  const code = franc(sample, { minLength: 10 });
  if (code === 'und') return fallback;
  return DICTIONARY[code] ?? fallback;
}

/** Only these dictionaries are safe to pass to to_tsvector in this build. */
const SUPPORTED = new Set(Object.values(DICTIONARY).concat('simple'));

export function safeDictionary(language: string | null | undefined): string {
  return language && SUPPORTED.has(language) ? language : 'english';
}
