const { syncDeal } = require('./sync');
const { getCallCount } = require('./zoho-client');
(async () => {
  const deal = {
    dealId: 'D1001',
    companyName: 'Desert Rose Trading LLC',
    email: 'accounts@desertrose.example',
    taxNumber: '100123456700003',
    product: 'Implementation Services',
    netFils: 12000000, // AED 120,000.00
  };
  console.log('Run 1:', await syncDeal(deal, 2));
  console.log('Calls so far:', getCallCount());
  console.log('Run 2:', await syncDeal(deal, 2));
  console.log('Calls total:', getCallCount());
})();