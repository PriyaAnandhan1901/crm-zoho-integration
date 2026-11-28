require('dotenv').config();
const fs = require('fs');
const { pd } = require('./pipedrive');
const { zoho } = require('./zoho-client');
const { syncDeal, db } = require('./sync');
const { splitMilestones } = require('./milestones');
const { reconcileDeal, writeBack } = require('./reconcile');
const { runWithDeal } = require('./log');

if (fs.existsSync('seed.done')) {
  console.log('Already seeded. Delete seed.done to run again (it creates NEW deals).');
  process.exit(0);
}

db.exec(`CREATE TABLE IF NOT EXISTS events (
  event_id TEXT PRIMARY KEY, deal_id TEXT NOT NULL, status TEXT NOT NULL,
  payload TEXT, error TEXT, received_at TEXT, processed_at TEXT)`);

const NAMES = ['Al Noor Logistics LLC', 'Blue Dune Trading LLC', 'Falcon Ridge Contracting',
  'Gulf Pearl Hospitality', 'Harbor Point Shipping', 'Oasis Green Energy', 'Palm Crest Realty',
  'Sandstone Consulting', 'Skyline Auto Parts', 'Tidewater Marine Services', 'Umm Al Sun Foods',
  'Vista Medical Supplies', 'Zenith Telecom Services', 'Amber Gate Textiles', 'Crescent Tech Solutions'];

// [milestones reached, fraction paid per invoice, invoice age in days, index of invoice to void]
const SCENARIOS = [
  [1, [0], 0, -1], [1, [0], 0, -1], [1, [0], 0, -1], [1, [0], 0, -1], [1, [0], 0, -1],
  [2, [1, 0], 0, -1], [2, [1, 0], 0, -1], [2, [1, 0], 0, -1], [2, [1, 0], 0, -1],
  [3, [1, 1, 1], 0, -1], [3, [1, 1, 1], 0, -1], [3, [1, 1, 1], 0, -1],
  [1, [0.4], 0, -1], [1, [0.4], 0, -1], [1, [0.4], 0, -1],
  [1, [0], 45, -1], [1, [0], 45, -1],
  [1, [0], 100, -1],
  [2, [0.5, 0], 20, -1],
  [2, [1, 0], 0, 1],
];

const today = new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const slug = (s) => s.toLowerCase().replace(/[^a-z]/g, '');

async function getProductId() {
  const s = await pd('GET', '/products/search?term=Implementation%20Services');
  const hit = ((s.data && s.data.items) || [])[0];
  if (hit) return hit.item.id;
  return (await pd('POST', '/products', {
    name: 'Implementation Services', prices: [{ price: 120000, currency: 'AED' }],
  })).data.id;
}

async function pay(dealId, customerId, invoiceId, n, amount) {
  await zoho('POST', '/customerpayments', { body: {
    customer_id: customerId, payment_mode: 'banktransfer', amount, date: today, exchange_rate: 24,
    reference_number: 'PAY-' + dealId + '-INV' + n,
    invoices: [{ invoice_id: invoiceId, amount_applied: amount }],
  }});
}

(async () => {
  const productId = await getProductId();
  const orgs = new Map();

  for (let i = 0; i < SCENARIOS.length; i++) {
    const [reached, pays, age, voidIdx] = SCENARIOS[i];
    const company = NAMES[i % NAMES.length];
    const net = 60000 + i * 7500; // AED, before VAT
    try {
      if (!orgs.has(company)) {
        const org = (await pd('POST', '/organizations', { name: company })).data;
        const person = (await pd('POST', '/persons', {
          name: 'Accounts ' + company, email: ['accounts@' + slug(company) + '.example'], org_id: org.id,
        })).data;
        orgs.set(company, { orgId: org.id, personId: person.id });
      }
      const { orgId, personId } = orgs.get(company);
      const deal = (await pd('POST', '/deals', {
        title: company + ' - Implementation', value: net, currency: 'AED', org_id: orgId, person_id: personId,
      })).data;
      await pd('POST', '/deals/' + deal.id + '/products', { product_id: productId, item_price: net, quantity: 1 });
      await pd('PUT', '/deals/' + deal.id, { status: 'won' });
      const dealId = String(deal.id);

      await runWithDeal(dealId, async () => {
        const r = await syncDeal({
          dealId, companyName: company, email: 'accounts@' + slug(company) + '.example',
          product: 'Implementation Services', netFils: net * 100, invoiceDate: daysAgo(age),
        }, reached);
        const split = splitMilestones(net * 100);

        for (let k = 0; k < reached; k++) {
          const invId = r.invoiceIds[k];
          try { await zoho('POST', '/invoices/' + invId + '/status/sent'); } catch (e) { /* already sent */ }
          const frac = pays[k] || 0;
          if (frac > 0) await pay(dealId, r.customerId, invId, k + 1, Math.round(split.milestones[k].gross * frac) / 100);
          if (voidIdx === k) await zoho('POST', '/invoices/' + invId + '/status/void');
        }

        db.prepare(`INSERT OR IGNORE INTO events (event_id, deal_id, status, payload, error, received_at, processed_at)
          VALUES (?,?,?,?,?,?,?)`).run('seed-' + dealId, dealId, 'done', '{}', 'seeded',
          new Date().toISOString(), new Date().toISOString());

        const d = (await pd('GET', '/deals/' + dealId)).data;
        await writeBack(dealId, d, {
          'Zoho Sales Order ID': r.soId,
          'Zoho SO Total (AED)': Math.round(net * 105) / 100,
          'Zoho Sync Status': 'Synced (' + reached + ' of 3 invoices)',
        });
        await reconcileDeal(dealId);
      });
      console.log('seeded deal', dealId, '|', company, '| scenario', i + 1, 'of', SCENARIOS.length);
    } catch (e) {
      console.log('FAILED scenario', i + 1, ':', e.message);
    }
  }
  fs.writeFileSync('seed.done', new Date().toISOString());
  console.log('Seed finished.');
})();