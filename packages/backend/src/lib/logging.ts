import { pino } from 'pino';
import { loadEnv } from '../config/env.js';

const env = loadEnv();

/**
 * Structured JSON logger. Never log message text, tokens or secrets at info
 * level (spec §15.5). Redaction paths strip common secret-bearing fields.
 */
export const logger = pino({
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
