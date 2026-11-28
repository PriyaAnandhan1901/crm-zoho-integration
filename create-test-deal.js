const { pd } = require('./pipedrive');
(async () => {
  const org = (await pd('POST', '/organizations', { name: 'Desert Rose Trading LLC' })).data;
  const person = (await pd('POST', '/persons', {
    name: 'Fatima Al Mansoori', email: ['accounts@desertrose.example'], org_id: org.id,
  })).data;
  const product = (await pd('POST', '/products', {
    name: 'Implementation Services',
    prices: [{ price: 120000, currency: 'AED' }],
  })).data;
  const deal = (await pd('POST', '/deals', {
    title: 'Desert Rose - Implementation', value: 120000, currency: 'AED',
    org_id: org.id, person_id: person.id,
  })).data;
  await pd('POST', '/deals/' + deal.id + '/products', {
    product_id: product.id, item_price: 120000, quantity: 1,
  });
  await pd('PUT', '/deals/' + deal.id, { status: 'won' });
  console.log('Created won deal id:', deal.id);
})().catch((e) => console.log('FAILED:', e.message));