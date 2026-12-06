import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { pluginInstances } from '@/lib/schema';
import { authenticatePlugin, pluginError } from '@/lib/plugin-auth';
import { normalizePluginConfig, pluginConfigSchema, pluginReportSchema, releaseInfo } from '@/lib/plugin-contract';
export const dynamic = 'force-dynamic';
export async function POST(request: NextRequest) {
  const instance = await authenticatePlugin(request);
  if (!instance) return pluginError('INSTANCE_CREDENTIAL_REJECTED', 401);
  const parsed = pluginReportSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return pluginError('INVALID_REPORT', 400);
  if (parsed.data.applied_revision > instance.revision) return pluginError('UNKNOWN_CONFIG_REVISION', 409);
  const [row] = await db.update(pluginInstances).set({ report: parsed.data, lastSeenAt: new Date() }).where(and(
    eq(pluginInstances.id, instance.id), eq(pluginInstances.revoked, false),
  )).returning();
  if (!row) return pluginError('INSTANCE_CREDENTIAL_REJECTED', 401);
  return NextResponse.json({ instance_id: row.id, device_id: row.deviceId, revision: row.revision,
    credential_expires_at: row.credentialExpiresAt, client_type: row.clientType, purpose: row.purpose, session_id: row.scopeSessionId,
    config: normalizePluginConfig(pluginConfigSchema.parse(row.desiredConfig)), release: releaseInfo() }, { headers: { 'Cache-Control': 'no-store' } });
}
