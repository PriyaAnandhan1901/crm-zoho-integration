require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const { syncDeal, db } = require('./sync');
const { pd } = require('./pipedrive');
const { runWithDeal } = require('./log');
const { writeBack, reconcileDeal } = require('./reconcile');

db.exec(`CREATE TABLE IF NOT EXISTS events (
  event_id TEXT PRIMARY KEY, deal_id TEXT NOT NULL, status TEXT NOT NULL,
  payload TEXT, error TEXT, received_at TEXT, processed_at TEXT)`);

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
        const outcome = await runWithDeal(ev.deal_id, () => handleDeal(ev.deal_id));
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

app.get('/', (req, res) => res.send(
  'CRM-Zoho integration running. <a href="/deals">Deals</a> | <a href="/collections">Collections</a> | <a href="/log">Integration log</a>'));

app.post('/webhooks/pipedrive', (req, res) => {
  const b = req.body || {};
  const cur = b.current || b.data || {};
  const dealId = String(cur.id || (b.meta && (b.meta.entity_id || b.meta.id)) || '');
  if (!dealId) return res.status(200).json({ ignored: 'no deal id' });

  // In Pipedrive webhooks meta.id is the DEAL id, not an event id, so the event
  // id combines object, id, action and timestamp. The same event delivered
  // twice gets the same id (deduped); a different event on the same deal does not.
  const m = b.meta || {};
  const eventId = String(m.event_id || m.trace_id ||
    (m.id != null
      ? [m.object, m.id, m.action, m.timestamp_micro || m.timestamp || cur.update_time || ''].join(':')
      : crypto.createHash('sha256').update(JSON.stringify(b)).digest('hex')));

  const r = db.prepare(`INSERT OR IGNORE INTO events
    (event_id, deal_id, status, payload, received_at) VALUES (?,?,?,?,?)`)
    .run(eventId, dealId, 'pending', JSON.stringify(b), new Date().toISOString());
  res.status(200).json({ received: true, duplicate: r.changes === 0 });
  if (r.changes) setImmediate(processQueue);
});

app.post('/retry/:dealId', (req, res) => {
  const r = db.prepare("UPDATE events SET status='pending' WHERE deal_id=? AND status='failed'")
    .run(req.params.dealId);
  res.json({ requeued: r.changes });
  setImmediate(processQueue);
});

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

app.get('/log', (req, res) => {
  const deal = req.query.deal;
  const rows = deal
    ? db.prepare('SELECT * FROM api_log WHERE deal_id=? ORDER BY id DESC LIMIT 500').all(String(deal))
    : db.prepare('SELECT * FROM api_log ORDER BY id DESC LIMIT 500').all();
  const perDeal = db.prepare(`SELECT deal_id, COUNT(*) n, SUM(system='zoho') z
    FROM api_log GROUP BY deal_id ORDER BY n DESC`).all();
  res.send(`<!doctype html><meta charset="utf-8"><title>Integration log</title>
  <style>body{font-family:system-ui;margin:24px}table{border-collapse:collapse;width:100%}
  td,th{border:1px solid #ccc;padding:4px 8px;font-size:13px;text-align:left}
  .bad{background:#fdd}</style>
  <h2>Integration log${deal ? ' - deal ' + esc(deal) : ''}</h2>
  <p>Deals: ${perDeal.map((d) => `<a href="/log?deal=${esc(d.deal_id)}">${esc(d.deal_id || 'none')}</a> (${d.n} calls, ${d.z || 0} Zoho)`).join(' | ')}
  | <a href="/log">all</a></p>
  <table><tr><th>Time</th><th>Deal</th><th>System</th><th>Method</th><th>Path</th><th>Status</th><th>ms</th></tr>
  ${rows.map((r) => `<tr class="${r.status >= 400 || r.status === 0 ? 'bad' : ''}"><td>${esc(r.ts)}</td><td>${esc(r.deal_id)}</td>
  <td>${esc(r.system)}</td><td>${esc(r.method)}</td><td>${esc(r.path)}</td><td>${r.status}</td><td>${r.ms}</td></tr>`).join('')}
  </table>`);
});

require('./pages')(app, db);

// Catch anything a webhook missed (Req 8). Interval is configurable.
async function reconcileAll() {
  const ids = db.prepare('SELECT DISTINCT deal_id FROM sync_records').all().map((r) => r.deal_id);
  for (const id of ids) {
    try { await runWithDeal(id, () => reconcileDeal(id)); }
    catch (e) { console.log('reconcile', id, 'FAILED:', e.message); }
  }
  console.log('reconcile pass done for', ids.length, 'deals');
}
setInterval(reconcileAll, (Number(process.env.RECONCILE_MINUTES) || 60) * 60000);

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log('Listening on', port);
  processQueue();
});