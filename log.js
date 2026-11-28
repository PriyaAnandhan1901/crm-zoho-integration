const Database = require('better-sqlite3');
const { AsyncLocalStorage } = require('async_hooks');

const db = new Database('integration.db');
db.exec(`CREATE TABLE IF NOT EXISTS api_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, deal_id TEXT,
  system TEXT, method TEXT, path TEXT, status INTEGER, ms INTEGER)`);

const als = new AsyncLocalStorage();

// Every call made inside fn is tagged with this deal.
function runWithDeal(dealId, fn) {
  return als.run({ dealId: String(dealId) }, fn);
}

function logCall(system, method, path, status, ms) {
  const store = als.getStore();
  try {
    db.prepare(`INSERT INTO api_log (ts, deal_id, system, method, path, status, ms)
      VALUES (?,?,?,?,?,?,?)`)
      .run(new Date().toISOString(), store ? store.dealId : null, system, method, path, status, ms);
  } catch (e) { /* logging must never break the sync */ }
}

module.exports = { runWithDeal, logCall };