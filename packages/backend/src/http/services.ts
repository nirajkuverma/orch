import type { Database } from '../db/client.js';
import { AuthService } from '../domain/auth/service.js';
import { AuditService } from '../domain/audit/service.js';
import { SettingsService } from '../domain/settings/service.js';
import { SecretsService } from '../domain/secrets/service.js';
import { WorkspaceService } from '../domain/workspaces/service.js';
import { UsersService } from '../domain/users/service.js';
import { ProviderService } from '../domain/provider/service.js';
import { ToolsService } from '../domain/tools/service.js';
import { KnowledgeService } from '../domain/knowledge/service.js';
import { registerKnowledgeBuiltins } from '../domain/knowledge/builtins.js';
import { SessionsService } from '../domain/sessions/service.js';
import { LeadsService, registerLeadBuiltin } from '../domain/leads/service.js';
import { enqueueIngest } from '../lib/queue.js';

/** All domain services, built once per process from a Database handle. */
export interface Services {
  db: Database;
  auth: AuthService;
  audit: AuditService;
  settings: SettingsService;
  secrets: SecretsService;
  workspaces: WorkspaceService;
  users: UsersService;
  provider: ProviderService;
  tools: ToolsService;
  knowledge: KnowledgeService;
  sessions: SessionsService;
  leads: LeadsService;
}

export function buildServices(db: Database): Services {
  // Register built-in tool handlers that need the Database handle (spec §9.1).
  registerKnowledgeBuiltins(db);
  registerLeadBuiltin(db);
  return {
    db,
    auth: new AuthService(db),
    audit: new AuditService(db),
    settings: new SettingsService(db),
    secrets: new SecretsService(db),
    workspaces: new WorkspaceService(db),
    users: new UsersService(db),
    provider: new ProviderService(db),
    tools: new ToolsService(db),
    knowledge: new KnowledgeService(db, (data) => enqueueIngest(db, data)),
    sessions: new SessionsService(db),
    leads: new LeadsService(db),
  };
}
