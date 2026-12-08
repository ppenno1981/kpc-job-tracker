const express = require('express');
const router = express.Router();
const pool = require('./db');
const { generateInvoice } = require('./invoice');

// Generic default tasks (used if no trailer-specific sheet found)
const DEFAULT_TASKS = {
  fab:      [['Steel prep',0],['Welding',1],['Frame assembly',2],['Quality check',3]],
  galv:     [['Send to galvanisers',0],['Collect from galvanisers',1]],
  order:    [['Axles',0],['Wheels',1],['Coupling',2],['Aluboard / decking',3],['Chassis plate & pack',4],['Lights & wiring',5],['Electrics',6]],
  fit:      [['Fit axles & wheels',0],['Coupling fitted',1],['Decking / floor',2],['Lights wired',3],['Final inspection',4],['Brake test',5]],
  ready:    [['Balance invoice sent',0],['Invoice paid',1]],
  delivery: [['Driver assigned',0],['Details confirmed',1],['Delivery booked',2],['Delivered',3]],
};

// Boxxa model BOM — keyed by model code, parts seeded when job is created
// SU = single axle unbraked, TU = twin axle unbraked, SB = single axle braked
const BOXXA_BOM = {
  // ── Unbraked ──────────────────────────────────────────────────────────────
  '644SU':  { axle:'WW04', axles:1, tyre:'155 R13', pcd:'4x100mm', wheels:3, braked:false },
  '645SU':  { axle:'WW04', axles:1, tyre:'155 R13', pcd:'4x100mm', wheels:3, braked:false },
  '744SU':  { axle:'WW04', axles:1, tyre:'155 R13', pcd:'4x100mm', wheels:3, braked:false },
  '745SU':  { axle:'WW04', axles:1, tyre:'155 R13', pcd:'4x100mm', wheels:3, braked:false },
  '755SU':  { axle:'WW26', axles:1, tyre:'155 R13', pcd:'4x100mm', wheels:3, braked:false },
  '844SU':  { axle:'WW04', axles:1, tyre:'155 R13', pcd:'4x100mm', wheels:3, braked:false },
  '845SU':  { axle:'WW04', axles:1, tyre:'155 R13', pcd:'4x100mm', wheels:3, braked:false },
  '855SU':  { axle:'WW26', axles:1, tyre:'155 R13', pcd:'4x100mm', wheels:3, braked:false },
  '855TU':  { axle:'WW26', axles:2, tyre:'155 R13', pcd:'4x100mm', wheels:5, braked:false },
  '856SU':  { axle:'WW26', axles:1, tyre:'155 R13', pcd:'4x100mm', wheels:5, braked:false },
  '856TU':  { axle:'WW26', axles:2, tyre:'155 R13', pcd:'4x100mm', wheels:5, braked:false },
  '955SU':  { axle:'WW26', axles:1, tyre:'155 R13', pcd:'4x100mm', wheels:3, braked:false },
  '955TU':  { axle:'WW26', axles:2, tyre:'155 R13', pcd:'4x100mm', wheels:5, braked:false },
  '956SU':  { axle:'WW26', axles:1, tyre:'155 R13', pcd:'4x100mm', wheels:3, braked:false },
  '956TU':  { axle:'WW26', axles:2, tyre:'155 R13', pcd:'4x100mm', wheels:5, braked:false },
  '1055TU': { axle:'WW26', axles:2, tyre:'155 R13', pcd:'4x100mm', wheels:5, braked:false },
  '1056TU': { axle:'WW26', axles:2, tyre:'155 R13', pcd:'4x100mm', wheels:5, braked:false },
  '1255TU': { axle:'WW26', axles:2, tyre:'155 R13', pcd:'4x100mm', wheels:5, braked:false },
  '1256TU': { axle:'WW26', axles:2, tyre:'155 R13', pcd:'4x100mm', wheels:5, braked:false },
  // ── Braked single axle ────────────────────────────────────────────────────
  '845SB':  { axle:'WW05', axles:1, tyre:'165 R13', pcd:'5x112mm', wheels:3, braked:true, coupling:'KFG20', brakeCables:'2 × 1400mm',              balanceBar:'Single' },
  '855SB':  { axle:'WW17', axles:1, tyre:'165 R13', pcd:'5x112mm', wheels:3, braked:true, coupling:'KFG20', brakeCables:'2 × 1400mm',              balanceBar:'Single' },
  '856SB':  { axle:'WW17', axles:1, tyre:'165 R13', pcd:'5x112mm', wheels:3, braked:true, coupling:'KFG20', brakeCables:'2 × 1400mm',              balanceBar:'Single' },
  // ── Braked twin axle ──────────────────────────────────────────────────────
  '845TB':  { axle:'WW05', axles:2, tyre:'165 R13', pcd:'5x112mm', wheels:5, braked:true, coupling:'KFG27', brakeCables:'2 × 1400mm + 2 × 1800mm', balanceBar:'Twin' },
  '855TB':  { axle:'WW17', axles:2, tyre:'165 R13', pcd:'5x112mm', wheels:5, braked:true, coupling:'KFG27', brakeCables:'2 × 1400mm + 2 × 1800mm', balanceBar:'Twin' },
  '856TB':  { axle:'WW17', axles:2, tyre:'165 R13', pcd:'5x112mm', wheels:5, braked:true, coupling:'KFG27', brakeCables:'2 × 1400mm + 2 × 1800mm', balanceBar:'Twin' },
  '955TB':  { axle:'WW17', axles:2, tyre:'165 R13', pcd:'5x112mm', wheels:5, braked:true, coupling:'KFG27', brakeCables:'2 × 1400mm + 2 × 1800mm', balanceBar:'Twin' },
  '956TB':  { axle:'WW17', axles:2, tyre:'165 R13', pcd:'5x112mm', wheels:5, braked:true, coupling:'KFG27', brakeCables:'2 × 1400mm + 2 × 1800mm', balanceBar:'Twin' },
  '1055TB': { axle:'WW17', axles:2, tyre:'165 R13', pcd:'5x112mm', wheels:5, braked:true, coupling:'KFG27', brakeCables:'2 × 1400mm + 2 × 1800mm', balanceBar:'Twin' },
  '1056TB': { axle:'WW17', axles:2, tyre:'165 R13', pcd:'5x112mm', wheels:5, braked:true, coupling:'KFG27', brakeCables:'2 × 1400mm + 2 × 1800mm', balanceBar:'Twin' },
  '1066TB': { axle:'WW29', axles:2, tyre:'165 R13', pcd:'5x112mm', wheels:5, braked:true, coupling:'KFG27', brakeCables:'2 × 1400mm + 2 × 1800mm', balanceBar:'Twin' },
  '1255TB': { axle:'WW17', axles:2, tyre:'165 R13', pcd:'5x112mm', wheels:5, braked:true, coupling:'KFG27', brakeCables:'2 × 1400mm + 2 × 1800mm', balanceBar:'Twin' },
  '1256TB': { axle:'WW17', axles:2, tyre:'165 R13', pcd:'5x112mm', wheels:5, braked:true, coupling:'KFG27', brakeCables:'2 × 1400mm + 2 × 1800mm', balanceBar:'Twin' },
  '1266TB': { axle:'WW29', axles:2, tyre:'165 R13', pcd:'5x112mm', wheels:5, braked:true, coupling:'KFG27', brakeCables:'2 × 1400mm + 2 × 1800mm', balanceBar:'Twin' },
};

function boxxaParts(model) {
  const b = BOXXA_BOM[model];
  if (!b) return [];
  const parts = [
    { label: `Axle (${b.axle})`, qty: String(b.axles) },
    { label: `Wheels ${b.tyre}`,  qty: String(b.wheels) },
  ];
  if (b.braked) {
    parts.push({ label: `Coupling (${b.coupling})`, qty: '1' });
    parts.push({ label: `Brake Cables (${b.brakeCables})`, qty: '1' });
    parts.push({ label: `Balance Bar Kit (${b.balanceBar})`, qty: '1' });
  }
  parts.push({ label: 'Chassis Plate & Pack', qty: '1' });
  parts.push({ label: 'Lights & Wiring', qty: '1' });
  parts.push({ label: 'Aluboard / Decking', qty: '1' });
  return parts;
}

// Default parts lists per trailer type (pre-populate ordering tab)
const DEFAULT_PARTS = {
  'Whiterock Road Trailer': [
    {label:'Axles',qty:'1'},{label:'Wheels',qty:'4'},{label:'Coupling',qty:'1'},
    {label:'J Wheel',qty:'1'},{label:'Flooring',qty:'1'},
  ],
  'WhiteWater Boat Trailer': [
    {label:'Axle',qty:'1'},{label:'Wheels',qty:'2'},{label:'Coupling',qty:'1'},
    {label:'Winch',qty:'1'},{label:'Rollers',qty:'1'},{label:'Mudguards',qty:'2'},{label:'Lighting Board',qty:'1'},
  ],
  'Boxxa Box Trailer': [
    {label:'Axles',qty:'1'},{label:'Coupling',qty:'1'},{label:'Brake Parts',qty:'1'},
    {label:'Wheels',qty:'2'},{label:'Panels',qty:'1'},
  ],
  'ATV Trailer': [
    {label:'Stub Axles',qty:'2'},{label:'Wheels',qty:'4'},{label:'Coupling',qty:'1'},
    {label:'J Wheel',qty:'1'},{label:'Flooring',qty:'1'},
  ],
  'IBC Trailer': [
    {label:'Stub Axles',qty:'2'},{label:'Wheels',qty:'4'},{label:'Coupling',qty:'1'},
    {label:'Drinker',qty:'1'},{label:'Wheel Bolts',qty:'1'},{label:'Ratchet Strap',qty:'2'},
    {label:'Hose',qty:'1'},{label:'Connectors',qty:'1'},{label:'Stand',qty:'1'},
  ],
};

// Trailer-type-specific build sheets (from KPC build sheet documents)
const BUILD_SHEETS = {
  'Whiterock Road Trailer': {
    fab:   [['Chassis',0],['Roof',1],['Sides',2],['Ramp',3],['Hinges',4],['Mesh Sides',5]],
    order: [['Axles',0],['Wheels',1],['Coupling',2],['J Wheel',3],['Flooring',4]],
  },
  'WhiteWater Boat Trailer': {
    fab:   [['Side Frames',0],['Crossmembers',1],['Drawbar',2],['Crossmember',3],['Roller Crossmember',4],['Roller Carriers',5],['Swing Brackets',6],['Winch Post',7]],
    order: [['Axle',0],['Wheels',1],['Coupling',2],['Winch',3],['Rollers',4],['Mudguards',5],['Lighting Board',6]],
  },
  'Boxxa Box Trailer': {
    fab:      [['Chassis',0],['Roof',1],['Corners',2],['Rear Surround',3],['Internal Frame',4],['Rear Doors',5],['Ramp',6],['Side Door',7],['Side Door Frame',8]],
    order:    [['Axles',0],['Coupling',1],['Brake Parts',2],['Wheels',3],['Panels',4]],
    fit:      [['Stored',0],['Fitted',1],['Final Inspection',2],['Brake Test',3]],
    delivery: [['Driver Assigned',0],['Details Confirmed',1],['Delivery Booked',2],['Delivered',3]],
    admin:    [['Deposit Invoiced',0],['Chassis Number Issued',1],['Chassis Plate Printed',2],['Pack Uploaded',3],['Balance Invoiced',4],['Review Requested',5],['Job Complete',6]],
  },
  'ATV Trailer': {
    fab:   [['Chassis',0],['Roof',1],['Sides',2],['Ramp',3],['Hinges',4],['Mesh Sides',5],['Walking Axle',6]],
    order: [['Stub Axles',0],['Wheels',1],['Coupling',2],['J Wheel',3],['Flooring',4]],
  },
  'IBC Trailer': {
    fab:   [],
    order: [['Stub Axles',0],['Wheels',1],['Coupling',2],['Drinker',3],['Wheel Bolts',4],['Ratchet Strap',5],['Hose',6],['Connectors',7],['Stand',8]],
  },
};

function getTasksForType(trailerType) {
  const sheet = BUILD_SHEETS[trailerType];
  const tasks = {
    fab:      (sheet?.fab      ?? DEFAULT_TASKS.fab),
    galv:     DEFAULT_TASKS.galv,
    order:    (sheet?.order    ?? DEFAULT_TASKS.order),
    fit:      (sheet?.fit      ?? DEFAULT_TASKS.fit),
    ready:    DEFAULT_TASKS.ready,
    delivery: (sheet?.delivery ?? DEFAULT_TASKS.delivery),
  };
  if (sheet?.admin) tasks.admin = sheet.admin;
  return tasks;
}

// ── Health ────────────────────────────────────────────────────────────────
router.get('/health', (req, res) => res.json({ ok: true }));

// ── People ────────────────────────────────────────────────────────────────
router.get('/api/people', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM people ORDER BY id');
  res.json(rows);
});

// Operatives and drivers never receive money details.
const MONEY_FIELDS = ['price', 'deposit_amount', 'deposit_paid', 'balance_paid'];
const isAdminReq = req => req.user && req.user.role === 'admin';
function stripMoney(job) {
  const out = { ...job };
  for (const f of MONEY_FIELDS) delete out[f];
  return out;
}

// ── Jobs list ─────────────────────────────────────────────────────────────
router.get('/api/jobs', async (req, res) => {
  const archived = req.query.archived === '1';
  const { rows } = await pool.query(`
    SELECT j.*,
      p.name AS assigned_name, p.color AS assigned_color, p.initials AS assigned_initials,
      (
        j.stage NOT IN ('done','ready','delivery','quote','fab','galv')
        AND EXISTS (
          SELECT 1 FROM job_parts p
          WHERE p.job_id = j.id AND p.ordered = false
        )
      ) AS ordering_warn
    FROM jobs j LEFT JOIN people p ON j.assigned_to = p.id
    WHERE j.archived = $1
    ORDER BY j.created_at DESC
  `, [archived]);
  res.json(isAdminReq(req) ? rows : rows.map(stripMoney));
});

// ── Single job ────────────────────────────────────────────────────────────
router.get('/api/jobs/:id', async (req, res) => {
  const { rows } = await pool.query(`
    SELECT j.*, p.name AS assigned_name, p.color AS assigned_color, p.initials AS assigned_initials
    FROM jobs j LEFT JOIN people p ON j.assigned_to = p.id WHERE j.id = $1
  `, [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Not found' });

  const tasks = await pool.query(`
    SELECT t.*, p.name AS person_name FROM job_tasks t
    LEFT JOIN people p ON t.assigned_to = p.id
    WHERE t.job_id = $1 ORDER BY t.stage, t.sort_order
  `, [req.params.id]);

  const activity = await pool.query(
    'SELECT * FROM job_activity WHERE job_id = $1 ORDER BY created_at DESC',
    [req.params.id]
  );

  const parts = await pool.query(
    'SELECT * FROM job_parts WHERE job_id = $1 ORDER BY sort_order, id',
    [req.params.id]
  );

  const admin = isAdminReq(req);
  res.json({
    ...(admin ? rows[0] : stripMoney(rows[0])),
    tasks: tasks.rows,
    activity: admin ? activity.rows : activity.rows.filter(a => !a.text.includes('£')),
    parts: parts.rows,
  });
});

// ── Create job ────────────────────────────────────────────────────────────
router.post('/api/jobs', async (req, res) => {
  const { customer_name, customer_phone, customer_email, trailer_type, model, spec, notes,
          assigned_to, due_date } = req.body;
  const { price, deposit_amount, deposit_paid } = isAdminReq(req) ? req.body : {};

  const { rows } = await pool.query(`
    INSERT INTO jobs (customer_name, customer_phone, customer_email, trailer_type, model, spec,
      notes, price, deposit_amount, deposit_paid, assigned_to, due_date, stage)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'quote') RETURNING id
  `, [customer_name, customer_phone||null, customer_email||null, trailer_type||null,
      model||null, spec||null, notes||null, price||0, deposit_amount||0,
      deposit_paid||false, assigned_to||null, due_date||null]);

  const jobId = rows[0].id;

  // Insert trailer-type-specific (or generic) tasks
  const tasksToUse = getTasksForType(trailer_type);
  for (const [stage, tasks] of Object.entries(tasksToUse)) {
    for (const [label, order] of tasks) {
      await pool.query(
        'INSERT INTO job_tasks (job_id, stage, label, sort_order) VALUES ($1,$2,$3,$4)',
        [jobId, stage, label, order]
      );
    }
  }

  // Seed parts list — Boxxa uses model-specific BOM, others use type defaults
  const partsToSeed = (trailer_type === 'Boxxa Box Trailer' && model)
    ? boxxaParts(model)
    : (DEFAULT_PARTS[trailer_type] || []);
  for (let idx = 0; idx < partsToSeed.length; idx++) {
    const p = partsToSeed[idx];
    await pool.query(
      'INSERT INTO job_parts (job_id, label, qty, sort_order) VALUES ($1,$2,$3,$4)',
      [jobId, p.label, p.qty||'1', idx]
    );
  }

  await pool.query('INSERT INTO job_activity (job_id, text) VALUES ($1, $2)',
    [jobId, 'Job created']);
  if (deposit_paid && parseFloat(deposit_amount) > 0) {
    await pool.query('INSERT INTO job_activity (job_id, text) VALUES ($1, $2)',
      [jobId, `Deposit £${parseFloat(deposit_amount).toFixed(2)} received`]);
  }

  res.json({ id: jobId });
});

// ── Update job fields ─────────────────────────────────────────────────────
router.patch('/api/jobs/:id', async (req, res) => {
  const allowed = ['customer_name','customer_phone','customer_email','customer_address',
    'trailer_type','model','spec','notes','extras','chassis_number','price','deposit_amount',
    'deposit_paid','balance_paid','stage','assigned_to','due_date','fitting_date','fab_date','archived'];
  if (!isAdminReq(req) && MONEY_FIELDS.some(f => f in req.body)) {
    return res.status(403).json({ error: 'Only admins can change prices.' });
  }
  const updates = [];
  const vals = [];
  let i = 1;

  for (const [k, v] of Object.entries(req.body)) {
    if (!allowed.includes(k)) continue;
    updates.push(`${k} = $${i++}`);
    vals.push(v === '' ? null : v);
  }
  if (!updates.length) return res.json({ ok: true });

  vals.push(req.params.id);
  await pool.query(`UPDATE jobs SET ${updates.join(',')} WHERE id = $${i}`, vals);

  // Log stage changes
  if (req.body.stage) {
    await pool.query('INSERT INTO job_activity (job_id, text) VALUES ($1,$2)',
      [req.params.id, `Stage changed to: ${req.body.stage}`]);
  }
  res.json({ ok: true });
});

// ── Delete job ────────────────────────────────────────────────────────────
router.delete('/api/jobs/:id', async (req, res) => {
  await pool.query('DELETE FROM jobs WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
});

// ── Task toggle ───────────────────────────────────────────────────────────
router.patch('/api/tasks/:id', async (req, res) => {
  const { done, assigned_to } = req.body;
  const updates = [];
  const vals = [];
  let i = 1;
  if (done !== undefined) {
    updates.push(`done = $${i++}`); vals.push(done);
    updates.push(`done_at = $${i++}`); vals.push(done ? new Date() : null);
  }
  if (assigned_to !== undefined) { updates.push(`assigned_to = $${i++}`); vals.push(assigned_to || null); }
  if (!updates.length) return res.json({ ok: true });
  vals.push(req.params.id);
  await pool.query(`UPDATE job_tasks SET ${updates.join(',')} WHERE id = $${i}`, vals);
  res.json({ ok: true });
});

// ── Add activity note ─────────────────────────────────────────────────────
router.post('/api/jobs/:id/notes', async (req, res) => {
  const { text } = req.body;
  if (!text?.trim()) return res.status(400).json({ error: 'Text required' });
  await pool.query('INSERT INTO job_activity (job_id, text) VALUES ($1,$2)',
    [req.params.id, text.trim()]);
  res.json({ ok: true });
});

// ── Invoice download ──────────────────────────────────────────────────────
router.get('/api/jobs/:id/invoice/:type', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM jobs WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  const type = req.params.type; // 'deposit' or 'balance'
  if (!['deposit','balance'].includes(type)) return res.status(400).json({ error: 'Invalid type' });
  generateInvoice(res, rows[0], type);
});

// ── Schedule ──────────────────────────────────────────────────────────────
router.get('/api/schedule', async (req, res) => {
  const { rows } = await pool.query(`
    SELECT j.id, j.customer_name, j.trailer_type, j.spec, j.stage,
           j.due_date, j.fitting_date, j.fab_date,
           p.name AS assigned_name, p.color AS assigned_color, p.initials AS assigned_initials
    FROM jobs j LEFT JOIN people p ON j.assigned_to = p.id
    WHERE j.archived = false AND j.stage NOT IN ('done')
    ORDER BY COALESCE(j.fitting_date, j.due_date) ASC NULLS LAST
  `);
  res.json(rows);
});

// ── Parts (ordering) ─────────────────────────────────────────────────────
// To Order — aggregate unordered parts across all active jobs
router.get('/api/to-order', async (req, res) => {
  const { rows } = await pool.query(`
    SELECT
      jp.label,
      jp.part_number,
      jp.supplier,
      json_agg(json_build_object(
        'job_id', j.id,
        'customer', j.customer_name,
        'model', COALESCE(j.model, j.trailer_type),
        'qty', jp.qty
      ) ORDER BY j.id) AS jobs,
      COUNT(*) AS line_count
    FROM job_parts jp
    JOIN jobs j ON j.id = jp.job_id
    WHERE jp.ordered = false
      AND j.archived = false
      AND j.stage NOT IN ('done')
    GROUP BY jp.label, jp.part_number, jp.supplier
    ORDER BY jp.label
  `);
  res.json(rows);
});

router.get('/api/dashboard', async (req, res) => {
  const [stageRes, overdueRes, toOrderRes, recentRes] = await Promise.all([
    pool.query(`
      SELECT stage, COUNT(*) AS count
      FROM jobs WHERE archived = false AND stage != 'done'
      GROUP BY stage
    `),
    pool.query(`
      SELECT id, customer_name, trailer_type, model, stage, due_date
      FROM jobs
      WHERE archived = false AND stage != 'done'
        AND due_date < CURRENT_DATE
      ORDER BY due_date ASC
      LIMIT 10
    `),
    pool.query(`
      SELECT COUNT(DISTINCT jp.label) AS part_types,
             COUNT(*) AS total_lines
      FROM job_parts jp
      JOIN jobs j ON j.id = jp.job_id
      WHERE jp.ordered = false AND j.archived = false AND j.stage != 'done'
    `),
    pool.query(`
      SELECT id, customer_name, trailer_type, model, stage, created_at
      FROM jobs WHERE archived = false
      ORDER BY created_at DESC LIMIT 5
    `)
  ]);
  res.json({
    stages: stageRes.rows,
    overdue: overdueRes.rows,
    to_order: toOrderRes.rows[0],
    recent: recentRes.rows,
  });
});

// Boxxa model list (for new job form)
router.get('/api/boxxa-models', (req, res) => {
  res.json(Object.keys(BOXXA_BOM).map(code => ({
    code,
    label: `Boxxa ${code}`,
    axles: BOXXA_BOM[code].axles,
    braked: BOXXA_BOM[code].braked,
  })));
});

router.get('/api/jobs/:id/parts', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM job_parts WHERE job_id = $1 ORDER BY sort_order, id',
    [req.params.id]
  );
  res.json(rows);
});

router.post('/api/jobs/:id/parts', async (req, res) => {
  const { label, qty, part_number, supplier } = req.body;
  if (!label?.trim()) return res.status(400).json({ error: 'Label required' });
  const { rows } = await pool.query(
    `INSERT INTO job_parts (job_id, label, qty, part_number, supplier)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [req.params.id, label.trim(), qty||'1', part_number||null, supplier||null]
  );
  res.json(rows[0]);
});

router.patch('/api/parts/:id', async (req, res) => {
  const allowed = ['label','qty','part_number','supplier','ordered','arrived','sort_order'];
  const updates = [], vals = [];
  let i = 1;
  for (const [k, v] of Object.entries(req.body)) {
    if (!allowed.includes(k)) continue;
    updates.push(`${k} = $${i++}`);
    vals.push(v === '' ? null : v);
  }
  if (!updates.length) return res.json({ ok: true });
  vals.push(req.params.id);
  await pool.query(`UPDATE job_parts SET ${updates.join(',')} WHERE id = $${i}`, vals);
  res.json({ ok: true });
});

router.delete('/api/parts/:id', async (req, res) => {
  await pool.query('DELETE FROM job_parts WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
});

// ── Galv send list ────────────────────────────────────────────────────────
router.get('/api/galv/pending', async (req, res) => {
  const { rows } = await pool.query(`
    SELECT j.id, j.customer_name, j.trailer_type, j.spec, j.due_date,
           t.id AS task_id, t.label, t.done, t.done_at
    FROM jobs j
    JOIN job_tasks t ON t.job_id = j.id AND t.stage = 'galv'
    WHERE j.stage = 'galv' AND j.archived = false
    ORDER BY j.id, t.sort_order
  `);
  res.json(rows);
});

router.post('/api/galv/send', async (req, res) => {
  const { items } = req.body;
  if (!items?.length) return res.status(400).json({ error: 'No items' });
  const { rows } = await pool.query(
    'INSERT INTO galv_sends (items) VALUES ($1) RETURNING id, sent_at',
    [JSON.stringify(items)]
  );
  res.json(rows[0]);
});

router.get('/api/galv/sends', async (req, res) => {
  const { rows } = await pool.query('SELECT id, sent_at, items FROM galv_sends ORDER BY sent_at DESC LIMIT 20');
  res.json(rows);
});

// ── Feedback ──────────────────────────────────────────────────────────────
const FEEDBACK_ENABLED = process.env.FEEDBACK_ENABLED !== 'false';
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 } });

function detectImageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf.slice(0,4).toString() === 'RIFF' && buf.slice(8,12).toString() === 'WEBP') return 'image/webp';
  return null;
}

if (FEEDBACK_ENABLED) {
  router.post('/api/feedback', upload.single('screenshot'), async (req, res) => {
    if (!FEEDBACK_ENABLED) return res.status(404).json({ error: 'Not found' });
    let { message, page_path, name } = req.body;
    message = (message || '').trim();
    if (!message || message.length > 5000) return res.status(400).json({ error: 'Say what you\'d like changed (max 5,000 characters).' });
    page_path = (page_path || '/').trim().slice(0, 300);
    if (!page_path.startsWith('/') || page_path.startsWith('//')) page_path = '/';

    let screenshot = null, screenshot_type = null;
    if (req.file) {
      const type = detectImageType(req.file.buffer);
      if (!type) return res.status(400).json({ error: 'That file isn\'t a recognised image. Please use PNG, JPG or WebP.' });
      if (req.file.size > 4 * 1024 * 1024) return res.status(400).json({ error: 'That picture is over 4 MB. Send a smaller screenshot.' });
      screenshot = req.file.buffer;
      screenshot_type = type;
    }

    const { rows } = await pool.query(
      `INSERT INTO feedback (name, page_path, message, screenshot_type, screenshot)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [name||null, page_path, message, screenshot_type, screenshot]
    );
    res.json({ id: rows[0].id });
  });

  router.get('/api/feedback', async (req, res) => {
    const status = req.query.status;
    const where = status && status !== 'all' ? `WHERE status = $1` : '';
    const params = status && status !== 'all' ? [status] : [];
    const { rows } = await pool.query(
      `SELECT id, name, page_path, message, screenshot_type, status, reply, created_at,
              (screenshot IS NOT NULL) AS has_screenshot
       FROM feedback ${where} ORDER BY created_at DESC LIMIT 200`, params
    );
    res.json(rows);
  });

  router.get('/api/feedback/counts', async (req, res) => {
    const { rows } = await pool.query(`SELECT status, count(*) FROM feedback GROUP BY status`);
    const counts = {};
    rows.forEach(r => counts[r.status] = parseInt(r.count));
    res.json(counts);
  });

  router.patch('/api/feedback/:id', async (req, res) => {
    const { status, reply } = req.body;
    const valid = ['new','planned','done','declined'];
    if (status && !valid.includes(status)) return res.status(400).json({ error: 'Invalid status' });
    const updates = [], vals = [];
    let i = 1;
    if (status) { updates.push(`status=$${i++}`); vals.push(status); }
    if (reply !== undefined) { updates.push(`reply=$${i++}`); vals.push(reply.slice(0,2000)||null); }
    updates.push(`updated_at=NOW()`);
    vals.push(req.params.id);
    await pool.query(`UPDATE feedback SET ${updates.join(',')} WHERE id=$${i}`, vals);
    res.json({ ok: true });
  });

  router.get('/api/feedback/:id/screenshot', async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).end();
    const { rows } = await pool.query('SELECT screenshot, screenshot_type FROM feedback WHERE id=$1', [req.params.id]);
    if (!rows.length || !rows[0].screenshot) return res.status(404).end();
    res.set({
      'Content-Type': rows[0].screenshot_type,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
      'Cache-Control': 'private',
    });
    res.send(rows[0].screenshot);
  });
}

module.exports = router;
