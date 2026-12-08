const crypto = require('crypto');
const { promisify } = require('util');
const express = require('express');
const pool = require('./db');

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'kpc_session';
const SESSION_DAYS = 30;
const ROLES = ['admin', 'operative', 'driver'];

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [scheme, saltHex, keyHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const key = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(key, expected);
}

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function setSessionCookie(res, token, maxAgeSec) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`);
}

const publicUser = u => ({ id: u.id, username: u.username, display_name: u.display_name, role: u.role, person_id: u.person_id });

async function loadUser(req, res, next) {
  const token = readCookie(req, COOKIE);
  req.user = null;
  if (token) {
    const { rows } = await pool.query(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > NOW() AND u.active`,
      [sha256(token)]
    );
    if (rows.length) req.user = rows[0];
  }
  next();
}

function requireLogin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in.' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in.' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only.' });
  next();
}

// Simple in-memory brute-force guard: 10 failed attempts per IP per 15 minutes.
const failures = new Map();
function tooManyFailures(ip) {
  const f = failures.get(ip);
  if (!f || Date.now() - f.first > 15 * 60 * 1000) { failures.delete(ip); return false; }
  return f.count >= 10;
}
function recordFailure(ip) {
  const f = failures.get(ip);
  if (!f || Date.now() - f.first > 15 * 60 * 1000) failures.set(ip, { count: 1, first: Date.now() });
  else f.count++;
}

async function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await pool.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '${SESSION_DAYS} days')`,
    [sha256(token), userId]
  );
  await pool.query('DELETE FROM sessions WHERE expires_at < NOW()');
  setSessionCookie(res, token, SESSION_DAYS * 86400);
}

function validateNewUser(body, { requirePassword }) {
  const username = String(body.username || '').trim().toLowerCase();
  const display_name = String(body.display_name || '').trim();
  const password = body.password == null ? '' : String(body.password);
  if (!/^[a-z0-9._-]{2,40}$/.test(username)) return { error: 'Username must be 2–40 letters, numbers, dots, dashes or underscores.' };
  if (!display_name || display_name.length > 80) return { error: 'Enter a name (up to 80 characters).' };
  if ((requirePassword || password) && (password.length < 8 || password.length > 200)) return { error: 'Password must be at least 8 characters.' };
  return { username, display_name, password };
}

const router = express.Router();

router.get('/api/auth/me', async (req, res) => {
  if (req.user) return res.json({ user: publicUser(req.user) });
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM users');
  res.status(401).json({ user: null, needs_setup: rows[0].n === 0 });
});

router.post('/api/auth/login', async (req, res) => {
  if (tooManyFailures(req.ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const { rows } = await pool.query('SELECT * FROM users WHERE username = $1 AND active', [username]);
  const ok = rows.length && await verifyPassword(password, rows[0].password_hash);
  if (!ok) { recordFailure(req.ip); return res.status(401).json({ error: 'Wrong username or password.' }); }
  await startSession(res, rows[0].id);
  res.json({ user: publicUser(rows[0]) });
});

router.post('/api/auth/logout', async (req, res) => {
  const token = readCookie(req, COOKIE);
  if (token) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
  setSessionCookie(res, '', 0);
  res.json({ ok: true });
});

// First admin account. Only works while there are no users, and needs ADMIN_PIN.
router.post('/api/auth/setup', async (req, res) => {
  if (tooManyFailures(req.ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM users');
  if (rows[0].n > 0) return res.status(409).json({ error: 'Setup is already done. Log in instead.' });
  if (String(req.body.pin || '') !== (process.env.ADMIN_PIN || '1234')) {
    recordFailure(req.ip);
    return res.status(403).json({ error: 'Wrong admin PIN.' });
  }
  const v = validateNewUser(req.body, { requirePassword: true });
  if (v.error) return res.status(400).json({ error: v.error });
  const { rows: created } = await pool.query(
    `INSERT INTO users (username, display_name, password_hash, role) VALUES ($1,$2,$3,'admin') RETURNING *`,
    [v.username, v.display_name, await hashPassword(v.password)]
  );
  await startSession(res, created[0].id);
  res.json({ user: publicUser(created[0]) });
});

router.post('/api/auth/password', requireLogin, async (req, res) => {
  const { current, password } = req.body;
  if (!await verifyPassword(String(current || ''), req.user.password_hash)) return res.status(403).json({ error: 'Current password is wrong.' });
  if (String(password || '').length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword(String(password)), req.user.id]);
  res.json({ ok: true });
});

// ── User management (admin) ──────────────────────────────────────────────
router.get('/api/users', requireAdmin, async (req, res) => {
  const { rows } = await pool.query(
    'SELECT id, username, display_name, role, person_id, active, created_at FROM users ORDER BY active DESC, role, display_name'
  );
  res.json(rows);
});

router.post('/api/users', requireAdmin, async (req, res) => {
  const v = validateNewUser(req.body, { requirePassword: true });
  if (v.error) return res.status(400).json({ error: v.error });
  const role = req.body.role;
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Pick a role.' });
  const person_id = req.body.person_id ? parseInt(req.body.person_id) : null;
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (username, display_name, password_hash, role, person_id) VALUES ($1,$2,$3,$4,$5)
       RETURNING id, username, display_name, role, person_id, active`,
      [v.username, v.display_name, await hashPassword(v.password), role, person_id]
    );
    res.json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'That username is taken.' });
    throw e;
  }
});

router.patch('/api/users/:id', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id);
  const sets = [], vals = [];
  const add = (col, val) => { vals.push(val); sets.push(`${col} = $${vals.length}`); };
  if (req.body.display_name !== undefined) {
    const n = String(req.body.display_name).trim();
    if (!n || n.length > 80) return res.status(400).json({ error: 'Enter a name.' });
    add('display_name', n);
  }
  if (req.body.role !== undefined) {
    if (!ROLES.includes(req.body.role)) return res.status(400).json({ error: 'Pick a role.' });
    if (id === req.user.id && req.body.role !== 'admin') return res.status(400).json({ error: 'You can’t remove your own admin access.' });
    add('role', req.body.role);
  }
  if (req.body.person_id !== undefined) add('person_id', req.body.person_id ? parseInt(req.body.person_id) : null);
  if (req.body.active !== undefined) {
    if (id === req.user.id && !req.body.active) return res.status(400).json({ error: 'You can’t disable your own account.' });
    add('active', !!req.body.active);
  }
  if (req.body.password) {
    if (String(req.body.password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    add('password_hash', await hashPassword(String(req.body.password)));
  }
  if (!sets.length) return res.json({ ok: true });
  vals.push(id);
  await pool.query(`UPDATE users SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals);
  if (req.body.active === false || req.body.password) await pool.query('DELETE FROM sessions WHERE user_id = $1', [id]);
  res.json({ ok: true });
});

module.exports = { router, loadUser, requireLogin, requireAdmin };
