# Manpower CRM — Handover Guide

This guide is for the team taking over the Manpower Recruitment CRM: how to get the code, install it, secure it and run it day to day.

## 1. What you are receiving

| Part | Technology | Folder |
|---|---|---|
| Web app (what staff use in the browser) | React + TypeScript (Vite) | `frontend/` |
| API server | Go 1.22 (Gin) | `backend/` |
| Database | PostgreSQL 16 | created automatically |
| Packaging | Docker Compose | `docker-compose.yml` |

Main features: candidate registration (My / Agent candidates) with a 360° profile, medical, police, okala, visa, manpower and flight tracking, invoices, receipts and payment posting, printable invoices, estimates and management report, a 360° dashboard, global search, document uploads (images and PDF), and Settings (agency logo and details, change own email and password).

## 2. Get the code

```bash
git clone https://github.com/jobaid/ManpowerCRM.git
cd ManpowerCRM
```

To get later updates: `git pull`.

## 3. Install and run on a server (recommended: Docker)

Requirements: a computer or server with **Docker Desktop** (Windows/macOS) or **Docker Engine + Compose** (Linux).

1. Create your settings file:
   ```bash
   cp .env.example .env        # Windows PowerShell: copy .env.example .env
   ```
2. Edit `.env` and change **every** value:
   - `JWT_SECRET`: a long random string (at least 32 characters). It protects every login.
   - `POSTGRES_PASSWORD`: a strong database password. **Set it before the first start.** The database keeps the password it was created with.
   - `APP_PORT`: the port staff will use (`80` lets them open just `http://<server-address>`).
3. Start everything:
   ```bash
   docker compose up -d --build
   ```
4. Open `http://<server-address>:<APP_PORT>` from any computer on the network (for example `http://192.168.1.20:5173`).

The database, uploaded files and settings are stored in Docker volumes (`pgdata`, `uploads`) and survive restarts and updates. The database and API ports are only reachable from the server itself. Staff reach everything through the web app.

**Update to a new version:** `git pull` then `docker compose up -d --build`. Database changes are applied automatically on start.

## 4. First-day checklist (do this before real use)

- [ ] `.env` created with your own `JWT_SECRET` and `POSTGRES_PASSWORD` (step 3).
- [ ] Log in as `admin@manpower.local` / `admin123`, open **Settings → My account** and change the email and password.
- [ ] Do the same for `hr@manpower.local` and `accounts@manpower.local` (log in as each), or stop using them.
- [ ] **Settings → Agency profile**: upload your logo and enter agency name, licence number, address, phone and email. These appear on every invoice, estimate and report.
- [ ] Delete or edit the three sample candidates (Md Rahim Uddin, Md Karim Sheikh, Abdul Malek) and their sample records.
- [ ] Set up backups (section 6).
- [ ] If the system is reachable from the internet, put it behind HTTPS (for example a reverse proxy such as Caddy or nginx with a certificate). Never expose it on plain `http://` over the internet.

## 5. Running without Docker (developers)

Requirements: Go 1.22+, Node.js 18+, PostgreSQL 16 (with a `manpower` database and user).

```bash
# Terminal 1: API
cd backend
export DATABASE_URL="postgres://manpower:<password>@localhost:5432/manpower?sslmode=disable"   # PowerShell: $env:DATABASE_URL="..."
export JWT_SECRET="<long random string>"
go run .

# Terminal 2: web app
cd frontend
npm install
npm run dev        # while changing code
# or, for faster everyday use:
npm run build && npm run preview
```

Open `http://localhost:5173`. The web app forwards `/api` and `/uploads` to the API on port 8080.

## 6. Backups

Back up both the **database** and the **uploaded files**.

```bash
# database → file
docker compose exec -T db pg_dump -U manpower manpower > backup-$(date +%F).sql
# uploaded files → archive
docker run --rm -v manpowercrm_uploads:/data -v "$PWD":/backup alpine tar czf /backup/uploads-$(date +%F).tgz -C /data .
```

The volume name starts with the project folder name (`manpowercrm_` when cloned as `ManpowerCRM`). Check it with `docker volume ls`.

**Restore the database:** `docker compose exec -T db psql -U manpower manpower < backup-YYYY-MM-DD.sql`

Keep backups off the server (another disk or cloud storage), and test a restore once.

## 7. Users, roles and access

- Logins are by email and password. Sessions last 24 hours.
- Only the **Super Admin** can change the agency profile and logo. Every user can change their own email and password in Settings.
- There is no screen yet to create new users. Add them directly in the database (ask your developer), or reuse the three seeded accounts.

## 8. Where things live (for developers)

| What | Where |
|---|---|
| API routes, validation, uploads | `backend/main.go` |
| Database schema and changes | `backend/migrations/001–005_*.sql` (each runs once, tracked in `schema_migrations`) |
| Main screens, candidate profile, module forms | `frontend/src/App.tsx` |
| 360° dashboard and management report | `frontend/src/Insights.tsx` |
| Invoice and estimate printing, letterhead | `frontend/src/PrintDoc.tsx` |
| Settings page | `frontend/src/Settings.tsx` |
| API client | `frontend/src/api.ts` |

To add a database change, create the next numbered file (e.g. `backend/migrations/006_….sql`). It runs once on the next start.

## 9. Known limits

- The candidate list loads all candidates at once (fine up to roughly 20,000). Beyond that, add server-side paging.
- Estimate line items are not saved. Print or save as PDF when you create one.
- No user-management screen yet (see section 7).
- Built and tested on Chrome/Edge. Printing is designed for A4.

## 10. Troubleshooting

| Symptom | Fix |
|---|---|
| Yellow "Demo mode" banner | The API is not reachable. Check `docker compose ps` and `docker compose logs backend`. |
| Log says `WARNING: JWT_SECRET is the default value` | Set `JWT_SECRET` in `.env`, then `docker compose up -d`. |
| Backend exits with `password authentication failed` | `POSTGRES_PASSWORD` was changed after the database was created. Put the original password back, or change it inside PostgreSQL. |
| Upload rejected | Only JPG, PNG, WEBP and PDF up to 10 MB (logo: 2 MB). |
| Port already in use | Change `APP_PORT` in `.env`. |
