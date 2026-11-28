const { zoho } = require('./zoho-client');

// Returns { status: 'found' | 'created' | 'needs_human', contactId?, matches? }
async function findOrCreateCustomer({ companyName, email, taxNumber }) {
  const found = new Map();

  // search by email
  if (email) {
    const r = await zoho('GET', '/contacts', { query: { email } });
    (r.contacts || []).forEach((c) => found.set(c.contact_id, c));
  }
  // search by exact company name
  if (companyName) {
    const r = await zoho('GET', '/contacts', { query: { contact_name: companyName } });
    (r.contacts || []).forEach((c) => found.set(c.contact_id, c));
  }

  const matches = [...found.values()];

  if (matches.length === 1) {
    return { status: 'found', contactId: matches[0].contact_id };
  }
  if (matches.length > 1) {
    return {
      status: 'needs_human',
      matches: matches.map((m) => ({ id: m.contact_id, name: m.contact_name, email: m.email })),
    };
  }

  const created = await zoho('POST', '/contacts', {
    body: {
      contact_name: companyName,
      company_name: companyName,
      contact_type: 'customer',
      currency_code: 'AED',
      contact_persons: email ? [{ email, is_primary_contact: true }] : [],
      custom_fields: [],
      notes: taxNumber ? 'TRN: ' + taxNumber : '',
    },
  });
  return { status: 'created', contactId: created.contact.contact_id };
}

module.exports = { findOrCreateCustomer };