import { and, eq, sql } from 'drizzle-orm';
import { db } from './db';
import { decryptBarkKey, sendBark } from './bark';
import { visibleTasksFilter } from './board-access';
import { visibleSessionsFilter } from './session-access';
import { sessions, tasks } from './schema';
import { LEASE_MS } from './presence';
import { notificationEvents } from './notification-types';

const labels = new Map<string, string>(notificationEvents);
type Delivery = { id: string; user_id: string; kind: string; object_id: string; fields: string[]; attempts: number };

export async function expireSessionConnections() {
  await db.transaction(async tx => {
    const [lock] = await tx.execute<{ acquired: boolean }>(sql`SELECT pg_try_advisory_xact_lock(21980, 31) AS acquired`);
    if (!lock.acquired) return;
    await tx.execute(sql`
      WITH expired AS (
        UPDATE session_presence p SET expired_at = now()
        WHERE p.state <> 'closed' AND p.expired_at IS NULL
          AND p.seen_at <= now() - ${LEASE_MS} * interval '1 millisecond'
        RETURNING p.session_id, p.seen_at
      )
      SELECT pcp_queue_notification('session.connection_lost', candidate.session_id)
      FROM (SELECT session_id, max(seen_at) AS seen_at FROM expired GROUP BY session_id) candidate
      WHERE NOT EXISTS (
        SELECT 1 FROM session_presence other WHERE other.session_id = candidate.session_id AND (
          (other.state <> 'closed' AND other.seen_at > now() - ${LEASE_MS} * interval '1 millisecond') OR
          (other.state = 'closed' AND other.seen_at > candidate.seen_at)
        )
      )`);
  });
}

export async function dispatchNotifications(
  send: (key: string, title: string, body: string) => ReturnType<typeof sendBark> = sendBark,
) {
  await expireSessionConnections();
  const deliveries = await db.execute<Delivery>(sql`
    WITH due AS (
      SELECT id FROM notification_deliveries WHERE available_at <= now()
      ORDER BY available_at, id LIMIT 8 FOR UPDATE SKIP LOCKED
    )
    UPDATE notification_deliveries d SET available_at = now() + interval '90 seconds', attempts = attempts + 1
    FROM due WHERE d.id = due.id RETURNING d.*`);
  await Promise.all(deliveries.map(async delivery => {
    const [recipient] = await db.execute<{ bark_key: string; is_admin: boolean }>(sql`
      SELECT n.bark_key, u.is_admin FROM notification_settings n JOIN users u ON u.id = n.user_id
      JOIN notification_deliveries d ON d.user_id = n.user_id
      WHERE d.id = ${delivery.id} AND ${delivery.kind} = ANY(n.subscriptions)`);
    const label = labels.get(delivery.kind);
    let retry = false;
    if (recipient && label) {
      const actor = { kind: 'user' as const, userId: delivery.user_id, displayName: '', isAdmin: recipient.is_admin };
      const [object] = delivery.kind.startsWith('task.')
        ? await db.select({ title: tasks.title }).from(tasks).where(and(eq(tasks.id, delivery.object_id), visibleTasksFilter(actor)))
        : await db.select({ title: sessions.title }).from(sessions).where(and(eq(sessions.id, delivery.object_id), visibleSessionsFilter(actor)));
      if (object) {
        let key: string | undefined;
        try { key = decryptBarkKey(recipient.bark_key, delivery.user_id); } catch { /* Re-enter the key after rotating the instance secret. */ }
        const fields = delivery.fields.length ? `\nChanged: ${delivery.fields.join(', ')}` : '';
        if (key) retry = (await send(key, `PCP · ${label}`, `${object.title.slice(0, 140)}${fields}`)) === 'retry';
      }
    }
    if (retry && delivery.attempts < 5) {
      await db.execute(sql`UPDATE notification_deliveries SET available_at = now() + ${15 * 2 ** delivery.attempts} * interval '1 second' WHERE id = ${delivery.id}`);
    } else {
      await db.execute(sql`DELETE FROM notification_deliveries WHERE id = ${delivery.id}`);
    }
  }));
  return deliveries.length;
}
