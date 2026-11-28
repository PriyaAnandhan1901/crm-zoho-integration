require('dotenv').config();
const Database = require('better-sqlite3');
const { reconcileDeal } = require('./reconcile');
const { runWithDeal } = require('./log');
const db = new Database('integration.db');

const count = (deal) => db.prepare(
  "SELECT system, COUNT(*) n FROM api_log WHERE deal_id=? GROUP BY system").all(String(deal));

(async () => {
  const deal = process.argv[2] || '7';
  console.log('Deal', deal, 'Closed Won -> paid, total API calls so far:');
  console.table(count(deal));

  await runWithDeal(deal, () => reconcileDeal(deal));   // make sure state is current
  const before = db.prepare('SELECT COUNT(*) n FROM api_log WHERE deal_id=?').get(String(deal)).n;
  const outcome = await runWithDeal(deal, () => reconcileDeal(deal)); // nothing changed
  const after = db.prepare('SELECT COUNT(*) n FROM api_log WHERE deal_id=?').get(String(deal)).n;
  console.log('No-change sync:', outcome, '-> API calls used:', after - before);
})();