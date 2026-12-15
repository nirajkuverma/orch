import { eq, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { sessions } from '../../db/schema.js';
import { SettingsService } from '../settings/service.js';
import { registerBuiltin } from '../tools/builtins.js';
import type { ToolContext } from '../tools/types.js';
import { retrieve, getDocumentSection, type RetrievalSettings } from './retrieve.js';

async function retrievalSettings(
  settings: SettingsService,
  workspaceId: string,
): Promise<RetrievalSettings> {
  const s = await settings.get(workspaceId);
  return {
    searchLimit: s.search_limit,
    excerptChars: s.excerpt_chars,
    minRelativeScore: s.min_relative_score,
  };
}

/** Append chunk ids to the session's seen_chunks set (spec §6.5 precondition). */
async function rememberSeen(db: Database, sessionId: string, chunkIds: string[]): Promise<void> {
  if (chunkIds.length === 0 || !sessionId) return;
  const row = await db.query.sessions.findFirst({
    where: (t, { eq: e }) => e(t.id, sessionId),
  });
  if (!row) return;
  const state = (row.stateJson ?? {}) as Record<string, unknown>;
  const prev = Array.isArray(state.seen_chunks) ? (state.seen_chunks as string[]) : [];
  const next = [...new Set([...prev, ...chunkIds])].slice(-500);
  await db
    .update(sessions)
    .set({ stateJson: sql`${JSON.stringify({ ...state, seen_chunks: next })}::jsonb` })
    .where(eq(sessions.id, sessionId));
}

async function readSeen(db: Database, sessionId: string): Promise<string[]> {
  if (!sessionId) return [];
  const row = await db.query.sessions.findFirst({
    where: (t, { eq: e }) => e(t.id, sessionId),
  });
  const state = (row?.stateJson ?? {}) as Record<string, unknown>;
  return Array.isArray(state.seen_chunks) ? (state.seen_chunks as string[]) : [];
}

/**
 * Register the knowledge built-ins (spec §6, §9.1). Closes over the process
 * Database handle; settings and session state are read per call.
 */
export function registerKnowledgeBuiltins(db: Database): void {
  const settings = new SettingsService(db);

  registerBuiltin('search_knowledge', async (args: Record<string, unknown>, ctx: ToolContext) => {
    const query = String(args.query ?? '');
    const collectionId = args.collection ? String(args.collection) : undefined;
    const result = await retrieve(db, {
      workspaceId: ctx.workspaceId,
      query,
      collectionId,
      settings: await retrievalSettings(settings, ctx.workspaceId),
    });

    await rememberSeen(
      db,
      ctx.sessionId,
      result.hits.map((h) => h.chunkId),
    );

    if (result.decision === 'none') {
      return { decision: 'none', results: [], hint: result.hint };
    }
    return {
      decision: 'ok',
      results: result.hits.map((h) => ({
        chunk_id: h.chunkId,
        title: h.documentTitle,
        heading: h.headingPath ?? undefined,
        excerpt: h.excerpt,
        location: locationLabel(h),
        source_url: h.sourceUrl ?? undefined,
        score: h.score,
      })),
    };
  });

  registerBuiltin(
    'get_document_section',
    async (args: Record<string, unknown>, ctx: ToolContext) => {
      const chunkId = String(args.chunk_id ?? '');
      const seen = await readSeen(db, ctx.sessionId);
      try {
        const section = await getDocumentSection(db, {
          workspaceId: ctx.workspaceId,
          chunkId,
          seenChunks: seen,
        });
        return {
          title: section.documentTitle,
          heading: section.headingPath ?? undefined,
          page: section.page ?? undefined,
          text: section.text,
          truncated: section.truncated,
        };
      } catch (e) {
        const msg = (e as Error).message;
        // A recoverable refusal: tell the model, don't fault the tool.
        if (msg === 'chunk_not_seen') {
          return {
            error: 'chunk_not_available',
            hint: 'You can only read a chunk_id returned by a previous search_knowledge call this session.',
          };
        }
        if (msg === 'chunk_not_found') {
          return { error: 'chunk_not_available', hint: 'That passage is no longer available.' };
        }
        throw e;
      }
    },
  );
}

function locationLabel(h: {
  page: number | null;
  sheet: string | null;
  rowFrom: number | null;
  rowTo: number | null;
}): string | undefined {
  if (h.sheet) {
    if (h.rowFrom && h.rowTo && h.rowTo !== h.rowFrom) {
      return `sheet "${h.sheet}", rows ${h.rowFrom}–${h.rowTo}`;
    }
    if (h.rowFrom) return `sheet "${h.sheet}", row ${h.rowFrom}`;
    return `sheet "${h.sheet}"`;
  }
  if (h.page) return `page ${h.page}`;
  return undefined;
}
