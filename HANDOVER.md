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

## 3. Install on Windows: easiest (no Docker, no commands)

The **Windows package** is one ZIP file with everything inside: the CRM, its own database and the web app. Nothing else needs to be installed.

**Developer: build the ZIP** (on a PC with Go, Node.js and PostgreSQL 16 installed): double-click `build-windows-package.bat`. It creates `release\ManpowerCRM-Windows.zip` (about 50 MB). Give that file to the client, for example through Google Drive or as a GitHub Release attachment. It is not stored in git.

**Publish it on GitHub** (once per version): on github.com open the repository → **Releases → Draft a new release** → tag e.g. `v1.0.0` → attach **both** files from the `release` folder: `ManpowerCRM-Windows.zip` and `Install-ManpowerCRM.bat` → **Publish release**.

**Client: get it from GitHub, the easiest way.** On the client PC, open **https://github.com/jobaid/ManpowerCRM/releases/latest** in a browser, download **`Install-ManpowerCRM.bat`** and double-click it ("Windows protected your PC" → **More info → Run anyway**). It downloads the latest ZIP, installs it to `C:\ManpowerCRM`, adds a **Manpower CRM** shortcut on the Desktop and starts the CRM. **To update later:** close the CRM and double-click `C:\ManpowerCRM\Install-ManpowerCRM.bat`. It installs the newest release and keeps all data and backups. The one-click download needs the repository to be **public**. For a private repository, the client signs in to GitHub, downloads the ZIP from the Releases page and extracts it to `C:\` as below.

**Client: install manually from the ZIP.** The same steps are in `README-FIRST.txt` inside the ZIP.
1. Right-click the ZIP → **Extract All…** → change the folder to **`C:\`**. The ZIP contains a `ManpowerCRM` folder, so this creates `C:\ManpowerCRM\ManpowerCRM.exe`. Do not use Desktop, Documents or OneDrive.
2. Double-click **`ManpowerCRM.exe`**.
   - "Windows protected your PC" → **More info → Run anyway** (the program is not code-signed).
   - Windows Firewall → tick **Private networks** → **Allow** (lets other office PCs connect).
3. The first start takes up to a minute. The browser opens at `http://localhost:8080`. **Keep the black window open**; closing it stops the CRM.
4. Other office PCs open `http://<this PC's IP address>:8080`.
5. Double-click **`Start with Windows.bat`** once so the CRM starts by itself at sign-in.
6. **Backups:** double-click **`Backup.bat`**. Each run creates a dated folder in `backups` (database and uploaded files). Copy it to a USB drive or cloud storage. **Restore:** close the CRM, drag a backup folder onto **`Restore.bat`** and type `YES`.

All data lives in `C:\ManpowerCRM\data` (database, uploads and the generated settings in `config.json`). To move to a new PC, close the CRM and copy the whole `C:\ManpowerCRM` folder. To install a new version, close the CRM, replace everything **except** the `data` and `backups` folders, and start it again. Database changes apply automatically.

The secrets (`JWT_SECRET`, database password) are generated randomly on first run and stored in `data\config.json`. The database listens only on this PC (port 54329). To use a different web port, change `"port"` in `data\config.json`.

## 3b. Install with Docker (servers, Linux, IT-managed setups)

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

## 3c. Docker on a fresh Windows PC (only if you prefer Docker over the package in section 3)

For a new Windows 10 (22H2) or Windows 11 64-bit PC with at least 8 GB RAM. Run the commands in **PowerShell**.

**1. Turn on WSL (needed by Docker).** Open PowerShell **as Administrator**:
```powershell
wsl --install
```
Restart the PC when it finishes. If it says virtualization is disabled, enable *Intel VT-x / AMD-V (SVM)* in the BIOS/UEFI settings.

**2. Install Git and Docker Desktop:**
```powershell
winget install -e --id Git.Git
winget install -e --id Docker.DockerDesktop
```
Sign out and back in (or restart). Open **Docker Desktop**, accept the terms and wait until it shows *Engine running*. In Docker Desktop → **Settings → General**, tick **"Start Docker Desktop when you sign in"** so the CRM comes back after a reboot.

> Docker Desktop is free for small businesses (under 250 employees **and** under USD 10 million annual revenue). Larger companies need a paid Docker subscription.

**3. Get the code** (open a new PowerShell window so `git` is found):
```powershell
cd C:\
git clone https://github.com/jobaid/ManpowerCRM.git
cd C:\ManpowerCRM
copy .env.example .env
```

**4. Create secrets and edit `.env`.** Run this twice to get two random values (letters and digits only, which keeps them safe inside the database address):
```powershell
$b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join ''
```
Then `notepad .env` and paste one value as `JWT_SECRET` and the other as `POSTGRES_PASSWORD`. Choose `APP_PORT` (keep `5173`, or `80`). Save the file and keep a copy of these values somewhere safe.

**5. Start the CRM** (the first build takes 5–10 minutes):
```powershell
docker compose up -d --build
docker compose ps        # db, backend and frontend should show "running" / "healthy"
```

**6. Open it.** On this PC: `http://localhost:5173`. For other PCs in the office, find this PC's address with `ipconfig` (IPv4 Address, e.g. `192.168.1.20`) and open `http://192.168.1.20:5173`. If other PCs cannot connect, allow the port in Windows Firewall (PowerShell as Administrator):
```powershell
New-NetFirewallRule -DisplayName "Manpower CRM" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow
```
Give this PC a fixed IP address (in your router) so the address does not change.

**7. Finish setup:** follow the first-day checklist in section 4.

**Update later:**
```powershell
cd C:\ManpowerCRM
git pull
docker compose up -d --build
```

**Backups on Windows** (use `cmd /c`: PowerShell's own `>` would write the backup in the wrong encoding and it could not be restored):
```powershell
cd C:\ManpowerCRM
$d = Get-Date -Format yyyy-MM-dd
cmd /c "docker compose exec -T db pg_dump -U manpower manpower > backup-$d.sql"
docker run --rm -v manpowercrm_uploads:/data -v ${PWD}:/backup alpine tar czf /backup/uploads-$d.tgz -C /data .
```
Restore the database: `cmd /c "docker compose exec -T db psql -U manpower manpower < backup-FILE.sql"`. Copy backups to another disk or cloud storage. To automate them, run the two backup lines from a `.ps1` file with Windows **Task Scheduler** every night.

## 4. First-day checklist (do this before real use)

- [ ] Docker setups only: `.env` created with your own `JWT_SECRET` and `POSTGRES_PASSWORD` (section 3b). The Windows package generates these itself.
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

Back up both the **database** and the **uploaded files**. On Windows use the commands in section 3a. On Linux/macOS:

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
