const fs = require('fs');
const readline = require('readline');

const text = fs.readFileSync('.env', 'utf8');
const env = Object.fromEntries(
  text.split(/\r?\n/).filter(l => l.includes('=')).map(l => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  })
);

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question('Paste the code and press Enter: ', async (code) => {
  rl.close();
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: env.ZOHO_CLIENT_ID,
    client_secret: env.ZOHO_CLIENT_SECRET,
    code: code.trim(),
  });
  const res = await fetch(env.ZOHO_ACCOUNTS_URL + '/oauth/v2/token', { method: 'POST', body });
  const data = await res.json();
  if (!data.refresh_token) {
    console.log('Failed. Zoho said:', data.error || 'unknown error');
    return;
  }
  const out = text.replace(/^ZOHO_REFRESH_TOKEN=.*$/m, 'ZOHO_REFRESH_TOKEN=' + data.refresh_token);
  fs.writeFileSync('.env', out);
  console.log('Done. Refresh token saved in .env');
});