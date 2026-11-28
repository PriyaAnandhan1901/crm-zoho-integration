const dealId = process.argv[2];
const body = { meta: { id: 'evt-' + dealId }, current: { id: Number(dealId), status: 'won' } };
(async () => {
  for (let i = 1; i <= 3; i++) {
    const res = await fetch('http://localhost:3000/webhooks/pipedrive', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    console.log('send', i, res.status, await res.text());
  }
})();