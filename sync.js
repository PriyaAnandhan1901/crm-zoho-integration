require('dotenv').config();
const Database = require('better-sqlite3');
const { zoho } = require('./zoho-client');
const { findOrCreateCustomer } = require('./customers');
const { splitMilestones } = require('./milestones');

const PRODUCT_MAP = { 'Implementation Services': '4411598000000035023' };
const EXCHANGE_RATE = 24; // AED -> INR, test value

const db = new Database('integration.db');
db.exec(`CREATE TABLE IF NOT EXISTS sync_records (
  deal_id TEXT NOT NULL, step TEXT NOT NULL, zoho_id TEXT,
  status TEXT NOT NULL, error TEXT, updated_at TEXT,
  PRIMARY KEY (deal_id, step))`);

const get = (d, s) =>
  db.prepare('SELECT * FROM sync_records WHERE deal_id=? AND step=?').get(d, s);

function save(d, s, status, zohoId = null, error = null) {
  db.prepare(`INSERT INTO sync_records (deal_id, step, zoho_id, status, error, updated_at)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT(deal_id, step) DO UPDATE SET
      zoho_id=COALESCE(excluded.zoho_id, zoho_id), status=excluded.status,
      error=excluded.error, updated_at=excluded.updated_at`)
    .run(d, s, zohoId, status, error, new Date().toISOString());
}

let refs = null;
async function getRefs() {
  if (refs) return refs;
  const cur = await zoho('GET', '/settings/currencies');
  const c = cur.currencies.find((x) => x.currency_code === 'AED');
  if (!c) throw new Error('AED currency missing in Zoho');
  refs = { currencyId: c.currency_id };
  return refs;
}

// Runs one step exactly once, even after a crash.
async function runStep(dealId, step, { listPath, listKey, idKey, ref, create }) {
  const row = get(dealId, step);
  if (row && row.status === 'done') return row.zoho_id;
  const maybeCreated = !!row; // earlier attempt may have reached Zoho
  save(dealId, step, 'pending');
  try {
    let id = null;
    if (maybeCreated) {
      const r = await zoho('GET', listPath, { query: { reference_number: ref } });
      const hit = (r[listKey] || []).find((x) => x.reference_number === ref);
      if (hit) id = hit[idKey];
    }
    if (!id) id = await create();
    save(dealId, step, 'done', id);
    return id;
  } catch (e) {
    save(dealId, step, e.permanent ? 'failed_permanent' : 'failed', null, e.message);
    throw e;
  }
}

async function syncDeal(deal, milestonesReached = 1) {
  const itemId = PRODUCT_MAP[deal.product];
  if (!itemId) throw new Error('No Zoho item mapped for product: ' + deal.product);
  const { currencyId } = await getRefs();

  // 1. customer
  let customerId;
  const c = get(deal.dealId, 'customer');
  if (c && c.status === 'done') customerId = c.zoho_id;
  else {
    const r = await findOrCreateCustomer(deal);
    if (r.status === 'needs_human') {
      save(deal.dealId, 'customer', 'needs_human', null, JSON.stringify(r.matches));
      throw new Error('needs_human: more than one customer matches');
    }
    customerId = r.contactId;
    save(deal.dealId, 'customer', 'done', customerId);
  }

  const split = splitMilestones(deal.netFils);
  const money = (fils) => fils / 100;
  // deal.invoiceDate lets the seed script create back-dated (overdue) invoices
  const today = deal.invoiceDate || new Date().toISOString().slice(0, 10);
  const common = {
    customer_id: customerId, date: today, currency_id: currencyId,
    exchange_rate: EXCHANGE_RATE,
  };

  // 2. sales order (total contract). VAT is included in the rate because
  // a Zoho India org does not allow a custom VAT tax rate on transactions.
  const soRef = 'HS-' + deal.dealId + '-SO';
  const soId = await runStep(deal.dealId, 'sales_order', {
    listPath: '/salesorders', listKey: 'salesorders', idKey: 'salesorder_id', ref: soRef,
    create: async () => (await zoho('POST', '/salesorders', { body: {
      ...common, reference_number: soRef,
      line_items: [{
        item_id: itemId,
        description: deal.product + ' (total contract: net ' + money(split.total.net).toFixed(2) +
          ' + VAT 5% ' + money(split.total.vat).toFixed(2) + ')',
        rate: money(split.total.gross),
        quantity: 1,
        tax_exemption_id: process.env.ZOHO_TAX_EXEMPTION_ID,
      }],
    }})).salesorder.salesorder_id,
  });

  // 3. milestone invoices
  const invoiceIds = [];
  for (let i = 0; i < milestonesReached; i++) {
    const m = split.milestones[i];
    const ref = 'HS-' + deal.dealId + '-INV' + (i + 1);
    const id = await runStep(deal.dealId, 'invoice_' + (i + 1), {
      listPath: '/invoices', listKey: 'invoices', idKey: 'invoice_id', ref,
      create: async () => {
        const inv = await zoho('POST', '/invoices', { body: {
          ...common, due_date: today, reference_number: ref,
          notes: 'Milestone ' + (i + 1) + ' of 3 against sales order ' + soRef,
          line_items: [{
            item_id: itemId,
            description: 'Milestone ' + (i + 1) + ' of 3 (' + [50, 30, 20][i] + '%): net ' +
              money(m.net).toFixed(2) + ' + VAT 5% ' + money(m.vat).toFixed(2),
            rate: money(m.gross),
            quantity: 1,
            tax_exemption_id: process.env.ZOHO_TAX_EXEMPTION_ID,
          }],
        }});
        return inv.invoice.invoice_id;
      },
    });
    invoiceIds.push(id);
  }
  return { customerId, soId, invoiceIds };
}

module.exports = { syncDeal, db };