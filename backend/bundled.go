package main

// Windows package mode: no Docker, nothing to configure. When DATABASE_URL is not set and a
// PostgreSQL copy sits in ./pgsql next to the executable, the app creates and runs its own
// database in ./data, generates its secrets on first run and serves the web app from ./web.

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/mail"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

type localConfig struct {
	Port       string `json:"port"`        // web/API port other PCs use
	DBPort     string `json:"db_port"`     // bundled PostgreSQL, localhost only
	JWTSecret  string `json:"jwt_secret"`  // generated on first run
	DBPassword string `json:"db_password"` // generated on first run
}

func appDir() string {
	exe, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(exe)
}

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		log.Fatal("random: ", err)
	}
	return hex.EncodeToString(b)
}

// loadLocalConfig reads data/config.json, filling in and saving anything missing.
func loadLocalConfig(base string) (localConfig, error) {
	path := filepath.Join(base, "data", "config.json")
	var cfg localConfig
	if b, err := os.ReadFile(path); err == nil {
		if err := json.Unmarshal(b, &cfg); err != nil {
			return cfg, fmt.Errorf("%s is damaged: %w", path, err)
		}
	}
	before := cfg
	if cfg.Port == "" {
		cfg.Port = "8080"
	}
	if cfg.DBPort == "" {
		cfg.DBPort = "54329"
	}
	if cfg.JWTSecret == "" {
		cfg.JWTSecret = randomHex(32)
	}
	if cfg.DBPassword == "" {
		cfg.DBPassword = randomHex(24)
	}
	if cfg != before {
		return cfg, saveLocalConfig(base, cfg)
	}
	return cfg, nil
}

func saveLocalConfig(base string, cfg localConfig) error {
	path := filepath.Join(base, "data", "config.json")
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(cfg, "", "  ")
	return os.WriteFile(path, b, 0o600)
}

type bundledPG struct{ bin, data, logFile, port, password string }

func exeName(n string) string {
	if runtime.GOOS == "windows" {
		return n + ".exe"
	}
	return n
}

func newBundledPG(base string, cfg localConfig) (*bundledPG, bool) {
	bin := filepath.Join(base, "pgsql", "bin")
	if _, err := os.Stat(filepath.Join(bin, exeName("pg_ctl"))); err != nil {
		return nil, false
	}
	return &bundledPG{bin, filepath.Join(base, "data", "pg"), filepath.Join(base, "data", "postgres.log"), cfg.DBPort, cfg.DBPassword}, true
}

func (p *bundledPG) cmd(name string, args ...string) *exec.Cmd {
	c := exec.Command(filepath.Join(p.bin, exeName(name)), args...)
	c.Env = append(os.Environ(), "PGPASSWORD="+p.password)
	return c
}

func (p *bundledPG) run(name string, args ...string) error {
	out, err := p.cmd(name, args...).CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s: %v\n%s", name, err, out)
	}
	return nil
}

func (p *bundledPG) running() bool { return p.run("pg_ctl", "status", "-D", p.data) == nil }

// start creates the database folder on first run, then starts PostgreSQL unless it is already running.
func (p *bundledPG) start() (startedHere bool, err error) {
	if _, err := os.Stat(filepath.Join(p.data, "PG_VERSION")); err != nil {
		log.Println("First run: creating the database (about a minute)...")
		if err := os.MkdirAll(filepath.Dir(p.data), 0o700); err != nil {
			return false, err
		}
		pw := filepath.Join(filepath.Dir(p.data), "pwfile.tmp")
		if err := os.WriteFile(pw, []byte(p.password), 0o600); err != nil {
			return false, err
		}
		defer os.Remove(pw)
		if err := p.run("initdb", "-D", p.data, "-U", "manpower", "--pwfile="+pw, "-A", "scram-sha-256", "-E", "UTF8", "--locale=C"); err != nil {
			os.RemoveAll(p.data) // a half-made folder would block the next attempt
			return false, err
		}
	}
	if p.running() {
		return false, nil
	}
	// No output capture here: the server process would inherit the pipe and the call would never return.
	c := p.cmd("pg_ctl", "start", "-w", "-t", "90", "-D", p.data, "-l", p.logFile, "-o", "-p "+p.port+" -c listen_addresses=localhost")
	if err := c.Run(); err != nil {
		return false, fmt.Errorf("the database did not start (details in %s): %w", p.logFile, err)
	}
	return true, nil
}

func (p *bundledPG) stop() {
	if err := p.run("pg_ctl", "stop", "-m", "fast", "-w", "-D", p.data); err != nil {
		log.Println("stopping database:", err)
	}
}

func (p *bundledPG) dsn(db string) string {
	u := url.URL{Scheme: "postgres", User: url.UserPassword("manpower", p.password), Host: "localhost:" + p.port, Path: "/" + db, RawQuery: "sslmode=disable"}
	return u.String() // escapes any character the user put in the password
}

func (p *bundledPG) ensureDatabase(ctx context.Context) error {
	conn, err := pgx.Connect(ctx, p.dsn("postgres"))
	if err != nil {
		return err
	}
	defer conn.Close(ctx)
	var exists bool
	if err := conn.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'manpower')`).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		_, err = conn.Exec(ctx, `CREATE DATABASE manpower`)
	}
	return err
}

// bundledSetup prepares package mode and returns the database address, settings and a stop function.
func bundledSetup(ctx context.Context, base string) (dsn string, cfg localConfig, stop func(), ok bool) {
	cfg, err := loadLocalConfig(base)
	if err != nil {
		fatalPause(err)
	}
	pg, found := newBundledPG(base, cfg)
	if !found {
		return "", cfg, nil, false
	}
	if portBusy(cfg.Port) {
		fatalPause(fmt.Errorf("port %s is already in use: Manpower CRM is probably already running (open http://localhost:%s), or change \"port\" in data\\config.json", cfg.Port, cfg.Port))
	}
	started, err := pg.start()
	if err != nil {
		fatalPause(err)
	}
	stop = func() {}
	if started {
		stop = pg.stop
	}
	if err := pg.ensureDatabase(ctx); err != nil {
		stop()
		fatalPause(fmt.Errorf("database: %w", err))
	}
	return pg.dsn("manpower"), cfg, stop, true
}

func portBusy(port string) bool {
	l, err := net.Listen("tcp", ":"+port)
	if err != nil {
		return true
	}
	l.Close()
	return false
}

func openBrowser(url string) {
	if runtime.GOOS == "windows" {
		_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	}
}

// fatalPause shows the error and waits for Enter, so a double-clicked window does not vanish before it can be read.
func fatalPause(err error) {
	log.Println("ERROR:", err)
	if runtime.GOOS == "windows" {
		fmt.Print("\nPress Enter to close this window...")
		fmt.Scanln()
	}
	os.Exit(1)
}

// ---------- backup / restore (Backup.bat / Restore.bat) ----------

func runBackup(base string) error {
	cfg, err := loadLocalConfig(base)
	if err != nil {
		return err
	}
	pg, ok := newBundledPG(base, cfg)
	if !ok {
		return errors.New("backup works with the Windows package (pgsql folder not found)")
	}
	started, err := pg.start()
	if err != nil {
		return err
	}
	if started {
		defer pg.stop()
	}
	dir := filepath.Join(base, "backups", time.Now().Format("2006-01-02_1504"))
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if err := pg.run("pg_dump", "-h", "localhost", "-p", pg.port, "-U", "manpower", "-F", "c", "-f", filepath.Join(dir, "database.dump"), "manpower"); err != nil {
		return err
	}
	if err := copyDir(filepath.Join(base, "data", "uploads"), filepath.Join(dir, "uploads")); err != nil {
		return err
	}
	log.Println("Backup saved to", dir)
	log.Println("Copy this folder to a USB drive or cloud storage to keep it safe.")
	return nil
}

func runRestore(base, from string) error {
	cfg, err := loadLocalConfig(base)
	if err != nil {
		return err
	}
	pg, ok := newBundledPG(base, cfg)
	if !ok {
		return errors.New("restore works with the Windows package (pgsql folder not found)")
	}
	dump := filepath.Join(from, "database.dump")
	if _, err := os.Stat(dump); err != nil {
		return fmt.Errorf("%s is not a backup folder (database.dump not found)", from)
	}
	if portBusy(cfg.Port) {
		return errors.New("close the Manpower CRM window first, then run Restore again")
	}
	fmt.Printf("\nThis REPLACES all current data with the backup in:\n  %s\n\nType YES and press Enter to continue: ", from)
	var answer string
	fmt.Scanln(&answer)
	if answer != "YES" {
		return errors.New("restore cancelled; nothing was changed")
	}
	started, err := pg.start()
	if err != nil {
		return err
	}
	if started {
		defer pg.stop()
	}
	if err := pg.ensureDatabase(context.Background()); err != nil {
		return err
	}
	if err := pg.run("pg_restore", "-h", "localhost", "-p", pg.port, "-U", "manpower", "-d", "manpower", "--clean", "--if-exists", "--no-owner", dump); err != nil {
		return err
	}
	uploads := filepath.Join(base, "data", "uploads")
	if err := os.RemoveAll(uploads); err != nil {
		return err
	}
	if err := copyDir(filepath.Join(from, "uploads"), uploads); err != nil {
		return err
	}
	log.Println("Restore finished. Start Manpower CRM again.")
	return nil
}

func copyDir(src, dst string) error {
	if _, err := os.Stat(src); errors.Is(err, fs.ErrNotExist) {
		return os.MkdirAll(dst, 0o700)
	}
	return filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, path)
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o700)
		}
		in, err := os.Open(path)
		if err != nil {
			return err
		}
		defer in.Close()
		out, err := os.Create(target)
		if err != nil {
			return err
		}
		if _, err := io.Copy(out, in); err != nil {
			out.Close()
			return err
		}
		return out.Close()
	})
}

// ---------- installer setup (ManpowerCRM-Setup.exe runs: ManpowerCRM.exe setup <file.json>) ----------

type setupInput struct {
	AdminName     string `json:"admin_name"`
	AdminEmail    string `json:"admin_email"`
	AdminPassword string `json:"admin_password"`
	DBPassword    string `json:"db_password"`
	Port          string `json:"port"`
	RemoveSamples bool   `json:"remove_samples"`
}

// Seeded demo data (migration 002); removed when the installer's "empty database" option is chosen.
var samplePassports = []string{"A01234567", "A07654321", "B01112223"}
var sampleRecordTitles = []string{"Al Noor Recruitment — Demand #101", "Fatema Akter — HR Executive"}

// runSetup creates or updates the database and applies the administrator account chosen in the installer.
// Empty fields keep the current values (used when the installer updates an existing installation).
func runSetup(base, file string) error {
	b, err := os.ReadFile(file)
	os.Remove(file) // holds passwords: delete straight away
	if err != nil {
		return err
	}
	var in setupInput
	if err := json.Unmarshal(bytes.TrimPrefix(b, []byte("\xef\xbb\xbf")), &in); err != nil {
		return fmt.Errorf("setup file: %w", err)
	}
	if err := in.validate(); err != nil {
		return err
	}
	ctx := context.Background()
	cfg, err := loadLocalConfig(base)
	if err != nil {
		return err
	}
	newDB := !fileExists(filepath.Join(base, "data", "pg", "PG_VERSION"))
	if newDB && in.DBPassword != "" {
		cfg.DBPassword = in.DBPassword // used by initdb below
	}
	if in.Port != "" {
		cfg.Port = in.Port
	}
	if err := saveLocalConfig(base, cfg); err != nil {
		return err
	}
	pg, ok := newBundledPG(base, cfg)
	if !ok {
		return errors.New("pgsql folder not found next to ManpowerCRM.exe")
	}
	started, err := pg.start()
	if err != nil {
		return err
	}
	if started {
		defer pg.stop()
	}
	if err := pg.ensureDatabase(ctx); err != nil {
		return err
	}
	if !newDB && in.DBPassword != "" && in.DBPassword != cfg.DBPassword {
		if err := changeDBPassword(ctx, pg, in.DBPassword); err != nil {
			return err
		}
		pg.password, cfg.DBPassword = in.DBPassword, in.DBPassword
		if err := saveLocalConfig(base, cfg); err != nil {
			return err
		}
		log.Println("Database password changed.")
	}

	if db, err = pgxpool.New(ctx, pg.dsn("manpower")); err != nil {
		return err
	}
	defer db.Close()
	if err := runMigrations(ctx); err != nil {
		return err
	}
	if in.AdminEmail != "" {
		hash, err := bcrypt.GenerateFromPassword([]byte(in.AdminPassword), bcrypt.DefaultCost)
		if err != nil {
			return err
		}
		_, err = db.Exec(ctx, `UPDATE users SET name = $1, email = $2, password_hash = $3, is_active = TRUE, updated_at = now()
			WHERE id = (SELECT min(id) FROM users WHERE role = 'Super Admin')`, in.AdminName, in.AdminEmail, string(hash))
		var pe *pgconn.PgError
		if errors.As(err, &pe) && pe.Code == "23505" {
			return fmt.Errorf("the email %s is already used by another user", in.AdminEmail)
		} else if err != nil {
			return err
		}
		log.Println("Administrator account set:", in.AdminEmail)
	}
	// Demo logins that still use the published password are switched off.
	if err := disableDefaultLogins(ctx); err != nil {
		return err
	}
	if in.RemoveSamples {
		if err := removeDocs(ctx, "candidate_id IN (SELECT id FROM candidates WHERE passport_no = ANY($1))", samplePassports); err != nil {
			return err
		}
		if _, err := db.Exec(ctx, `DELETE FROM candidates WHERE passport_no = ANY($1)`, samplePassports); err != nil {
			return err
		}
		if _, err := db.Exec(ctx, `DELETE FROM module_records WHERE title = ANY($1)`, sampleRecordTitles); err != nil {
			return err
		}
		log.Println("Sample data removed.")
	}
	log.Println("Setup complete.")
	return nil
}

func (in *setupInput) validate() error {
	for _, v := range []string{in.AdminName, in.AdminEmail, in.AdminPassword, in.DBPassword, in.Port} {
		for _, r := range v {
			if r < 32 {
				return errors.New("settings must not contain control characters")
			}
		}
	}
	if in.AdminEmail != "" || in.AdminPassword != "" {
		if a, err := mail.ParseAddress(in.AdminEmail); err != nil || a.Address != in.AdminEmail {
			return errors.New("administrator email is not valid")
		}
		if len(in.AdminPassword) < 8 || len(in.AdminPassword) > 72 {
			return errors.New("administrator password must be 8-72 characters")
		}
		if in.AdminName == "" {
			in.AdminName = "Administrator"
		}
	}
	if in.DBPassword != "" && (len(in.DBPassword) < 8 || len(in.DBPassword) > 100) {
		return errors.New("database password must be 8-100 characters")
	}
	if in.Port != "" {
		if n, err := strconv.Atoi(in.Port); err != nil || n < 1 || n > 65535 {
			return errors.New("port must be a number from 1 to 65535")
		}
	}
	return nil
}

func changeDBPassword(ctx context.Context, pg *bundledPG, pw string) error {
	conn, err := pgx.Connect(ctx, pg.dsn("postgres"))
	if err != nil {
		return err
	}
	defer conn.Close(ctx)
	var stmt string // ALTER ROLE takes no parameters: let PostgreSQL quote the literal
	if err := conn.QueryRow(ctx, `SELECT format('ALTER ROLE manpower PASSWORD %L', $1::text)`, pw).Scan(&stmt); err != nil {
		return err
	}
	_, err = conn.Exec(ctx, stmt)
	return err
}

func disableDefaultLogins(ctx context.Context) error {
	rows, err := db.Query(ctx, `SELECT id, password_hash FROM users WHERE is_active AND role <> 'Super Admin'`)
	if err != nil {
		return err
	}
	var ids []int
	for rows.Next() {
		var id int
		var hash string
		if err := rows.Scan(&id, &hash); err != nil {
			rows.Close()
			return err
		}
		if bcrypt.CompareHashAndPassword([]byte(hash), []byte("admin123")) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	if len(ids) > 0 {
		if _, err := db.Exec(ctx, `UPDATE users SET is_active = FALSE WHERE id = ANY($1)`, ids); err != nil {
			return err
		}
		log.Printf("Switched off %d demo login(s) that still used the default password.", len(ids))
	}
	return nil
}

// usesDefaultAdmin reports whether the published demo login still works (shown as a hint at start-up).
func usesDefaultAdmin(ctx context.Context) bool {
	var hash string
	if db.QueryRow(ctx, `SELECT password_hash FROM users WHERE lower(email) = 'admin@manpower.local' AND is_active`).Scan(&hash) != nil {
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte("admin123")) == nil
}

func fileExists(p string) bool { _, err := os.Stat(p); return err == nil }
