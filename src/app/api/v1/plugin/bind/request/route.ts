import { NextRequest, NextResponse } from 'next/server';
import { gt, lt, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { db } from '@/lib/db';
import { pluginBindRequests } from '@/lib/schema';
import { createId } from '@/lib/auth';
import { PLUGIN_CAPABILITIES, normalizePluginConfig, pluginConfigSchema } from '@/lib/plugin-contract';
import { BIND_TTL_MS, approvalOrigin, bindCodeHash, newBindCode } from '@/lib/plugin-bind';

export const dynamic = 'force-dynamic';
const bodySchema = z.object({
  client_type: z.enum(['plugin', 'helper']).default('plugin'),
  suggested_config: pluginConfigSchema.optional(),
  credential_hash: z.string().regex(/^[a-f0-9]{64}$/),
  device_id: z.string().regex(/^[a-zA-Z0-9._-]{1,80}$/),
  label: z.string().trim().min(1).max(80),
  plugin_version: z.string().regex(/^\d+\.\d+\.\d+$/),
  platform: z.enum(['linux', 'darwin', 'win32']),
  capabilities: z.array(z.string()).max(4),
}).strict();

export async function POST(request: NextRequest) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ code: 'INVALID_BIND_REQUEST', error: 'Unable to start plugin binding: plugin bind request / device metadata - invalid device, platform, version, or capabilities' }, { status: 400 });
  if (parsed.data.capabilities.some(value => !PLUGIN_CAPABILITIES.includes(value))) return NextResponse.json({ code: 'INVALID_BIND_REQUEST', error: 'Unable to start plugin binding: plugin bind request / capability validation - unsupported capability reported' }, { status: 400 });
  const code = newBindCode(), pollCode = randomBytes(32).toString('hex'), id = createId('pbr'), expires = new Date(Date.now() + BIND_TTL_MS);
  const created = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('plugin-bind-request-limit'))`);
    await tx.delete(pluginBindRequests).where(lt(pluginBindRequests.expiresAt, new Date()));
    const [count] = await tx.select({n:sql<number>`count(*)::int`}).from(pluginBindRequests).where(gt(pluginBindRequests.expiresAt,new Date()));
    if(count.n >= 1000)return false;
    await tx.insert(pluginBindRequests).values({ id, codeHash: bindCodeHash(code), pollHash: bindCodeHash(pollCode), credentialHash: parsed.data.credential_hash,
      clientType: parsed.data.client_type, deviceId: parsed.data.device_id, label: parsed.data.label, pluginVersion: parsed.data.plugin_version, platform: parsed.data.platform,
      capabilities: parsed.data.capabilities, desiredConfig: parsed.data.suggested_config ? normalizePluginConfig(parsed.data.suggested_config) : null, expiresAt: expires });
    return true;
  });
  if(!created)return NextResponse.json({error:'Unable to start binding: device enrollment / capacity - retry after existing requests expire.'},{status:429});
  const url = new URL('/settings/plugin-bind', approvalOrigin(request));
  url.hash = new URLSearchParams({ bind_id: id, code }).toString();
  return NextResponse.json({ bind_id: id, bind_code: code, poll_code: pollCode, approval_url: url.toString(), expires_at: expires }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
