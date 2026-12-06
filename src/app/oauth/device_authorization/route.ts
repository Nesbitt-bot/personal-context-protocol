import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { gt, lt, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { pluginBindRequests } from '@/lib/schema';
import { createId } from '@/lib/auth';
import { instanceTokenHash } from '@/lib/plugin-auth';
import { bindCodeHash, approvalOrigin, BIND_TTL_MS } from '@/lib/plugin-bind';
import { deviceForm, oauthError, sealCredential } from '@/lib/device-authorization';

export async function POST(request:NextRequest) {
  const body=await deviceForm(request);
  if(!body || body.client_id!=='pcp-sync')return oauthError('invalid_client');
  if(body.scope && body.scope!=='upload')return oauthError('invalid_scope');
  if(body.label && body.label.length>80)return oauthError('invalid_request');
  const id=createId('pbr'),device=randomBytes(32).toString('hex');
  const code=randomBytes(6).toString('hex').toUpperCase().match(/.{4}/g)!.join('-');
  const token=`pcpi_${randomBytes(32).toString('hex')}`;
  const expiresAt=new Date(Date.now()+BIND_TTL_MS);
  let encrypted:string;try{encrypted=sealCredential(token);}catch{return oauthError('temporarily_unavailable',503);}
  const accepted=await db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('plugin-bind-request-limit'))`);
    await tx.delete(pluginBindRequests).where(lt(pluginBindRequests.expiresAt,new Date()));
    const [count]=await tx.select({n:sql<number>`count(*)::int`}).from(pluginBindRequests).where(gt(pluginBindRequests.expiresAt,new Date()));
    if(count.n>=1000)return false;
    await tx.insert(pluginBindRequests).values({id,codeHash:bindCodeHash(code),pollHash:bindCodeHash(device),credentialHash:instanceTokenHash(token),
      deviceId:`device-${randomBytes(8).toString('hex')}`,label:body.label||'Standalone sync client',pluginVersion:'0.0.0',platform:'unknown',
      clientType:'helper',oauthClientId:body.client_id,pendingCredential:encrypted,expiresAt});return true;
  });
  if(!accepted)return oauthError('temporarily_unavailable',429);
  const verification=new URL('/settings/plugin-bind',approvalOrigin(request));
  const complete=new URL(verification);complete.hash=new URLSearchParams({bind_id:id,code}).toString();
  return NextResponse.json({device_code:`${id}.${device}`,user_code:code,verification_uri:verification.toString(),verification_uri_complete:complete.toString(),expires_in:600,interval:5},{headers:{'Cache-Control':'no-store'}});
}
