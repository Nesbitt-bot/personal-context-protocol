import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { authenticateUi, authErrorResponse } from '@/lib/ui-auth';
import { db } from '@/lib/db';
import type { NotificationHistoryRow } from '@/lib/notification-types';

export const dynamic = 'force-dynamic';
const MAX_LIMIT = 50;

export async function GET(request: NextRequest) {
  const auth = await authenticateUi(request);
  if ('error' in auth) return authErrorResponse(auth);
  if (auth.actor.kind !== 'user') return NextResponse.json({ error: 'Sign in with your PCP account.' }, { status: 403 });
  const params = request.nextUrl.searchParams;
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(Number(params.get('limit'))) || 20));
  const before = params.get('before');
  if (before && (!/^\d{1,19}$/.test(before) || BigInt(before) > BigInt('9223372036854775807'))) {
    return NextResponse.json({ error: 'Invalid history cursor.' }, { status: 400 });
  }
  const rows = await db.execute<NotificationHistoryRow>(sql`
    SELECT id::text AS id, kind, object_id, status, title, body, detail, attempt, created_at
    FROM notification_history WHERE user_id = ${auth.userId}
      ${before ? sql`AND id < ${before}::bigint` : sql``}
    ORDER BY id DESC LIMIT ${limit + 1}`);
  const history = rows.slice(0, limit);
  return NextResponse.json({ history, next_cursor: rows.length > limit ? history.at(-1)?.id : null },
    { headers: { 'Cache-Control': 'private, no-store' } });
}
