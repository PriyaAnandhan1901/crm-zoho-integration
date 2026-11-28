require('dotenv').config();
const { logCall } = require('./log');

const base = 'https://' + process.env.PIPEDRIVE_DOMAIN + '.pipedrive.com/api/v1';
let calls = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pd(method, path, body) {
  const sep = path.includes('?') ? '&' : '?';
  for (let attempt = 1; attempt <= 5; attempt++) {
    calls++;
    const t0 = Date.now();
    const res = await fetch(base + path + sep + 'api_token=' + process.env.PIPEDRIVE_API_TOKEN, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    logCall('pipedrive', method, path.split('?')[0], res.status, Date.now() - t0);
    if (res.status === 429 || res.status >= 500) { await sleep(1000 * 2 ** attempt); continue; }
    const d = await res.json();
    if (!d.success) {
      const e = new Error('Pipedrive: ' + (d.error || res.status));
      e.permanent = true;
      throw e;
    }
    return d;
  }
  throw new Error('Pipedrive request failed after retries');
}

module.exports = { pd, getPdCallCount: () => calls };