import { createHash, randomBytes } from 'node:crypto';

export const BIND_TTL_MS = 10 * 60 * 1000;
export const bindCodeHash = (code: string) => createHash('sha256').update(code).digest('hex');
export function newBindCode() { return `pcpb_${randomBytes(32).toString('hex')}`; }
export function bindCodeValid(code: string) { return /^pcpb_[a-f0-9]{64}$/.test(code) || /^[A-F0-9]{4}(?:-[A-F0-9]{4}){2}$/.test(code); }
export function approvalOrigin(request: { nextUrl: URL }) {
  const configured = (process.env.PCP_APP_URL || '').trim();
  if (configured) return new URL(configured).origin;
  return request.nextUrl.origin;
}
