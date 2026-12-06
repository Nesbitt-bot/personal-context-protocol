import { NextRequest, NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { encryptBarkKey } from '@/lib/bark';
import { db } from '@/lib/db';
import { deviceNotFound, invalidDevice, readDeviceSettings, withNotificationUser } from '@/lib/notification-devices';
import type { BarkDevice } from '@/lib/notification-types';

type Context = { params: { id: string } };

export function PUT(request: NextRequest, { params }: Context) {
  return withNotificationUser(request, async userId => {
    const settings = await readDeviceSettings(request, false);
    if (!settings) return invalidDevice();
    const device = await db.transaction(async tx => {
      const key = settings.device_key;
      const [updated] = await tx.execute<BarkDevice>(sql`UPDATE notification_settings
        SET nickname = ${settings.nickname}, subscriptions = ${settings.subscriptionsSql}
          ${key ? sql`, bark_key = ${encryptBarkKey(key, userId)}` : sql``}
        WHERE user_id = ${userId} AND id = ${params.id}
        RETURNING id, nickname, subscriptions`);
      if (updated) await tx.execute(sql`DELETE FROM notification_deliveries
        WHERE user_id = ${userId} AND device_id = ${params.id}
          ${key ? sql`` : sql`AND NOT (kind = ANY(${settings.subscriptionsSql}))`}`);
      return updated;
    });
    return device ? NextResponse.json({ device }) : deviceNotFound();
  });
}

export function DELETE(request: NextRequest, { params }: Context) {
  return withNotificationUser(request, async userId => {
    const [deleted] = await db.execute(sql`DELETE FROM notification_settings
      WHERE user_id = ${userId} AND id = ${params.id} RETURNING id`);
    return deleted ? NextResponse.json({ removed: true }) : deviceNotFound();
  });
}
