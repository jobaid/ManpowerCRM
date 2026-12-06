-- Manpower Recruitment Management System - PostgreSQL schema
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'Viewer',
  is_active BOOLEAN DEFAULT TRUE, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS candidates (
  id SERIAL PRIMARY KEY, full_name TEXT NOT NULL, passport_no TEXT UNIQUE NOT NULL,
  passport_expiry DATE, nid TEXT, dob DATE, phone TEXT, address TEXT, district TEXT,
  country TEXT, trade TEXT, agent TEXT, photo_url TEXT,
  stage TEXT NOT NULL DEFAULT 'Registered', grade_score INT DEFAULT 0,
  grade_result TEXT DEFAULT 'Pending', remarks TEXT,
  created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(), deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_candidates_passport ON candidates(passport_no);
CREATE INDEX IF NOT EXISTS idx_candidates_stage ON candidates(stage);
CREATE INDEX IF NOT EXISTS idx_candidates_phone ON candidates(phone);
CREATE TABLE IF NOT EXISTS documents (
  id SERIAL PRIMARY KEY, candidate_id INT REFERENCES candidates(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL, file_name TEXT NOT NULL, file_path TEXT NOT NULL, file_size BIGINT,
  uploaded_by INT REFERENCES users(id), created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS delegates (
  id SERIAL PRIMARY KEY, company TEXT NOT NULL, country TEXT, contact_person TEXT,
  phone TEXT, email TEXT, demand_no TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS delegate_approvals (
  id SERIAL PRIMARY KEY, candidate_id INT REFERENCES candidates(id), delegate_id INT REFERENCES delegates(id),
  status TEXT DEFAULT 'Pending', approval_date DATE, remarks TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS medical_centers (id SERIAL PRIMARY KEY, name TEXT NOT NULL, address TEXT, phone TEXT);
CREATE TABLE IF NOT EXISTS medical_assessments (
  id SERIAL PRIMARY KEY, candidate_id INT REFERENCES candidates(id), center_id INT REFERENCES medical_centers(id),
  status TEXT DEFAULT 'Pending', report_date DATE, expiry_date DATE, report_file TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS police_clearances (
  id SERIAL PRIMARY KEY, candidate_id INT REFERENCES candidates(id), status TEXT DEFAULT 'Applied',
  applied_date DATE, received_date DATE, expiry_date DATE, document_file TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS okala_records (
  id SERIAL PRIMARY KEY, candidate_id INT REFERENCES candidates(id), okala_no TEXT, stamping_date DATE,
  status TEXT DEFAULT 'Pending', follow_up_date DATE, document_file TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS visas (
  id SERIAL PRIMARY KEY, candidate_id INT REFERENCES candidates(id), visa_no TEXT,
  status TEXT DEFAULT 'Applied', applied_date DATE, approved_date DATE, delivered_date DATE,
  document_file TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS manpower_clearances (
  id SERIAL PRIMARY KEY, candidate_id INT REFERENCES candidates(id), clearance_no TEXT,
  status TEXT DEFAULT 'Pending', checklist JSONB DEFAULT '{}', created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS flights (
  id SERIAL PRIMARY KEY, candidate_id INT REFERENCES candidates(id), airline TEXT, flight_no TEXT,
  flight_date TIMESTAMPTZ, route_from TEXT, route_to TEXT, ticket_no TEXT, pnr TEXT,
  status TEXT DEFAULT 'Booked', document_file TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS staff (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, designation TEXT, phone TEXT, email TEXT,
  join_date DATE, status TEXT DEFAULT 'Active', created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS attendance (
  id SERIAL PRIMARY KEY, staff_id INT REFERENCES staff(id), work_date DATE NOT NULL,
  status TEXT DEFAULT 'Present', created_at TIMESTAMPTZ DEFAULT now(), UNIQUE(staff_id, work_date)
);
CREATE TABLE IF NOT EXISTS leaves (
  id SERIAL PRIMARY KEY, staff_id INT REFERENCES staff(id), leave_type TEXT, from_date DATE, to_date DATE,
  status TEXT DEFAULT 'Pending', reason TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS chart_of_accounts (id SERIAL PRIMARY KEY, code TEXT UNIQUE, name TEXT NOT NULL, type TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS invoices (
  id SERIAL PRIMARY KEY, invoice_no TEXT UNIQUE NOT NULL, candidate_id INT REFERENCES candidates(id),
  delegate_id INT REFERENCES delegates(id), amount NUMERIC(12,2) NOT NULL, due_date DATE,
  status TEXT DEFAULT 'Unpaid', created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS receipts (
  id SERIAL PRIMARY KEY, receipt_no TEXT UNIQUE NOT NULL, invoice_id INT REFERENCES invoices(id),
  amount NUMERIC(12,2) NOT NULL, method TEXT DEFAULT 'Bank', receipt_date DATE DEFAULT CURRENT_DATE, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS payment_requisitions (
  id SERIAL PRIMARY KEY, title TEXT, amount NUMERIC(12,2), status TEXT DEFAULT 'Pending',
  requested_by INT REFERENCES users(id), approved_by INT REFERENCES users(id), created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS contra_vouchers (
  id SERIAL PRIMARY KEY, from_account TEXT, to_account TEXT, amount NUMERIC(12,2),
  voucher_date DATE DEFAULT CURRENT_DATE, status TEXT DEFAULT 'Pending', created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS journal_entries (
  id SERIAL PRIMARY KEY, entry_date DATE DEFAULT CURRENT_DATE, account_id INT REFERENCES chart_of_accounts(id),
  debit NUMERIC(12,2) DEFAULT 0, credit NUMERIC(12,2) DEFAULT 0, narration TEXT, created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY, user_id INT REFERENCES users(id), action TEXT, entity TEXT, entity_id INT,
  old_value JSONB, new_value JSONB, created_at TIMESTAMPTZ DEFAULT now()
);
-- Generic operations table used by the API for module records
CREATE TABLE IF NOT EXISTS module_records (
  id SERIAL PRIMARY KEY, module TEXT NOT NULL, title TEXT NOT NULL, candidate_id INT,
  candidate_name TEXT, status TEXT, record_date DATE, amount NUMERIC(12,2) DEFAULT 0, notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);
