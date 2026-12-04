import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/lib/db';
import { sessions } from '@/lib/schema';
import { authenticatePlugin, pluginError } from '@/lib/plugin-auth';
import { pluginConfigSchema } from '@/lib/plugin-contract';
import { boundedText } from '@/lib/bounded-body';
import { completionId, presenceReport, recordSessionPresence, validLease } from '@/lib/session-presence-store';

const schema = z.object({
  native_id: z.string().uuid(),
  lease: presenceReport.strict().refine(validLease).optional(),
  completions: z.array(completionId).max(32).default([]),
  source_fingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict().refine(body => Boolean(body.lease || body.completions.length));

export async function POST(request: NextRequest) {
  const instance = await authenticatePlugin(request);
  if (!instance) return pluginError('INSTANCE_CREDENTIAL_REJECTED', 401);
  if (!pluginConfigSchema.parse(instance.desiredConfig).sync_enabled) return pluginError('SYNC_DISABLED', 409);
  const parsed = schema.safeParse(await boundedText(request, 8192).then(JSON.parse).catch(() => null));
  if (!parsed.success) return pluginError('INVALID_PRESENCE_REPORT', 400);
  const body = parsed.data;
  const [session] = await db.select({ id: sessions.id }).from(sessions).where(and(
    eq(sessions.externalKey, `${instance.deviceId}:codex:${body.native_id}`),
    eq(sessions.ownerUserId, instance.ownerUserId),
  ));
  if (!session) return pluginError('SESSION_NOT_FOUND', 404);
  const accepted = await recordSessionPresence(session.id, { reporter: 'codex', lease: body.lease,
    completions: [...new Set(body.completions)], sourceFingerprint: body.source_fingerprint, verifyReceipt: true });
  return NextResponse.json({ lease_accepted: accepted });
}
