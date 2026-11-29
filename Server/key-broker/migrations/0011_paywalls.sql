-- Configuration lives in D1. New runs get new immutable offerings and cohorts.
CREATE TABLE paywall_experiments (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK(state IN ('paused','running','rollout','ended')),
  winner TEXT CHECK(winner IN ('A','B','C')),
  platform TEXT NOT NULL CHECK(platform IN ('all','ios','android','macos')),
  placement TEXT NOT NULL CHECK(placement IN ('all','settings','limit')),
  keyword_id INTEGER,
  offerings TEXT NOT NULL CHECK(json_valid(offerings)),
  a INTEGER NOT NULL CHECK(a BETWEEN 1 AND 100),
  b INTEGER NOT NULL CHECK(b BETWEEN 1 AND 100),
  c INTEGER NOT NULL CHECK(c BETWEEN 1 AND 100),
  revision INTEGER NOT NULL DEFAULT 1,
  created_ms INTEGER NOT NULL,
  CHECK(state!='rollout' OR winner IS NOT NULL)
);
INSERT INTO paywall_experiments(id,state,platform,placement,offerings,a,b,c,created_ms)
VALUES('plans-v1','paused','all','all','{"A":["yearly","monthly"],"B":["yearly_trial","monthly"],"C":["yearly_trial","weekly"]}',1,1,1,0);

-- One immutable assignment per installation per offering experiment.
CREATE TABLE paywall_cohort (
  reference TEXT PRIMARY KEY,
  experiment TEXT NOT NULL REFERENCES paywall_experiments(id),
  install_hash TEXT NOT NULL,
  platform TEXT NOT NULL,
  variant TEXT NOT NULL CHECK (variant IN ('A','B','C')),
  reserved_ms INTEGER NOT NULL,
  enrolled_ms INTEGER,
  storefront_currency TEXT,
  placement TEXT NOT NULL,
  viewed INTEGER NOT NULL DEFAULT 0,
  checkout INTEGER NOT NULL DEFAULT 0,
  UNIQUE (install_hash, experiment)
);

-- Google can identify a license tester on a verified purchase after enrollment.
CREATE TABLE paywall_play_test_installs (install_hash TEXT PRIMARY KEY);

-- Only store-verified events enter this table. A retry or renewal observation
-- of the same order must never add another payment.
CREATE TABLE paywall_orders (
  order_hash TEXT PRIMARY KEY,
  reference TEXT NOT NULL REFERENCES paywall_cohort(reference),
  product TEXT NOT NULL,
  purchased_ms INTEGER NOT NULL,
  trial INTEGER NOT NULL,
  amount_milli INTEGER NOT NULL,
  currency TEXT
);
CREATE INDEX paywall_orders_install ON paywall_orders(reference, purchased_ms);

-- First observed adverse lifecycle event per assigned install and type.
CREATE TABLE paywall_lifecycle (
  reference TEXT NOT NULL REFERENCES paywall_cohort(reference),
  kind TEXT NOT NULL CHECK(kind IN ('canceled','billing','refund','expired')),
  occurred_ms INTEGER NOT NULL,
  PRIMARY KEY(reference,kind)
);
