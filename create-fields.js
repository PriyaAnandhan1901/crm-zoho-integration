require('dotenv').config();
const fs = require('fs');

const base = 'https://' + process.env.PIPEDRIVE_DOMAIN + '.pipedrive.com/api/v1';
const tok = 'api_token=' + process.env.PIPEDRIVE_API_TOKEN;

const FIELDS = [
  ['Zoho Sales Order ID', 'varchar'],
  ['Zoho Invoice IDs', 'varchar'],
  ['Zoho SO Total (AED)', 'double'],
  ['Zoho % Invoiced', 'double'],
  ['Zoho % Collected', 'double'],
  ['Zoho Invoiced Unpaid (AED)', 'double'],
  ['Zoho Not Yet Invoiced (AED)', 'double'],
  ['Zoho Next Due Date', 'date'],
  ['Zoho Overdue', 'varchar'],
  ['Zoho Sync Status', 'varchar'],
  ['Zoho Last Synced', 'varchar'],
];

(async () => {
  const listRes = await fetch(base + '/dealFields?limit=500&' + tok);
  const list = await listRes.json();
  if (!list.success) { console.log('List failed:', list.error); return; }
  const existing = new Map((list.data || []).map((f) => [f.name, f.key]));

  const keys = {};
  for (const [name, type] of FIELDS) {
    if (existing.has(name)) {
      keys[name] = existing.get(name);
      console.log('exists ', name);
      continue;
    }
    const res = await fetch(base + '/dealFields?' + tok, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, field_type: type }),
    });
    const d = await res.json();
    if (d.success) { keys[name] = d.data.key; console.log('created', name); }
    else console.log('FAILED ', name, d.error);
  }
  fs.writeFileSync('pipedrive-fields.json', JSON.stringify(keys, null, 2));
  console.log('Saved', Object.keys(keys).length, 'field keys to pipedrive-fields.json');
})();