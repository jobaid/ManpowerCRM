-- 003: candidate type (Own = my candidate, Agent = agent's candidate) + contracted amount; payroll removed.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'candidates' AND column_name = 'candidate_type') THEN
    ALTER TABLE candidates ADD COLUMN candidate_type TEXT NOT NULL DEFAULT 'Own' CHECK (candidate_type IN ('Own', 'Agent'));
    ALTER TABLE candidates ADD COLUMN contract_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (contract_amount >= 0);
    -- one-time demo values for the sample candidates
    UPDATE candidates SET contract_amount = 150000 WHERE passport_no = 'A01234567';
    UPDATE candidates SET contract_amount = 180000 WHERE passport_no = 'A07654321';
    UPDATE candidates SET candidate_type = 'Agent' WHERE passport_no = 'B01112223';
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_candidates_type ON candidates(candidate_type);

-- payroll feature removed: the table was never used by the app
DROP TABLE IF EXISTS payrolls;
