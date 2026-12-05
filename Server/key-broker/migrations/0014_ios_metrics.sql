-- Cumulative client counters, replayed after offline use. Only an allowlisted
-- action and an opaque install hash are stored. UTC cohorts survive upgrades.
CREATE TABLE ios_action_days (
  day INTEGER NOT NULL, build TEXT NOT NULL, install_hash TEXT NOT NULL,
  cohort INTEGER NOT NULL, onboarded INTEGER NOT NULL,
  mode TEXT NOT NULL, action TEXT NOT NULL, total INTEGER NOT NULL,
  PRIMARY KEY(day, build, install_hash, mode, action)
) WITHOUT ROWID;
CREATE INDEX ios_action_cohort ON ios_action_days(cohort, install_hash);
ALTER TABLE apple_ads_subscriptions ADD COLUMN first_trial_at INTEGER;
CREATE TABLE broker_outcomes (
  day INTEGER NOT NULL, route TEXT NOT NULL, build TEXT NOT NULL, client TEXT NOT NULL,
  status INTEGER NOT NULL, reason TEXT NOT NULL, requests INTEGER NOT NULL, last_ms INTEGER NOT NULL,
  PRIMARY KEY(day,route,build,client,status,reason)
) WITHOUT ROWID;
CREATE INDEX broker_outcome_client ON broker_outcomes(route,client,last_ms);
CREATE TABLE ios_crashes (
  day INTEGER NOT NULL, install_hash TEXT NOT NULL, report TEXT NOT NULL,
  build TEXT NOT NULL, signal INTEGER NOT NULL, exception INTEGER NOT NULL, frames TEXT NOT NULL,
  PRIMARY KEY(install_hash, report)
) WITHOUT ROWID;
CREATE INDEX ios_crash_day ON ios_crashes(day);
