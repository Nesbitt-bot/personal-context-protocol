import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { authenticateUi, authErrorResponse } from './ui-auth';
import { boundedText } from './bounded-body';
import { decryptBarkKey, sendBark } from './bark';
import { db } from './db';
import { notificationEvents } from './notification-types';

const supported = new Set<string>(notificationEvents.map(([id]) => id));
const deviceKey = z.string().trim().regex(/^[A-Za-z0-9_-]{8,128}$/);
const deviceSettings = z.object({
  nickname: z.string().trim().min(1).max(60).refine(name => !/[\x00-\x1f\x7f]/.test(name)),
  subscriptions: z.array(z.string().refine(id => supported.has(id))).max(supported.size),
}).strict();
const createDevice = deviceSettings.extend({ device_key: deviceKey });
const editDevice = deviceSettings.extend({ device_key: deviceKey.optional() });

export async function readDeviceSettings(request: NextRequest, create: boolean) {
  const parsed = (create ? createDevice : editDevice).safeParse(
    await boundedText(request, 4096).then(JSON.parse).catch(() => null),
  );
  if (!parsed.success) return null;
  const subscriptions = [...new Set(parsed.data.subscriptions)];
  return {
    ...parsed.data,
    subscriptionsSql: sql`ARRAY[${sql.join(subscriptions.map(value => sql`${value}`), sql`, `)}]::text[]`,
  };
}

export async function withNotificationUser(request: NextRequest, handle: (userId: string) => Promise<NextResponse>) {
  const auth = await authenticateUi(request);
  if ('error' in auth) return authErrorResponse(auth);
  if (auth.actor.kind !== 'user') return NextResponse.json({ error: 'Sign in with your PCP account.' }, { status: 403 });
  return handle(auth.userId);
}

export const deviceNotFound = () => NextResponse.json({ error: 'Bark device not found.' }, { status: 404 });
export const invalidDevice = () => NextResponse.json({ error: 'Enter a nickname, a valid Bark key, and supported events.' }, { status: 400 });

export async function sendDeviceTest(userId: string, deviceId: string) {
  const [row] = await db.execute<{ bark_key: string; nickname: string }>(sql`
    UPDATE notification_settings SET last_test_at = now()
    WHERE user_id = ${userId} AND id = ${deviceId}
      AND (last_test_at IS NULL OR last_test_at < now() - interval '15 seconds')
    RETURNING bark_key, nickname`);
  if (!row) {
    const [exists] = await db.execute(sql`SELECT 1 FROM notification_settings WHERE user_id = ${userId} AND id = ${deviceId}`);
    return exists ? NextResponse.json({ error: 'Wait 15 seconds between tests for this device.' }, { status: 409 }) : deviceNotFound();
  }
  const title = 'PCP test notification';
  const body = 'This is a test of your PCP Bark notifications.';
  let key: string | undefined;
  try { key = decryptBarkKey(row.bark_key, userId); } catch { /* Record the failure without exposing the saved key. */ }
  const result = key ? await sendBark(key, title, body) : null;
  const sent = result === 'sent';
  const detail = !key ? 'Re-enter your Bark device key in Settings.'
    : sent ? 'Bark accepted the test notification.'
      : result === 'retry' ? 'Temporary Bark error. Try again in a moment.' : 'Bark rejected the test. Check your saved device key.';
  await db.execute(sql`INSERT INTO notification_history
    (user_id, kind, object_id, status, title, body, detail, attempt, device_id, device_nickname, event_id, event_at)
    SELECT id, 'notification.test', 'test', ${sent ? 'sent' : 'failed'}, ${title}, ${body}, ${detail}, 1,
      ${deviceId}, ${row.nickname}, nextval('notification_event_id_seq'), now()
    FROM users WHERE id = ${userId} FOR KEY SHARE`);
  if (!sent) return NextResponse.json({ error: detail, sent: false }, { status: key ? 502 : 409 });
  return NextResponse.json({ sent: true });
}
