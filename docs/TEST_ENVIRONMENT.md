# Testing Veridian on a spare machine

Use a **separate computer or a throw-away database with fake data only**. Never test against the live hospital database.

The production deployment is the Windows Server/Client installers (see `DEPLOYMENT.md`). This page is only for trying a build before it goes there.

## What can and cannot be hosted online
- **GitHub Pages / Vercel / Netlify** serve static files, so they can show the React front end only. They cannot run the Node server or PostgreSQL, so login and every patient screen will fail there. (`vercel.json` already builds `frontend/dist`.)
- A full online test needs the backend and a managed PostgreSQL on a host such as Render, Railway or Fly.io, with `VITE_API_URL` on the front end pointing at it. Use fake data only.

## Run it locally
Prerequisites: Node.js 22 LTS (`.nvmrc`), PostgreSQL 14+ (or Docker).

1. **Database.** Either install PostgreSQL and create an empty database, or run `docker compose -f docker-compose.test.yml up -d` (PostgreSQL 16 on 127.0.0.1:5432, database `veridian_test`).
2. **Install.** `npm install` in the repo root, `backend` and `frontend`.
3. **Configure.** In `backend`: `cp .env.example .env`, then set
   - `DATABASE_URL` (for the compose file: `postgresql://postgres:postgres@localhost:5432/veridian_test?schema=public`)
   - `JWT_SECRET` (32+ random characters)
4. **Create the schema on a NEW empty database with `npx prisma db push`, then `npx prisma generate`.**
   The checked-in migrations are incremental and are not a full baseline, so `prisma migrate deploy` on an empty database is not the supported route (see the README).
5. **Seed demo data (once).** `RUN_SEED=true npm run dev` in `backend`, or `npm run seed`. It can take 25+ minutes; until it finishes `/api/health` answers 503 with progress.
6. **Run.** `npm run dev` in `backend`, `npm run dev` in `frontend`; open the address Vite prints. `/api` is proxied to the backend.

## What to try after a deploy
| Area | Check |
|---|---|
| Login and roles | Sign in as doctor, nurse and pharmacist; each sees only its own screens. |
| Diagnoses | Search a common diagnosis (curated). Search a rare WHO code (fallback list) and see it flagged as non-curated. |
| Clinical checks | In Medical Entries, press the clinical-checks button on a visit with an antibiotic and a viral diagnosis. Findings are advice only. |
| Claims | Build an NHIS claim; the G-DRG and detention (ZOOM02) resolve as expected. |
| Header | Patient header stays on one line on desktop and wraps sensibly on a phone. |
| Backup | Super Admin: create a backup, download it, restore it on a spare database. With cloud backup on, `GET /api/backup/cloud/status` shows it syncing. |

## Existing hospital database upgrades
Take a verified backup first, and review the schema difference before applying anything. For this release also apply migrations `20261206190000` and `20261206200000`, then re-run the diagnosis G-DRG seed. Follow `OPERATIONS.md` ("Database upgrades").
