import { NextRequest } from 'next/server';
import { sendDeviceTest, withNotificationUser } from '@/lib/notification-devices';

export function POST(request: NextRequest, { params }: { params: { id: string } }) {
  return withNotificationUser(request, userId => sendDeviceTest(userId, params.id));
}
