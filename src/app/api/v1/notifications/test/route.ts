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
  const key = (() => { try { return decryptBarkKey(row.bark_key, auth.userId); } catch { return null; } })();
  if (!key) return NextResponse.json({ error: 'Re-enter your Bark device key in Settings.' }, { status: 409 });
  if (await sendBark(key, 'PCP', 'This is a test of your PCP Bark notifications.') !== 'sent') {
    return NextResponse.json({ error: 'Bark did not accept the test. Check your device key and try again.' }, { status: 502 });
  }
  return NextResponse.json({ sent: true });
}
