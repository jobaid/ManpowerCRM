package main

// Windows package mode: no Docker, nothing to configure. When DATABASE_URL is not set and a
// PostgreSQL copy sits in ./pgsql next to the executable, the app creates and runs its own
// database in ./data, generates its secrets on first run and serves the web app from ./web.

import (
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
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"

	"github.com/jackc/pgx/v5"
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
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			return cfg, err
		}
		b, _ := json.MarshalIndent(cfg, "", "  ")
		if err := os.WriteFile(path, b, 0o600); err != nil {
			return cfg, err
		}
	}
	return cfg, nil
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
	return fmt.Sprintf("postgres://manpower:%s@localhost:%s/%s?sslmode=disable", p.password, p.port, db)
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
