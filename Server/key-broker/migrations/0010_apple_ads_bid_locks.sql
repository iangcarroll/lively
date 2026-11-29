-- Serialize staff bid edits. Apple also allows a keyword to inherit its group's bid.
CREATE TABLE apple_ads_bid_locks (
  group_id INTEGER PRIMARY KEY,
  lease TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
