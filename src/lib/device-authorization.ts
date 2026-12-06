import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { boundedText } from './bounded-body';

function key() {
  const secret=process.env.PCP_INSTANCE_SECRET || '';
  if(secret.length<32)throw Error('Unable to pair device: device authorization / encryption - instance secret is missing');
  return createHash('sha256').update(`pcp-device-credential-v1:${secret}`).digest();
}
export function sealCredential(token:string) {
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);
  const encrypted=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url');
}
export function openCredential(value:string) {
  const bytes=Buffer.from(value,'base64url'),decipher=createDecipheriv('aes-256-gcm',key(),bytes.subarray(0,12));
  decipher.setAuthTag(bytes.subarray(12,28));return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8');
}
export async function deviceForm(request:NextRequest) {
  if(!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))return null;
  const text = await boundedText(request, 4096).catch(() => null);
  if (text === null) return null;
  const fields = new URLSearchParams(text);
  if (new Set(fields.keys()).size !== [...fields.keys()].length) return null;
  return Object.fromEntries(fields);
}
export function oauthError(error:string,status=400) {
  return NextResponse.json({error,error_description:`Unable to authorize device: OAuth device flow / token exchange - ${error}`},{status,headers:{'Cache-Control':'no-store','Pragma':'no-cache'}});
}
