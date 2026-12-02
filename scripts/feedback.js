#!/usr/bin/env node
// Usage: node scripts/feedback.js [--all] [--save-screenshots]
// Connects via DATABASE_URL and prints new feedback tickets.
// Env: DATABASE_URL (required), SCREENSHOTS_DIR (optional, default ./screenshots)

const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const args = process.argv.slice(2);
const showAll = args.includes('--all');
const saveScreenshots = args.includes('--save-screenshots');
const screenshotsDir = process.env.SCREENSHOTS_DIR || path.join(process.cwd(), 'screenshots');

async function main() {
  const where = showAll ? '' : "WHERE status = 'new'";
  const { rows } = await pool.query(
    `SELECT id, name, page_path, message, status, screenshot_type, created_at,
            (screenshot IS NOT NULL) AS has_screenshot
     FROM feedback ${where} ORDER BY created_at DESC`
  );

  if (!rows.length) {
    console.log(showAll ? 'No feedback yet.' : 'No new feedback. Use --all to see everything.');
    await pool.end();
    return;
  }

  for (const r of rows) {
    console.log(`\n── #${r.id} [${r.status.toUpperCase()}] ${new Date(r.created_at).toLocaleString('en-GB')} ──`);
    if (r.name) console.log(`From: ${r.name}`);
    console.log(`Page: ${r.page_path}`);
    console.log(`\n${r.message}\n`);

    if (r.has_screenshot && saveScreenshots) {
      const ext = r.screenshot_type === 'image/png' ? 'png' : r.screenshot_type === 'image/webp' ? 'webp' : 'jpg';
      const { rows: imgRows } = await pool.query('SELECT screenshot FROM feedback WHERE id=$1', [r.id]);
      if (imgRows[0]?.screenshot) {
        fs.mkdirSync(screenshotsDir, { recursive: true });
        const file = path.join(screenshotsDir, `feedback-${r.id}.${ext}`);
        fs.writeFileSync(file, imgRows[0].screenshot);
        console.log(`Screenshot saved: ${file}`);
      }
    } else if (r.has_screenshot) {
      console.log('(has screenshot — run with --save-screenshots to save)');
    }
  }

  console.log(`\n${rows.length} ticket(s) shown.`);
  await pool.end();
}

main().catch(e => { console.error(e.message); process.exit(1); });
