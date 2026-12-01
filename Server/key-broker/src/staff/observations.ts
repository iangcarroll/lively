import type { SignedTransaction } from "../appstore";
import { hash, INSTALL_ID, type Env } from "../broker";
import type { SubscriptionPurchaseV2 } from "../play";

export type Store = "apple" | "play";
/** A subscription's state as staff see it. `canceled` means auto-renew is off but the period is paid. */
export type Status = "active" | "trial" | "canceled" | "grace" | "billing" | "paused" | "pending" | "expired" | "refunded";

export const appleEvents: Record<string, string> = {
  SUBSCRIBED: "Subscribed", DID_RENEW: "Renewed", EXPIRED: "Expired",
  DID_FAIL_TO_RENEW: "Renewal failed", GRACE_PERIOD_EXPIRED: "Grace period ended",
  REFUND: "Refunded", REVOKE: "Revoked", REFUND_REVERSED: "Refund reversed",
  DID_CHANGE_RENEWAL_STATUS: "Renewal setting changed", OFFER_REDEEMED: "Offer redeemed",
  DID_CHANGE_RENEWAL_PREF: "Plan preference changed", RENEWAL_EXTENDED: "Renewal extended",
  PRICE_INCREASE: "Price increase", REFUND_DECLINED: "Refund declined", CONSUMPTION_REQUEST: "Refund requested",
  RENEWAL_EXTENSION: "Renewal extension",
};

const playStates: Record<string, [string, Status]> = {
  SUBSCRIPTION_STATE_ACTIVE: ["Active", "active"], SUBSCRIPTION_STATE_PENDING: ["Pending", "pending"],
  SUBSCRIPTION_STATE_PAUSED: ["Paused", "paused"], SUBSCRIPTION_STATE_IN_GRACE_PERIOD: ["In grace period", "grace"],
  SUBSCRIPTION_STATE_ON_HOLD: ["On hold", "billing"], SUBSCRIPTION_STATE_CANCELED: ["Canceled", "canceled"],
  SUBSCRIPTION_STATE_EXPIRED: ["Expired", "expired"],
  SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED: ["Pending purchase canceled", "expired"],
};

/** Real-time developer notification types, from Google's SubscriptionNotification reference. */
export const playNotifications: Record<number, string> = {
  1: "Recovered", 2: "Renewed", 3: "Canceled", 4: "Purchased", 5: "On hold", 6: "In grace period",
  7: "Restarted", 8: "Price change confirmed", 9: "Renewal deferred", 10: "Paused", 11: "Pause schedule changed",
  12: "Revoked", 13: "Expired", 17: "Items changed", 18: "Cancellation scheduled", 19: "Price change updated",
  20: "Pending purchase canceled", 22: "Price step-up consent updated",
};

export const referenceHash = (store: Store, reference: string) => hash(store === "apple" ? `apple-ads-subscription:${reference}` : `staff-order:play:${reference}`);

interface Latest {
  key: string; lookup: string | null; store: Store; product: string; label: string; status: Status | null;
  observed: number; end: number | null; reference: string | null; token: string | null; started: number | null;
}
interface Event {
  dedupe: string; label: string; detail: string | null; transaction: string | null; observed: number;
  amount?: number | null; currency?: string | null; trial?: boolean;
}

/**
 * Appends `event` to the subscription's timeline and updates its latest state
 * when the update is newer. With `onChange`, the event is only added when the
 * status differs from the one on file, so routine checks don't fill the timeline.
 */
async function record(env: Env, s: Latest, e: Event, onChange = false) {
  const db = env.DB;
  const amount = Number.isSafeInteger(e.amount) && e.amount! >= 0 && /^[A-Z]{3}$/.test(e.currency ?? "") ? e.amount! : null;
  const insert = `INSERT INTO subscription_events (subscription_key, dedupe, store, event, detail, product,
    transaction_ref, amount_milli, currency, trial, period_end_ms, occurred_ms)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, charged, CASE WHEN charged IS NULL THEN NULL ELSE ?9 END, ?10, ?11, ?12
    -- An order already charged on this subscription is never counted twice.
    FROM (SELECT CASE WHEN EXISTS (SELECT 1 FROM subscription_events WHERE subscription_key = ?1 AND transaction_ref = ?7
      AND amount_milli IS NOT NULL) THEN NULL ELSE ?8 END AS charged)
    -- The WHERE clause also keeps SQLite from reading ON CONFLICT as a join constraint.
    WHERE ${onChange ? `NOT EXISTS (SELECT 1 FROM subscription_observations WHERE subscription_key = ?1
      AND (status IS ?13 OR (status = 'refunded' AND ?13 = 'expired')))` : "true"}
    ON CONFLICT(dedupe) DO NOTHING`;
  const args = [s.key, e.dedupe, s.store, e.label, e.detail, s.product, e.transaction, amount,
    amount == null ? null : e.currency, Number(!!e.trial), s.end, e.observed];
  await db.batch([
    db.prepare(insert).bind(...args, ...(onChange ? [s.status] : [])),
    // SQLite evaluates every assignment against the row as it was, so `newer` compares to the old time.
    db.prepare(`INSERT INTO subscription_observations (subscription_key, lookup_hash, store, product, event,
      observed_ms, period_end_ms, reference, account_token, status, started_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(subscription_key) DO UPDATE SET
        lookup_hash = coalesce(excluded.lookup_hash, lookup_hash),
        reference = coalesce(excluded.reference, reference),
        account_token = coalesce(account_token, excluded.account_token),
        started_ms = coalesce(min(started_ms, excluded.started_ms), started_ms, excluded.started_ms),
        product = CASE WHEN excluded.observed_ms > observed_ms THEN excluded.product ELSE product END,
        event = CASE WHEN excluded.observed_ms > observed_ms THEN excluded.event ELSE event END,
        -- A refunded subscription stays refunded when Google later reports it expired.
        status = CASE WHEN excluded.observed_ms <= observed_ms OR (status = 'refunded' AND excluded.status = 'expired') THEN status
          ELSE coalesce(excluded.status, status) END,
        period_end_ms = CASE WHEN excluded.observed_ms > observed_ms THEN coalesce(excluded.period_end_ms, period_end_ms) ELSE period_end_ms END,
        observed_ms = max(observed_ms, excluded.observed_ms)`)
      .bind(s.key, s.lookup, s.store, s.product, s.label, s.observed, s.end, s.reference, s.token, s.status, s.started),
  ]);
}

function appleStatus(type: string, subtype: string | undefined, t: SignedTransaction): Status | null {
  const trial = t.price === 0 && t.offerType === 1;
  switch (type) {
    case "SUBSCRIBED": case "OFFER_REDEEMED": return trial ? "trial" : "active";
    case "DID_RENEW": case "REFUND_REVERSED": return "active";
    case "DID_CHANGE_RENEWAL_STATUS":
      return subtype === "AUTO_RENEW_DISABLED" ? "canceled" : subtype === "AUTO_RENEW_ENABLED" ? (trial ? "trial" : "active") : null;
    case "DID_FAIL_TO_RENEW": return subtype === "GRACE_PERIOD" ? "grace" : "billing";
    case "EXPIRED": case "GRACE_PERIOD_EXPIRED": return "expired";
    case "REFUND": case "REVOKE": return "refunded";
    default: return null;
  }
}

const words = (value: string) => value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, " ");

/** One signed App Store Server Notification V2 for a production subscription. */
export async function observeApple(env: Env, t: SignedTransaction, type: string, signedAt: number,
  subtype?: string, notificationUUID?: string) {
  if (t.environment !== "Production" || t.type !== "Auto-Renewable Subscription" || !Number.isSafeInteger(signedAt)) return;
  const key = await referenceHash("apple", t.originalTransactionId);
  // A plan change can charge immediately; other notifications only describe the subscription.
  const charge = type === "SUBSCRIBED" || type === "DID_RENEW" || (subtype === "UPGRADE" &&
    (type === "OFFER_REDEEMED" || type === "DID_CHANGE_RENEWAL_PREF"));
  const label = appleEvents[type] ?? words(type);
  await record(env, {
    key, lookup: key, store: "apple", product: t.productId, label, status: appleStatus(type, subtype, t),
    observed: signedAt, end: t.expiresDate ?? null, reference: t.originalTransactionId,
    token: INSTALL_ID.test(t.appAccountToken ?? "") ? t.appAccountToken!.toLowerCase() : null,
    started: t.originalPurchaseDate ?? null,
  }, {
    dedupe: "apple:" + (notificationUUID ?? [type, subtype, t.transactionId, signedAt].join(":")),
    label, detail: subtype ? words(subtype) : null, transaction: t.transactionId ?? null, observed: signedAt,
    amount: charge && t.inAppOwnershipType === "PURCHASED" ? t.price : null, currency: t.currency,
    trial: charge && t.price === 0 && t.offerType === 1,
  });
}

/** A notification-driven Play event; without one, only a change of state is added to the timeline. */
export interface PlayEvent {
  dedupe: string; label: string; detail?: string; observed: number; refunded?: boolean;
  amount?: number | null; currency?: string | null; trial?: boolean;
}

/** Google's current record of a production purchase, after a key check or a real-time notification. */
export async function observePlay(env: Env, purchase: SubscriptionPurchaseV2, tokenHash: string, now: number, event?: PlayEvent) {
  const state = purchase.subscriptionState ?? "";
  if (purchase.testPurchase || !Object.hasOwn(playStates, state)) return;
  const products = env.PLAY_PRODUCT_IDS.split(",").map(p => p.trim());
  const items = (purchase.lineItems ?? []).filter(item => item.productId && products.includes(item.productId));
  // A subscription may contain more than one line item after a plan change.
  const item = items.sort((a, b) => (Date.parse(b.expiryTime ?? "") || 0) - (Date.parse(a.expiryTime ?? "") || 0))[0];
  if (!item?.productId) return;
  const order = item.latestSuccessfulOrderId ?? purchase.latestOrderId ?? null;
  const lookup = order ? await referenceHash("play", order) : null;
  const [label, base] = playStates[state];
  const status: Status = event?.refunded ? "refunded" : base === "active" && item.offerPhase?.freeTrial ? "trial" : base;
  const account = purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? "";
  const observed = event?.observed ?? now;
  await record(env, {
    key: tokenHash, lookup, store: "play", product: item.productId, label: event?.refunded ? "Refunded" : label, status,
    observed, end: Date.parse(item.expiryTime ?? "") || null,
    // Renewals append "..N" to the first order ID, which identifies the subscription.
    reference: order?.replace(/\.\.\d+$/, "") ?? null,
    token: INSTALL_ID.test(account) ? account.toLowerCase() : null, started: Date.parse(purchase.startTime ?? "") || null,
  }, event ? {
    dedupe: event.dedupe, label: event.label, detail: event.detail ?? null, transaction: order, observed,
    amount: event.amount, currency: event.currency, trial: event.trial,
  } : {
    dedupe: `play:check:${tokenHash}:${now}`, label, detail: "Seen on a subscription check", transaction: order, observed,
  }, !event);
}
