const { findOrCreateCustomer } = require('./customers');
const { getCallCount } = require('./zoho-client');
(async () => {
  const input = { companyName: 'Desert Rose Trading LLC', email: 'accounts@desertrose.example', taxNumber: '100123456700003' };
  console.log('Run 1:', await findOrCreateCustomer(input));
  console.log('Run 2:', await findOrCreateCustomer(input));
  console.log('API calls used:', getCallCount());
})();