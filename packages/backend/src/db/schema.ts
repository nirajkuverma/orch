import { sql } from 'drizzle-orm';
import {
  mysqlTable,
  varchar,
  text,
  int,
  bigint,
  boolean,
  datetime,
  json,
  char,
  primaryKey,
  uniqueIndex,
  index,
} from 'drizzle-orm/mysql-core';
import { uuidv7 } from 'uuidv7';

// ── Column helpers ───────────────────────────────────────────────────────────
// MySQL cannot index/PK an unbounded TEXT column, so every id, foreign key,
// unique or indexed string is a bounded varchar. Free-form bodies stay TEXT.

/** uuidv7 primary key (36 chars). */
const id = () =>
  varchar('id', { length: 36 })
    .primaryKey()
    .$defaultFn(() => uuidv7());

/** A foreign-key / id reference column (uuidv7, 36 chars). */
const idRef = (name: string) => varchar(name, { length: 36 });

/** datetime(3) with an app-side default so it is DB-portable. */
const ts = (name: string) => datetime(name, { mode: 'date', fsp: 3 });
const createdAt = () => ts('created_at').notNull().$defaultFn(() => new Date());
const updatedAt = () => ts('updated_at').notNull().$defaultFn(() => new Date());

// ── Workspaces & users ──────────────────────────────────────────────────────

export const workspaces = mysqlTable('workspaces', {
  id: id(),
  name: varchar('name', { length: 255 }).notNull(),
  slug: varchar('slug', { length: 255 }).notNull().unique(),
  timezone: varchar('timezone', { length: 64 }).notNull().default('UTC'),
  defaultLanguage: varchar('default_language', { length: 64 }).notNull().default('english'),
  status: varchar('status', { length: 32 }).notNull().default('active'), // active | suspended
  /** Per-workspace HMAC salt for ip hashing (never leaves the server). */
  ipSalt: varchar('ip_salt', { length: 64 }).notNull(),
  createdAt: createdAt(),
});

export const users = mysqlTable('users', {
  id: id(),
  email: varchar('email', { length: 320 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  mfaSecretEnc: text('mfa_secret_enc'),
  lastLoginAt: ts('last_login_at'),
  failedLogins: int('failed_logins').notNull().default(0),
  lockedUntil: ts('locked_until'),
  createdAt: createdAt(),
});

export const workspaceMembers = mysqlTable(
  'workspace_members',
  {
    workspaceId: idRef('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: idRef('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: varchar('role', { length: 32 }).notNull(), // owner | admin | editor | viewer
    createdAt: createdAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.workspaceId, t.userId] }) }),
);

export const auditLog = mysqlTable(
  'audit_log',
  {
    id: id(),
    workspaceId: idRef('workspace_id'),
    userId: idRef('user_id'),
    action: varchar('action', { length: 128 }).notNull(),
    targetType: varchar('target_type', { length: 64 }),
    targetId: varchar('target_id', { length: 64 }),
    diffJson: json('diff_json'),
    ipHash: varchar('ip_hash', { length: 64 }),
    createdAt: createdAt(),
  },
  (t) => ({ byWs: index('audit_ws_idx').on(t.workspaceId, t.createdAt) }),
);

// ── Settings, keys, secrets ─────────────────────────────────────────────────

export const settings = mysqlTable('settings', {
  workspaceId: idRef('workspace_id')
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  valuesJson: json('values_json').notNull(),
  version: int('version').notNull().default(1),
  updatedBy: idRef('updated_by'),
  updatedAt: updatedAt(),
});

export const widgetKeys = mysqlTable('widget_keys', {
  id: id(),
  workspaceId: idRef('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  publicKey: varchar('public_key', { length: 64 }).notNull().unique(),
  allowedOriginsJson: json('allowed_origins_json').notNull().$defaultFn(() => [] as string[]),
  isServerKey: boolean('is_server_key').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
});

export const secrets = mysqlTable(
  'secrets',
  {
    id: id(),
    workspaceId: idRef('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    ciphertext: text('ciphertext').notNull(),
    keyVersion: int('key_version').notNull(),
    createdBy: idRef('created_by'),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('secrets_ws_name_uq').on(t.workspaceId, t.name) }),
);

// ── Provider profiles ───────────────────────────────────────────────────────

export const providerProfiles = mysqlTable('provider_profiles', {
  id: id(),
  workspaceId: idRef('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 255 }).notNull(),
  // NOTE: MySQL has no partial unique index, so the old
  // "exactly one active profile per workspace" constraint is enforced in the
  // application layer (ProviderService) instead of the DB.
  isActive: boolean('is_active').notNull().default(false),
  method: varchar('method', { length: 16 }).notNull().default('POST'),
  url: varchar('url', { length: 1024 }).notNull(),
  headersJson: json('headers_json').notNull().$defaultFn(() => [] as unknown[]),
  bodyTemplate: text('body_template').notNull(),
  responseMapJson: json('response_map_json').notNull(),
  style: varchar('style', { length: 32 }).notNull().default('chat'), // responses | chat | messages
  memoryMode: varchar('memory_mode', { length: 32 }).notNull().default('stateless'),
  instructions: text('instructions').notNull(),
  maxRounds: int('max_rounds').notNull().default(6),
  maxSeconds: int('max_seconds').notNull().default(45),
  maxOutputTokens: int('max_output_tokens').notNull().default(2000),
  maxToolCalls: int('max_tool_calls').notNull().default(8),
  historyWindow: int('history_window').notNull().default(12),
  priceInPerMillion: int('price_in_per_million').notNull().default(0),
  priceOutPerMillion: int('price_out_per_million').notNull().default(0),
  lastSendOkAt: ts('last_send_ok_at'),
  version: int('version').notNull().default(1),
  updatedBy: idRef('updated_by'),
  updatedAt: updatedAt(),
});

export const providerProfileRevisions = mysqlTable('provider_profile_revisions', {
  id: id(),
  profileId: idRef('profile_id')
    .notNull()
    .references(() => providerProfiles.id, { onDelete: 'cascade' }),
  version: int('version').notNull(),
  payloadJson: json('payload_json').notNull(), // secrets excluded
  savedBy: idRef('saved_by'),
  savedAt: createdAt(),
});

// ── Tools ───────────────────────────────────────────────────────────────────

export const tools = mysqlTable(
  'tools',
  {
    id: id(),
    workspaceId: idRef('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description').notNull(),
    parametersSchemaJson: json('parameters_schema_json').notNull(),
    kind: varchar('kind', { length: 32 }).notNull(), // builtin | webhook
    builtinHandler: varchar('builtin_handler', { length: 128 }),
    webhookUrl: varchar('webhook_url', { length: 1024 }),
    webhookSecretRef: varchar('webhook_secret_ref', { length: 128 }),
    isEnabled: boolean('is_enabled').notNull().default(true),
    timeoutMs: int('timeout_ms').notNull().default(10000),
    maxOutputChars: int('max_output_chars').notNull().default(6000),
    gatingJson: json('gating_json').notNull().$defaultFn(() => ({})),
    idempotent: boolean('idempotent').notNull().default(false),
    receivesPii: boolean('receives_pii').notNull().default(false),
    sideEffects: boolean('side_effects').notNull().default(false),
    consecutiveFailures: int('consecutive_failures').notNull().default(0),
    version: int('version').notNull().default(1),
    sortOrder: int('sort_order').notNull().default(0),
    updatedBy: idRef('updated_by'),
    updatedAt: updatedAt(),
  },
  (t) => ({ uq: uniqueIndex('tools_ws_name_uq').on(t.workspaceId, t.name) }),
);

export const toolRevisions = mysqlTable('tool_revisions', {
  id: id(),
  toolId: idRef('tool_id')
    .notNull()
    .references(() => tools.id, { onDelete: 'cascade' }),
  version: int('version').notNull(),
  payloadJson: json('payload_json').notNull(),
  savedBy: idRef('saved_by'),
  savedAt: createdAt(),
});

// ── Sessions & conversation items ───────────────────────────────────────────

export const sessions = mysqlTable(
  'sessions',
  {
    id: id(),
    workspaceId: idRef('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    publicId: varchar('public_id', { length: 64 }).notNull().unique(),
    tokenHash: char('token_hash', { length: 64 }).notNull(),
    profileId: idRef('profile_id'),
    previousResponseId: varchar('previous_response_id', { length: 255 }),
    summary: text('summary'),
    stateJson: json('state_json').notNull().$defaultFn(() => ({})),
    ipHash: varchar('ip_hash', { length: 64 }),
    userAgent: text('user_agent'),
    pageUrl: text('page_url'),
    origin: varchar('origin', { length: 255 }),
    locale: varchar('locale', { length: 64 }),
    status: varchar('status', { length: 32 }).notNull().default('active'), // active|closed|flagged
    turnCount: int('turn_count').notNull().default(0),
    tokensIn: bigint('tokens_in', { mode: 'number' }).notNull().default(0),
    tokensOut: bigint('tokens_out', { mode: 'number' }).notNull().default(0),
    costMicros: bigint('cost_micros', { mode: 'number' }).notNull().default(0),
    createdAt: createdAt(),
    lastActivityAt: ts('last_activity_at').notNull().$defaultFn(() => new Date()),
  },
  (t) => ({ byWs: index('sessions_ws_idx').on(t.workspaceId, t.createdAt) }),
);

export const messages = mysqlTable(
  'messages',
  {
    id: id(),
    sessionId: idRef('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    turnNo: int('turn_no').notNull(),
    seq: int('seq').notNull(),
    itemType: varchar('item_type', { length: 32 }).notNull(),
    role: varchar('role', { length: 16 }), // user | assistant | null
    callId: varchar('call_id', { length: 128 }),
    toolName: varchar('tool_name', { length: 128 }),
    content: text('content'),
    payloadJson: json('payload_json'),
    providerResponseId: varchar('provider_response_id', { length: 255 }),
    tokensIn: int('tokens_in'),
    tokensOut: int('tokens_out'),
    createdAt: createdAt(),
  },
  (t) => ({ bySeq: index('messages_session_seq_idx').on(t.sessionId, t.seq) }),
);

export const toolRuns = mysqlTable('tool_runs', {
  id: id(),
  sessionId: idRef('session_id')
    .notNull()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  messageId: idRef('message_id'),
  callId: varchar('call_id', { length: 128 }),
  toolName: varchar('tool_name', { length: 128 }).notNull(),
  toolVersion: int('tool_version'),
  argsJson: json('args_json'),
  resultJson: json('result_json'),
  ok: boolean('ok').notNull(),
  errorCode: varchar('error_code', { length: 128 }),
  durationMs: int('duration_ms'),
  isMock: boolean('is_mock').notNull().default(false),
  createdAt: createdAt(),
});

export const traces = mysqlTable('traces', {
  id: id(),
  sessionId: idRef('session_id')
    .notNull()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  turnNo: int('turn_no').notNull(),
  roundNo: int('round_no').notNull(),
  requestJson: json('request_json'), // secrets redacted
  responseJson: json('response_json'),
  httpStatus: int('http_status'),
  latencyMs: int('latency_ms'),
  tokensIn: int('tokens_in'),
  tokensOut: int('tokens_out'),
  error: text('error'),
  createdAt: createdAt(),
});

// ── Knowledge ───────────────────────────────────────────────────────────────

export const collections = mysqlTable('collections', {
  id: id(),
  workspaceId: idRef('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
});

export const documents = mysqlTable(
  'documents',
  {
    id: id(),
    workspaceId: idRef('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 512 }).notNull(),
    filename: varchar('filename', { length: 512 }).notNull(),
    mimeType: varchar('mime_type', { length: 128 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    storageKey: varchar('storage_key', { length: 512 }).notNull(),
    sha256: char('sha256', { length: 64 }).notNull(),
    status: varchar('status', { length: 32 }).notNull().default('uploaded'),
    error: text('error'),
    pageCount: int('page_count'),
    chunkCount: int('chunk_count').notNull().default(0),
    tokenCount: int('token_count').notNull().default(0),
    language: varchar('language', { length: 64 }),
    collectionId: idRef('collection_id'),
    tagsJson: json('tags_json').notNull().$defaultFn(() => [] as string[]),
    sourceUrl: text('source_url'),
    isPublished: boolean('is_published').notNull().default(true),
    version: int('version').notNull().default(1),
    parserVersion: int('parser_version'),
    uploadedBy: idRef('uploaded_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    processedAt: ts('processed_at'),
  },
  (t) => ({ uq: uniqueIndex('documents_ws_sha_uq').on(t.workspaceId, t.sha256) }),
);

export const documentVersions = mysqlTable('document_versions', {
  id: id(),
  documentId: idRef('document_id')
    .notNull()
    .references(() => documents.id, { onDelete: 'cascade' }),
  version: int('version').notNull(),
  storageKey: varchar('storage_key', { length: 512 }).notNull(),
  sha256: char('sha256', { length: 64 }).notNull(),
  uploadedBy: idRef('uploaded_by'),
  createdAt: createdAt(),
});

export const chunks = mysqlTable(
  'chunks',
  {
    id: id(),
    documentId: idRef('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    workspaceId: idRef('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    chunkIndex: int('chunk_index').notNull(),
    text: text('text').notNull(),
    headingPath: text('heading_path'),
    pageFrom: int('page_from'),
    pageTo: int('page_to'),
    sheetName: varchar('sheet_name', { length: 255 }),
    rowFrom: int('row_from'),
    rowTo: int('row_to'),
    tokenCount: int('token_count'),
    contentHash: char('content_hash', { length: 64 }),
    // Keyword retrieval uses a MySQL FULLTEXT index on `text` (see migration);
    // the Postgres tsvector column + GIN index are gone.
    createdAt: createdAt(),
  },
  (t) => ({
    byDoc: index('chunks_doc_idx').on(t.documentId, t.chunkIndex),
  }),
);

export const ingestionJobs = mysqlTable('ingestion_jobs', {
  id: id(),
  workspaceId: idRef('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  documentId: idRef('document_id'),
  kind: varchar('kind', { length: 32 }).notNull(), // ingest | reembed | delete
  status: varchar('status', { length: 32 }).notNull().default('pending'),
  step: varchar('step', { length: 64 }),
  attempts: int('attempts').notNull().default(0),
  error: text('error'),
  resultJson: json('result_json'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const utilityAiRuns = mysqlTable('utility_ai_runs', {
  id: id(),
  workspaceId: idRef('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  jobId: idRef('job_id'),
  task: varchar('task', { length: 32 }).notNull(), // embed | summarize | tag | rewrite
  model: varchar('model', { length: 128 }),
  requestJson: json('request_json'),
  responseJson: json('response_json'),
  status: varchar('status', { length: 32 }),
  httpStatus: int('http_status'),
  latencyMs: int('latency_ms'),
  tokensIn: int('tokens_in'),
  tokensOut: int('tokens_out'),
  createdAt: createdAt(),
});

// ── Leads ───────────────────────────────────────────────────────────────────

export const leads = mysqlTable('leads', {
  id: id(),
  workspaceId: idRef('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  sessionId: idRef('session_id'),
  name: varchar('name', { length: 255 }),
  email: varchar('email', { length: 320 }),
  phone: varchar('phone', { length: 64 }),
  note: text('note'),
  consent: boolean('consent').notNull().default(false),
  consentTextVersion: varchar('consent_text_version', { length: 64 }),
  sourcePage: text('source_page'),
  status: varchar('status', { length: 32 }).notNull().default('new'), // new | contacted | closed
  createdAt: createdAt(),
});

// ── Test cases (P2) ─────────────────────────────────────────────────────────

export const testCases = mysqlTable('test_cases', {
  id: id(),
  workspaceId: idRef('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 255 }).notNull(),
  messagesJson: json('messages_json').notNull(),
  assertionsJson: json('assertions_json').notNull(),
  toolsMode: varchar('tools_mode', { length: 16 }).notNull().default('mock'), // live | mock
  mockJson: json('mock_json'),
});

export const testRuns = mysqlTable('test_runs', {
  id: id(),
  caseId: idRef('case_id')
    .notNull()
    .references(() => testCases.id, { onDelete: 'cascade' }),
  ok: boolean('ok').notNull(),
  resultsJson: json('results_json'),
  rounds: int('rounds'),
  tokensIn: int('tokens_in'),
  tokensOut: int('tokens_out'),
  durationMs: int('duration_ms'),
  createdAt: createdAt(),
});

// ── Admin sessions & advisory locks (replace Redis on single-host deploys) ───

export const adminSessions = mysqlTable(
  'admin_sessions',
  {
    sid: varchar('sid', { length: 64 }).primaryKey(),
    userId: idRef('user_id').notNull(),
    csrfToken: varchar('csrf_token', { length: 64 }).notNull(),
    createdAt: createdAt(),
    expiresAt: ts('expires_at').notNull(),
  },
  (t) => ({ byExpiry: index('admin_sessions_expiry_idx').on(t.expiresAt) }),
);

/**
 * Per-session advisory lock (one turn per session). A DB-row lock (token + TTL
 * + compare-and-delete) works across a pooled connection, unlike MySQL's
 * connection-scoped GET_LOCK.
 */
export const sessionLocks = mysqlTable('session_locks', {
  sessionId: varchar('session_id', { length: 64 }).primaryKey(),
  token: varchar('token', { length: 64 }).notNull(),
  expiresAt: ts('expires_at').notNull(),
});

// ── Background jobs (replaces BullMQ/Redis on single-process hosting) ─────────
// Drained by a protected endpoint that cPanel cron pings on a schedule.

export const jobs = mysqlTable(
  'jobs',
  {
    id: id(),
    queue: varchar('queue', { length: 32 }).notNull(), // ingest | summary | retention | webhooks
    status: varchar('status', { length: 16 }).notNull().default('pending'), // pending|active|done|failed
    dedupeKey: varchar('dedupe_key', { length: 191 }),
    payloadJson: json('payload_json').notNull(),
    attempts: int('attempts').notNull().default(0),
    maxAttempts: int('max_attempts').notNull().default(4),
    runAfter: ts('run_after').notNull().$defaultFn(() => new Date()),
    lockedAt: ts('locked_at'),
    lockedBy: varchar('locked_by', { length: 64 }),
    lastError: text('last_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    byPoll: index('jobs_poll_idx').on(t.queue, t.status, t.runAfter),
    dedupe: uniqueIndex('jobs_dedupe_uq').on(t.dedupeKey),
  }),
);

export { sql };
