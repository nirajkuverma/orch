import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  integer,
  bigint,
  boolean,
  timestamp,
  jsonb,
  primaryKey,
  uniqueIndex,
  index,
  customType,
  char,
} from 'drizzle-orm/pg-core';
import { uuidv7 } from 'uuidv7';

/** Postgres tsvector column (full-text search, keyword-only retrieval). */
export const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => uuidv7());

const ts = (name: string) =>
  timestamp(name, { withTimezone: true, mode: 'date', precision: 3 });

const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () => ts('updated_at').notNull().defaultNow();

// ── Workspaces & users ──────────────────────────────────────────────────────

export const workspaces = pgTable('workspaces', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  timezone: text('timezone').notNull().default('UTC'),
  defaultLanguage: text('default_language').notNull().default('english'),
  status: text('status').notNull().default('active'), // active | suspended
  /** Per-workspace HMAC salt for ip hashing (never leaves the server). */
  ipSalt: text('ip_salt').notNull(),
  createdAt: createdAt(),
});

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  mfaSecretEnc: text('mfa_secret_enc'),
  lastLoginAt: ts('last_login_at'),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: ts('locked_until'),
  createdAt: createdAt(),
});

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(), // owner | admin | editor | viewer
    createdAt: createdAt(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.workspaceId, t.userId] }) }),
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    workspaceId: text('workspace_id'),
    userId: text('user_id'),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    diffJson: jsonb('diff_json'),
    ipHash: text('ip_hash'),
    createdAt: createdAt(),
  },
  (t) => ({ byWs: index('audit_ws_idx').on(t.workspaceId, t.createdAt) }),
);

// ── Settings, keys, secrets ─────────────────────────────────────────────────

export const settings = pgTable('settings', {
  workspaceId: text('workspace_id')
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  valuesJson: jsonb('values_json').notNull(),
  version: integer('version').notNull().default(1),
  updatedBy: text('updated_by'),
  updatedAt: updatedAt(),
});

export const widgetKeys = pgTable('widget_keys', {
  id: id(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  publicKey: text('public_key').notNull().unique(),
  allowedOriginsJson: jsonb('allowed_origins_json').notNull().default(sql`'[]'::jsonb`),
  isServerKey: boolean('is_server_key').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
});

export const secrets = pgTable(
  'secrets',
  {
    id: id(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    ciphertext: text('ciphertext').notNull(),
    keyVersion: integer('key_version').notNull(),
    createdBy: text('created_by'),
    createdAt: createdAt(),
  },
  (t) => ({ uq: uniqueIndex('secrets_ws_name_uq').on(t.workspaceId, t.name) }),
);

// ── Provider profiles ───────────────────────────────────────────────────────

export const providerProfiles = pgTable(
  'provider_profiles',
  {
    id: id(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(false),
    method: text('method').notNull().default('POST'),
    url: text('url').notNull(),
    headersJson: jsonb('headers_json').notNull().default(sql`'[]'::jsonb`),
    bodyTemplate: text('body_template').notNull(),
    responseMapJson: jsonb('response_map_json').notNull(),
    style: text('style').notNull().default('chat'), // responses | chat | messages
    memoryMode: text('memory_mode').notNull().default('stateless'),
    instructions: text('instructions').notNull().default(''),
    maxRounds: integer('max_rounds').notNull().default(6),
    maxSeconds: integer('max_seconds').notNull().default(45),
    maxOutputTokens: integer('max_output_tokens').notNull().default(2000),
    maxToolCalls: integer('max_tool_calls').notNull().default(8),
    historyWindow: integer('history_window').notNull().default(12),
    priceInPerMillion: integer('price_in_per_million').notNull().default(0),
    priceOutPerMillion: integer('price_out_per_million').notNull().default(0),
    lastSendOkAt: ts('last_send_ok_at'),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by'),
    updatedAt: updatedAt(),
  },
  (t) => ({
    // Exactly one active profile per workspace.
    oneActive: uniqueIndex('one_active_profile_per_ws')
      .on(t.workspaceId)
      .where(sql`${t.isActive} = true`),
  }),
);

export const providerProfileRevisions = pgTable('provider_profile_revisions', {
  id: id(),
  profileId: text('profile_id')
    .notNull()
    .references(() => providerProfiles.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  payloadJson: jsonb('payload_json').notNull(), // secrets excluded
  savedBy: text('saved_by'),
  savedAt: createdAt(),
});

// ── Tools ───────────────────────────────────────────────────────────────────

export const tools = pgTable(
  'tools',
  {
    id: id(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    parametersSchemaJson: jsonb('parameters_schema_json').notNull(),
    kind: text('kind').notNull(), // builtin | webhook
    builtinHandler: text('builtin_handler'),
    webhookUrl: text('webhook_url'),
    webhookSecretRef: text('webhook_secret_ref'),
    isEnabled: boolean('is_enabled').notNull().default(true),
    timeoutMs: integer('timeout_ms').notNull().default(10000),
    maxOutputChars: integer('max_output_chars').notNull().default(6000),
    gatingJson: jsonb('gating_json').notNull().default(sql`'{}'::jsonb`),
    idempotent: boolean('idempotent').notNull().default(false),
    receivesPii: boolean('receives_pii').notNull().default(false),
    sideEffects: boolean('side_effects').notNull().default(false),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    version: integer('version').notNull().default(1),
    sortOrder: integer('sort_order').notNull().default(0),
    updatedBy: text('updated_by'),
    updatedAt: updatedAt(),
  },
  (t) => ({ uq: uniqueIndex('tools_ws_name_uq').on(t.workspaceId, t.name) }),
);

export const toolRevisions = pgTable('tool_revisions', {
  id: id(),
  toolId: text('tool_id')
    .notNull()
    .references(() => tools.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  payloadJson: jsonb('payload_json').notNull(),
  savedBy: text('saved_by'),
  savedAt: createdAt(),
});

// ── Sessions & conversation items ───────────────────────────────────────────

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    publicId: text('public_id').notNull().unique(),
    tokenHash: char('token_hash', { length: 64 }).notNull(),
    profileId: text('profile_id'),
    previousResponseId: text('previous_response_id'),
    summary: text('summary'),
    stateJson: jsonb('state_json').notNull().default(sql`'{}'::jsonb`),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    pageUrl: text('page_url'),
    origin: text('origin'),
    locale: text('locale'),
    status: text('status').notNull().default('active'), // active|closed|flagged
    turnCount: integer('turn_count').notNull().default(0),
    tokensIn: bigint('tokens_in', { mode: 'number' }).notNull().default(0),
    tokensOut: bigint('tokens_out', { mode: 'number' }).notNull().default(0),
    costMicros: bigint('cost_micros', { mode: 'number' }).notNull().default(0),
    createdAt: createdAt(),
    lastActivityAt: ts('last_activity_at').notNull().defaultNow(),
  },
  (t) => ({ byWs: index('sessions_ws_idx').on(t.workspaceId, t.createdAt) }),
);

export const messages = pgTable(
  'messages',
  {
    id: id(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    turnNo: integer('turn_no').notNull(),
    seq: integer('seq').notNull(),
    itemType: text('item_type').notNull(),
    role: text('role'), // user | assistant | null
    callId: text('call_id'),
    toolName: text('tool_name'),
    content: text('content'),
    payloadJson: jsonb('payload_json'),
    providerResponseId: text('provider_response_id'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    createdAt: createdAt(),
  },
  (t) => ({ bySeq: index('messages_session_seq_idx').on(t.sessionId, t.seq) }),
);

export const toolRuns = pgTable('tool_runs', {
  id: id(),
  sessionId: text('session_id')
    .notNull()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  messageId: text('message_id'),
  callId: text('call_id'),
  toolName: text('tool_name').notNull(),
  toolVersion: integer('tool_version'),
  argsJson: jsonb('args_json'),
  resultJson: jsonb('result_json'),
  ok: boolean('ok').notNull(),
  errorCode: text('error_code'),
  durationMs: integer('duration_ms'),
  isMock: boolean('is_mock').notNull().default(false),
  createdAt: createdAt(),
});

export const traces = pgTable('traces', {
  id: id(),
  sessionId: text('session_id')
    .notNull()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  turnNo: integer('turn_no').notNull(),
  roundNo: integer('round_no').notNull(),
  requestJson: jsonb('request_json'), // secrets redacted
  responseJson: jsonb('response_json'),
  httpStatus: integer('http_status'),
  latencyMs: integer('latency_ms'),
  tokensIn: integer('tokens_in'),
  tokensOut: integer('tokens_out'),
  error: text('error'),
  createdAt: createdAt(),
});

// ── Knowledge ───────────────────────────────────────────────────────────────

export const collections = pgTable('collections', {
  id: id(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
});

export const documents = pgTable(
  'documents',
  {
    id: id(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    storageKey: text('storage_key').notNull(),
    sha256: char('sha256', { length: 64 }).notNull(),
    status: text('status').notNull().default('uploaded'),
    error: text('error'),
    pageCount: integer('page_count'),
    chunkCount: integer('chunk_count').notNull().default(0),
    tokenCount: integer('token_count').notNull().default(0),
    language: text('language'),
    collectionId: text('collection_id'),
    tagsJson: jsonb('tags_json').notNull().default(sql`'[]'::jsonb`),
    sourceUrl: text('source_url'),
    isPublished: boolean('is_published').notNull().default(true),
    version: integer('version').notNull().default(1),
    parserVersion: integer('parser_version'),
    uploadedBy: text('uploaded_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    processedAt: ts('processed_at'),
  },
  (t) => ({ uq: uniqueIndex('documents_ws_sha_uq').on(t.workspaceId, t.sha256) }),
);

export const documentVersions = pgTable('document_versions', {
  id: id(),
  documentId: text('document_id')
    .notNull()
    .references(() => documents.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  storageKey: text('storage_key').notNull(),
  sha256: char('sha256', { length: 64 }).notNull(),
  uploadedBy: text('uploaded_by'),
  createdAt: createdAt(),
});

export const chunks = pgTable(
  'chunks',
  {
    id: id(),
    documentId: text('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    chunkIndex: integer('chunk_index').notNull(),
    text: text('text').notNull(),
    headingPath: text('heading_path'),
    pageFrom: integer('page_from'),
    pageTo: integer('page_to'),
    sheetName: text('sheet_name'),
    rowFrom: integer('row_from'),
    rowTo: integer('row_to'),
    tokenCount: integer('token_count'),
    contentHash: char('content_hash', { length: 64 }),
    tsv: tsvector('tsv'),
    // embedding column deferred (keyword-only build; add with pgvector later)
    createdAt: createdAt(),
  },
  (t) => ({
    gin: index('chunks_tsv_gin').using('gin', t.tsv),
    byDoc: index('chunks_doc_idx').on(t.documentId, t.chunkIndex),
  }),
);

export const ingestionJobs = pgTable('ingestion_jobs', {
  id: id(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  documentId: text('document_id'),
  kind: text('kind').notNull(), // ingest | reembed | delete
  status: text('status').notNull().default('pending'),
  step: text('step'),
  attempts: integer('attempts').notNull().default(0),
  error: text('error'),
  resultJson: jsonb('result_json'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const utilityAiRuns = pgTable('utility_ai_runs', {
  id: id(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  jobId: text('job_id'),
  task: text('task').notNull(), // embed | summarize | tag | rewrite
  model: text('model'),
  requestJson: jsonb('request_json'),
  responseJson: jsonb('response_json'),
  status: text('status'),
  httpStatus: integer('http_status'),
  latencyMs: integer('latency_ms'),
  tokensIn: integer('tokens_in'),
  tokensOut: integer('tokens_out'),
  createdAt: createdAt(),
});

// ── Leads ───────────────────────────────────────────────────────────────────

export const leads = pgTable('leads', {
  id: id(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  sessionId: text('session_id'),
  name: text('name'),
  email: text('email'),
  phone: text('phone'),
  note: text('note'),
  consent: boolean('consent').notNull().default(false),
  consentTextVersion: text('consent_text_version'),
  sourcePage: text('source_page'),
  status: text('status').notNull().default('new'), // new | contacted | closed
  createdAt: createdAt(),
});

// ── Test cases (P2) ─────────────────────────────────────────────────────────

export const testCases = pgTable('test_cases', {
  id: id(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  messagesJson: jsonb('messages_json').notNull(),
  assertionsJson: jsonb('assertions_json').notNull(),
  toolsMode: text('tools_mode').notNull().default('mock'), // live | mock
  mockJson: jsonb('mock_json'),
});

export const testRuns = pgTable('test_runs', {
  id: id(),
  caseId: text('case_id')
    .notNull()
    .references(() => testCases.id, { onDelete: 'cascade' }),
  ok: boolean('ok').notNull(),
  resultsJson: jsonb('results_json'),
  rounds: integer('rounds'),
  tokensIn: integer('tokens_in'),
  tokensOut: integer('tokens_out'),
  durationMs: integer('duration_ms'),
  createdAt: createdAt(),
});
