const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const STYLE = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui;margin:24px}table{border-collapse:collapse;width:100%}
td,th{border:1px solid #ccc;padding:5px 9px;font-size:13px;text-align:left}th{background:#f3f3f3}
.num{text-align:right}.bad{background:#fdd}.warn{background:#ffe9c4}nav a{margin-right:14px}</style>
<nav><a href="/">Home</a><a href="/deals">Deals</a><a href="/collections">Collections</a><a href="/log">Integration log</a></nav>`;

module.exports = function (app, db) {
  // Deal status: sales order total, % invoiced, % collected, unpaid, not yet invoiced, next due, overdue
  app.get('/deals', (req, res) => {
    const rows = db.prepare(`SELECT e.deal_id,
      (SELECT status FROM events x WHERE x.deal_id=e.deal_id ORDER BY received_at DESC LIMIT 1) ev_status,
      (SELECT error FROM events x WHERE x.deal_id=e.deal_id ORDER BY received_at DESC LIMIT 1) ev_note,
      (SELECT zoho_id FROM sync_records r WHERE r.deal_id=e.deal_id AND r.step='sales_order') so_id,
      s.customer_name, s.so_total, s.invoiced, s.collected, s.unpaid, s.not_invoiced, s.next_due, s.overdue
      FROM (SELECT DISTINCT deal_id FROM events) e
      LEFT JOIN deal_summary s ON s.deal_id=e.deal_id
      ORDER BY CAST(e.deal_id AS INTEGER)`).all();
    const pct = (x, t) => (t ? Math.round((x / t) * 10000) / 100 : 0) + '%';
    res.send(`<!doctype html><title>Deals</title>${STYLE}<h2>Deal status</h2>
    <table><tr><th>Deal</th><th>Customer</th><th>Sync</th><th>Sales order</th><th>SO total (AED)</th>
    <th>% invoiced</th><th>% collected</th><th>Invoiced unpaid</th><th>Not yet invoiced</th>
    <th>Next due</th><th>Overdue</th><th>Log</th></tr>
    ${rows.map((r) => `<tr class="${r.ev_status === 'failed' ? 'bad' : r.overdue ? 'warn' : ''}">
      <td>${esc(r.deal_id)}</td><td>${esc(r.customer_name)}</td>
      <td>${esc(r.ev_status)}${r.ev_status === 'failed' ? ': ' + esc(r.ev_note) +
        ` <button onclick="fetch('/retry/${esc(r.deal_id)}',{method:'POST'}).then(()=>location.reload())">Retry</button>` : ''}</td>
      <td>${esc(r.so_id)}</td><td class="num">${money(r.so_total)}</td>
      <td>${pct(r.invoiced, r.so_total)}</td><td>${pct(r.collected, r.so_total)}</td>
      <td class="num">${money(r.unpaid)}</td><td class="num">${money(r.not_invoiced)}</td>
      <td>${esc(r.next_due)}</td><td>${r.overdue ? 'YES' : 'no'}</td>
      <td><a href="/log?deal=${esc(r.deal_id)}">log</a></td></tr>`).join('')}</table>`);
  });

  // Collections: per customer outstanding, aging buckets, oldest unpaid invoice, deals
  app.get('/collections', (req, res) => {
    const invs = db.prepare(`SELECT * FROM invoice_cache WHERE status != 'void' AND balance > 0`).all();
    const today = Date.now();
    const byCust = new Map();
    for (const i of invs) {
      const c = byCust.get(i.customer_name) || { name: i.customer_name, total: 0,
        b: [0, 0, 0, 0, 0], oldest: null, deals: new Set() };
      const days = i.due_date ? Math.floor((today - new Date(i.due_date).getTime()) / 86400000) : 0;
      const idx = days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4;
      c.b[idx] += i.balance;
      c.total += i.balance;
      c.deals.add(i.deal_id);
      if (!c.oldest || (i.due_date && i.due_date < c.oldest.due_date)) c.oldest = i;
      byCust.set(i.customer_name, c);
    }
    const list = [...byCust.values()].sort((a, b) => b.total - a.total);
    res.send(`<!doctype html><title>Collections</title>${STYLE}<h2>Collections</h2>
    <table><tr><th>Customer</th><th>Outstanding (AED)</th><th>Current</th><th>1-30</th><th>31-60</th>
    <th>61-90</th><th>90+</th><th>Oldest unpaid</th><th>Deals</th></tr>
    ${list.map((c) => `<tr class="${c.b[1] + c.b[2] + c.b[3] + c.b[4] > 0 ? 'warn' : ''}">
      <td>${esc(c.name)}</td><td class="num">${money(c.total)}</td>
      ${c.b.map((x) => `<td class="num">${money(x)}</td>`).join('')}
      <td>${esc(c.oldest && c.oldest.invoice_number)} (due ${esc(c.oldest && c.oldest.due_date)})</td>
      <td>${[...c.deals].map((d) => `<a href="/log?deal=${esc(d)}">${esc(d)}</a>`).join(', ')}</td></tr>`).join('')}
    </table>`);
  });
};