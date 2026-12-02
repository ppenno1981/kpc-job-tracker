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

## Admin PIN

Set `ADMIN_PIN` env var on Railway (default `1234`).
The PIN is sent as `X-Admin-Pin` header for admin API routes.

## Stage order

quote(0) → fab(1) → galv(2) → order(3) → fit(4) → ready(5) → delivery(6) → done(7)
