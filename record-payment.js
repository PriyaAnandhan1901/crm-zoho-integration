const { zoho } = require('./zoho-client');
const { db } = require('./sync');
const { runWithDeal } = require('./log');

// usage: node record-payment.js <dealId> <invoiceNo 1-3> <amountAED>
async function main() {
  const [dealId, n, amount] = process.argv.slice(2);
  const cust = db.prepare("SELECT zoho_id FROM sync_records WHERE deal_id=? AND step='customer'").get(dealId);
  const inv = db.prepare('SELECT zoho_id FROM sync_records WHERE deal_id=? AND step=?').get(dealId, 'invoice_' + n);
  if (!cust || !inv) { console.log('Customer or invoice not found for deal', dealId); return; }

  await runWithDeal(dealId, async () => {
    try { await zoho('POST', '/invoices/' + inv.zoho_id + '/status/sent'); console.log('invoice marked sent'); }
    catch (e) { console.log('mark sent:', e.message); }

    const r = await zoho('POST', '/customerpayments', { body: {
      customer_id: cust.zoho_id,
      payment_mode: 'banktransfer',
      amount: Number(amount),
      date: new Date().toISOString().slice(0, 10),
      exchange_rate: 24,
      reference_number: 'PAY-' + dealId + '-INV' + n + '-' + Date.now(),
      invoices: [{ invoice_id: inv.zoho_id, amount_applied: Number(amount) }],
    }});
    console.log('payment recorded:', r.payment.payment_id);
  });
}
main().catch((e) => console.log('FAILED:', e.message));