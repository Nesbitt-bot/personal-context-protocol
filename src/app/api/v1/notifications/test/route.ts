import { NextRequest, NextResponse } from 'next/server';
import { sendDeviceTest, withNotificationUser } from '@/lib/notification-devices';

export function POST(request: NextRequest) {
  return withNotificationUser(request, async userId => {
    const response = await sendDeviceTest(userId, 'legacy');
    if (response.status === 404) return NextResponse.json({ error: 'Save a device key first.' }, { status: 409 });
    return response;
  });
}
