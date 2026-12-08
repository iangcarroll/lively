-- Keep the original seven-column table writable by the previous Worker during rollout.
CREATE TABLE ios_crash_details (
  install_hash TEXT NOT NULL, report TEXT NOT NULL,
  termination TEXT, exception_code TEXT, os_build TEXT, stack TEXT NOT NULL,
  PRIMARY KEY (install_hash, report),
  FOREIGN KEY (install_hash, report) REFERENCES ios_crashes(install_hash, report) ON DELETE CASCADE
) WITHOUT ROWID;
