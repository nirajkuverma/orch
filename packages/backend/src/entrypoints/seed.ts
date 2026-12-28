import { sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { getDb, closeDb } from '../db/client.js';
import { users } from '../db/schema.js';
import { hashPassword } from '../domain/auth/passwords.js';
import { WorkspaceService } from '../domain/workspaces/service.js';
import { logger } from '../lib/logging.js';

/**
 * Creates an owner user + workspace. Defaults to demo credentials for local
 * development; override via ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_NAME /
 * ADMIN_WORKSPACE for a real first admin (e.g. a one-off seed on a host).
 * The password is never logged.
 */
async function main(): Promise<void> {
  const db = getDb();
  const email = process.env.ADMIN_EMAIL ?? 'owner@example.com';
  const password = process.env.ADMIN_PASSWORD ?? 'password12345';
  const name = process.env.ADMIN_NAME ?? 'Demo Owner';
  const workspaceName = process.env.ADMIN_WORKSPACE ?? 'Demo Workspace';

  const id = uuidv7();
  await db
    .insert(users)
    .values({ id, email, passwordHash: await hashPassword(password), name })
    // No-op on the unique email conflict = "do nothing".
    .onDuplicateKeyUpdate({ set: { email: sql`email` } });

  const existing = await db.query.users.findFirst({
    columns: { id: true },
    where: (u, { eq }) => eq(u.email, email),
  });
  const userId = existing!.id;

  const ws = await new WorkspaceService(db).create({
    name: workspaceName,
    slug: `ws-${Date.now()}`,
    ownerUserId: userId,
  });

  logger.info({ email, name, workspaceId: ws.id }, 'seed complete');
  await closeDb();
}

main().catch((err) => {
  logger.error({ err }, 'seed failed');
  process.exit(1);
});
