# KPC Job Tracker — Developer Notes

## Feedback loop

Users can submit suggestions via the floating "Suggest a change" button on every page.
Admin can review them in-app via the Feedback button (top-right, visible after admin login).

To view new tickets from the command line:

```
DATABASE_URL=... npm run feedback
```

Add `--all` to see all statuses, `--save-screenshots` to write images to `./screenshots/`.

The feedback table is in `src/schema.sql`. Routes are in `src/routes.js` under the
`FEEDBACK_ENABLED` guard (default on; set env var `FEEDBACK_ENABLED=false` to disable).

## Architecture

- Node.js + Express backend (`src/routes.js`)
- PostgreSQL on Railway (idempotent schema in `src/schema.sql`)
- Vanilla HTML/CSS/JS single-page app (`public/index.html`) — no framework
- Auto-deploy from GitHub via Railway

## Logins

Everyone logs in with a username and password (`users` table, scrypt hashes,
session cookie `kpc_session`). Auth code lives in `src/auth.js`; every `/api`
route except `/api/auth/*` requires a login, and admin-only routes use
`requireAdmin`. Roles: `admin`, `operative` (linked to a `people` row, sees only
their jobs), `driver` (lands on Driver View). Admins manage accounts via the
Users button.

The first admin is created at startup from the Railway env vars
`ADMIN_USERNAME` and `ADMIN_PASSWORD` (optional `ADMIN_NAME`), only while no
admin exists. Changing them later does nothing; reset passwords in the Users screen.

## Stock

`src/stock.js` owns the Parts & Stock page. Stock is keyed by part **label**
(`stock_items.label` = `job_parts.label`), so labels must name the real part
(e.g. "Axle (WW26)"). `on_hand` is the unallocated shelf count:
- Book in: fills waiting job parts first (ordered, earliest due), rest to shelf.
- Use stock: shelf −qty, part arrived + `from_stock`. Unticking/deleting returns it.
- To order = needed (not arrived) − on order − in stock.
Every shelf change is logged in `stock_moves`.

## Stage order

quote(0) → fab(1) → galv(2) → order(3) → fit(4) → ready(5) → delivery(6) → done(7)
