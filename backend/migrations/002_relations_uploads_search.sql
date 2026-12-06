-- 002: candidate relations, document uploads, search indexes, linked demo seed.
-- Idempotent: the backend runs every migration on each startup.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- documents: extend the 001 table to the upload metadata shape
ALTER TABLE documents ADD COLUMN IF NOT EXISTS module TEXT NOT NULL DEFAULT 'general';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS record_id INT;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS mime_type TEXT;
ALTER TABLE documents ALTER COLUMN doc_type SET DEFAULT 'general';

-- receipts: status column for the shared record view, candidate link
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'Received';
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS candidate_id INT;
ALTER TABLE receipts ALTER COLUMN invoice_id SET NOT NULL;
ALTER TABLE receipts DROP CONSTRAINT IF EXISTS receipts_invoice_id_fkey;
ALTER TABLE receipts ADD CONSTRAINT receipts_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_receipts_invoice ON receipts(invoice_id);

-- title column for modules whose table has no natural "number" column
ALTER TABLE medical_assessments ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE police_clearances ADD COLUMN IF NOT EXISTS title TEXT;

-- candidate_id FK (ON DELETE CASCADE) + index on every module table
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['medical_assessments','police_clearances','okala_records','visas','manpower_clearances','flights','invoices','receipts','documents'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS candidate_id INT', t);
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', t, t || '_candidate_id_fkey');
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE CASCADE', t, t || '_candidate_id_fkey');
    IF t <> 'receipts' THEN
      EXECUTE format('ALTER TABLE %I ALTER COLUMN candidate_id SET NOT NULL', t);
    END IF;
    IF t <> 'documents' THEN
      EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS notes TEXT', t);
    END IF;
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I(candidate_id)', 'idx_' || t || '_candidate', t);
  END LOOP;
END $$;

-- search indexes
CREATE INDEX IF NOT EXISTS idx_candidates_name_trgm ON candidates USING gin (full_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_candidates_phone ON candidates(phone);
CREATE INDEX IF NOT EXISTS idx_candidates_dob ON candidates(dob);
CREATE INDEX IF NOT EXISTS idx_candidates_passport ON candidates(passport_no);
CREATE INDEX IF NOT EXISTS idx_documents_candidate_module ON documents(candidate_id, module);
CREATE INDEX IF NOT EXISTS idx_module_records_module ON module_records(module);

-- ---------- Seed (demo data, linked by candidate_id) ----------
INSERT INTO users (name, email, password_hash, role) VALUES
  ('Super Admin', 'admin@manpower.local', crypt('admin123', gen_salt('bf', 10)), 'Super Admin'),
  ('HR Operator', 'hr@manpower.local', crypt('admin123', gen_salt('bf', 10)), 'HR/Operator'),
  ('Accounts Officer', 'accounts@manpower.local', crypt('admin123', gen_salt('bf', 10)), 'Accounts Officer')
ON CONFLICT (email) DO NOTHING;

INSERT INTO candidates (full_name, passport_no, passport_expiry, nid, dob, phone, district, country, trade, agent, stage, grade_score, grade_result) VALUES
  ('Md Rahim Uddin', 'A01234567', '2030-05-01', '1234567890', '1995-03-12', '01711000001', 'Dhaka', 'Saudi Arabia', 'Electrician', 'Dhaka Agent', 'Medical', 88, 'Selected'),
  ('Md Karim Sheikh', 'A07654321', '2029-11-20', '2234567890', '1993-07-04', '01711000002', 'Chattogram', 'Malaysia', 'Welder', 'CTG Agent', 'Visa', 82, 'Selected'),
  ('Abdul Malek', 'B01112223', '2031-01-15', '3234567890', '1998-01-25', '01711000003', 'Sylhet', 'Qatar', 'Plumber', 'Sylhet Agent', 'Registered', 0, 'Pending')
ON CONFLICT (passport_no) DO NOTHING;

INSERT INTO medical_assessments (candidate_id, title, status, report_date)
SELECT c.id, v.title, v.status, CURRENT_DATE
FROM (VALUES ('A01234567', 'Ibn Sina Medical Center', 'Fit'), ('A07654321', 'Popular Diagnostic', 'Fit'), ('B01112223', 'Ibn Sina Medical Center', 'Pending')) v(passport, title, status)
JOIN candidates c ON c.passport_no = v.passport
WHERE NOT EXISTS (SELECT 1 FROM medical_assessments m WHERE m.candidate_id = c.id);

INSERT INTO visas (candidate_id, visa_no, status, applied_date)
SELECT c.id, 'V-99881', 'Approved', CURRENT_DATE FROM candidates c
WHERE c.passport_no = 'A07654321' AND NOT EXISTS (SELECT 1 FROM visas v WHERE v.candidate_id = c.id);

INSERT INTO flights (candidate_id, flight_no, airline, route_from, route_to, status, flight_date, notes)
SELECT c.id, 'BG-350 Dhaka → Kuala Lumpur', 'Biman Bangladesh', 'DAC', 'KUL', 'Booked', CURRENT_DATE + 14, 'Biman Bangladesh' FROM candidates c
WHERE c.passport_no = 'A07654321' AND NOT EXISTS (SELECT 1 FROM flights f WHERE f.candidate_id = c.id);

INSERT INTO invoices (invoice_no, candidate_id, amount, due_date, status)
SELECT v.no, c.id, v.amount, CURRENT_DATE + 30, v.status
FROM (VALUES ('INV-1001', 'A01234567', 150000, 'Partial'), ('INV-1002', 'A07654321', 180000, 'Paid')) v(no, passport, amount, status)
JOIN candidates c ON c.passport_no = v.passport
ON CONFLICT (invoice_no) DO NOTHING;

INSERT INTO receipts (receipt_no, invoice_id, candidate_id, amount, method, status)
SELECT v.no, i.id, i.candidate_id, v.amount, 'Bank', 'Received'
FROM (VALUES ('RCT-1001', 'INV-1001', 100000), ('RCT-1002', 'INV-1002', 180000)) v(no, invoice, amount)
JOIN invoices i ON i.invoice_no = v.invoice
ON CONFLICT (receipt_no) DO NOTHING;

-- modules without a dedicated table stay in module_records
INSERT INTO module_records (module, title, candidate_id, status, record_date, amount, notes)
SELECT v.module, v.title, c.id, v.status, CURRENT_DATE, v.amount, v.notes
FROM (VALUES
  ('delegate', 'Al Noor Recruitment — Demand #101', 'A01234567', 'Approved', 0, 'Saudi Arabia, 50 workers'),
  ('staff', 'Fatema Akter — HR Executive', NULL, 'Active', 45000, '')
) v(module, title, passport, status, amount, notes)
LEFT JOIN candidates c ON c.passport_no = v.passport
WHERE NOT EXISTS (SELECT 1 FROM module_records m WHERE m.module = v.module AND m.title = v.title);
