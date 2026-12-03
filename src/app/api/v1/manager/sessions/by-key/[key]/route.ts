import { NextResponse, NextRequest } from 'next/server';
import { eq, sql } from 'drizzle-orm';
import { verifyScopedToken } from '@/lib/middleware';
import { db } from '@/lib/db';
import { importReceipts, messages, sessions, syncReceipts } from '@/lib/schema';
import { logError } from '@/lib/logging';
import { normalizeExternalKey } from '@/lib/external-key';
import { syncReceiptJson, SYNC_STATES, upsertSyncReceipt, type SyncState } from '@/lib/sync-receipts';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

/**
 * Resolve an external session key: `GET /api/v1/manager/sessions/by-key/<key>`
 * with a scoped token (requires `read_all`).
 *
 * This is the cursor probe a sync worker uses before uploading: it reports how
 * many messages PCP already holds for that source transcript, so the worker can
 * resume rather than re-send. A key outside the token's scope reports `found:
 * false` rather than 403, so the boundary cannot be used to test for the
 * existence of sessions the token may not read.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { key: string } },
) {
  try {
    const auth = await verifyScopedToken(request);
    if ('error' in auth) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }
    const tok = auth.token;

    if (!tok.permissions.read_all) {
      return NextResponse.json(
        { error: 'Unable to resolve session: scoped token permissions / read_all check - token lacks read_all', code: 'FORBIDDEN' },
        { status: 403 },
      );
    }

    let externalKey: string | null;
    try {
      externalKey = normalizeExternalKey(decodeURIComponent(params.key));
    } catch (error) {
      return NextResponse.json(
        {
          error: `Unable to resolve session: scoped token manager / external key validation - ${error instanceof Error ? error.message : 'invalid external key'}`,
          code: 'VALIDATION_ERROR',
        },
        { status: 400 },
      );
    }

    const [session] = await db
      .select({ id: sessions.id, topicId: sessions.topicId, title: sessions.title, mode: sessions.mode })
      .from(sessions)
      .where(eq(sessions.externalKey, externalKey!));

    const outOfScope =
      !session ||
      (tok.scope === 'folder' && session.topicId !== tok.folderId) ||
      (tok.scope === 'session' && session.id !== tok.sessionId);
    if (outOfScope) {
      return NextResponse.json({ found: false, external_key: externalKey });
    }

    // Legacy clients slice the source transcript at message_count. A physically
    // removed mirror turn still consumes its original position in that stream.
    const [cursor] = await db.select({
      visible: sql<number>`count(*)::int`,
      removed: sql<number>`(select count(*)::int from ${importReceipts} where session_id = ${session.id} and removed)`,
      last: sql<number>`greatest(coalesce(max(${messages.ordinal}), 0), (select coalesce(max(ordinal), 0) from ${importReceipts} where session_id = ${session.id}))`,
    }).from(messages).where(eq(messages.sessionId, session.id));
    const messageCount = Number(cursor.visible) + Number(cursor.removed);
    const [receipt] = await db.select().from(syncReceipts).where(eq(syncReceipts.sessionId, session.id)).limit(1);

    return NextResponse.json({
      found: true,
      external_key: externalKey,
      session_id: session.id,
      title: session.title,
      mode: session.mode,
      message_count: messageCount,
      visible_message_count: Number(cursor.visible),
      last_ordinal: Number(cursor.last),
      sync: syncReceiptJson(receipt),
    });
  } catch (error) {
    logError({
      consequence: 'Unable to resolve session',
      moduleProcess: 'scoped token manager / external session lookup',
      cause: 'token verification, external key validation, or session lookup failed',
      error,
    });
    return NextResponse.json(
      { error: 'Unable to resolve session: scoped token manager / external session lookup - internal error occurred', code: 'INTERNAL_ERROR' },
      { status: 500 },
    );
  }
}

const receiptSchema = z.object({
  provider: z.string().trim().min(1).max(64),
  device_id: z.string().trim().min(1).max(120).nullable().optional(),
  source_fingerprint: z.string().trim().min(1).max(256).nullable().optional(),
  source_updated_at: z.string().datetime({ offset: true }).nullable().optional(),
  cursor: z.number().int().min(0),
  state: z.enum(SYNC_STATES),
  last_error: z.string().max(2000).nullable().optional(),
  deployment_version: z.string().trim().max(120).nullable().optional(),
}).strict();

/**
 * Record a server-confirmed sync attempt for the stable external session key.
 * The receipt contains metadata only; transcript contents and credentials are
 * never accepted or stored here.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { key: string } },
) {
  const consequence = 'Unable to record sync receipt';
  try {
    const auth = await verifyScopedToken(request);
    if ('error' in auth) return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    const token = auth.token;
    if (!token.permissions.create_sessions) {
      return NextResponse.json({ error: `${consequence}: scoped token permissions / create_sessions check - token lacks create_sessions`, code: 'FORBIDDEN' }, { status: 403 });
    }
    let externalKey: string | null;
    try { externalKey = normalizeExternalKey(decodeURIComponent(params.key)); }
    catch (error) { return NextResponse.json({ error: `${consequence}: external key validation - ${error instanceof Error ? error.message : 'invalid external key'}`, code: 'VALIDATION_ERROR' }, { status: 400 }); }
    const parsed = receiptSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: `${consequence}: request validation - invalid receipt metadata`, code: 'VALIDATION_ERROR', details: parsed.error.flatten() }, { status: 400 });
    const [session] = await db.select({ id: sessions.id, topicId: sessions.topicId }).from(sessions).where(eq(sessions.externalKey, externalKey!)).limit(1);
    if (!session || (token.scope === 'folder' && session.topicId !== token.folderId) || (token.scope === 'session' && session.id !== token.sessionId)) {
      return NextResponse.json({ error: `${consequence}: session lookup - session not found`, code: 'NOT_FOUND' }, { status: 404 });
    }
    const body = parsed.data;
    const receipt = await upsertSyncReceipt({
      sessionId: session.id,
      sourceKey: externalKey!,
      provider: body.provider,
      deviceId: body.device_id,
      sourceFingerprint: body.source_fingerprint,
      sourceUpdatedAt: body.source_updated_at ? new Date(body.source_updated_at) : null,
      cursor: body.cursor,
      state: body.state as SyncState,
      lastError: body.last_error,
      deploymentVersion: body.deployment_version,
    });
    return NextResponse.json({ ok: true, session_id: session.id, sync: syncReceiptJson(receipt) });
  } catch (error) {
    logError({ consequence, moduleProcess: 'scoped token manager / sync receipt', cause: 'receipt validation or persistence failed', error });
    return NextResponse.json({ error: `${consequence}: scoped token manager / sync receipt - internal error occurred`, code: 'INTERNAL_ERROR' }, { status: 500 });
  }
}
