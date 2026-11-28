const fs = require('fs');
const text = fs.readFileSync('.env', 'utf8');
const env = Object.fromEntries(
  text.split(/\r?\n/).filter(l => l.includes('=')).map(l => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  })
);

(async () => {
  const tokenRes = await fetch(env.ZOHO_ACCOUNTS_URL + '/oauth/v2/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: env.ZOHO_CLIENT_ID,
      client_secret: env.ZOHO_CLIENT_SECRET,
      refresh_token: env.ZOHO_REFRESH_TOKEN,
    }),
  });
  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) {
    console.log('Token refresh failed:', tokenData.error || 'unknown');
    return;
  }
  console.log('Access token OK');

  const res = await fetch(env.ZOHO_API_URL + '/organizations', {
    headers: { Authorization: 'Zoho-oauthtoken ' + tokenData.access_token },
  });
  const data = await res.json();
  if (!data.organizations) {
    console.log('API call failed:', data.message || 'unknown');
    return;
  }
  data.organizations.forEach(o =>
    console.log('Org:', o.name, '| ID:', o.organization_id, '| Currency:', o.currency_code)
  );
})();