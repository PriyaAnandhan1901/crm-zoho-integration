const { pd } = require('./pipedrive');
(async () => {
  const url = process.argv[2];
  if (!url) { console.log('usage: node register-webhook.js <url>'); return; }
  const existing = (await pd('GET', '/webhooks')).data || [];
  if (existing.some((w) => w.subscription_url === url)) { console.log('already registered'); return; }
  const r = await pd('POST', '/webhooks', {
    subscription_url: url, event_action: 'updated', event_object: 'deal',
  });
  console.log('registered webhook id', r.data.id);
})().catch((e) => console.log('FAILED:', e.message));
