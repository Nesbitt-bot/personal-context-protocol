import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { decryptBarkKey, sendBark } from '@/lib/bark';
import { db } from '@/lib/db';
import { authenticateUi, authErrorResponse } from '@/lib/ui-auth';

export async function POST(request: NextRequest) {
  const auth = await authenticateUi(request);
  if ('error' in auth) return authErrorResponse(auth);
  if (auth.actor.kind !== 'user') return NextResponse.json({ error: 'Sign in with your PCP account.' }, { status: 403 });
  const [row] = await db.execute<{ bark_key: string }>(sql`UPDATE notification_settings SET last_test_at = now()
    WHERE user_id = ${auth.userId} AND (last_test_at IS NULL OR last_test_at < now() - interval '15 seconds') RETURNING bark_key`);
  if (!row) return NextResponse.json({ error: 'Save a device key first or wait 15 seconds between tests.' }, { status: 409 });
  const title = 'PCP test notification';
  const body = 'This is a test of your PCP Bark notifications.';
  let key: string | undefined;
  try { key = decryptBarkKey(row.bark_key, auth.userId); } catch { /* Record the failure without exposing the saved key. */ }
  const result = key ? await sendBark(key, title, body) : null;
  const sent = result === 'sent';
  const detail = !key ? 'Re-enter your Bark device key in Settings.'
    : sent ? 'Bark accepted the test notification.'
      : result === 'retry' ? 'Temporary Bark error. Try again in a moment.' : 'Bark rejected the test. Check your saved device key.';
  await db.execute(sql`INSERT INTO notification_history (user_id, kind, object_id, status, title, body, detail, attempt)
    SELECT id, 'notification.test', 'test', ${sent ? 'sent' : 'failed'}, ${title}, ${body}, ${detail}, 1
    FROM users WHERE id = ${auth.userId} FOR KEY SHARE`);
  if (!sent) return NextResponse.json({ error: detail, sent: false }, { status: key ? 502 : 409 });
  return NextResponse.json({ sent: true });
}
