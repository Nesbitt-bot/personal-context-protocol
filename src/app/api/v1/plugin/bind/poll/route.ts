import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/lib/db';
import { pluginBindRequests, pluginInstances } from '@/lib/schema';
import { bindCodeHash } from '@/lib/plugin-bind';
import { pluginError } from '@/lib/plugin-auth';
import { releaseInfo } from '@/lib/plugin-contract';

export const dynamic = 'force-dynamic';
const bodySchema = z.object({ bind_id: z.string().min(1).max(120), poll_code: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export async function POST(request: NextRequest) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return pluginError('INVALID_BIND_CODE', 400);
  const b = parsed.data;
  const result = await db.transaction(async tx => {
    const [row] = await tx.select().from(pluginBindRequests).where(and(eq(pluginBindRequests.id, b.bind_id), eq(pluginBindRequests.pollHash, bindCodeHash(b.poll_code)))).for('update');
    if (!row || row.oauthClientId || row.expiresAt.getTime() <= Date.now()) return { state: 'expired' as const };
    if (row.claimedAt) return { state: 'claimed' as const };
    if (!row.instanceId || !row.ownerUserId || !row.desiredConfig) return { state: 'pending' as const };
    const [instance] = await tx.select().from(pluginInstances).where(eq(pluginInstances.id, row.instanceId)).limit(1);
    if (!instance || instance.revoked) return { state: 'pending' as const };
    await tx.update(pluginBindRequests).set({ claimedAt: row.claimedAt || new Date() }).where(eq(pluginBindRequests.id, row.id));
    return { state: 'approved' as const, instance_id: instance.id, revision: instance.revision, config: instance.desiredConfig, release: releaseInfo() };
  });
  if (result.state === 'pending') return NextResponse.json(result, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  if (result.state === 'expired') return pluginError('BIND_EXPIRED', 410);
  if (result.state === 'claimed') return pluginError('BIND_ALREADY_CLAIMED', 409);
  return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
}
