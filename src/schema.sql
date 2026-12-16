-- KPC Engineering Job Tracker schema

CREATE TABLE IF NOT EXISTS people (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT,
  color TEXT DEFAULT '#1d6fa4',
  initials TEXT
);

-- Remove duplicate people before adding unique constraint
DELETE FROM people WHERE id NOT IN (SELECT MIN(id) FROM people GROUP BY name);

-- Add unique constraint idempotently (safe if already exists)
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'people_name_unique'
  ) THEN
    ALTER TABLE people ADD CONSTRAINT people_name_unique UNIQUE (name);
  END IF;
END $$;

INSERT INTO people (name, role, color, initials) VALUES
  ('Mark',  'Fabricator', '#1d6fa4', 'MK'),
  ('Steve', 'Welder',     '#8e44ad', 'SW'),
  ('Dave',  'Fitter',     '#16a085', 'DV')
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS jobs (
  id SERIAL PRIMARY KEY,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  customer_email TEXT,
  trailer_type TEXT,
  spec TEXT,
  notes TEXT,
  price NUMERIC(10,2) DEFAULT 0,
  deposit_amount NUMERIC(10,2) DEFAULT 0,
  deposit_paid BOOLEAN DEFAULT false,
  balance_paid BOOLEAN DEFAULT false,
  stage TEXT DEFAULT 'quote',
  assigned_to INTEGER REFERENCES people(id) ON DELETE SET NULL,
  due_date DATE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS job_tasks (
  id SERIAL PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  label TEXT NOT NULL,
  done BOOLEAN DEFAULT false,
  assigned_to INTEGER REFERENCES people(id) ON DELETE SET NULL,
  sort_order INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS job_activity (
  id SERIAL PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- New columns added incrementally
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='jobs' AND column_name='fitting_date') THEN
    ALTER TABLE jobs ADD COLUMN fitting_date DATE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='jobs' AND column_name='fab_date') THEN
    ALTER TABLE jobs ADD COLUMN fab_date DATE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='jobs' AND column_name='extras') THEN
    ALTER TABLE jobs ADD COLUMN extras TEXT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='jobs' AND column_name='customer_address') THEN
    ALTER TABLE jobs ADD COLUMN customer_address TEXT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='jobs' AND column_name='chassis_number') THEN
    ALTER TABLE jobs ADD COLUMN chassis_number TEXT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='jobs' AND column_name='archived') THEN
    ALTER TABLE jobs ADD COLUMN archived BOOLEAN DEFAULT false;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='job_tasks' AND column_name='done_at') THEN
    ALTER TABLE job_tasks ADD COLUMN done_at TIMESTAMPTZ;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS job_parts (
  id SERIAL PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  qty TEXT DEFAULT '1',
  part_number TEXT,
  supplier TEXT,
  ordered BOOLEAN DEFAULT false,
  arrived BOOLEAN DEFAULT false,
  sort_order INTEGER DEFAULT 0
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='jobs' AND column_name='model') THEN
    ALTER TABLE jobs ADD COLUMN model TEXT;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS galv_sends (
  id SERIAL PRIMARY KEY,
  sent_at TIMESTAMPTZ DEFAULT NOW(),
  items JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
  id BIGSERIAL PRIMARY KEY,
  name TEXT,
  page_path TEXT NOT NULL,
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 5000),
  screenshot_type TEXT CHECK (screenshot_type IN ('image/png','image/jpeg','image/webp')),
  screenshot BYTEA CHECK (octet_length(screenshot) <= 4194304),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','planned','done','declined')),
  reply TEXT CHECK (char_length(reply) <= 2000),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'feedback_status_created') THEN
    CREATE INDEX feedback_status_created ON feedback (status, created_at DESC);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','operative','driver')),
  person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='jobs' AND column_name='fitter_id') THEN
    ALTER TABLE jobs ADD COLUMN fitter_id INTEGER REFERENCES people(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS stock_items (
  id SERIAL PRIMARY KEY,
  label TEXT NOT NULL UNIQUE,
  part_number TEXT,
  supplier TEXT,
  on_hand INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stock_moves (
  id SERIAL PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES stock_items(id) ON DELETE CASCADE,
  change INTEGER NOT NULL,
  reason TEXT NOT NULL,
  job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  note TEXT,
  user_name TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE stock_moves DROP CONSTRAINT IF EXISTS stock_moves_reason_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_reason_check
  CHECK (reason IN ('book_in','use','return','adjust','write_off','found'));

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='job_parts' AND column_name='from_stock') THEN
    ALTER TABLE job_parts ADD COLUMN from_stock BOOLEAN NOT NULL DEFAULT false;
  END IF;
END $$;

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS jobs_updated_at ON jobs;
CREATE TRIGGER jobs_updated_at BEFORE UPDATE ON jobs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
