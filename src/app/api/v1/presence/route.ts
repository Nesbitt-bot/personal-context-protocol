import { visibleTasksFilter } from '@/lib/board-access';
import { NextRequest, NextResponse } from 'next/server';
import { and, eq, isNull, ne, or } from 'drizzle-orm';
import { authenticateUi, authErrorResponse } from '@/lib/ui-auth';
import { visibleSessionsFilter } from '@/lib/session-access';
import { db } from '@/lib/db';
import { sessionPresence, sessions, syncReceipts, tasks } from '@/lib/schema';
import { presenceLights } from '@/lib/presence';

export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  const auth = await authenticateUi(request);
  if ('error' in auth) return authErrorResponse(auth);
  const rows = await db
    .select({
      id: sessions.id,
      taskId: sessions.taskId,
      state: sessionPresence.state,
      seenAt: sessionPresence.seenAt,
      syncState: syncReceipts.state,
      syncCursor: syncReceipts.cursor,
      syncConfirmedAt: syncReceipts.confirmedAt,
      syncAttemptedAt: syncReceipts.attemptedAt,
      syncLastError: syncReceipts.lastError,
    })
    .from(sessions)
    .leftJoin(sessionPresence, eq(sessions.id, sessionPresence.sessionId))
    .leftJoin(syncReceipts, eq(syncReceipts.sessionId, sessions.id))
    .where(and(visibleSessionsFilter(auth.actor), or(isNull(sessionPresence.state), ne(sessionPresence.state, 'closed'))));
  const parents =
    rows.length
      ? await db.select({ id: tasks.id, parentId: tasks.parentId }).from(tasks).where(visibleTasksFilter(auth.actor))
      : [];
  const lights = presenceLights(rows.flatMap(row => row.seenAt ? [{
    id: row.id,
    taskId: row.taskId,
    state: row.state ?? 'closed',
    seenAt: row.seenAt,
    sync: {
      state: (row.syncState as 'synced' | 'queued' | 'failed' | 'conflict' | 'never' | null) ?? 'never',
      cursor: row.syncCursor ?? 0,
      confirmedAt: row.syncConfirmedAt?.getTime() ?? null,
      attemptedAt: row.syncAttemptedAt?.getTime() ?? null,
      lastError: row.syncLastError,
    },
  }] : []), parents, Date.now());
  return NextResponse.json(lights, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
