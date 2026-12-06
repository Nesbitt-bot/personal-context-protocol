import { NextRequest, NextResponse } from 'next/server';
import { and, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/lib/db';
import { pluginInstances, events } from '@/lib/schema';
import { authenticatePlugin, pluginError, CONNECTION_TTL_MS } from '@/lib/plugin-auth';
import { createId } from '@/lib/auth';

// The client persists its new secret before exchanging its hash. A lost response
// is recovered by checking in with that secret; the old secret is never revived.
export async function POST(request: NextRequest) {
  const instance = await authenticatePlugin(request);
  if (!instance) return pluginError('INSTANCE_CREDENTIAL_REJECTED', 401);
  if (instance.clientType === 'manual') return pluginError('MANUAL_CREDENTIAL_CANNOT_EXTEND_EXPIRY', 403);
  const b = z.object({ credential_hash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().safeParse(await request.json().catch(() => null));
  if (!b.success || b.data.credential_hash === instance.tokenHash) return pluginError('NEW_CREDENTIAL_HASH_REQUIRED', 400);
  return db.transaction(async tx => {
    const expiresAt = new Date(Date.now() + CONNECTION_TTL_MS);
    const [row] = await tx.update(pluginInstances).set({ tokenHash: b.data.credential_hash, rotatedAt: new Date(), credentialExpiresAt: expiresAt })
      .where(and(eq(pluginInstances.id, instance.id), eq(pluginInstances.tokenHash, instance.tokenHash), eq(pluginInstances.revoked, false), gt(pluginInstances.credentialExpiresAt, new Date()))).returning({ id: pluginInstances.id });
    if (!row) return pluginError('ROTATION_REJECTED', 409);
    await tx.insert(events).values({ id: createId('evt'), action: 'connection.rotated', actor: `plugin:${row.id}` });
    return NextResponse.json({ instance_id: row.id, expires_at: expiresAt }, { headers: { 'Cache-Control': 'no-store' } });
  });
}
