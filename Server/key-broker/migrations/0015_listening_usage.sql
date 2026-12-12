-- Older keys have no per-key Soniox reference. Leave those reservations
-- charged until the normal UTC reset. Only successful mints acquire a region.
ALTER TABLE listening_grants ADD COLUMN region TEXT;
ALTER TABLE listening_grants ADD COLUMN issued_ms INTEGER;
ALTER TABLE listening_grants ADD COLUMN expires_ms INTEGER;
ALTER TABLE listening_grants ADD COLUMN checked_ms INTEGER;
ALTER TABLE listening_grants ADD COLUMN used_seconds INTEGER CHECK(used_seconds BETWEEN 0 AND seconds);
ALTER TABLE listening_grants ADD COLUMN unreported INTEGER NOT NULL DEFAULT 0 CHECK(unreported IN (0,1));
