// Local server: node scripts/dev.js  (or npm start)
const app = require('../lib/app');
const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Coastline running at http://localhost:${port}`);
  console.log('Staff dashboard: http://localhost:' + port + '/login  (demo / coastline-demo)');
});
