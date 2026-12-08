import { insights, defaultFilter, type Insights, type InsightFilter } from "./insights";
import { WorkerEntrypoint } from "cloudflare:workers";
import type { AllowanceResult } from "../allowances";
import { paywallReport, type PaywallRow } from "./paywalls";
import { DAY_MS, type Platform } from "../app-usage";
import type { Env } from "../broker";
import { attributionHash } from "../apple-ads";
import { INSTALL_ID } from "../broker";
import { referenceHash, type Status, type Store } from "./observations";

/** The latest state of one subscription. */
export interface Subscription {
  key: string;
  store: Store;
  product: string | null;
  event: string;
  /** `unknown` for records imported before statuses were kept. A paid-through status past its period end reads `expired`. */
  status: Status | "unknown";
  observed_ms: number;
  period_end_ms: number | null;
  started_ms: number | null;
  /** App Store original transaction ID, or the Google Play order ID without its renewal suffix. */
  reference: string | null;
  /**
   * The app account token (obfuscated account ID on Play) the app attached:
   * a paywall experiment reference or the Apple Ads attribution ID. Not a Lively account.
   */
  account_token: string | null;
  /** Verified charges on the timeline, per currency, in thousandths of a unit. */
  charges: Record<string, number>;
}

export interface SubscriptionEvent {
  event: string;
  detail: string | null;
  product: string | null;
  transaction_ref: string | null;
  amount_milli: number | null;
  currency: string | null;
  trial: number;
  period_end_ms: number | null;
  occurred_ms: number;
}

export interface SubscriptionFilter { store: Store | null; status: Status | "unknown" | null; page: number }
export interface SubscriptionList {
  filter: SubscriptionFilter;
  rows: Subscription[];
  total: number;
  pageSize: number;
  /** Subscriptions per status for the selected store, ignoring the status filter. */
  counts: Partial<Record<Status | "unknown", number>>;
}
export interface Timeline { subscription: Subscription; events: SubscriptionEvent[]; related: Subscription[] }

export const PAGE_SIZE = 50;
const statusSQL = `CASE WHEN status IN ('active','trial','canceled','grace') AND period_end_ms < ?1 THEN 'expired'
  ELSE coalesce(status, 'unknown') END`;
const subscriptionFields = `subscription_key AS key, store, product, event, ${statusSQL} AS status, observed_ms,
  period_end_ms, started_ms, reference, account_token`;

export interface Account {
  id: string;
  email: string;
  created_at: number;
  free_pro: number;
  apple: number;
  google: number;
  apple_email_disabled: number;
  sessions: number;
}

export interface Usage {
  dau: number;
  wau: number;
  mau: number;
  days: { day: string; count: number }[];
  today: { platform: Platform; installs: number; opens: number; closes: number; seconds: number }[];
}

export interface Overview {
  insights: Insights;
  allowances: AllowanceResult[];
  paywalls: PaywallRow[];
  paywallFollowUp: PaywallRow[];
  usage: Usage;
  accounts: number;
  activeSubscriptions: number;
  adDays: { day: string; count: number }[];
  grants: number;
  stores: { store: Store; count: number }[];
  days: { day: string; count: number }[];
  ads: { keyword: string; installs: number; paid: number }[];
  now: number;
}


// Only this named service binding can read these projections. The staff web
// Worker has neither a SQL binding nor any of the broker's provider secrets.
export class StaffReports extends WorkerEntrypoint<Env> {
  async overview(filter: InsightFilter = defaultFilter): Promise<Overview> {
    const now = Date.now();
    const epochDay = Math.floor(now / DAY_MS);
    const today = epochDay * DAY_MS;
    const start = today - 13 * DAY_MS;
    const db = this.env.DB;
    const [accounts, stores, daily, ads, active, usageDays, platforms, adDays, subscriptions] = await db.batch<Record<string, unknown>>([
      db.prepare("SELECT count(*) AS accounts, count(CASE WHEN free_pro = 1 THEN 1 END) AS grants FROM users"),
      db.prepare("SELECT store, count(*) AS count FROM subscription_observations GROUP BY store"),
      db.prepare(`SELECT date(created_at, 'unixepoch') AS day, count(*) AS count FROM users
        WHERE created_at BETWEEN ? AND ? GROUP BY day`).bind(start / 1000, Math.floor(now / 1000)),
      db.prepare(`SELECT coalesce(keyword, 'Keyword ' || keyword_id, 'Unreported keyword') AS keyword, sum(installs) AS installs,
        sum(paid_subscriptions) AS paid FROM apple_ads_keyword_conversions
        WHERE install_cohort_utc >= ? AND install_cohort_utc <= ?
        GROUP BY apple_ads_keyword_conversions.keyword, CASE WHEN keyword IS NULL THEN keyword_id END
        ORDER BY installs DESC, keyword LIMIT 5`)
        .bind(isoDay(start), isoDay(now)),
      db.prepare(`SELECT count(DISTINCT CASE WHEN day = ?1 THEN install_hash END) AS dau,
        count(DISTINCT CASE WHEN day >= ?1 - 6 THEN install_hash END) AS wau,
        count(DISTINCT install_hash) AS mau FROM app_usage_days WHERE day BETWEEN ?1 - 29 AND ?1`).bind(epochDay),
      db.prepare(`SELECT day, count(DISTINCT install_hash) AS count FROM app_usage_days
        WHERE day BETWEEN ?1 - 13 AND ?1 GROUP BY day`).bind(epochDay),
      db.prepare(`SELECT platform, count(*) AS installs, sum(opens) AS opens, sum(closes) AS closes,
        sum(seconds) AS seconds FROM app_usage_days WHERE day = ? GROUP BY platform`).bind(epochDay),
      db.prepare(`SELECT date(received_at,'unixepoch') day,count(*) count FROM apple_ads_installs
        WHERE received_at BETWEEN ? AND ? GROUP BY day`).bind(start / 1000, Math.floor(now / 1000)),
      db.prepare(`SELECT count(*) n FROM subscription_observations WHERE (${statusSQL})='active'`).bind(now),
    ]);
    const adCounts = new Map(adDays.results.map(row => [row.day, Number(row.count)]));
    const counts = new Map(daily.results.map(row => [row.day, Number(row.count)]));
    const days = Array.from({ length: 14 }, (_, i) => {
      const day = isoDay(start + i * DAY_MS);
      return { day, count: counts.get(day) ?? 0 };
    });
    const usageCounts = new Map(usageDays.results.map(row => [isoDay(Number(row.day) * DAY_MS), Number(row.count)]));
    const { dau, wau, mau } = active.results[0];
    return {
      insights: await insights(db, now, filter),
      allowances: (await db.prepare("SELECT * FROM allowance_results ORDER BY experiment,tier,arm").all<AllowanceResult>()).results,
      paywalls: await paywallReport(db, now),
      paywallFollowUp: await paywallReport(db, now, 60),
      usage: {
        dau: Number(dau), wau: Number(wau), mau: Number(mau),
        days: days.map(({ day }) => ({ day, count: usageCounts.get(day) ?? 0 })),
        today: platforms.results.map(row => ({
          platform: row.platform as Platform, installs: Number(row.installs), opens: Number(row.opens),
          closes: Number(row.closes), seconds: Number(row.seconds),
        })),
      },
      adDays: days.map(({ day }) => ({ day, count: adCounts.get(day) ?? 0 })),
      activeSubscriptions: Number(subscriptions.results[0].n),
      accounts: Number(accounts.results[0].accounts),
      grants: Number(accounts.results[0].grants),
      stores: stores.results.map(r => ({ store: r.store as Store, count: Number(r.count) })),
      ads: ads.results.map(r => ({ keyword: String(r.keyword), installs: Number(r.installs), paid: Number(r.paid) })),
      days,
      now,
    };
  }

  async account(query: string): Promise<Account | null> {
    const key = query.trim().toLowerCase();
    if (!key || key.length > 254) return null;
    return this.env.DB.prepare(`SELECT id, email, created_at, free_pro, apple_sub IS NOT NULL AS apple,
      google_sub IS NOT NULL AS google, apple_email_disabled,
      (SELECT count(*) FROM sessions WHERE user_id = users.id AND expires_at > unixepoch()) AS sessions
      FROM users WHERE id = ?1 OR email = ?1 LIMIT 1`).bind(key).first<Account>();
  }

  /** One page of subscriptions, most recently updated first. */
  async subscriptions(filter: SubscriptionFilter): Promise<SubscriptionList> {
    const db = this.env.DB;
    const now = Date.now();
    const page = Math.max(1, Math.min(10_000, Math.floor(filter.page) || 1));
    const where = "(?2 IS NULL OR store = ?2)";
    const [rows, counts] = await db.batch<Record<string, unknown>>([
      db.prepare(`SELECT ${subscriptionFields} FROM subscription_observations WHERE ${where}
        AND (?3 IS NULL OR ${statusSQL} = ?3) ORDER BY observed_ms DESC, subscription_key LIMIT ?4 OFFSET ?5`)
        .bind(now, filter.store, filter.status, PAGE_SIZE, (page - 1) * PAGE_SIZE),
      db.prepare(`SELECT ${statusSQL} AS status, count(*) AS count FROM subscription_observations
        WHERE ${where} GROUP BY 1`).bind(now, filter.store),
    ]);
    const byStatus = Object.fromEntries(counts.results.map(r => [r.status, Number(r.count)]));
    return {
      filter: { ...filter, page },
      rows: await this.withCharges(rows.results as unknown as Subscription[]),
      total: filter.status ? byStatus[filter.status] ?? 0 : (Object.values(byStatus) as number[]).reduce((n, c) => n + c, 0),
      pageSize: PAGE_SIZE,
      counts: byStatus,
    };
  }

  /**
   * Subscriptions matching a pasted App Store transaction ID (original or any
   * later one), Google Play order ID (with or without its renewal suffix), or
   * app account token. A token also finds purchases made through a paywall
   * experiment by the same attribution ID. Older records are found by their reference hash.
   */
  async findSubscriptions(query: string): Promise<Subscription[]> {
    const value = query.trim();
    let match: string, args: unknown[];
    if (INSTALL_ID.test(value)) {
      match = `account_token = ?2 OR account_token IN (SELECT reference FROM paywall_cohort WHERE install_hash = ?3)`;
      args = [value.toLowerCase(), await attributionHash(value)];
    } else if (/^\d{1,32}$/.test(value)) {
      match = `reference = ?2 OR lookup_hash = ?3 OR subscription_key IN
        (SELECT subscription_key FROM subscription_events WHERE transaction_ref = ?2)`;
      args = [value, await referenceHash("apple", value)];
    } else if (/^GPA\.[0-9-]+(?:\.\.\d+)?$/i.test(value) && value.length <= 64) {
      const order = value.toUpperCase();
      match = `reference = ?2 OR lookup_hash = ?3 OR subscription_key IN
        (SELECT subscription_key FROM subscription_events WHERE transaction_ref = ?4)`;
      args = [order.replace(/\.\.\d+$/, ""), await referenceHash("play", order), order];
    } else return [];
    const rows = await this.env.DB.prepare(`SELECT ${subscriptionFields} FROM subscription_observations
      WHERE ${match} ORDER BY observed_ms DESC LIMIT 50`).bind(Date.now(), ...args).all<Subscription>();
    return this.withCharges(rows.results);
  }

  /** The first subscription matching a store reference. */
  async subscription(reference: string): Promise<Subscription | null> {
    return (await this.findSubscriptions(reference))[0] ?? null;
  }

  /** A subscription with its events, newest first, and others with the same app account token. */
  async timeline(key: string): Promise<Timeline | null> {
    if (!/^[0-9a-f]{32}$/.test(key)) return null;
    const db = this.env.DB;
    const now = Date.now();
    const subscription = await db.prepare(`SELECT ${subscriptionFields} FROM subscription_observations
      WHERE subscription_key = ?2`).bind(now, key).first<Subscription>();
    if (!subscription) return null;
    const [events, related] = await db.batch<Record<string, unknown>>([
      db.prepare(`SELECT event, detail, product, transaction_ref, amount_milli, currency, trial, period_end_ms, occurred_ms
        FROM subscription_events WHERE subscription_key = ? ORDER BY occurred_ms DESC, id DESC LIMIT 500`).bind(key),
      db.prepare(`SELECT ${subscriptionFields} FROM subscription_observations WHERE account_token = ?2 AND subscription_key != ?3
        ORDER BY observed_ms DESC LIMIT 20`).bind(now, subscription.account_token, key),
    ]);
    const [withCharges, ...others] = await this.withCharges([subscription, ...related.results as unknown as Subscription[]]);
    return { subscription: withCharges, events: events.results as unknown as SubscriptionEvent[], related: others };
  }

  private async withCharges(rows: Subscription[]): Promise<Subscription[]> {
    if (!rows.length) return rows;
    const charges = await this.env.DB.prepare(`SELECT subscription_key AS key, currency, sum(amount_milli) AS total
      FROM subscription_events WHERE subscription_key IN (SELECT value FROM json_each(?)) AND amount_milli > 0
      GROUP BY 1, 2`).bind(JSON.stringify(rows.map(r => r.key))).all<{ key: string; currency: string; total: number }>();
    return rows.map(row => ({ ...row, charges: Object.fromEntries(charges.results
      .filter(c => c.key === row.key).map(c => [c.currency, Number(c.total)])) }));
  }
}

function isoDay(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}
