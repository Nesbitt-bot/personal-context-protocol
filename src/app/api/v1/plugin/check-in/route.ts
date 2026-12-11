import { NextRequest, NextResponse } from 'next/server';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { pluginInstances } from '@/lib/schema';
import { authenticatePlugin, pluginError } from '@/lib/plugin-auth';
import { isPluginOutdated, normalizePluginConfig, pluginConfigSchema, pluginReportSchema, releaseInfo } from '@/lib/plugin-contract';
export const dynamic = 'force-dynamic';
export async function POST(request: NextRequest) {
  const instance = await authenticatePlugin(request);
  if (!instance) return pluginError('INSTANCE_CREDENTIAL_REJECTED', 401);
  const parsed = pluginReportSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return pluginError('INVALID_REPORT', 400);
  if (parsed.data.applied_revision > instance.revision) return pluginError('UNKNOWN_CONFIG_REVISION', 409);
  const release = releaseInfo();
  const outdated = instance.clientType !== 'manual' && isPluginOutdated(parsed.data.plugin_version, release.version);
  const row = await db.transaction(async tx => {
    const [updated] = await tx.update(pluginInstances).set({ report: parsed.data, lastSeenAt: new Date() }).where(and(
      eq(pluginInstances.id, instance.id), eq(pluginInstances.revoked, false),
    )).returning();
    if (!updated || !outdated) return updated;
    // Claim only when there is a subscriber. Every device shares one event ID.
    await tx.execute(sql`
      WITH recipients AS MATERIALIZED (
        SELECT user_id, id, nickname FROM notification_settings
        WHERE user_id = ${updated.ownerUserId} AND 'plugin.outdated' = ANY(subscriptions)
        FOR KEY SHARE
      ), claimed AS (
        INSERT INTO plugin_update_notifications (instance_id, release_version)
        SELECT ${updated.id}, ${release.version} WHERE EXISTS (SELECT FROM recipients)
        ON CONFLICT DO NOTHING RETURNING nextval('notification_event_id_seq') AS event_id
      )
      INSERT INTO notification_deliveries
        (user_id, device_id, device_nickname, event_id, kind, object_id, fields)
      SELECT user_id, id, nickname, event_id, 'plugin.outdated', ${updated.id}, ARRAY[${release.version}]::text[]
      FROM claimed CROSS JOIN recipients`);
    return updated;
  });
  if (!row) return pluginError('INSTANCE_CREDENTIAL_REJECTED', 401);
  return NextResponse.json({ instance_id: row.id, device_id: row.deviceId, revision: row.revision,
    credential_expires_at: row.credentialExpiresAt, client_type: row.clientType, purpose: row.purpose, session_id: row.scopeSessionId,
    config: normalizePluginConfig(pluginConfigSchema.parse(row.desiredConfig)), release: { ...release, update_available: outdated } }, { headers: { 'Cache-Control': 'no-store' } });
}
