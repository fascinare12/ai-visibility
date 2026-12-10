CREATE TABLE IF NOT EXISTS brands (
  id SERIAL PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  website TEXT,
  profile JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The brand itself (is_self) and each competitor it is ranked against.
CREATE TABLE IF NOT EXISTS entities (
  id SERIAL PRIMARY KEY,
  brand_id INT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  aliases JSONB NOT NULL DEFAULT '[]',
  domains JSONB NOT NULL DEFAULT '[]',
  is_self BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (brand_id, name)
);

-- A report plan: one business question, one market.
CREATE TABLE IF NOT EXISTS reports (
  id SERIAL PRIMARY KEY,
  brand_id INT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  question TEXT,
  country TEXT NOT NULL DEFAULT 'US',
  language TEXT NOT NULL DEFAULT 'en',
  UNIQUE (brand_id, slug)
);

CREATE TABLE IF NOT EXISTS topics (
  id SERIAL PRIMARY KEY,
  report_id INT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INT NOT NULL DEFAULT 0,
  UNIQUE (report_id, name)
);

-- Prompt text is immutable so runs stay comparable over time.
-- To change a prompt, retire it (active = false) and add a new one.
-- tier: 1 = pulse, 2 = standard, 3 = full. A run of size N uses tier <= N.
CREATE TABLE IF NOT EXISTS prompts (
  id SERIAL PRIMARY KEY,
  topic_id INT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'neutral',
  tier INT NOT NULL DEFAULT 3,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (topic_id, text)
);

CREATE TABLE IF NOT EXISTS runs (
  id SERIAL PRIMARY KEY,
  report_id INT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  size TEXT NOT NULL,
  engines JSONB NOT NULL,
  repeats INT NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'running',
  est_cost_usd NUMERIC,
  note TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS answers (
  id SERIAL PRIMARY KEY,
  run_id INT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  prompt_id INT NOT NULL REFERENCES prompts(id),
  engine TEXT NOT NULL,
  model TEXT,
  repeat_idx INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  text TEXT,
  raw JSONB,
  input_tokens INT,
  output_tokens INT,
  searches INT,
  cost_usd NUMERIC,
  latency_ms INT,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (run_id, prompt_id, engine, repeat_idx)
);

-- cited = the engine attached this source to its answer; otherwise it was only read.
CREATE TABLE IF NOT EXISTS answer_sources (
  id SERIAL PRIMARY KEY,
  answer_id INT NOT NULL REFERENCES answers(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  domain TEXT NOT NULL,
  title TEXT,
  cited BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS answer_mentions (
  id SERIAL PRIMARY KEY,
  answer_id INT NOT NULL REFERENCES answers(id) ON DELETE CASCADE,
  entity_id INT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  count INT NOT NULL,
  first_pos INT NOT NULL,
  UNIQUE (answer_id, entity_id)
);

-- AI-read scoring of an answer that names the brand: portrayal, and each
-- claim checked against the brand's verified-facts sheet.
CREATE TABLE IF NOT EXISTS answer_assessments (
  id SERIAL PRIMARY KEY,
  answer_id INT NOT NULL UNIQUE REFERENCES answers(id) ON DELETE CASCADE,
  sentiment TEXT NOT NULL,
  sentiment_reason TEXT,
  claims JSONB NOT NULL DEFAULT '[]',
  facts_count INT NOT NULL DEFAULT 0,
  model TEXT,
  cost_usd NUMERIC,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A brand being set up: the research and proposed profile awaiting review.
CREATE TABLE IF NOT EXISTS brand_drafts (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  website TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'researching',
  brief TEXT,
  proposal JSONB,
  error TEXT,
  cost_usd NUMERIC,
  brand_slug TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A written read-out of one run: headline, summary, findings with evidence.
CREATE TABLE IF NOT EXISTS analyses (
  id SERIAL PRIMARY KEY,
  brand_id INT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  report_id INT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  run_id INT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  content JSONB NOT NULL,
  model TEXT,
  cost_usd NUMERIC,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Things to do about what a run found. source: 'analysis' or 'manual'.
-- status: open, in_progress, done, dismissed.
CREATE TABLE IF NOT EXISTS actions (
  id SERIAL PRIMARY KEY,
  brand_id INT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  report_id INT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  run_id INT REFERENCES runs(id) ON DELETE SET NULL,
  analysis_id INT REFERENCES analyses(id) ON DELETE SET NULL,
  position INT NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'other',
  priority TEXT NOT NULL DEFAULT 'medium',
  why TEXT,
  how TEXT,
  target TEXT,
  evidence JSONB NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open',
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'analysis',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Monthly business totals per label (search term, campaign, lead source or
-- product line), optionally mapped to a report topic. Totals only.
CREATE TABLE IF NOT EXISTS outcomes (
  id SERIAL PRIMARY KEY,
  brand_id INT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  period TEXT NOT NULL,
  label TEXT NOT NULL,
  topic_name TEXT,
  spend NUMERIC,
  clicks NUMERIC,
  leads NUMERIC,
  quotes NUMERIC,
  quote_value NUMERIC,
  orders NUMERIC,
  order_value NUMERIC,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (brand_id, source, period, label)
);

-- Text of the brand's own website pages, kept so claims can be checked against it.
CREATE TABLE IF NOT EXISTS site_pages (
  id SERIAL PRIMARY KEY,
  brand_id INT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  title TEXT,
  text TEXT NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- What the website says about each distinct claim the engines made.
-- verdict: matches, conflicts, not_found.
CREATE TABLE IF NOT EXISTS claim_checks (
  id SERIAL PRIMARY KEY,
  brand_id INT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  claim_key TEXT NOT NULL,
  claim TEXT NOT NULL,
  verdict TEXT NOT NULL,
  url TEXT,
  quote TEXT,
  note TEXT,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (brand_id, claim_key)
);

-- View-only links to one brand's report pages. Turned off by setting revoked_at.
CREATE TABLE IF NOT EXISTS share_links (
  id SERIAL PRIMARY KEY,
  brand_id INT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  token TEXT UNIQUE NOT NULL,
  label TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ
);

-- What kind of website each cited domain is, for sites that belong to neither
-- the brand nor a listed competitor. kind: see KINDS in src/sitetypes.js.
CREATE TABLE IF NOT EXISTS site_kinds (
  id SERIAL PRIMARY KEY,
  brand_id INT NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  kind TEXT NOT NULL,
  company TEXT,
  sorted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (brand_id, domain)
);
