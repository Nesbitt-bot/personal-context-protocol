import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/lib/db';
import { pluginInstances, events } from '@/lib/schema';
import { authenticateUi, authErrorResponse } from '@/lib/ui-auth';
import { instanceTokenHash, pluginError } from '@/lib/plugin-auth';
import { normalizePluginConfig, pluginConfigSchema, releaseInfo } from '@/lib/plugin-contract';
import { createId } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  const auth = await authenticateUi(request);
  if ('error' in auth) return authErrorResponse(auth);
  if (auth.actor.kind !== 'user') return pluginError('OIDC_SIGN_IN_REQUIRED', 403);
  const rows = await db.select({ id: pluginInstances.id, device_id: pluginInstances.deviceId,
    label: pluginInstances.label, desired_config: pluginInstances.desiredConfig, revision: pluginInstances.revision,
    report: pluginInstances.report, last_seen_at: pluginInstances.lastSeenAt, revoked: pluginInstances.revoked,
  }).from(pluginInstances).where(eq(pluginInstances.ownerUserId, auth.userId)).orderBy(sql`${pluginInstances.lastSeenAt} DESC NULLS LAST`, desc(pluginInstances.createdAt), desc(pluginInstances.id));
  return NextResponse.json({ instances: rows.map(row => ({ ...row, desired_config: normalizePluginConfig(pluginConfigSchema.parse(row.desired_config)) })), release: releaseInfo() }, { headers: { 'Cache-Control': 'private, no-store' } });
}
export async function POST(request: NextRequest) {
  const auth = await authenticateUi(request);
  if ('error' in auth) return authErrorResponse(auth);
  if (auth.actor.kind !== 'user') return pluginError('OIDC_SIGN_IN_REQUIRED', 403);
  const parsed = z.object({ label: z.string().trim().min(1).max(80),
    device_id: z.string().regex(/^[a-zA-Z0-9._-]{1,80}$/), config: pluginConfigSchema }).strict().safeParse(await request.json().catch(() => null));
  if (!parsed.success) return pluginError('INVALID_SETTINGS', 400);
  const token = 'pcpi_' + randomBytes(32).toString('hex');
  const id = createId('pin');
  await db.transaction(async (tx) => {
    await tx.insert(pluginInstances).values({ id, ownerUserId: auth.userId, label: parsed.data.label,
      deviceId: parsed.data.device_id, desiredConfig: normalizePluginConfig(parsed.data.config), tokenHash: instanceTokenHash(token) });
    await tx.insert(events).values({ id: createId('evt'), action: 'plugin.enrolled', actor: 'human', detailsJson: { instance_id: id, by: auth.userId } });
  });
  return NextResponse.json({ id, token, revision: 1 }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
export async function PATCH(request: NextRequest) {
  const auth = await authenticateUi(request);
  if ('error' in auth) return authErrorResponse(auth);
  if (auth.actor.kind !== 'user') return pluginError('OIDC_SIGN_IN_REQUIRED', 403);
  const parsed = z.object({ id: z.string().min(1), revision: z.number().int().positive(), config: pluginConfigSchema.optional(), revoke: z.literal(true).optional() }).strict()
    .refine(x => Boolean(x.config) !== Boolean(x.revoke)).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return pluginError('INVALID_SETTINGS', 400);
  const b = parsed.data;
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.update(pluginInstances).set({ ...(b.config ? { desiredConfig: normalizePluginConfig(b.config) } : {}),
      ...(b.revoke ? { revoked: true } : {}), revision: b.revision + 1, updatedAt: new Date(),
    }).where(and(eq(pluginInstances.id, b.id), eq(pluginInstances.ownerUserId, auth.userId),
      eq(pluginInstances.revision, b.revision), eq(pluginInstances.revoked, false))).returning({ id: pluginInstances.id });
    if (row) await tx.insert(events).values({ id: createId('evt'), action: b.revoke ? 'plugin.revoked' : 'plugin.settings_changed', actor: 'human',
      detailsJson: { instance_id: b.id, revision: b.revision + 1, config: b.config ? normalizePluginConfig(b.config) : undefined, by: auth.userId } });
    return row;
  });
  return result ? NextResponse.json({ ok: true, revision: b.revision + 1 }) : pluginError('INSTANCE_MISSING_OR_REVISION_CHANGED', 409);
}
