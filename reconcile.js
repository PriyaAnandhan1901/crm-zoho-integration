require('dotenv').config();
const { zoho } = require('./zoho-client');
const { pd } = require('./pipedrive');
const { db } = require('./sync');
const { runWithDeal } = require('./log');
const FIELDS = require('./pipedrive-fields.json');

db.exec(`CREATE TABLE IF NOT EXISTS invoice_cache (
  invoice_id TEXT PRIMARY KEY, deal_id TEXT, customer_name TEXT, invoice_number TEXT,
  total REAL, balance REAL, due_date TEXT, status TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS deal_summary (
  deal_id TEXT PRIMARY KEY, customer_name TEXT, so_total REAL, invoiced REAL,
  collected REAL, unpaid REAL, not_invoiced REAL, next_due TEXT, overdue INTEGER, updated_at TEXT);`);

// Writes only fields this integration owns, and only if the value changed.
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

async function reconcileDeal(dealId) {
  const cust = db.prepare("SELECT zoho_id FROM sync_records WHERE deal_id=? AND step='customer'").get(String(dealId));
  if (!cust) return 'no zoho records';
  const deal = (await pd('GET', '/deals/' + dealId)).data;
  const soTotal = Math.round(deal.value * 105) / 100;

  const r = await zoho('GET', '/invoices', { query: { customer_id: cust.zoho_id } });
  const all = (r.invoices || []).filter((i) => (i.reference_number || '').startsWith('HS-' + dealId + '-INV'));
  const mine = all.filter((i) => i.status !== 'void');

  const today = new Date().toISOString().slice(0, 10);
  const invoiced = mine.reduce((s, i) => s + i.total, 0);
  const unpaid = mine.reduce((s, i) => s + i.balance, 0);
  const collected = invoiced - unpaid;
  const open = mine.filter((i) => i.balance > 0 && i.due_date);
  const nextDue = open.map((i) => i.due_date).sort()[0] || '';
  const overdue = open.some((i) => i.due_date < today);
  const pct = (x) => Math.round((x / soTotal) * 10000) / 100;
  const round2 = (x) => Math.round(x * 100) / 100;
  const now = new Date().toISOString();
  const customerName = (deal.org_id && deal.org_id.name) || '';

  // local cache for the pages (no extra Zoho calls when a page opens)
  db.transaction(() => {
    db.prepare('DELETE FROM invoice_cache WHERE deal_id=?').run(String(dealId));
    const ins = db.prepare('INSERT OR REPLACE INTO invoice_cache VALUES (?,?,?,?,?,?,?,?,?)');
    all.forEach((i) => ins.run(i.invoice_id, String(dealId), customerName, i.invoice_number,
      i.total, i.balance, i.due_date || '', i.status, now));
    db.prepare('INSERT OR REPLACE INTO deal_summary VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(String(dealId), customerName, soTotal, round2(invoiced), round2(collected),
        round2(unpaid), round2(soTotal - invoiced), nextDue, overdue ? 1 : 0, now);
  })();

  const changed = await writeBack(dealId, deal, {
    'Zoho % Invoiced': pct(invoiced),
    'Zoho % Collected': pct(collected),
    'Zoho Invoiced Unpaid (AED)': round2(unpaid),
    'Zoho Not Yet Invoiced (AED)': round2(soTotal - invoiced),
    'Zoho Next Due Date': nextDue,
    'Zoho Overdue': overdue ? 'Yes' : 'No',
    'Zoho Invoice IDs': mine.map((i) => i.invoice_number).join(','),
  });
  return changed ? 'updated' : 'no change (nothing written)';
}

module.exports = { reconcileDeal, writeBack };

if (require.main === module) {
  (async () => {
    const ids = process.argv.slice(2);
    for (const id of ids) {
      console.log('deal', id, '->', await runWithDeal(id, () => reconcileDeal(id)));
    }
  })().catch((e) => console.log('FAILED:', e.message));
}