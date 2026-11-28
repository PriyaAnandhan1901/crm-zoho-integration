require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const { syncDeal, db } = require('./sync');
const { pd } = require('./pipedrive');
const FIELDS = require('./pipedrive-fields.json');

db.exec(`CREATE TABLE IF NOT EXISTS events (
  event_id TEXT PRIMARY KEY, deal_id TEXT NOT NULL, status TEXT NOT NULL,
  payload TEXT, error TEXT, received_at TEXT, processed_at TEXT)`);

// Write only the fields this integration owns, and only if the value changed.
async function writeBack(dealId, current, values) {
  const changed = {};
  for (const [name, val] of Object.entries(values)) {
    const key = FIELDS[name];
    if (key && String(current[key] ?? '') !== String(val)) changed[key] = val;
  }
  if (Object.keys(changed).length === 0) return false;
  changed[FIELDS['Zoho Last Synced']] = new Date().toISOString();
  await pd('PUT', '/deals/' + dealId, changed);
  return true;
}

// The deal is re-fetched from Pipedrive, so duplicate or out-of-order
// events cannot cause a wrong action: current status is the truth.
async function handleDeal(dealId) {
  const deal = (await pd('GET', '/deals/' + dealId)).data;
  const hasRecords = db.prepare('SELECT 1 FROM sync_records WHERE deal_id=?').get(String(dealId));

  if (deal.status !== 'won') {
    if (hasRecords) {
      await writeBack(dealId, deal, { 'Zoho Sync Status': 'Deal reopened - review needed' });
    }
    return 'skipped (status ' + deal.status + ')';
  }

  try {
    const prods = (await pd('GET', '/deals/' + dealId + '/products')).data || [];
    if (!prods.length) throw new Error('No product on the deal. Add a product.');
    if (deal.currency !== 'AED') throw new Error('Deal currency is ' + deal.currency + ', expected AED');
    if (!deal.org_id || !deal.org_id.name) throw new Error('Deal has no organization');

    const person = deal.person_id || {};
    const emailObj = (person.email || []).find((e) => e.value);

    const result = await syncDeal({
      dealId: String(dealId),
      companyName: deal.org_id.name,
      email: emailObj ? emailObj.value : undefined,
      product: prods[0].name,
      netFils: Math.round(deal.value * 100),
    }, 1);

    await writeBack(dealId, deal, {
      'Zoho Sales Order ID': result.soId,
      'Zoho Invoice IDs': result.invoiceIds.join(','),
      'Zoho SO Total (AED)': Math.round(deal.value * 105) / 100,
      'Zoho Sync Status': 'Synced (' + result.invoiceIds.length + ' of 3 invoices)',
    });
    return 'synced';
  } catch (e) {
    await writeBack(dealId, deal, { 'Zoho Sync Status': 'FAILED: ' + e.message }).catch(() => {});
    throw e;
  }
}

let running = false;
async function processQueue() {
  if (running) return;
  running = true;
  try {
    let ev;
    while ((ev = db.prepare("SELECT * FROM events WHERE status='pending' ORDER BY received_at LIMIT 1").get())) {
      try {
        const outcome = await handleDeal(ev.deal_id);
        db.prepare("UPDATE events SET status='done', error=?, processed_at=? WHERE event_id=?")
          .run(outcome, new Date().toISOString(), ev.event_id);
        console.log('deal', ev.deal_id, '->', outcome);
      } catch (e) {
        db.prepare("UPDATE events SET status='failed', error=?, processed_at=? WHERE event_id=?")
          .run(e.message, new Date().toISOString(), ev.event_id);
        console.log('deal', ev.deal_id, 'FAILED:', e.message);
      }
    }
  } finally {
    running = false;
  }
}

const app = express();
app.use(express.json());

app.get('/', (req, res) => res.send('CRM-Zoho integration running'));

app.post('/webhooks/pipedrive', (req, res) => {
  const b = req.body || {};
  const cur = b.current || b.data || {};
  const dealId = String(cur.id || (b.meta && (b.meta.entity_id || b.meta.id)) || '');
  if (!dealId) return res.status(200).json({ ignored: 'no deal id' });
  const eventId = String((b.meta && b.meta.id) ||
    crypto.createHash('sha256').update(JSON.stringify(b)).digest('hex'));
  const r = db.prepare(`INSERT OR IGNORE INTO events
    (event_id, deal_id, status, payload, received_at) VALUES (?,?,?,?,?)`)
    .run(eventId, dealId, 'pending', JSON.stringify(b), new Date().toISOString());
  res.status(200).json({ received: true, duplicate: r.changes === 0 }); // never wait on Zoho
  if (r.changes) setImmediate(processQueue);
});

// Retry after a fix (Req 7)
app.post('/retry/:dealId', (req, res) => {
  const r = db.prepare("UPDATE events SET status='pending' WHERE deal_id=? AND status='failed'")
    .run(req.params.dealId);
  res.json({ requeued: r.changes });
  setImmediate(processQueue);
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log('Listening on', port);
  processQueue(); // pick up anything pending after a crash
});
