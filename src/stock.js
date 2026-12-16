const express = require('express');
const pool = require('./db');
const { requireAdmin } = require('./auth');

const router = express.Router();

// job_parts.qty is free text; whole numbers count as-is, anything else counts as 1.
const QTY = `CASE WHEN jp.qty ~ '^\\s*\\d+\\s*$' THEN trim(jp.qty)::int ELSE 1 END`;
const ACTIVE = `j.archived = false AND j.stage <> 'done'`;
const qtyOf = q => (/^\s*\d+\s*$/.test(String(q ?? '')) ? parseInt(q, 10) : 1);
const who = req => (req.user ? req.user.display_name : null);

async function partsOverview(db = pool) {
  const { rows } = await db.query(`
    WITH waiting AS (
      SELECT jp.id AS part_id, jp.label, jp.part_number, jp.supplier, jp.ordered, ${QTY} AS q,
             j.id AS job_id, j.customer_name, COALESCE(j.model, j.trailer_type) AS model, j.due_date, jp.qty
      FROM job_parts jp JOIN jobs j ON j.id = jp.job_id
      WHERE ${ACTIVE} AND jp.arrived = false
    )
    SELECT w.label,
           COALESCE(MAX(si.part_number), MAX(w.part_number)) AS part_number,
           COALESCE(MAX(si.supplier), MAX(w.supplier)) AS supplier,
           SUM(w.q)::int AS needed,
           SUM(CASE WHEN w.ordered THEN w.q ELSE 0 END)::int AS on_order,
           COALESCE(MAX(si.on_hand), 0)::int AS in_stock,
           json_agg(json_build_object('part_id', w.part_id, 'q', w.q, 'job_id', w.job_id, 'customer', w.customer_name, 'model', w.model,
                                      'qty', w.qty, 'ordered', w.ordered, 'due_date', w.due_date)
                    ORDER BY w.due_date NULLS LAST, w.job_id) AS jobs
    FROM waiting w LEFT JOIN stock_items si ON si.label = w.label
    GROUP BY w.label
    ORDER BY w.label
  `);
  for (const r of rows) r.to_order = Math.max(0, r.needed - r.on_order - Math.max(r.in_stock, 0));
  return rows;
}

async function lockItem(client, label) {
  const { rows } = await client.query(
    `INSERT INTO stock_items (label) VALUES ($1)
     ON CONFLICT (label) DO UPDATE SET label = EXCLUDED.label
     RETURNING *`, [label]);
  const { rows: locked } = await client.query('SELECT * FROM stock_items WHERE id = $1 FOR UPDATE', [rows[0].id]);
  return locked[0];
}

async function inTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

router.get('/api/to-order', async (req, res) => {
  res.json(await partsOverview());
});

router.get('/api/stock', async (req, res) => {
  const { rows } = await pool.query(`
    WITH labels AS (
      SELECT label FROM stock_items
      UNION SELECT jp.label FROM job_parts jp JOIN jobs j ON j.id = jp.job_id WHERE ${ACTIVE}
    ),
    need AS (
      SELECT jp.label, SUM(${QTY})::int AS needed
      FROM job_parts jp JOIN jobs j ON j.id = jp.job_id
      WHERE ${ACTIVE} AND jp.arrived = false GROUP BY jp.label
    )
    SELECT l.label, si.id, si.part_number, si.supplier,
           COALESCE(si.on_hand, 0)::int AS on_hand, COALESCE(n.needed, 0)::int AS needed, si.updated_at
    FROM labels l
    LEFT JOIN stock_items si ON si.label = l.label
    LEFT JOIN need n ON n.label = l.label
    ORDER BY l.label
  `);
  res.json(rows);
});

router.get('/api/stock/moves', async (req, res) => {
  const { rows } = await pool.query(`
    SELECT m.*, si.label, j.customer_name
    FROM stock_moves m JOIN stock_items si ON si.id = m.item_id
    LEFT JOIN jobs j ON j.id = m.job_id
    ORDER BY m.created_at DESC, m.id DESC LIMIT 100
  `);
  res.json(rows);
});

// Book in a delivery: fill waiting jobs first (ordered ones, earliest due), the rest goes on the shelf.
router.post('/api/stock/book-in', async (req, res) => {
  const label = String(req.body.label || '').trim();
  const qty = parseInt(req.body.qty, 10);
  const allocate = req.body.allocate !== false;
  const note = req.body.note ? String(req.body.note).slice(0, 500) : null;
  if (!label) return res.status(400).json({ error: 'Which part?' });
  if (!Number.isInteger(qty) || qty < 1 || qty > 100000) return res.status(400).json({ error: 'Enter how many arrived (a whole number).' });

  const result = await inTransaction(async client => {
    const item = await lockItem(client, label);
    let remaining = qty;
    const allocated = [];
    if (allocate) {
      const { rows: lines } = await client.query(`
        SELECT jp.id, jp.qty, j.id AS job_id, j.customer_name
        FROM job_parts jp JOIN jobs j ON j.id = jp.job_id
        WHERE ${ACTIVE} AND jp.arrived = false AND jp.label = $1
        ORDER BY jp.ordered DESC, j.due_date NULLS LAST, j.id, jp.id
        FOR UPDATE OF jp`, [label]);
      for (const line of lines) {
        const need = qtyOf(line.qty);
        if (need > remaining) continue;
        remaining -= need;
        await client.query('UPDATE job_parts SET arrived = true, ordered = true, from_stock = false WHERE id = $1', [line.id]);
        await client.query('INSERT INTO job_activity (job_id, text) VALUES ($1, $2)',
          [line.job_id, `Part arrived: ${label} × ${need} (booked in)`]);
        allocated.push({ job_id: line.job_id, customer: line.customer_name, qty: need });
      }
    }
    if (remaining > 0) {
      await client.query('UPDATE stock_items SET on_hand = on_hand + $1, updated_at = NOW() WHERE id = $2', [remaining, item.id]);
    }
    const summary = allocated.length
      ? `Booked in ${qty}: ${allocated.map(a => `${a.qty} to job #${a.job_id}`).join(', ')}${remaining ? `, ${remaining} to shelf` : ''}`
      : `Booked in ${qty} to shelf`;
    await client.query(
      'INSERT INTO stock_moves (item_id, change, reason, note, user_name) VALUES ($1,$2,$3,$4,$5)',
      [item.id, remaining, 'book_in', note ? `${summary} — ${note}` : summary, who(req)]);
    return { allocated, to_shelf: remaining, summary };
  });
  res.json(result);
});

// Manual stock adjustments (admin): write off broken/lost stock, add found stock, or set an exact count.
const ADJUST_KINDS = {
  write_off: 'Written off',
  found: 'Added (found)',
  set: 'Count set',
};
router.post('/api/stock/adjust', requireAdmin, async (req, res) => {
  const label = String(req.body.label || '').trim();
  const kind = req.body.kind || (req.body.on_hand !== undefined ? 'set' : null);
  const qty = parseInt(kind === 'set' ? req.body.on_hand : req.body.qty, 10);
  const note = String(req.body.note || '').trim().slice(0, 300);
  if (!label) return res.status(400).json({ error: 'Which part?' });
  if (!ADJUST_KINDS[kind]) return res.status(400).json({ error: 'Pick what kind of adjustment this is.' });
  if (!Number.isInteger(qty) || qty < (kind === 'set' ? 0 : 1) || qty > 100000) {
    return res.status(400).json({ error: kind === 'set' ? 'Enter the count on the shelf (0 or more).' : 'Enter how many (1 or more).' });
  }
  if (kind === 'write_off' && !note) return res.status(400).json({ error: 'Say why it’s being written off (e.g. damaged in delivery).' });

  const result = await inTransaction(async client => {
    const item = await lockItem(client, label);
    let change;
    if (kind === 'write_off') {
      if (qty > item.on_hand) return { status: 400, body: { error: `Only ${item.on_hand} on the shelf — can’t write off ${qty}.` } };
      change = -qty;
    } else if (kind === 'found') {
      change = qty;
    } else {
      change = qty - item.on_hand;
    }
    const newCount = item.on_hand + change;
    await client.query('UPDATE stock_items SET on_hand = $1, updated_at = NOW() WHERE id = $2', [newCount, item.id]);
    if (change !== 0 || kind !== 'set') {
      const reason = kind === 'set' ? 'adjust' : kind;
      const text = kind === 'set' ? `Count set to ${newCount}` : `${ADJUST_KINDS[kind]} ${qty}`;
      await client.query(
        'INSERT INTO stock_moves (item_id, change, reason, note, user_name) VALUES ($1,$2,$3,$4,$5)',
        [item.id, change, reason, note ? `${text} — ${note}` : text, who(req)]);
    }
    return { status: 200, body: { ok: true, on_hand: newCount } };
  });
  res.status(result.status).json(result.body);
});

// Mark every waiting, not-yet-ordered line of a part as ordered.
router.post('/api/to-order/mark-ordered', async (req, res) => {
  const label = String(req.body.label || '').trim();
  if (!label) return res.status(400).json({ error: 'Which part?' });
  const { rowCount } = await pool.query(`
    UPDATE job_parts jp SET ordered = true
    FROM jobs j
    WHERE j.id = jp.job_id AND ${ACTIVE} AND jp.label = $1 AND jp.ordered = false AND jp.arrived = false`, [label]);
  res.json({ updated: rowCount });
});

// Take a job's part from the shelf.
router.post('/api/parts/:id/use-stock', async (req, res) => {
  const result = await inTransaction(async client => {
    const { rows } = await client.query('SELECT * FROM job_parts WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!rows.length) return { status: 404, body: { error: 'Part not found.' } };
    const part = rows[0];
    if (part.arrived) return { status: 400, body: { error: 'That part is already marked as here.' } };
    const need = qtyOf(part.qty);
    const item = await lockItem(client, part.label);
    if (item.on_hand < need) return { status: 400, body: { error: `Only ${item.on_hand} on the shelf — need ${need}.` } };
    await client.query('UPDATE stock_items SET on_hand = on_hand - $1, updated_at = NOW() WHERE id = $2', [need, item.id]);
    await client.query('UPDATE job_parts SET arrived = true, from_stock = true WHERE id = $1', [part.id]);
    await client.query(
      'INSERT INTO stock_moves (item_id, change, reason, job_id, note, user_name) VALUES ($1,$2,$3,$4,$5,$6)',
      [item.id, -need, 'use', part.job_id, `Used on job #${part.job_id}`, who(req)]);
    await client.query('INSERT INTO job_activity (job_id, text) VALUES ($1,$2)',
      [part.job_id, `Part taken from stock: ${part.label} × ${need}`]);
    return { status: 200, body: { ok: true } };
  });
  res.status(result.status).json(result.body);
});

// Unticking "arrived" (or deleting) a part that came from the shelf puts it back.
async function returnToShelf(client, part, req, why) {
  const need = qtyOf(part.qty);
  const item = await lockItem(client, part.label);
  await client.query('UPDATE stock_items SET on_hand = on_hand + $1, updated_at = NOW() WHERE id = $2', [need, item.id]);
  await client.query('UPDATE job_parts SET from_stock = false WHERE id = $1', [part.id]);
  await client.query(
    'INSERT INTO stock_moves (item_id, change, reason, job_id, note, user_name) VALUES ($1,$2,$3,$4,$5,$6)',
    [item.id, need, 'return', part.job_id, `${why} job #${part.job_id}`, who(req)]);
}

router.patch('/api/parts/:id', async (req, res, next) => {
  if (req.body.arrived !== false) return next();
  await inTransaction(async client => {
    const { rows } = await client.query('SELECT * FROM job_parts WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (rows.length && rows[0].arrived && rows[0].from_stock) await returnToShelf(client, rows[0], req, 'Returned from');
  });
  next();
});

router.delete('/api/parts/:id', async (req, res, next) => {
  await inTransaction(async client => {
    const { rows } = await client.query('SELECT * FROM job_parts WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (rows.length && rows[0].arrived && rows[0].from_stock) await returnToShelf(client, rows[0], req, 'Part removed from');
  });
  next();
});

module.exports = { router, partsOverview };
