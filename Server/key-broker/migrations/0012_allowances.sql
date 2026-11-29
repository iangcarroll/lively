-- Short-lived reservations cap aggregate provider time across concurrent connections.
CREATE TABLE listening_grants (
  id TEXT PRIMARY KEY, day INTEGER NOT NULL, install_hash TEXT NOT NULL,
  user_hash TEXT, seconds INTEGER NOT NULL CHECK(seconds>0)
);
CREATE INDEX listening_device_day ON listening_grants(day,install_hash);
CREATE INDEX listening_account_day ON listening_grants(day,user_hash);

-- Only actual free listening requests enter the experiment denominator.
CREATE TABLE allowance_cohorts (
  experiment TEXT NOT NULL, arm TEXT NOT NULL, tier TEXT NOT NULL,
  subject TEXT NOT NULL, minutes INTEGER NOT NULL, reached_limit INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(experiment,tier,subject)
);
CREATE VIEW allowance_results AS SELECT experiment,arm,tier,minutes,
  count(*) AS listeners,sum(reached_limit) AS reached_limit
  FROM allowance_cohorts GROUP BY experiment,arm,tier,minutes;

CREATE TABLE allowance_settings (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  revision INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 0,
  id TEXT NOT NULL DEFAULT '', percent INTEGER NOT NULL DEFAULT 50,
  signed_out_minutes INTEGER, signed_in_minutes INTEGER
);
INSERT INTO allowance_settings(singleton) VALUES(1);
