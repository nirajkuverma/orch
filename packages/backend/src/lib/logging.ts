import { pino, type Logger } from 'pino';
import { loadEnv } from '../config/env.js';

/**
 * Structured JSON logger. Never log message text, tokens or secrets at info
 * level (spec §15.5). Redaction paths strip common secret-bearing fields.
 *
 * The underlying pino instance is created lazily on first use so that importing
 * this module does not read the environment before it is configured (important
 * for tests, which set env inside their setup, and for the real entrypoints).
 */
let instance: Logger | null = null;

function build(): Logger {
  const env = loadEnv();
  return pino({
    level: env.LOG_LEVEL,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-widget-key"]',
        'req.headers["x-visitor-token"]',
        '*.password',
        '*.passwordHash',
        '*.ciphertext',
        '*.token',
        '*.secret',
      ],
      censor: '••••',
    },
    base: { service: 'orch' },
    transport:
      env.NODE_ENV === 'development'
        ? { target: 'pino-pretty', options: { colorize: true } }
        : undefined,
  });
}

function get(): Logger {
  if (!instance) instance = build();
  return instance;
}

/** Proxy so `logger.info(...)` works but the pino instance is built on demand. */
export const logger = new Proxy({} as Logger, {
  get(_t, prop: string | symbol) {
    const real = get() as unknown as Record<string | symbol, unknown>;
    const v = real[prop];
    return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(real) : v;
  },
}) as Logger;
