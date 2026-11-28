const { zoho, getCallCount } = require('./zoho-client');
(async () => {
  const taxes = await zoho('GET', '/settings/taxes');
  console.log('Taxes:', taxes.taxes.map(t => t.tax_name + ' ' + t.tax_percentage + '%'));
  const cur = await zoho('GET', '/settings/currencies');
  console.log('AED present:', cur.currencies.some(c => c.currency_code === 'AED'));
  console.log('API calls used:', getCallCount());
})();