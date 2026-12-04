import { createHash } from 'crypto';
import { and, eq } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { db } from './db';
import { pluginInstances } from './schema';

export const instanceTokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export function pluginError(code: string, status: number) {
  return NextResponse.json({ code, error: `Unable to sync plugin: plugin protocol / request - ${code}` }, { status });
}
export async function authenticatePlugin(request: NextRequest) {
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '') || '';
  if (!/^pcpi_[a-f0-9]{64}$/.test(token)) return null;
  const [instance] = await db.select().from(pluginInstances).where(and(
    eq(pluginInstances.tokenHash, instanceTokenHash(token)), eq(pluginInstances.revoked, false),
  )).limit(1);
  return instance || null;
}
