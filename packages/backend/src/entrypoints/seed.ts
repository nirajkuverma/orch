import { getDb, closeDb } from '../db/client.js';
import { users } from '../db/schema.js';
import { hashPassword } from '../domain/auth/passwords.js';
import { WorkspaceService } from '../domain/workspaces/service.js';
import { logger } from '../lib/logging.js';

/** Creates a demo owner user + workspace for local development. */
async function main(): Promise<void> {
  const db = getDb();
  const email = 'owner@example.com';
  const password = 'password12345';

  const [user] = await db
    .insert(users)
    .values({ email, passwordHash: await hashPassword(password), name: 'Demo Owner' })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id });

  let userId = user?.id;
  if (!userId) {
    const existing = await db.query.users.findFirst({
      columns: { id: true },
      where: (u, { eq }) => eq(u.email, email),
    });
    userId = existing!.id;
  }

  const ws = await new WorkspaceService(db).create({
    name: 'Demo Workspace',
    slug: `demo-${Date.now()}`,
    ownerUserId: userId,
  });

  logger.info({ email, password, workspaceId: ws.id }, 'seed complete');
  await closeDb();
}

main().catch((err) => {
  logger.error({ err }, 'seed failed');
  process.exit(1);
});
