import { z } from 'zod';

const boolish = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

const csv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.string().default('info'),
  PUBLIC_API_BASE_URL: z.string().url().default('http://localhost:4000'),
  CDN_BASE_URL: z.string().url().default('http://localhost:4000/widget'),

  API_PORT: z.coerce.number().int().positive().default(4000),
  TRUSTED_PROXIES: csv,
  CLIENT_IP_HEADER: z.string().default('x-forwarded-for'),

  DATABASE_URL: z.string().min(1),

  // Local-disk object storage (replaces S3 on single-host cPanel deploys).
  STORAGE_DIR: z.string().default('./data/uploads'),

  // Background jobs run via a MySQL-backed queue drained by a protected
  // endpoint (cPanel cron pings it); this token authenticates that endpoint.
  JOB_DRAIN_TOKEN: z.string().optional(),

  MASTER_ENCRYPTION_KEY: z.string().min(1),
  MASTER_KEY_VERSION: z.coerce.number().int().positive().default(1),

  AUTH_SECRET: z.string().min(1),
  SESSION_COOKIE_NAME: z.string().default('orch_admin'),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(24),

  PROVIDER_PRIVATE_HOST_ALLOWLIST: csv,
  EMBEDDINGS_ENABLED: boolish,
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}

/** For tests: override and reset the cached env. */
export function setEnvForTest(env: Partial<Env>): void {
  cached = { ...(cached ?? loadEnvDefaults()), ...env } as Env;
}

export function resetEnvCache(): void {
  cached = null;
}

function loadEnvDefaults(): Env {
  return EnvSchema.parse({
    DATABASE_URL: 'mysql://orch:orch@localhost:3306/orch',
    MASTER_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    AUTH_SECRET: Buffer.alloc(48, 9).toString('base64'),
  });
}
