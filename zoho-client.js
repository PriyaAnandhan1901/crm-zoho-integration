require('dotenv').config();

const ACCOUNTS = process.env.ZOHO_ACCOUNTS_URL;
const API = process.env.ZOHO_API_URL;
const ORG = process.env.ZOHO_ORG_ID;

let token = null;
let expiresAt = 0;
let callCount = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getAccessToken(force = false) {
  if (!force && token && Date.now() < expiresAt - 60000) return token;
  const res = await fetch(ACCOUNTS + '/oauth/v2/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: process.env.ZOHO_CLIENT_ID,
      client_secret: process.env.ZOHO_CLIENT_SECRET,
      refresh_token: process.env.ZOHO_REFRESH_TOKEN,
    }),
  });
  const data = await res.json();
  if (!data.access_token) throw new Error('Zoho token refresh failed: ' + (data.error || 'unknown'));
  token = data.access_token;
  expiresAt = Date.now() + (data.expires_in || 3600) * 1000;
  return token;
}

// method, path like '/contacts', optional query object and JSON body
async function zoho(method, path, { query = {}, body } = {}) {
  const url = new URL(API + path);
  url.searchParams.set('organization_id', ORG);
  Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, v));

  for (let attempt = 1; attempt <= 5; attempt++) {
    const t = await getAccessToken();
    callCount++;
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: {
          Authorization: 'Zoho-oauthtoken ' + t,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      await sleep(500 * 2 ** attempt); // network error: retry
      continue;
    }

    if (res.status === 401) { await getAccessToken(true); continue; } // token expired
    if (res.status === 429) {                                          // rate limited
      const wait = Number(res.headers.get('retry-after')) * 1000 || 1000 * 2 ** attempt;
      await sleep(wait);
      continue;
    }
    if (res.status >= 500) { await sleep(500 * 2 ** attempt); continue; } // temporary

    const data = await res.json();
    if (!res.ok || (data.code && data.code !== 0)) {
      const err = new Error(data.message || 'Zoho error ' + res.status);
      err.permanent = true; // 4xx validation errors: do not retry
      err.zohoCode = data.code;
      throw err;
    }
    return data;
  }
  throw new Error('Zoho request failed after retries');
}

module.exports = { zoho, getCallCount: () => callCount };