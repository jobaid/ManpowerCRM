package main

import (
	"compress/gzip"
	"context"
	"crypto/rand"
	"embed"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"net/mail"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

//go:embed migrations/*.sql
var migrations embed.FS

// ---------- Models ----------
type Candidate struct {
	ID             int     `json:"id"`
	FullName       string  `json:"full_name"`
	PassportNo     string  `json:"passport_no"`
	PassportExpiry string  `json:"passport_expiry"`
	NID            string  `json:"nid"`
	DOB            string  `json:"dob"`
	Phone          string  `json:"phone"`
	Address        string  `json:"address"`
	District       string  `json:"district"`
	Country        string  `json:"country"`
	Trade          string  `json:"trade"`
	Agent          string  `json:"agent"`
	PhotoURL       string  `json:"photo_url"`
	Stage          string  `json:"stage"`
	GradeScore     int     `json:"grade_score"`
	GradeResult    string  `json:"grade_result"`
	Remarks        string  `json:"remarks"`
	CreatedAt      string  `json:"created_at"`
	CandidateType  string  `json:"candidate_type"`  // Own (my candidate) or Agent
	ContractAmount float64 `json:"contract_amount"` // contracted amount
	PaidAmount     float64 `json:"paid_amount"`     // read-only: sum of the candidate's receipts
}

// Record is the shared shape every module is read and written through.
type Record struct {
	ID          int     `json:"id"`
	Module      string  `json:"module"`
	Title       string  `json:"title"`
	CandidateID int     `json:"candidate_id"`
	Candidate   string  `json:"candidate"`
	InvoiceID   int     `json:"invoice_id"`
	Status      string  `json:"status"`
	Date        string  `json:"date"`
	Amount      float64 `json:"amount"`
	Notes       string  `json:"notes"`
	CreatedAt   string  `json:"created_at"`
	Method      string  `json:"method,omitempty"`    // receipts: Cash / Bank / bKash / …
	PostedBy    string  `json:"posted_by,omitempty"` // receipts: name of the user who posted it
}

type Doc struct {
	ID          int    `json:"id"`
	CandidateID int    `json:"candidate_id"`
	Module      string `json:"module"`
	RecordID    *int   `json:"record_id"`
	DocType     string `json:"doc_type"`
	FileName    string `json:"file_name"`
	URL         string `json:"url"`
	MimeType    string `json:"mime_type"`
	FileSize    int64  `json:"file_size"`
	CreatedAt   string `json:"created_at"`
}

// Candidate-linked modules and their tables. Other modules (delegate, manpower,
// staff, contra, ledger) live in module_records.
type modTable struct{ table, title, date, amount string }

var modTables = map[string]modTable{
	"medical": {"medical_assessments", "title", "report_date", ""},
	"police":  {"police_clearances", "title", "applied_date", ""},
	"okala":   {"okala_records", "okala_no", "stamping_date", ""},
	"visa":    {"visas", "visa_no", "applied_date", ""},
	"flight":  {"flights", "flight_no", "flight_date", ""},
	"invoice": {"invoices", "invoice_no", "due_date", "amount"},
	"receipt": {"receipts", "receipt_no", "receipt_date", "amount"},
}

func tableFor(module string) modTable {
	if t, ok := modTables[module]; ok {
		return t
	}
	return modTable{"module_records", "title", "record_date", "amount"}
}

var stages = []string{"Registered", "Primary Grading", "Delegate Approval", "Medical", "Police Clearance", "Okala", "Visa", "Manpower Clearance", "Flight", "Departed"}

const maxUpload = 10 << 20

var uploadTypes = map[string]string{"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "application/pdf": ".pdf"}
var uploadExts = map[string]bool{".jpg": true, ".jpeg": true, ".png": true, ".webp": true, ".pdf": true}
var logoTypes = map[string]string{"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
var logoExts = map[string]bool{".jpg": true, ".jpeg": true, ".png": true, ".webp": true}
var companyFields = []string{"name", "tagline", "license", "address", "phone", "email"}
var docModules = map[string]bool{"medical": true, "police": true, "okala": true, "visa": true, "flight": true, "invoice": true, "receipt": true, "general": true}

// Access control: every page/module key a user can be given "view" or "edit" on (Users & Roles page).
var permKeys = []string{"dashboard", "candidates", "grading", "delegate", "medical", "police", "okala", "visa", "manpower", "flight", "staff", "invoice", "receipt", "contra", "ledger", "reports"}

const superAdmin = "Super Admin"

// allowed: Super Admin can do everything; "edit" also grants "view".
func allowed(c *gin.Context, key, level string) bool {
	if c.GetString("role") == superAdmin {
		return true
	}
	p, _ := c.Get("perms")
	got := p.(map[string]string)[key]
	return got == "edit" || (level == "view" && got == "view")
}

// can answers 403 unless the user has level on at least one of keys.
func can(c *gin.Context, level string, keys ...string) bool {
	for _, k := range keys {
		if allowed(c, k, level) {
			return true
		}
	}
	c.JSON(403, gin.H{"error": "you do not have permission for this — ask the administrator"})
	return false
}

// need is can() as route middleware.
func need(level string, keys ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !can(c, level, keys...) {
			c.Abort()
		}
	}
}

// cleanPerms keeps only known keys with a view/edit value.
func cleanPerms(in map[string]string) map[string]string {
	out := map[string]string{}
	for _, k := range permKeys {
		if v := in[k]; v == "view" || v == "edit" {
			out[k] = v
		}
	}
	return out
}

var db *pgxpool.Pool
var uploadDir string

// ---------- Main ----------
func main() {
	ctx := context.Background()
	base := appDir()
	if len(os.Args) > 2 && os.Args[1] == "setup" { // run hidden by the installer: never wait for a key press
		logFile := filepath.Join(base, "data", "setup.log")
		os.MkdirAll(filepath.Dir(logFile), 0o700)
		if f, err := os.OpenFile(logFile, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600); err == nil {
			log.SetOutput(io.MultiWriter(os.Stderr, f))
		}
		if err := runSetup(base, os.Args[2]); err != nil {
			log.Println("ERROR:", err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) > 1 && (os.Args[1] == "backup" || os.Args[1] == "restore") {
		var err error
		if os.Args[1] == "backup" {
			err = runBackup(base)
		} else if len(os.Args) > 2 {
			err = runRestore(base, os.Args[2])
		} else {
			err = errors.New("drag a backup folder onto Restore.bat")
		}
		if err != nil {
			fatalPause(err)
		}
		return
	}

	// Windows package (no DATABASE_URL, bundled PostgreSQL): everything is set up automatically.
	dsn := os.Getenv("DATABASE_URL")
	packaged := false
	stopDB := func() {}
	if dsn == "" {
		var cfg localConfig
		var ok bool
		if dsn, cfg, stopDB, ok = bundledSetup(ctx, base); !ok {
			log.Fatal("DATABASE_URL is required")
		}
		packaged = true
		os.Setenv("PORT", env("PORT", cfg.Port))
		os.Setenv("JWT_SECRET", env("JWT_SECRET", cfg.JWTSecret))
		os.Setenv("UPLOAD_DIR", env("UPLOAD_DIR", filepath.Join(base, "data", "uploads")))
		gin.SetMode(gin.ReleaseMode)
	}
	// Stop the bundled database cleanly on Ctrl+C or when the window is closed (Windows sends SIGTERM).
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-quit
		log.Println("Shutting down...")
		stopDB()
		os.Exit(0)
	}()
	var err error
	if db, err = pgxpool.New(ctx, dsn); err != nil {
		log.Fatal("postgres: ", err)
	}
	if err := db.Ping(ctx); err != nil {
		stopDB()
		log.Fatal("postgres ping: ", err)
	}
	if err := runMigrations(ctx); err != nil {
		stopDB()
		fatalPause(fmt.Errorf("migrations: %w", err))
	}
	uploadDir = env("UPLOAD_DIR", "uploads")
	if err := os.MkdirAll(uploadDir, 0o755); err != nil {
		log.Fatal("upload dir: ", err)
	}
	secret := env("JWT_SECRET", "change-me-in-production")
	if secret == "change-me-in-production" {
		log.Println("WARNING: JWT_SECRET is the default value — set a long random JWT_SECRET before going live")
	}

	r := gin.Default()
	r.Use(cors.New(cors.Config{
		AllowOrigins:     []string{"http://localhost:5173", "http://localhost:3000"},
		AllowMethods:     []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowHeaders:     []string{"Origin", "Content-Type", "Authorization"},
		AllowCredentials: true,
	}))

	r.GET("/health", func(c *gin.Context) { c.JSON(200, gin.H{"status": "ok", "service": "manpower-api"}) })

	r.POST("/api/auth/login", func(c *gin.Context) {
		var in struct {
			Email    string `json:"email"`
			Password string `json:"password"`
		}
		if err := c.BindJSON(&in); err != nil {
			c.JSON(400, gin.H{"error": "invalid body"})
			return
		}
		var id int
		var name, email, hash, role string
		var perms map[string]string
		err := db.QueryRow(c, `SELECT id, name, email, password_hash, role, permissions FROM users WHERE lower(email) = lower($1) AND is_active`, in.Email).Scan(&id, &name, &email, &hash, &role, &perms)
		if err != nil || bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Password)) != nil {
			c.JSON(401, gin.H{"error": "invalid email or password"})
			return
		}
		tok := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
			"sub": id, "email": email, "role": role, "name": name,
			"exp": time.Now().Add(24 * time.Hour).Unix(),
		})
		signed, _ := tok.SignedString([]byte(secret))
		c.JSON(200, gin.H{"token": signed, "user": gin.H{"id": id, "name": name, "email": email, "role": role, "permissions": perms}})
	})

	requireAuth := func(c *gin.Context) {
		h := c.GetHeader("Authorization")
		if !strings.HasPrefix(h, "Bearer ") {
			c.AbortWithStatusJSON(401, gin.H{"error": "missing token"})
			return
		}
		tok, err := jwt.Parse(strings.TrimPrefix(h, "Bearer "), func(t *jwt.Token) (interface{}, error) { return []byte(secret), nil }, jwt.WithValidMethods([]string{"HS256"}))
		if err != nil || !tok.Valid {
			c.AbortWithStatusJSON(401, gin.H{"error": "invalid token"})
			return
		}
		sub, _ := tok.Claims.(jwt.MapClaims)["sub"].(float64)
		// Role and permissions are read on every request, so an admin's change (or switching a user off) applies at once.
		var role string
		var perms map[string]string
		if err := db.QueryRow(c, `SELECT role, permissions FROM users WHERE id = $1 AND is_active`, int(sub)).Scan(&role, &perms); err != nil {
			c.AbortWithStatusJSON(401, gin.H{"error": "account is switched off or no longer exists"})
			return
		}
		c.Set("uid", int(sub))
		c.Set("role", role)
		c.Set("perms", perms)
		c.Next()
	}
	auth := r.Group("/api", requireAuth, gzipResponses)

	// Who am I: the app refreshes the signed-in user's access from here.
	auth.GET("/me", func(c *gin.Context) {
		var name, email string
		if err := db.QueryRow(c, `SELECT name, email FROM users WHERE id = $1`, c.GetInt("uid")).Scan(&name, &email); err != nil {
			dbErr(c, err)
			return
		}
		p, _ := c.Get("perms")
		c.JSON(200, gin.H{"id": c.GetInt("uid"), "name": name, "email": email, "role": c.GetString("role"), "permissions": p})
	})

	// Dashboard
	auth.GET("/dashboard", need("view", "dashboard"), func(c *gin.Context) {
		var total, staff int
		var receivable, received float64
		byStage := map[string]int{}
		err := db.QueryRow(c, `SELECT (SELECT count(*) FROM candidates),
			(SELECT COALESCE(sum(amount),0)::float8 FROM invoices),
			(SELECT COALESCE(sum(amount),0)::float8 FROM receipts),
			(SELECT count(*) FROM module_records WHERE module = 'staff'),
			(SELECT COALESCE(json_object_agg(stage, n), '{}') FROM (SELECT stage, count(*) n FROM candidates GROUP BY stage) s)`).
			Scan(&total, &receivable, &received, &staff, &byStage)
		if err != nil {
			dbErr(c, err)
			return
		}
		flights, err := listRecords(c, "flight", "TRUE")
		if err != nil {
			dbErr(c, err)
			return
		}
		c.JSON(200, gin.H{
			"total_candidates": total, "by_stage": byStage, "stages": stages,
			"receivable": receivable, "received": received, "payable_due": receivable - received,
			"staff_count": staff, "upcoming_flights": flights,
		})
	})

	// Global search: ?q= (name / phone / passport / dob) and/or ?name=&phone=&dob=
	auth.GET("/search", need("view", "candidates"), func(c *gin.Context) {
		q, name, phone, dob := strings.TrimSpace(c.Query("q")), strings.TrimSpace(c.Query("name")), strings.TrimSpace(c.Query("phone")), strings.TrimSpace(c.Query("dob"))
		if q == "" && name == "" && phone == "" && dob == "" {
			c.JSON(200, []any{})
			return
		}
		var conds []string
		var args []any
		add := func(cond, v string) {
			args = append(args, v)
			conds = append(conds, strings.ReplaceAll(cond, "$?", "$"+strconv.Itoa(len(args))))
		}
		if q != "" {
			cond := `c.full_name ILIKE '%' || $? || '%' OR $? <% c.full_name OR c.phone LIKE '%' || $? || '%' OR c.passport_no ILIKE '%' || $? || '%'`
			if isDate(q) {
				cond += ` OR c.dob = $?::date`
			}
			add("("+cond+")", q)
		}
		if name != "" {
			add(`(c.full_name ILIKE '%' || $? || '%' OR $? <% c.full_name)`, name)
		}
		if phone != "" {
			add(`c.phone LIKE '%' || $? || '%'`, phone)
		}
		if dob != "" {
			if !isDate(dob) {
				c.JSON(400, gin.H{"error": "dob must be YYYY-MM-DD"})
				return
			}
			add(`c.dob = $?::date`, dob)
		}
		rows, err := db.Query(c, `SELECT `+candCols+`, `+countsJSON+` FROM candidates c WHERE `+strings.Join(conds, " AND ")+` ORDER BY c.full_name LIMIT 20`, args...)
		if err != nil {
			dbErr(c, err)
			return
		}
		defer rows.Close()
		type hit struct {
			Candidate
			Counts map[string]int `json:"counts"`
		}
		out := []hit{}
		for rows.Next() {
			var h hit
			if h.Candidate, err = scanCand(rows, &h.Counts); err != nil {
				dbErr(c, err)
				return
			}
			out = append(out, h)
		}
		c.JSON(200, out)
	})

	// Candidates CRUD
	auth.GET("/candidates", need("view", permKeys...), func(c *gin.Context) {
		rows, err := db.Query(c, `SELECT `+candCols+` FROM candidates c
			WHERE c.full_name || ' ' || c.passport_no || ' ' || COALESCE(c.phone,'') || ' ' || COALESCE(c.country,'') ILIKE '%' || $1 || '%' ORDER BY c.id DESC`, c.Query("search"))
		if err != nil {
			dbErr(c, err)
			return
		}
		defer rows.Close()
		out := []Candidate{}
		for rows.Next() {
			cand, err := scanCand(rows)
			if err != nil {
				dbErr(c, err)
				return
			}
			out = append(out, cand)
		}
		c.JSON(200, out)
	})
	auth.POST("/candidates", need("edit", "candidates", "grading"), func(c *gin.Context) {
		var in Candidate
		if err := c.BindJSON(&in); err != nil || in.FullName == "" || in.PassportNo == "" {
			c.JSON(400, gin.H{"error": "full_name and passport_no are required"})
			return
		}
		if in.Stage == "" {
			in.Stage = "Registered"
		}
		var id int
		err := db.QueryRow(c, `INSERT INTO candidates (candidate_type, contract_amount, full_name, passport_no, passport_expiry, nid, dob, phone, address, district, country, trade, agent, photo_url, stage, grade_score, grade_result, remarks)
			VALUES ($1, $2, $3, $4, NULLIF($5,'')::date, $6, NULLIF($7,'')::date, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`, candArgs(in)...).Scan(&id)
		if err != nil {
			dbErr(c, err)
			return
		}
		respondCand(c, 201, id)
	})
	auth.PUT("/candidates/:id", need("edit", "candidates", "grading"), func(c *gin.Context) {
		var in Candidate
		if err := c.BindJSON(&in); err != nil || in.FullName == "" || in.PassportNo == "" {
			c.JSON(400, gin.H{"error": "full_name and passport_no are required"})
			return
		}
		id := atoi(c.Param("id"))
		tag, err := db.Exec(c, `UPDATE candidates SET candidate_type=$1, contract_amount=$2, full_name=$3, passport_no=$4, passport_expiry=NULLIF($5,'')::date, nid=$6, dob=NULLIF($7,'')::date, phone=$8,
			address=$9, district=$10, country=$11, trade=$12, agent=$13, photo_url=$14, stage=$15, grade_score=$16, grade_result=$17, remarks=$18, updated_at=now() WHERE id=$19`, append(candArgs(in), id)...)
		if err != nil {
			dbErr(c, err)
			return
		}
		if tag.RowsAffected() == 0 {
			c.JSON(404, gin.H{"error": "not found"})
			return
		}
		var conID int
		if db.QueryRow(c, `UPDATE invoices SET amount = $1 WHERE invoice_no = 'CON-' || $2::int RETURNING id`, in.ContractAmount, id).Scan(&conID) == nil {
			refreshInvoiceStatus(c, conID)
		}
		respondCand(c, 200, id)
	})
	auth.DELETE("/candidates/:id", need("edit", "candidates"), func(c *gin.Context) {
		id := atoi(c.Param("id"))
		if err := removeDocs(c, "candidate_id = $1", id); err != nil {
			dbErr(c, err)
			return
		}
		tag, err := db.Exec(c, `DELETE FROM candidates WHERE id = $1`, id) // module rows cascade
		if err != nil {
			dbErr(c, err)
			return
		}
		if tag.RowsAffected() == 0 {
			c.JSON(404, gin.H{"error": "not found"})
			return
		}
		c.JSON(200, gin.H{"deleted": id})
	})
	auth.POST("/candidates/:id/advance", need("edit", "candidates", "grading"), func(c *gin.Context) {
		id := atoi(c.Param("id"))
		var stage string
		if err := db.QueryRow(c, `SELECT stage FROM candidates WHERE id = $1`, id).Scan(&stage); err != nil {
			dbErr(c, err)
			return
		}
		if i := indexOf(stage); i < len(stages)-1 {
			stage = stages[i+1]
		}
		if _, err := db.Exec(c, `UPDATE candidates SET stage = $1, updated_at = now() WHERE id = $2`, stage, id); err != nil {
			dbErr(c, err)
			return
		}
		respondCand(c, 200, id)
	})

	// Candidate 360° profile: everything linked to one candidate
	auth.GET("/candidates/:id/profile", need("view", "candidates"), func(c *gin.Context) {
		id := atoi(c.Param("id"))
		cand, err := scanCand(db.QueryRow(c, `SELECT `+candCols+` FROM candidates c WHERE c.id = $1`, id))
		if err != nil {
			dbErr(c, err)
			return
		}
		out := gin.H{"candidate": cand}
		for key, module := range map[string]string{"medical": "medical", "police_clearances": "police", "okala": "okala", "visas": "visa", "flights": "flight", "invoices": "invoice"} {
			if !allowed(c, module, "view") {
				out[key] = []Record{}
				continue
			}
			if out[key], err = listRecords(c, module, "r.candidate_id = $1", id); err != nil {
				dbErr(c, err)
				return
			}
		}
		out["receipts"] = []Record{}
		if allowed(c, "receipt", "view") {
			if out["receipts"], err = listRecords(c, "receipt", "r.invoice_id IN (SELECT id FROM invoices WHERE candidate_id = $1)", id); err != nil {
				dbErr(c, err)
				return
			}
		}
		docs, err := listDocs(c, "candidate_id = $1", id)
		if err != nil {
			dbErr(c, err)
			return
		}
		visible := []Doc{} // a record's files are shown only to users who may view that module
		for _, d := range docs {
			if d.Module == "general" || allowed(c, d.Module, "view") {
				visible = append(visible, d)
			}
		}
		out["documents"] = visible
		c.JSON(200, out)
	})

	// Module records
	auth.GET("/records", func(c *gin.Context) { // ?module=medical or ?module=medical,visa,… (one round trip)
		out := []Record{}
		for _, module := range strings.Split(c.Query("module"), ",") {
			if !allowed(c, module, "view") { // modules without access are left out, not an error
				continue
			}
			recs, err := listRecords(c, module, "TRUE")
			if err != nil {
				dbErr(c, err)
				return
			}
			out = append(out, recs...)
		}
		c.JSON(200, out)
	})
	auth.POST("/records", func(c *gin.Context) {
		var in Record
		if err := c.BindJSON(&in); err != nil || (in.Title == "" && in.Module != "receipt") {
			c.JSON(400, gin.H{"error": "title is required"})
			return
		}
		if !can(c, "edit", in.Module) {
			return
		}
		_, linked := modTables[in.Module]
		if in.Module == "receipt" {
			if in.Amount <= 0 {
				c.JSON(400, gin.H{"error": "payment amount must be greater than 0"})
				return
			}
			// payment posted straight to a candidate: use (or open) the candidate's contract invoice
			if in.InvoiceID == 0 && in.CandidateID > 0 {
				if err := db.QueryRow(c, `INSERT INTO invoices (invoice_no, candidate_id, amount, status)
					SELECT 'CON-' || id, id, contract_amount, 'Unpaid' FROM candidates WHERE id = $1
					ON CONFLICT (invoice_no) DO UPDATE SET amount = EXCLUDED.amount RETURNING id`, in.CandidateID).Scan(&in.InvoiceID); err != nil {
					c.JSON(400, gin.H{"error": "candidate not found"})
					return
				}
			}
			// a receipt belongs to an invoice; its candidate is the invoice's candidate
			if err := db.QueryRow(c, `SELECT candidate_id FROM invoices WHERE id = $1`, in.InvoiceID).Scan(&in.CandidateID); err != nil {
				c.JSON(400, gin.H{"error": "invoice_id is required and must reference an existing invoice"})
				return
			}
		}
		if linked || in.CandidateID != 0 {
			var ok bool
			_ = db.QueryRow(c, `SELECT EXISTS (SELECT 1 FROM candidates WHERE id = $1)`, in.CandidateID).Scan(&ok)
			if !ok {
				c.JSON(400, gin.H{"error": "candidate_id is required and must reference an existing candidate"})
				return
			}
		}
		t := tableFor(in.Module)
		cols := []string{"candidate_id", "notes"}
		vals := []string{"NULLIF($1,0)", "$2"}
		args := []any{in.CandidateID, in.Notes}
		addCol := func(col string, v any) {
			args = append(args, v)
			cols = append(cols, col)
			vals = append(vals, "$"+strconv.Itoa(len(args)))
		}
		if in.Title != "" { // receipts without a number get RCT-<seq> from the column default
			addCol(t.title, in.Title)
		}
		// empty status/date are left out so the table defaults apply
		if in.Status != "" {
			addCol("status", in.Status)
		}
		if in.Date != "" {
			addCol(t.date, in.Date)
		}
		if t.amount != "" {
			addCol(t.amount, in.Amount)
		}
		if t.table == "module_records" {
			addCol("module", in.Module)
		}
		if in.Module == "receipt" {
			addCol("invoice_id", in.InvoiceID)
			if in.Method != "" {
				addCol("method", in.Method)
			}
			if uid := c.GetInt("uid"); uid > 0 {
				addCol("posted_by", uid)
			}
		}
		var id int
		if err := db.QueryRow(c, `INSERT INTO `+t.table+` (`+strings.Join(cols, ", ")+`) VALUES (`+strings.Join(vals, ", ")+`) RETURNING id`, args...).Scan(&id); err != nil {
			dbErr(c, err)
			return
		}
		if in.Module == "receipt" {
			refreshInvoiceStatus(c, in.InvoiceID)
		}
		recs, err := listRecords(c, in.Module, "r.id = $1", id)
		if err != nil || len(recs) == 0 {
			dbErr(c, err)
			return
		}
		c.JSON(201, recs[0])
	})
	auth.DELETE("/records/:module/:id", func(c *gin.Context) {
		module, id := c.Param("module"), atoi(c.Param("id"))
		if !can(c, "edit", module) {
			return
		}
		t := tableFor(module)
		q, args := `DELETE FROM `+t.table+` WHERE id = $1`, []any{id}
		if t.table == "module_records" {
			q, args = q+` AND module = $2`, append(args, module)
		}
		// ponytail: deleting an invoice cascades its receipts but leaves their files on disk; sweep orphans if that matters
		if err := removeDocs(c, "module = $1 AND record_id = $2", module, id); err != nil {
			dbErr(c, err)
			return
		}
		var invoiceID int
		if module == "receipt" {
			_ = db.QueryRow(c, `SELECT invoice_id FROM receipts WHERE id = $1`, id).Scan(&invoiceID)
		}
		tag, err := db.Exec(c, q, args...)
		if err != nil {
			dbErr(c, err)
			return
		}
		if tag.RowsAffected() == 0 {
			c.JSON(404, gin.H{"error": "not found"})
			return
		}
		if invoiceID > 0 {
			refreshInvoiceStatus(c, invoiceID)
		}
		c.JSON(200, gin.H{"deleted": id})
	})

	// Documents (image / PDF uploads)
	auth.POST("/candidates/:id/documents", need("edit", "candidates", "grading"), func(c *gin.Context) {
		id := atoi(c.Param("id"))
		var ok bool
		_ = db.QueryRow(c, `SELECT EXISTS (SELECT 1 FROM candidates WHERE id = $1)`, id).Scan(&ok)
		if !ok {
			c.JSON(404, gin.H{"error": "candidate not found"})
			return
		}
		module := c.DefaultPostForm("module", "general")
		if !docModules[module] {
			c.JSON(400, gin.H{"error": "invalid module"})
			return
		}
		var recordID *int
		if v := atoi(c.PostForm("record_id")); v > 0 {
			recordID = &v
		}
		saveUpload(c, id, module, recordID)
	})
	recordCandidate := func(c *gin.Context) (string, int, int, bool) {
		module, recordID := c.Param("module"), atoi(c.Param("recordId"))
		t, linked := modTables[module]
		if !linked {
			c.JSON(400, gin.H{"error": "uploads are supported for medical, police, okala, visa, flight, invoice and receipt records"})
			return "", 0, 0, false
		}
		var candID *int
		if err := db.QueryRow(c, `SELECT candidate_id FROM `+t.table+` WHERE id = $1`, recordID).Scan(&candID); err != nil || candID == nil {
			c.JSON(404, gin.H{"error": "record not found"})
			return "", 0, 0, false
		}
		return module, recordID, *candID, true
	}
	auth.POST("/records/:module/:recordId/documents", func(c *gin.Context) {
		if module, recordID, candID, ok := recordCandidate(c); ok && can(c, "edit", module) {
			saveUpload(c, candID, module, &recordID)
		}
	})
	auth.GET("/records/:module/:recordId/documents", func(c *gin.Context) {
		if module, recordID, _, ok := recordCandidate(c); ok && can(c, "view", module) {
			docs, err := listDocs(c, "module = $1 AND record_id = $2", module, recordID)
			if err != nil {
				dbErr(c, err)
				return
			}
			c.JSON(200, docs)
		}
	})
	auth.DELETE("/documents/:id", func(c *gin.Context) {
		id := atoi(c.Param("id"))
		var module string
		if db.QueryRow(c, `SELECT module FROM documents WHERE id = $1`, id).Scan(&module) != nil {
			c.JSON(404, gin.H{"error": "not found"})
			return
		}
		if module == "general" {
			module = "candidates"
		}
		if !can(c, "edit", module) {
			return
		}
		if err := removeDocs(c, "id = $1", id); err != nil {
			dbErr(c, err)
			return
		}
		c.JSON(200, gin.H{"deleted": id})
	})
	r.GET("/uploads/:filename", requireAuth, func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Cache-Control", "private, max-age=31536000, immutable") // UUID names: content never changes
		c.File(filepath.Join(uploadDir, filepath.Base(c.Param("filename"))))
	})

	// Settings: agency profile (letterhead) — everyone reads, only Super Admin changes
	isSuperAdmin := func(c *gin.Context) bool {
		if c.GetString("role") != superAdmin {
			c.JSON(403, gin.H{"error": "only the Super Admin can do this"})
			return false
		}
		return true
	}
	respondSettings := func(c *gin.Context) {
		var company map[string]string
		var logo *string
		if err := db.QueryRow(c, `SELECT company, logo_path FROM app_settings WHERE id = 1`).Scan(&company, &logo); err != nil {
			dbErr(c, err)
			return
		}
		out := gin.H{"logo_url": ""}
		for _, k := range companyFields {
			out[k] = company[k]
		}
		if logo != nil {
			out["logo_url"] = "/uploads/" + *logo
		}
		c.JSON(200, out)
	}
	auth.GET("/settings", respondSettings)
	auth.PUT("/settings", func(c *gin.Context) {
		if !isSuperAdmin(c) {
			return
		}
		var in map[string]string
		if err := c.BindJSON(&in); err != nil {
			c.JSON(400, gin.H{"error": "invalid body"})
			return
		}
		company := map[string]string{}
		for _, k := range companyFields {
			v := strings.TrimSpace(in[k])
			if len(v) > 200 {
				c.JSON(400, gin.H{"error": k + " is too long (max 200 characters)"})
				return
			}
			company[k] = v
		}
		if company["name"] == "" {
			c.JSON(400, gin.H{"error": "agency name is required"})
			return
		}
		if company["email"] != "" {
			if _, err := mail.ParseAddress(company["email"]); err != nil {
				c.JSON(400, gin.H{"error": "agency email is not a valid email address"})
				return
			}
		}
		if _, err := db.Exec(c, `UPDATE app_settings SET company = $1, updated_by = NULLIF($2,0), updated_at = now() WHERE id = 1`, company, c.GetInt("uid")); err != nil {
			dbErr(c, err)
			return
		}
		respondSettings(c)
	})
	auth.POST("/settings/logo", func(c *gin.Context) {
		if !isSuperAdmin(c) {
			return
		}
		sf, ok := storeUpload(c, 2<<20, logoTypes, logoExts, "png, jpg, jpeg or webp image")
		if !ok {
			return
		}
		var old *string
		_ = db.QueryRow(c, `SELECT logo_path FROM app_settings WHERE id = 1`).Scan(&old)
		if _, err := db.Exec(c, `UPDATE app_settings SET logo_path = $1, updated_by = NULLIF($2,0), updated_at = now() WHERE id = 1`, sf.name, c.GetInt("uid")); err != nil {
			os.Remove(filepath.Join(uploadDir, sf.name))
			dbErr(c, err)
			return
		}
		if old != nil {
			_ = os.Remove(filepath.Join(uploadDir, filepath.Base(*old)))
		}
		respondSettings(c)
	})
	auth.DELETE("/settings/logo", func(c *gin.Context) {
		if !isSuperAdmin(c) {
			return
		}
		var old *string
		if err := db.QueryRow(c, `UPDATE app_settings s SET logo_path = NULL, updated_at = now() FROM app_settings o WHERE s.id = 1 AND o.id = 1 RETURNING o.logo_path`).Scan(&old); err != nil {
			dbErr(c, err)
			return
		}
		if old != nil {
			_ = os.Remove(filepath.Join(uploadDir, filepath.Base(*old)))
		}
		respondSettings(c)
	})

	// My account: change own email and/or password (current password required)
	auth.PUT("/account", func(c *gin.Context) {
		var in struct {
			CurrentPassword string `json:"current_password"`
			Email           string `json:"email"`
			NewPassword     string `json:"new_password"`
		}
		if err := c.BindJSON(&in); err != nil {
			c.JSON(400, gin.H{"error": "invalid body"})
			return
		}
		uid := c.GetInt("uid")
		var hash, email string
		if err := db.QueryRow(c, `SELECT password_hash, email FROM users WHERE id = $1 AND is_active`, uid).Scan(&hash, &email); err != nil {
			c.JSON(401, gin.H{"error": "account not found"})
			return
		}
		if bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.CurrentPassword)) != nil {
			c.JSON(400, gin.H{"error": "current password is incorrect"})
			return
		}
		if e := strings.TrimSpace(in.Email); e != "" && !strings.EqualFold(e, email) {
			addr, err := mail.ParseAddress(e)
			if err != nil || addr.Address != e {
				c.JSON(400, gin.H{"error": "please enter a valid email address"})
				return
			}
			email = e
		}
		if in.NewPassword != "" {
			if len(in.NewPassword) < 8 || len(in.NewPassword) > 72 {
				c.JSON(400, gin.H{"error": "new password must be 8–72 characters"})
				return
			}
			h, err := bcrypt.GenerateFromPassword([]byte(in.NewPassword), bcrypt.DefaultCost)
			if err != nil {
				c.JSON(500, gin.H{"error": "cannot set password"})
				return
			}
			hash = string(h)
		}
		var name, role string
		err := db.QueryRow(c, `UPDATE users SET email = $1, password_hash = $2, updated_at = now() WHERE id = $3 RETURNING name, role`, email, hash, uid).Scan(&name, &role)
		if err != nil {
			var pe *pgconn.PgError
			if errors.As(err, &pe) && pe.Code == "23505" {
				c.JSON(409, gin.H{"error": "that email is already used by another user"})
				return
			}
			dbErr(c, err)
			return
		}
		p, _ := c.Get("perms")
		c.JSON(200, gin.H{"id": uid, "name": name, "email": email, "role": role, "permissions": p})
	})

	// Users
	// Users & Roles: only the Super Admin lists, adds and changes users and their access.
	auth.GET("/users", func(c *gin.Context) {
		if !isSuperAdmin(c) {
			return
		}
		rows, err := db.Query(c, `SELECT id, name, email, role, is_active, permissions FROM users ORDER BY id`)
		if err != nil {
			dbErr(c, err)
			return
		}
		defer rows.Close()
		out := []gin.H{}
		for rows.Next() {
			var id int
			var name, email, role string
			var active bool
			var perms map[string]string
			if err := rows.Scan(&id, &name, &email, &role, &active, &perms); err != nil {
				dbErr(c, err)
				return
			}
			out = append(out, gin.H{"id": id, "name": name, "email": email, "role": role, "is_active": active, "permissions": perms})
		}
		c.JSON(200, out)
	})
	type userIn struct {
		Name        string            `json:"name"`
		Email       string            `json:"email"`
		Role        string            `json:"role"`
		IsActive    bool              `json:"is_active"`
		Password    string            `json:"password"` // required for a new user; blank = keep on update
		Permissions map[string]string `json:"permissions"`
	}
	// readUser validates the body; hash is "" when no password was given.
	readUser := func(c *gin.Context) (in userIn, hash string, ok bool) {
		if err := c.BindJSON(&in); err != nil {
			c.JSON(400, gin.H{"error": "invalid body"})
			return
		}
		in.Name, in.Email, in.Role = strings.TrimSpace(in.Name), strings.TrimSpace(in.Email), strings.TrimSpace(in.Role)
		if in.Name == "" || len(in.Name) > 100 {
			c.JSON(400, gin.H{"error": "name is required (max 100 characters)"})
			return
		}
		if addr, err := mail.ParseAddress(in.Email); err != nil || addr.Address != in.Email {
			c.JSON(400, gin.H{"error": "please enter a valid email address"})
			return
		}
		if in.Role == "" || len(in.Role) > 50 {
			c.JSON(400, gin.H{"error": "role is required (max 50 characters)"})
			return
		}
		in.Permissions = cleanPerms(in.Permissions)
		if in.Password != "" {
			if len(in.Password) < 8 || len(in.Password) > 72 {
				c.JSON(400, gin.H{"error": "password must be 8–72 characters"})
				return
			}
			h, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
			if err != nil {
				c.JSON(500, gin.H{"error": "cannot set password"})
				return
			}
			hash = string(h)
		}
		return in, hash, true
	}
	userErr := func(c *gin.Context, err error) {
		var pe *pgconn.PgError
		if errors.As(err, &pe) && pe.Code == "23505" {
			c.JSON(409, gin.H{"error": "that email is already used by another user"})
			return
		}
		dbErr(c, err)
	}
	auth.POST("/users", func(c *gin.Context) {
		if !isSuperAdmin(c) {
			return
		}
		in, hash, ok := readUser(c)
		if !ok {
			return
		}
		if hash == "" {
			c.JSON(400, gin.H{"error": "a password is required for a new user"})
			return
		}
		var id int
		if err := db.QueryRow(c, `INSERT INTO users (name, email, password_hash, role, is_active, permissions) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
			in.Name, in.Email, hash, in.Role, in.IsActive, in.Permissions).Scan(&id); err != nil {
			userErr(c, err)
			return
		}
		c.JSON(201, gin.H{"id": id})
	})
	auth.PUT("/users/:id", func(c *gin.Context) {
		if !isSuperAdmin(c) {
			return
		}
		id := atoi(c.Param("id"))
		in, hash, ok := readUser(c)
		if !ok {
			return
		}
		if id == c.GetInt("uid") && (!in.IsActive || in.Role != superAdmin) {
			c.JSON(400, gin.H{"error": "you cannot switch off or demote your own account — another Super Admin must do it"})
			return
		}
		tag, err := db.Exec(c, `UPDATE users SET name = $1, email = $2, role = $3, is_active = $4, permissions = $5,
			password_hash = COALESCE(NULLIF($6, ''), password_hash), updated_at = now() WHERE id = $7`,
			in.Name, in.Email, in.Role, in.IsActive, in.Permissions, hash, id)
		if err != nil {
			userErr(c, err)
			return
		}
		if tag.RowsAffected() == 0 {
			c.JSON(404, gin.H{"error": "not found"})
			return
		}
		c.JSON(200, gin.H{"id": id})
	})

	// CSV export (Excel-compatible; frontend also offers print/PDF)
	auth.GET("/reports/candidates.csv", need("view", "reports"), func(c *gin.Context) {
		rows, err := db.Query(c, `SELECT `+candCols+` FROM candidates c ORDER BY c.id`)
		if err != nil {
			dbErr(c, err)
			return
		}
		defer rows.Close()
		c.Header("Content-Disposition", "attachment; filename=candidates.csv")
		c.Header("Content-Type", "text/csv")
		w := csv.NewWriter(c.Writer)
		_ = w.Write([]string{"ID", "Type", "Name", "Passport", "Phone", "Country", "Trade", "Stage", "Grade Score", "Grade Result", "Contracted", "Paid", "Due"})
		for rows.Next() {
			cand, err := scanCand(rows)
			if err != nil {
				break
			}
			_ = w.Write([]string{fmt.Sprint(cand.ID), cand.CandidateType, cand.FullName, cand.PassportNo, cand.Phone, cand.Country, cand.Trade, cand.Stage, fmt.Sprint(cand.GradeScore), cand.GradeResult, fmt.Sprint(cand.ContractAmount), fmt.Sprint(cand.PaidAmount), fmt.Sprint(cand.ContractAmount - cand.PaidAmount)})
		}
		w.Flush()
	})

	// Web app: served from ./web when present (Windows package); SPA routes fall back to index.html.
	webDir := filepath.Join(base, "web")
	if _, err := os.Stat(filepath.Join(webDir, "index.html")); err == nil {
		r.NoRoute(func(c *gin.Context) {
			p := c.Request.URL.Path
			if strings.HasPrefix(p, "/api/") || strings.HasPrefix(p, "/uploads/") {
				c.JSON(404, gin.H{"error": "not found"})
				return
			}
			file := filepath.Join(webDir, filepath.FromSlash(path.Clean("/"+p))) // Clean keeps it inside webDir
			if fi, err := os.Stat(file); err == nil && !fi.IsDir() {
				if strings.HasPrefix(p, "/assets/") {
					c.Header("Cache-Control", "public, max-age=31536000, immutable")
				}
				c.File(file)
				return
			}
			c.Header("Cache-Control", "no-cache")
			c.File(filepath.Join(webDir, "index.html"))
		})
	}

	port := env("PORT", "8080")
	if packaged {
		loginHint := "Log in with the administrator account created during installation."
		if usesDefaultAdmin(ctx) {
			loginHint = "First login: admin@manpower.local / admin123 (change it in Settings)"
		}
		url := "http://localhost:" + port
		fmt.Printf(`
  Manpower CRM is running.
  This PC:     %s
  Other PCs:   http://<this PC's IP address>:%s
  %s

  Keep this window open while using the CRM. Close it to stop.

`, url, port, loginHint)
		if !hasArg("--no-browser") {
			go func() { time.Sleep(time.Second); openBrowser(url) }()
		}
	} else {
		log.Println("Manpower API listening on :" + port + "  (login: admin@manpower.local / admin123)")
	}
	if err := r.Run(":" + port); err != nil {
		stopDB()
		fatalPause(err)
	}
}

func hasArg(a string) bool {
	for _, x := range os.Args[1:] {
		if x == a {
			return true
		}
	}
	return false
}

// ---------- DB helpers ----------
func runMigrations(ctx context.Context) error {
	files, err := fs.Glob(migrations, "migrations/*.sql")
	if err != nil {
		return err
	}
	sort.Strings(files)
	if _, err := db.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now())`); err != nil {
		return err
	}
	for _, f := range files {
		name := filepath.Base(f)
		var done bool
		if err := db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE name = $1)`, name).Scan(&done); err != nil {
			return err
		}
		if done {
			continue
		}
		sql, err := migrations.ReadFile(f)
		if err != nil {
			return err
		}
		tx, err := db.Begin(ctx)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, string(sql), pgx.QueryExecModeSimpleProtocol); err != nil {
			tx.Rollback(ctx)
			return fmt.Errorf("%s: %w", name, err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO schema_migrations (name) VALUES ($1)`, name); err != nil {
			tx.Rollback(ctx)
			return err
		}
		if err := tx.Commit(ctx); err != nil {
			return err
		}
		log.Println("migration applied:", name)
	}
	return nil
}

const candCols = `c.id, c.full_name, c.passport_no, COALESCE(to_char(c.passport_expiry,'YYYY-MM-DD'),''), COALESCE(c.nid,''),
	COALESCE(to_char(c.dob,'YYYY-MM-DD'),''), COALESCE(c.phone,''), COALESCE(c.address,''), COALESCE(c.district,''), COALESCE(c.country,''),
	COALESCE(c.trade,''), COALESCE(c.agent,''), COALESCE(c.photo_url,''), c.stage, COALESCE(c.grade_score,0), COALESCE(c.grade_result,''),
	COALESCE(c.remarks,''), COALESCE(to_char(c.created_at,'YYYY-MM-DD'),''), c.candidate_type, c.contract_amount::float8,
	(SELECT COALESCE(sum(r.amount),0) FROM receipts r WHERE r.candidate_id = c.id)::float8`

// countsJSON is a json object of linked-record counts per module for candidate c.
var countsJSON = func() string {
	keys := make([]string, 0, len(modTables))
	for k := range modTables {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	parts := []string{}
	for _, k := range keys {
		parts = append(parts, fmt.Sprintf("'%s', (SELECT count(*) FROM %s x WHERE x.candidate_id = c.id)", k, modTables[k].table))
	}
	parts = append(parts, "'documents', (SELECT count(*) FROM documents x WHERE x.candidate_id = c.id)")
	return "json_build_object(" + strings.Join(parts, ", ") + ")"
}()

type scanner interface{ Scan(dest ...any) error }

func scanCand(row scanner, extra ...any) (Candidate, error) {
	var x Candidate
	err := row.Scan(append([]any{&x.ID, &x.FullName, &x.PassportNo, &x.PassportExpiry, &x.NID, &x.DOB, &x.Phone, &x.Address, &x.District, &x.Country,
		&x.Trade, &x.Agent, &x.PhotoURL, &x.Stage, &x.GradeScore, &x.GradeResult, &x.Remarks, &x.CreatedAt, &x.CandidateType, &x.ContractAmount, &x.PaidAmount}, extra...)...)
	return x, err
}

func candArgs(in Candidate) []any {
	if in.CandidateType == "" {
		in.CandidateType = "Own"
	}
	return []any{in.CandidateType, in.ContractAmount, in.FullName, in.PassportNo, in.PassportExpiry, in.NID, in.DOB, in.Phone, in.Address, in.District, in.Country, in.Trade, in.Agent, in.PhotoURL, in.Stage, in.GradeScore, in.GradeResult, in.Remarks}
}

func respondCand(c *gin.Context, status, id int) {
	cand, err := scanCand(db.QueryRow(c, `SELECT `+candCols+` FROM candidates c WHERE c.id = $1`, id))
	if err != nil {
		dbErr(c, err)
		return
	}
	c.JSON(status, cand)
}

// listRecords reads a module's rows in the shared Record shape. where uses alias r.
func listRecords(ctx context.Context, module, where string, args ...any) ([]Record, error) {
	t := tableFor(module)
	amount, inv := "0", "0"
	if t.amount != "" {
		amount = "r." + t.amount
	}
	meth, by, join := "''", "''", ""
	if module == "receipt" {
		inv, meth, by, join = "r.invoice_id", "COALESCE(r.method,'')", "COALESCE(u.name,'')", " LEFT JOIN users u ON u.id = r.posted_by"
	}
	if t.table == "module_records" {
		args = append(args, module)
		where += " AND r.module = $" + strconv.Itoa(len(args))
	}
	rows, err := db.Query(ctx, fmt.Sprintf(`SELECT r.id, COALESCE(r.%s,''), COALESCE(r.candidate_id,0), COALESCE(c.full_name,''), %s, COALESCE(r.status,''),
		COALESCE(to_char(r.%s,'YYYY-MM-DD'),''), COALESCE(%s,0)::float8, COALESCE(r.notes,''), COALESCE(to_char(r.created_at,'YYYY-MM-DD'),''), %s, %s
		FROM %s r LEFT JOIN candidates c ON c.id = r.candidate_id%s WHERE %s ORDER BY r.id DESC`, t.title, inv, t.date, amount, meth, by, t.table, join, where), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Record{}
	for rows.Next() {
		x := Record{Module: module}
		if err := rows.Scan(&x.ID, &x.Title, &x.CandidateID, &x.Candidate, &x.InvoiceID, &x.Status, &x.Date, &x.Amount, &x.Notes, &x.CreatedAt, &x.Method, &x.PostedBy); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// refreshInvoiceStatus sets Unpaid / Partial / Paid from the invoice's receipts.
func refreshInvoiceStatus(ctx context.Context, invoiceID int) {
	if _, err := db.Exec(ctx, `UPDATE invoices i SET status = CASE WHEN i.amount > 0 AND s.paid >= i.amount THEN 'Paid' WHEN s.paid > 0 THEN 'Partial' ELSE 'Unpaid' END
		FROM (SELECT COALESCE(sum(amount),0) AS paid FROM receipts WHERE invoice_id = $1) s WHERE i.id = $1`, invoiceID); err != nil {
		log.Println("invoice status:", err)
	}
}

func listDocs(ctx context.Context, where string, args ...any) ([]Doc, error) {
	rows, err := db.Query(ctx, `SELECT id, candidate_id, module, record_id, COALESCE(doc_type,''), file_name, file_path, COALESCE(mime_type,''),
		COALESCE(file_size,0), to_char(created_at,'YYYY-MM-DD HH24:MI') FROM documents WHERE `+where+` ORDER BY id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Doc{}
	for rows.Next() {
		var d Doc
		var path string
		if err := rows.Scan(&d.ID, &d.CandidateID, &d.Module, &d.RecordID, &d.DocType, &d.FileName, &path, &d.MimeType, &d.FileSize, &d.CreatedAt); err != nil {
			return nil, err
		}
		d.URL = "/uploads/" + path
		out = append(out, d)
	}
	return out, rows.Err()
}

// removeDocs deletes matching document rows and their files.
func removeDocs(ctx context.Context, where string, args ...any) error {
	rows, err := db.Query(ctx, `DELETE FROM documents WHERE `+where+` RETURNING file_path`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var p string
		if rows.Scan(&p) == nil {
			_ = os.Remove(filepath.Join(uploadDir, filepath.Base(p)))
		}
	}
	return rows.Err()
}

type storedFile struct {
	name, mime, origName string
	size                 int64
}

// storeUpload validates the multipart "file" (size, extension, sniffed content) and saves it under a UUID name.
// On failure it has already written the error response and returns ok=false.
func storeUpload(c *gin.Context, maxSize int64, types map[string]string, exts map[string]bool, what string) (storedFile, bool) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxSize+1<<20)
	fh, err := c.FormFile("file")
	if err != nil {
		c.JSON(400, gin.H{"error": fmt.Sprintf("multipart field 'file' is required (max %d MB)", maxSize>>20)})
		return storedFile{}, false
	}
	if fh.Size > maxSize {
		c.JSON(413, gin.H{"error": fmt.Sprintf("file is larger than %d MB", maxSize>>20)})
		return storedFile{}, false
	}
	if !exts[strings.ToLower(filepath.Ext(fh.Filename))] {
		c.JSON(400, gin.H{"error": "only " + what + " files are allowed"})
		return storedFile{}, false
	}
	f, err := fh.Open()
	if err != nil {
		c.JSON(400, gin.H{"error": "cannot read file"})
		return storedFile{}, false
	}
	defer f.Close()
	head := make([]byte, 512)
	n, _ := io.ReadFull(f, head)
	mime := http.DetectContentType(head[:n])
	ext, ok := types[mime]
	if !ok {
		c.JSON(400, gin.H{"error": "file content is not a valid " + what + " file"})
		return storedFile{}, false
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		c.JSON(500, gin.H{"error": "cannot read file"})
		return storedFile{}, false
	}
	name := newUUID() + ext
	dst := filepath.Join(uploadDir, name)
	out, err := os.Create(dst)
	if err != nil {
		c.JSON(500, gin.H{"error": "cannot store file"})
		return storedFile{}, false
	}
	_, err = io.Copy(out, f)
	out.Close()
	if err != nil {
		os.Remove(dst)
		c.JSON(500, gin.H{"error": "cannot store file"})
		return storedFile{}, false
	}
	return storedFile{name: name, mime: mime, origName: filepath.Base(fh.Filename), size: fh.Size}, true
}

// saveUpload stores a candidate/record document (jpg/png/webp/pdf, ≤10 MB) and records it.
func saveUpload(c *gin.Context, candID int, module string, recordID *int) {
	sf, ok := storeUpload(c, maxUpload, uploadTypes, uploadExts, "jpg, jpeg, png, webp or pdf")
	if !ok {
		return
	}
	name, mime, dst := sf.name, sf.mime, filepath.Join(uploadDir, sf.name)
	var id int
	var err error
	err = db.QueryRow(c, `INSERT INTO documents (candidate_id, module, record_id, doc_type, file_name, file_path, mime_type, file_size, uploaded_by)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULLIF($9,0)) RETURNING id`,
		candID, module, recordID, c.DefaultPostForm("doc_type", "general"), sf.origName, name, mime, sf.size, c.GetInt("uid")).Scan(&id)
	if err != nil {
		os.Remove(dst)
		dbErr(c, err)
		return
	}
	docs, err := listDocs(c, "id = $1", id)
	if err != nil || len(docs) == 0 {
		dbErr(c, err)
		return
	}
	c.JSON(201, docs[0])
}

func dbErr(c *gin.Context, err error) {
	var pe *pgconn.PgError
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		c.JSON(404, gin.H{"error": "not found"})
	case errors.As(err, &pe) && pe.Code == "23505":
		c.JSON(409, gin.H{"error": "already exists: " + pe.Detail})
	case errors.As(err, &pe) && (strings.HasPrefix(pe.Code, "22") || strings.HasPrefix(pe.Code, "23")):
		c.JSON(400, gin.H{"error": pe.Message})
	default:
		log.Println("db error:", err)
		c.JSON(500, gin.H{"error": "database error"})
	}
}

// gzipResponses compresses API responses (JSON lists shrink ~10x) for clients that accept gzip.
type gzipWriter struct {
	gin.ResponseWriter
	gz *gzip.Writer
}

func (w gzipWriter) Write(b []byte) (int, error)       { return w.gz.Write(b) }
func (w gzipWriter) WriteString(s string) (int, error) { return w.gz.Write([]byte(s)) }

func gzipResponses(c *gin.Context) {
	if !strings.Contains(c.GetHeader("Accept-Encoding"), "gzip") {
		c.Next()
		return
	}
	gz, _ := gzip.NewWriterLevel(c.Writer, gzip.BestSpeed)
	c.Header("Content-Encoding", "gzip")
	c.Header("Vary", "Accept-Encoding")
	c.Writer = gzipWriter{c.Writer, gz}
	defer gz.Close()
	c.Next()
}

// ---------- small utils ----------
func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func atoi(s string) int { n, _ := strconv.Atoi(s); return n }

func isDate(s string) bool { _, err := time.Parse("2006-01-02", s); return err == nil }

func indexOf(s string) int {
	for i, v := range stages {
		if v == s {
			return i
		}
	}
	return 0
}

func newUUID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	b[6], b[8] = b[6]&0x0f|0x40, b[8]&0x3f|0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:])
}
