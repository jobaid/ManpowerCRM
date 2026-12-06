-- 004: payments posted by staff — who posted each receipt, auto receipt numbers.
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS posted_by INT REFERENCES users(id);
CREATE SEQUENCE IF NOT EXISTS receipt_no_seq START 5001;
ALTER TABLE receipts ALTER COLUMN receipt_no SET DEFAULT 'RCT-' || nextval('receipt_no_seq');
