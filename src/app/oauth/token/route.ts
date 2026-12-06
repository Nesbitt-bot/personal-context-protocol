import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { pluginBindRequests, pluginInstances } from '@/lib/schema';
import { bindCodeHash } from '@/lib/plugin-bind';
import { deviceForm, oauthError, openCredential } from '@/lib/device-authorization';

export async function POST(request:NextRequest) {
  const body=await deviceForm(request);
  if(!body||body.client_id!=='pcp-sync')return oauthError('invalid_client');
  if(body.grant_type!=='urn:ietf:params:oauth:grant-type:device_code')return oauthError('unsupported_grant_type');
  const [id,secret,...extra]=(body.device_code||'').split('.');
  if(!id||!/^[a-f0-9]{64}$/.test(secret||'')||extra.length)return oauthError('invalid_grant');
  return db.transaction(async tx=>{
    const [row]=await tx.select().from(pluginBindRequests).where(and(eq(pluginBindRequests.id,id),eq(pluginBindRequests.pollHash,bindCodeHash(secret)),eq(pluginBindRequests.oauthClientId,body.client_id))).for('update');
    if(!row||row.claimedAt)return oauthError('invalid_grant');
    if(row.expiresAt.getTime()<=Date.now())return oauthError('expired_token');
    if(row.nextPollAt && row.nextPollAt.getTime()>Date.now()) {
      await tx.update(pluginBindRequests).set({pollInterval:row.pollInterval+5,nextPollAt:new Date(Date.now()+(row.pollInterval+5)*1000)}).where(eq(pluginBindRequests.id,id));
      return oauthError('slow_down');
    }
    await tx.update(pluginBindRequests).set({nextPollAt:new Date(Date.now()+row.pollInterval*1000)}).where(eq(pluginBindRequests.id,id));
    if(!row.instanceId)return oauthError('authorization_pending');
    const [instance]=await tx.select().from(pluginInstances).where(eq(pluginInstances.id,row.instanceId)).for('share');
    if(!instance||instance.revoked||!instance.credentialExpiresAt||instance.credentialExpiresAt.getTime()<=Date.now()||!row.pendingCredential)return oauthError('access_denied');
    let token: string;
    try { token = openCredential(row.pendingCredential); } catch { return oauthError('temporarily_unavailable', 503); }
    await tx.update(pluginBindRequests).set({claimedAt:new Date(),pendingCredential:null}).where(eq(pluginBindRequests.id,id));
    return NextResponse.json({access_token:token,token_type:'Bearer',expires_in:Math.max(0,Math.floor((instance.credentialExpiresAt!.getTime()-Date.now())/1000)),scope:'upload'},{headers:{'Cache-Control':'no-store','Pragma':'no-cache'}});
  });
}
