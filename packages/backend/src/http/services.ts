import type { Database } from '../db/client.js';
import { AuthService } from '../domain/auth/service.js';
import { AuditService } from '../domain/audit/service.js';
import { SettingsService } from '../domain/settings/service.js';
import { SecretsService } from '../domain/secrets/service.js';
import { WorkspaceService } from '../domain/workspaces/service.js';

/** All domain services, built once per process from a Database handle. */
export interface Services {
  db: Database;
  auth: AuthService;
  audit: AuditService;
  settings: SettingsService;
  secrets: SecretsService;
  workspaces: WorkspaceService;
}

export function buildServices(db: Database): Services {
  return {
    db,
    auth: new AuthService(db),
    audit: new AuditService(db),
    settings: new SettingsService(db),
    secrets: new SecretsService(db),
    workspaces: new WorkspaceService(db),
  };
}
