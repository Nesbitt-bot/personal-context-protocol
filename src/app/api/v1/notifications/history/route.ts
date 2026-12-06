import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { withNotificationUser } from '@/lib/notification-devices';
import type { NotificationHistoryGroup, NotificationHistoryRow } from '@/lib/notification-types';

export const dynamic = 'force-dynamic';
const MAX_LIMIT = 50;
const columns = sql`h.id::text AS id, h.kind, h.object_id, h.status, h.title, h.body, h.detail, h.attempt, h.created_at,
  h.device_id, h.device_nickname, h.event_id::text AS event_id, h.event_at`;

export function GET(request: NextRequest) {
  return withNotificationUser(request, async userId => {
    const params = request.nextUrl.searchParams;
    const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(Number(params.get('limit'))) || 20));
    const before = params.get('before');
    if (before && (!/^\d{1,19}$/.test(before) || BigInt(before) > BigInt('9223372036854775807'))) {
      return NextResponse.json({ error: 'Invalid history cursor.' }, { status: 400 });
    }
    const deviceId = params.get('device_id');
    const headers = { 'Cache-Control': 'private, no-store' };
    if (params.get('group_by') === 'event') {
      const rows = await db.execute<NotificationHistoryRow>(sql`
        WITH picked AS (
          SELECT DISTINCT h.event_id FROM notification_history h
          WHERE h.user_id = ${userId} ${deviceId ? sql`AND h.device_id = ${deviceId}` : sql``}
            ${before ? sql`AND h.event_id < ${before}::bigint` : sql``}
          ORDER BY h.event_id DESC LIMIT ${limit + 1}
        )
        SELECT ${columns} FROM picked JOIN notification_history h ON h.event_id = picked.event_id
        WHERE h.user_id = ${userId} ${deviceId ? sql`AND h.device_id = ${deviceId}` : sql``}
        ORDER BY picked.event_id DESC, h.id DESC`);
      const groups = new Map<string, NotificationHistoryGroup>();
      for (const row of rows) {
        const group = groups.get(row.event_id);
        if (group) group.attempts.push(row);
        else groups.set(row.event_id, { event_id: row.event_id, event_at: row.event_at, attempts: [row] });
      }
      const history = [...groups.values()].slice(0, limit);
      return NextResponse.json({ history, next_cursor: groups.size > limit ? history.at(-1)?.event_id : null }, { headers });
    }
    const rows = await db.execute<NotificationHistoryRow>(sql`
      SELECT ${columns} FROM notification_history h WHERE h.user_id = ${userId}
        ${deviceId ? sql`AND h.device_id = ${deviceId}` : sql``}
        ${before ? sql`AND h.id < ${before}::bigint` : sql``}
      ORDER BY h.id DESC LIMIT ${limit + 1}`);
    const history = rows.slice(0, limit);
    return NextResponse.json({ history, next_cursor: rows.length > limit ? history.at(-1)?.id : null }, { headers });
  });
}
