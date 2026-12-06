import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { authenticateUi, authErrorResponse } from '@/lib/ui-auth';
import { boundedText } from '@/lib/bounded-body';
import { encryptBarkKey } from '@/lib/bark';
import { db } from '@/lib/db';
import { notificationEvents, type NotificationSettings } from '@/lib/notification-types';

export const dynamic = 'force-dynamic';
const supported = new Set<string>(notificationEvents.map(([id]) => id));
const schema = z.object({
  device_key: z.string().trim().regex(/^[A-Za-z0-9_-]{8,128}$/).optional(),
  subscriptions: z.array(z.string().refine(id => supported.has(id))).max(supported.size),
}).strict();
const settings = (configured: boolean, subscriptions: string[]) => NextResponse.json(
  { configured, subscriptions } as NotificationSettings, { headers: { 'Cache-Control': 'private, no-store' } },
);

export async function GET(request: NextRequest) {
  const auth = await authenticateUi(request);
  if ('error' in auth) return authErrorResponse(auth);
  if (auth.actor.kind !== 'user') return NextResponse.json({ error: 'Sign in with your PCP account.' }, { status: 403 });
  const [row] = await db.execute<{ subscriptions: string[] }>(sql`SELECT subscriptions FROM notification_settings WHERE user_id = ${auth.userId} AND id = 'legacy'`);
  return settings(Boolean(row), row?.subscriptions ?? []);
}

export async function PUT(request: NextRequest) {
  const auth = await authenticateUi(request);
  if ('error' in auth) return authErrorResponse(auth);
  if (auth.actor.kind !== 'user') return NextResponse.json({ error: 'Sign in with your PCP account.' }, { status: 403 });
  const parsed = schema.safeParse(await boundedText(request, 4096).then(JSON.parse).catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Enter a valid Bark device key and select supported events.' }, { status: 400 });
  const subscriptions = [...new Set(parsed.data.subscriptions)];
  const key = parsed.data.device_key;
  const configured = await db.transaction(async tx => {
    const array = sql`ARRAY[${sql.join(subscriptions.map(value => sql`${value}`), sql`, `)}]::text[]`;
    if (key) {
      await tx.execute(sql`INSERT INTO notification_settings (user_id, bark_key, subscriptions)
        VALUES (${auth.userId}, ${encryptBarkKey(key, auth.userId)}, ${array})
        ON CONFLICT (user_id, id) DO UPDATE SET bark_key = excluded.bark_key, subscriptions = excluded.subscriptions`);
      // Events already queued for a previous device should not go to a new one.
      await tx.execute(sql`DELETE FROM notification_deliveries WHERE user_id = ${auth.userId} AND device_id = 'legacy'`);
      return true;
    }
    const [row] = await tx.execute(sql`UPDATE notification_settings SET subscriptions = ${array} WHERE user_id = ${auth.userId} AND id = 'legacy' RETURNING user_id`);
    if (row) await tx.execute(sql`DELETE FROM notification_deliveries WHERE user_id = ${auth.userId} AND device_id = 'legacy' AND NOT (kind = ANY(${array}))`);
    return Boolean(row);
  });
  if (!configured) return NextResponse.json({ error: 'Add your Bark device key first.' }, { status: 400 });
  return settings(true, subscriptions);
}

export async function DELETE(request: NextRequest) {
  const auth = await authenticateUi(request);
  if ('error' in auth) return authErrorResponse(auth);
  if (auth.actor.kind !== 'user') return NextResponse.json({ error: 'Sign in with your PCP account.' }, { status: 403 });
  await db.execute(sql`DELETE FROM notification_settings WHERE user_id = ${auth.userId} AND id = 'legacy'`);
  return settings(false, []);
}
