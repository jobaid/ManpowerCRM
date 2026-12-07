# Manpower Recruitment Management System

> **Taking over this project?** Start with [HANDOVER.md](HANDOVER.md): install, security checklist, backups.

> **Windows client, no Docker:** run `build-windows-package.bat` to build `release\ManpowerCRM-Setup.exe`, then attach it to a GitHub Release. The client downloads it, runs it, and chooses their administrator login and database password in the wizard. See HANDOVER.md section 3.

React + Go + PostgreSQL + Docker web application for an overseas manpower recruitment agency.

## Modules
Registration & Primary Grading → Delegate Approval → Medical → Police Clearance → Okala → Visa → Manpower Assessment → Flight, plus User Management / HRM, Finance & Accounts (Payment/Invoice, Receipt, Contra, Ledger, Reports), and a real-time Dashboard with Excel (CSV) export and Print/PDF.

## Login
- Email: `admin@manpower.local`
- Password: `admin123`
- Other seeded users: `hr@manpower.local`, `accounts@manpower.local` (same password)

## Run in VS Code (no Docker)
The backend needs PostgreSQL (`DATABASE_URL`, see `.env.example`). Open this folder in VS Code, then open **2 terminals**:

**Terminal 1 — Backend (Go 1.22+)**
```bash
cd backend
export DATABASE_URL=postgres://manpower:manpower123@localhost:5432/manpower?sslmode=disable
go run .
# API: http://localhost:8080  |  Health: http://localhost:8080/health
```

**Terminal 2 — Frontend (Node 18+)**
```bash
cd frontend
npm install
npm run dev
# App: http://localhost:5173
```
> If the backend is off, the frontend still opens in Demo Mode with sample data.

**Faster day-to-day use (no Docker):** instead of `npm run dev`, run `npm run build` then `npm run preview` — the optimized build loads much faster. Use `npm run dev` only while changing the code.

Or use VS Code: `Terminal → Run Task → Backend: go run` and `Frontend: npm run dev`, and F5 for Go debugging.

## Run with Docker (full stack incl. PostgreSQL)
```bash
cp .env.example .env   # then set JWT_SECRET, POSTGRES_PASSWORD, APP_PORT
docker compose up -d --build
# App: http://<server>:5173 (APP_PORT). API and database are reachable only from the server itself.
```
The backend applies every `backend/migrations/*.sql` file (idempotent) on each start. Uploaded files live in the `uploads` Docker volume (`UPLOAD_DIR`).

## Project structure
```
manpower-app/
  docker-compose.yml
  backend/    Go (Gin) REST API, JWT auth, migrations/001_init.sql
  frontend/   React + TypeScript + Vite
  .vscode/    launch + tasks for VS Code
```

## API (main endpoints)
All `/api/*` and `/uploads/*` routes require the JWT.
- `POST /api/auth/login` · `GET/POST/PUT/DELETE /api/candidates` · `POST /api/candidates/:id/advance`
- `GET /api/search?q=` (name / phone / passport / DOB) or `?name=&phone=&dob=` — candidates with linked-record counts
- `GET /api/candidates/:id/profile` — candidate + medical, police_clearances, okala, visas, flights, invoices, receipts, documents
- `GET /api/records?module=…` · `POST /api/records` (medical/police/okala/visa/flight/invoice need `candidate_id`; receipt needs `invoice_id`, candidate copied from the invoice) · `DELETE /api/records/:module/:id`
- `POST /api/candidates/:id/documents`, `GET|POST /api/records/:module/:recordId/documents` (multipart `file`, jpg/png/webp/pdf, ≤10 MB) · `GET /uploads/:filename` · `DELETE /api/documents/:id`
- `GET /api/dashboard` · `GET /api/users` · `GET /api/reports/candidates.csv`

## Candidate types & contract payments
Each candidate is either **My candidate** (`candidate_type = Own`) or **Agent candidate** (`Agent`). My candidates carry a `contract_amount`; **Paid** is the sum of the candidate's receipts, so the Candidates page and dashboard show Contracted / Paid / Due and Paid · Partial · Unpaid status.

Payments are posted from a candidate's profile (**💵 Post payment**): amount, date, method (Cash / Bank / bKash / Nagad / Rocket / Cheque) and optional receipt no (blank = auto `RCT-5001…`). "Contract payment" goes to the candidate's `CON-<id>` invoice, created automatically and kept equal to the contracted amount. Each receipt stores who posted it, and invoice status updates to Unpaid / Partial / Paid from its receipts.

## 360° Dashboard & Management Report
- **360° Dashboard** (home page): totals at the top, pipeline by stage, contract payment status (Paid / Partial / Unpaid), My vs Agent mix, last 6 months' collections, destinations, processing status (medical, police, visa, flights), a *Needs attention* list (highest dues, passports expiring within 6 months, flights in the next 14 days) and recent payments. A period selector (this month / last 30 days / this year / all time) drives registrations and collections. Names open the candidate profile.
- **Reports → Management Report**: an A4 report with your letterhead. Choose a From–To period (or This month / Last month / This year). Sections: executive summary, pipeline, by destination and trade, financial summary, collections in the period, outstanding dues, passport and flight alerts, and Prepared / Reviewed / Approved signature lines. **Print / Save PDF** or **Export Excel (CSV)**.

## Printing estimates & invoices
- **Estimate:** candidate profile → **🧾 Estimate**. Line items are editable before printing (prefilled with the contracted amount).
- **Invoice:** **🖨 Print** on any invoice (Invoices page or the profile's Invoices tab). Shows payments, balance due, amount in words and a PAID / PARTIALLY PAID / UNPAID stamp.
- Both print on A4 via **Print / Save PDF**, with the agency logo and details from **Settings**.

## Settings
- **Agency profile** (Super Admin only): logo (PNG/JPG/WEBP, max 2 MB), agency name, tagline, licence number, address, phone and email. Stored in the database, so every user and computer prints the same letterhead.
- **My account** (every user): change your login email and/or password (8+ characters). Your current password is always required.

## Persistence
All data is stored in PostgreSQL. Medical, police, okala, visa, flight, invoice and receipt records live in their own tables, linked to `candidates` by `candidate_id` (`ON DELETE CASCADE`). Delegate, manpower, staff, contra and ledger entries use `module_records`.
