-- 005: agency profile (letterhead on invoices, estimates, reports) — one row, shared by all users.
CREATE TABLE IF NOT EXISTS app_settings (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  company JSONB NOT NULL DEFAULT '{}',
  logo_path TEXT,
  updated_by INT REFERENCES users(id),
  updated_at TIMESTAMPTZ DEFAULT now()
);
INSERT INTO app_settings (id, company) VALUES (1, '{
  "name": "Your Recruiting Agency Ltd.", "tagline": "Government approved overseas recruiting agency",
  "license": "RL No. 0000", "address": "House 00, Road 00, Dhaka 1212, Bangladesh",
  "phone": "+880 1700-000000", "email": "info@youragency.com"
}') ON CONFLICT (id) DO NOTHING;
