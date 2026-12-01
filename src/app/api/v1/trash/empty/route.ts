import { editableTopicsFilter } from '@/lib/board-access';
import { visibleSessionsFilter } from '@/lib/session-access';
import { NextResponse, NextRequest } from 'next/server';
import { authenticateUi, authErrorResponse } from '@/lib/ui-auth';
import { db } from '@/lib/db';
import { compactions, events, messages, sessionTokens, sessions, topics } from '@/lib/schema';
import { createId } from '@/lib/auth';
import { logError } from '@/lib/logging';
import { and, eq, inArray } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

/** Permanently delete ALL archived topics and sessions. UI token only. */
export async function POST(request: NextRequest) {
  try {
    const authResult = await authenticateUi(request);
    if ('error' in authResult) {
      return NextResponse.json({ error: authResult.error, code: authResult.code }, { status: authResult.status });
    }

    const archivedSessions = await db.select({ id: sessions.id }).from(sessions).where(and(eq(sessions.archived, true),visibleSessionsFilter(authResult.actor)));
    const archivedTopics = await db.select({ id: topics.id }).from(topics).where(and(eq(topics.archived, true),editableTopicsFilter(authResult.actor)));
    const sessionIds = archivedSessions.map((s) => s.id);
    const topicIds = archivedTopics.map((t) => t.id);

    await db.transaction(async (tx) => {
      if (sessionIds.length) {
        await tx.delete(messages).where(inArray(messages.sessionId, sessionIds));
        await tx.delete(compactions).where(inArray(compactions.sessionId, sessionIds));
        await tx.delete(sessionTokens).where(inArray(sessionTokens.sessionId, sessionIds));
        await tx.delete(events).where(inArray(events.sessionId, sessionIds));
        await tx.delete(sessions).where(inArray(sessions.id, sessionIds));
      }
      if (topicIds.length) {
        await tx.update(sessions).set({ topicId: null }).where(inArray(sessions.topicId, topicIds));
        await tx.update(messages).set({ topicId: null }).where(inArray(messages.topicId, topicIds));
        await tx.update(events).set({ topicId: null }).where(inArray(events.topicId, topicIds));
        await tx.delete(topics).where(inArray(topics.id, topicIds));
      }
      await tx.insert(events).values({
        id: createId('evt'), action: 'trash.emptied', actor: `human:${authResult.actor.userId}`,
        detailsJson: { sessions_deleted: sessionIds.length, topics_deleted: topicIds.length }, createdAt: new Date(),
      });
    });

    return NextResponse.json({ success: true, sessions_deleted: sessionIds.length, topics_deleted: topicIds.length });
  } catch (error) {
    logError({ consequence: 'Unable to empty trash', moduleProcess: 'trash administration / empty trash transaction', cause: 'archived session or topic deletion failed', error });
    return NextResponse.json({ error: 'Unable to empty trash: trash administration / empty trash transaction', code: 'INTERNAL_ERROR' }, { status: 500 });
  }
}
