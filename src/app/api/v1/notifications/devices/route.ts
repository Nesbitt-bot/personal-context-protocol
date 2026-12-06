import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { encryptBarkKey } from '@/lib/bark';
import { db } from '@/lib/db';
import { invalidDevice, readDeviceSettings, withNotificationUser } from '@/lib/notification-devices';
import type { BarkDevice } from '@/lib/notification-types';

export const dynamic = 'force-dynamic';

export function GET(request: NextRequest) {
  return withNotificationUser(request, async userId => {
    const devices = await db.execute<BarkDevice>(sql`SELECT id, nickname, subscriptions
      FROM notification_settings WHERE user_id = ${userId} ORDER BY lower(nickname), id`);
    return NextResponse.json({ devices }, { headers: { 'Cache-Control': 'private, no-store' } });
  });
}

export function POST(request: NextRequest) {
  return withNotificationUser(request, async userId => {
    const settings = await readDeviceSettings(request, true);
    if (!settings?.device_key) return invalidDevice();
    const [device] = await db.execute<BarkDevice>(sql`INSERT INTO notification_settings
      (user_id, id, nickname, bark_key, subscriptions)
      VALUES (${userId}, ${randomUUID()}, ${settings.nickname}, ${encryptBarkKey(settings.device_key, userId)}, ${settings.subscriptionsSql})
      RETURNING id, nickname, subscriptions`);
    return NextResponse.json({ device }, { status: 201 });
  });
}
