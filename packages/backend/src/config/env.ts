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
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),

  S3_ENDPOINT: z.string().url().default('http://localhost:9000'),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('orch-uploads'),
  S3_ACCESS_KEY_ID: z.string().default('orch'),
  S3_SECRET_ACCESS_KEY: z.string().default('orchsecret'),
  S3_FORCE_PATH_STYLE: boolish,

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
    DATABASE_URL: 'postgres://orch:orch@localhost:5432/orch',
    MASTER_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    AUTH_SECRET: Buffer.alloc(48, 9).toString('base64'),
  });
}
