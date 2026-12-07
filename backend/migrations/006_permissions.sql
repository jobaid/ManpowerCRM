-- 006: per-user access. permissions = {"<page key>": "view" | "edit"}; a missing key means no access.
-- Super Admin ignores this column and always has full access.
ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}';

UPDATE users SET permissions = '{"dashboard":"view","candidates":"edit","grading":"edit","delegate":"edit","medical":"edit","police":"edit","okala":"edit","visa":"edit","manpower":"edit","flight":"edit","staff":"edit","reports":"view"}'
  WHERE role = 'HR/Operator' AND permissions = '{}';
UPDATE users SET permissions = '{"dashboard":"view","candidates":"view","invoice":"edit","receipt":"edit","contra":"edit","ledger":"edit","reports":"view"}'
  WHERE role = 'Accounts Officer' AND permissions = '{}';
UPDATE users SET permissions = '{"dashboard":"view","candidates":"view"}'
  WHERE role = 'Viewer' AND permissions = '{}';
