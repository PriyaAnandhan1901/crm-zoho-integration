const fs = require('fs');
if (!fs.existsSync('integration.db') && fs.existsSync('demo-snapshot.sqlite')) {
  fs.copyFileSync('demo-snapshot.sqlite', 'integration.db');
  console.log('Restored demo data from snapshot');
}
require('./server');