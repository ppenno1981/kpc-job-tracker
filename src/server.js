require('dotenv').config();
require('express-async-errors');
const express = require('express');
const path = require('path');
const pool = require('./db');
const routes = require('./routes');
const auth = require('./auth');
const stock = require('./stock');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));
app.use('/api', auth.loadUser);
app.use(auth.router);
app.use('/api', auth.requireLogin);
app.delete('/api/jobs/:id', auth.requireAdmin);
app.get('/api/jobs/:id/invoice/:type', auth.requireAdmin);
app.use(stock.router);
app.use(routes);

// Global error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});

async function initDb() {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(schema);
  await auth.ensureFirstAdmin();
  console.log('Database ready');
}

initDb()
  .then(() => app.listen(PORT, () => console.log(`KPC Job Tracker running on port ${PORT}`)))
  .catch(err => { console.error('Database setup failed', err); process.exit(1); });
