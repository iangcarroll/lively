import { DAY_MS } from "../app-usage";
import type { Variant } from "../offerings";

export interface PaywallRow {
  experiment: string;
  segment: string;
  variant: Variant;
  plans: string;
  enrolled: number;
  views: number;
  checkouts: number;
  trials: number;
  matureTrials: number;
  convertedTrials: number;
  mature: number;
  paid: number;
  repeatPayers: number;
  canceled: number;
  billing: number;
  refund: number;
  expired: number;
  gross: Record<string, number>;
}

const segments = `SELECT c.*, json_extract(e.offerings, '$.' || c.variant) AS plans, CASE WHEN i.install_hash IS NULL THEN 'No attributed keyword'
  WHEN i.keyword_id IS NULL THEN 'Apple Ads · keyword unreported'
  ELSE 'Apple Ads · ' || coalesce(k.keyword, 'Keyword ' || i.keyword_id) ||
    coalesce(' (' || k.match_type || ')', '') END AS keyword
  FROM paywall_cohort c JOIN paywall_experiments e ON e.id=c.experiment LEFT JOIN apple_ads_installs i ON i.install_hash=c.install_hash AND c.platform='ios'
  LEFT JOIN apple_ads_keywords k ON k.campaign_id=i.campaign_id AND k.ad_group_id=i.ad_group_id AND k.keyword_id=i.keyword_id
  WHERE c.enrolled_ms IS NOT NULL AND (c.platform!='android' OR NOT EXISTS
    (SELECT 1 FROM paywall_play_test_installs t WHERE t.install_hash=c.install_hash))`;

// Aggregate in D1 before returning rows. A 14-day cohort gives a seven-day
// trial time to convert and gives a weekly subscriber time to renew.
export async function paywallReport(db: D1Database, now: number, days: 14 | 60 = 14): Promise<PaywallRow[]> {
  const horizon = days * DAY_MS;
  const scopes = `scopes AS (SELECT bucket.value AS segment, i.*
    FROM installs i, json_each(json_array('All installs', platform, 'Placement · ' || placement,
      CASE WHEN platform='ios' THEN keyword END, 'Currency · ' || storefront_currency,
      CASE WHEN platform='ios' AND keyword LIKE 'Apple Ads · %' THEN keyword || ' · ' || storefront_currency END)) bucket
    WHERE bucket.value IS NOT NULL)`;
  const [counts, gross] = await db.batch<Record<string, unknown>>([
    db.prepare(`WITH base AS (${segments}), installs AS (
      SELECT b.*, coalesce(max(o.trial),0) AS trial, coalesce(max(o.amount_milli>0),0) AS paid, count(CASE WHEN o.amount_milli>0 THEN 1 END) AS charges
      FROM base b LEFT JOIN paywall_orders o ON o.reference=b.reference AND o.purchased_ms<b.enrolled_ms+?1
      AND o.purchased_ms<=?2 GROUP BY b.reference
    ), ${scopes}
    SELECT experiment,segment,variant,plans,count(*) AS enrolled,sum(viewed) AS views,sum(checkout) AS checkouts,sum(trial) AS trials,
      sum((charges>=2)*(enrolled_ms<=?2-?1)) AS repeatPayers,
      ${(["canceled","billing","refund","expired"] as const).map(kind =>
        `sum((enrolled_ms<=?2-?1) * EXISTS(SELECT 1 FROM paywall_lifecycle l WHERE l.reference=scopes.reference
          AND l.kind='${kind}' AND l.occurred_ms<enrolled_ms+?1)) AS ${kind}`).join(",")},
      sum(trial*(enrolled_ms<=?2-?1)) AS matureTrials, sum(paid*trial*(enrolled_ms<=?2-?1)) AS convertedTrials,
      sum(enrolled_ms<=?2-?1) AS mature,sum(paid*(enrolled_ms<=?2-?1)) AS paid
      FROM scopes WHERE ?3=14 OR enrolled_ms<=?2-?1 GROUP BY experiment,segment,variant ORDER BY segment,variant`).bind(horizon, now, days),
    db.prepare(`WITH installs AS (${segments}), ${scopes}
      SELECT experiment,segment,variant,currency,sum(amount_milli) AS amount FROM scopes c
      JOIN paywall_orders o USING (reference) WHERE c.enrolled_ms<=?2-?1
      AND o.purchased_ms<c.enrolled_ms+?1 AND o.amount_milli>0 GROUP BY experiment,segment,variant,currency`).bind(horizon, now),
  ]);
  const rows = counts.results.map(row => ({ ...row, gross: {} }) as unknown as PaywallRow);
  const index = new Map(rows.map(row => [JSON.stringify([row.experiment, row.segment, row.variant]), row]));
  for (const row of gross.results) {
    const entry = index.get(JSON.stringify([row.experiment, row.segment, row.variant]));
    if (entry) entry.gross[String(row.currency)] = Number(row.amount) / 1000;
  }
  return rows;
}

// Use non-overlap of conservative 99% Wilson intervals across all three arms
// for a descriptive lead. Repeated looks and keyword cuts are exploratory.
export function paidLeader(rows: PaywallRow[]): Variant | null {
  if (rows.length !== 3 || rows.some(row => !row.mature)) return null;
  const intervals = rows.map(({ variant, mature: n, paid }) => {
    const z = 2.576, p = paid / n, denom = 1 + z * z / n;
    const center = (p + z * z / (2 * n)) / denom;
    const margin = z / denom * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
    return { variant, low: center - margin, high: center + margin };
  }).sort((a,b) => b.low - a.low);
  return intervals[0].low > Math.max(intervals[1].high, intervals[2].high) ? intervals[0].variant : null;
}


// Compare gross per assigned install in a single enrollment currency. Every
// mature nonpayer is in the denominator. Currency changes and ties suppress
// the ranking; the observed revenue leader is a descriptive point estimate.
export function revenueLeader(rows: PaywallRow[], currency: string): Variant | null {
  if (rows.length !== 3 || rows.some(r => !r.mature || Object.keys(r.gross).some(ccy => ccy !== currency))) return null;
  const ranked = rows.map(r => ({ variant: r.variant, value: (r.gross[currency] ?? 0) / r.mature }))
    .sort((a,b) => b.value-a.value);
  return ranked[0].value > ranked[1].value ? ranked[0].variant : null;
}
