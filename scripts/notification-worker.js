const { createHmac } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');

async function main() {
  const secret = process.env.PCP_INSTANCE_SECRET?.trim();
  if (!secret || secret.length < 32) throw Error('PCP_INSTANCE_SECRET is required');
  const url = new URL('/api/v1/notifications/dispatch', process.env.PCP_NOTIFICATION_APP_URL || 'http://127.0.0.1:3000');
  if (url.protocol !== 'https:' && !['app', 'localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw Error('Use an HTTPS origin or the internal app service');
  }
  const authorization = `Bearer ${createHmac('sha256', secret).update('pcp:notification-worker:v1').digest('hex')}`;
  let available = true;
  for (;;) {
    let processed = 0;
    try {
      const response = await fetch(url, { method: 'POST', headers: { authorization }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      ({ processed } = await response.json());
      if (!available) console.info('PCP notification dispatch recovered');
      available = true;
    } catch {
      if (available) console.warn('PCP notification dispatch unavailable');
      available = false;
    }
    await sleep(processed === 8 ? 100 : 10_000);
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
