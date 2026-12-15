import { Router } from 'express';
import { authRoutes } from './routes/auth.js';
import { workspaceRoutes } from './routes/workspaces.js';
import { settingsRoutes } from './routes/settings.js';
import { secretsRoutes } from './routes/secrets.js';
import { providerRoutes } from './routes/provider.js';
import { toolsRoutes } from './routes/tools.js';
import { documentRoutes } from './routes/documents.js';
import { observabilityRoutes } from './routes/observability.js';
import { installRoutes } from './routes/install.js';

/** Mounts all /v1/admin routes. */
export function adminRouter(): Router {
  const r = Router();
  r.use(authRoutes());
  r.use(workspaceRoutes());
  r.use(settingsRoutes());
  r.use(secretsRoutes());
  r.use(providerRoutes());
  r.use(toolsRoutes());
  r.use(documentRoutes());
  r.use(observabilityRoutes());
  r.use(installRoutes());
  return r;
}
