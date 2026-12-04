import { NextRequest, NextResponse } from 'next/server';
import { authorizeNotificationWorker } from '@/lib/bark';
import { dispatchNotifications } from '@/lib/notification-dispatch';

export async function POST(request: NextRequest) {
  if (!authorizeNotificationWorker(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json({ processed: await dispatchNotifications() });
  } catch {
    // SQL errors can include credential or object data. Keep diagnostics free of both.
    console.error('PCP notification worker could not process deliveries');
    return NextResponse.json({ error: 'Notification dispatch failed' }, { status: 503 });
  }
}
