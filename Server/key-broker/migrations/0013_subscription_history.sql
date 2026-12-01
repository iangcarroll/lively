-- Staff subscription history. subscription_observations stays the latest state
-- per subscription; subscription_events is its append-only timeline. Support
-- staff see store references (App Store transaction IDs, Google Play order
-- IDs) and the purchase's app account token: the paywall reference or Apple
-- Ads attribution ID the app attached (obfuscated account ID on Play).
-- Purchase tokens and signed receipts are still never stored. Both tables are kept for the life of the subscription.
ALTER TABLE subscription_observations ADD COLUMN reference TEXT;
ALTER TABLE subscription_observations ADD COLUMN account_token TEXT;
ALTER TABLE subscription_observations ADD COLUMN status TEXT;
ALTER TABLE subscription_observations ADD COLUMN started_ms INTEGER;
CREATE INDEX subscription_reference ON subscription_observations (reference);
CREATE INDEX subscription_account_token ON subscription_observations (account_token);

UPDATE subscription_observations SET status = CASE event
  WHEN 'Subscribed' THEN 'active' WHEN 'Renewed' THEN 'active' WHEN 'Offer redeemed' THEN 'active'
  WHEN 'Refund reversed' THEN 'active' WHEN 'Active' THEN 'active'
  WHEN 'Renewal failed' THEN 'billing' WHEN 'On hold' THEN 'billing' WHEN 'In grace period' THEN 'grace'
  WHEN 'Expired' THEN 'expired' WHEN 'Grace period ended' THEN 'expired'
  WHEN 'Refunded' THEN 'refunded' WHEN 'Revoked' THEN 'refunded'
  WHEN 'Canceled' THEN 'canceled' WHEN 'Paused' THEN 'paused' WHEN 'Pending' THEN 'pending' END;

CREATE TABLE subscription_events (
  id INTEGER PRIMARY KEY,
  subscription_key TEXT NOT NULL,
  -- A retried store notification must not add a second event.
  dedupe TEXT NOT NULL UNIQUE,
  store TEXT NOT NULL CHECK (store IN ('apple', 'play')),
  event TEXT NOT NULL,
  detail TEXT,
  product TEXT,
  -- App Store transaction ID or Google Play order ID of this event.
  transaction_ref TEXT,
  -- Only set on a verified charge, in thousandths of the currency unit.
  amount_milli INTEGER,
  currency TEXT,
  trial INTEGER NOT NULL DEFAULT 0,
  period_end_ms INTEGER,
  occurred_ms INTEGER NOT NULL
);
CREATE INDEX subscription_events_timeline ON subscription_events (subscription_key, occurred_ms DESC, id DESC);
CREATE INDEX subscription_events_transaction ON subscription_events (transaction_ref);

-- Records on file before this migration start their timeline with their last known state.
INSERT INTO subscription_events (subscription_key, dedupe, store, event, detail, product, period_end_ms, occurred_ms)
SELECT subscription_key, 'seed:' || subscription_key, store, event, 'Last state on file before history began',
  product, period_end_ms, observed_ms FROM subscription_observations;
