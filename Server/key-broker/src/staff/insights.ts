import { DAY_MS } from "../app-usage";
import type { actions } from "../ios-metrics";

export interface InsightFilter {
  days: 7 | 14 | 30;
  source: "all" | "ads" | "unattributed";
}
export const defaultFilter: InsightFilter = { days: 14, source: "all" };
export function insightFilter(params: URLSearchParams): InsightFilter | null {
  const days = params.get("days") ?? "14",
    source = params.get("source") ?? "all";
  if (
    [...params.keys()].some((k) => !["days", "source"].includes(k) || params.getAll(k).length !== 1) ||
    !["7", "14", "30"].includes(days) ||
    (source !== "all" && source !== "ads" && source !== "unattributed")
  )
    return null;
  return { days: Number(days) as InsightFilter["days"], source };
}

interface Cohort {
  installs: number;
  existing: number;
  onboarding: number;
  mic: number;
  started: number;
  replied: number;
  firstAttemptReply: number;
  firstAttemptExchange: number;
  exchange: number;
  paywall: number;
  offers: number;
  checkout: number;
  trial: number;
  paid: number;
  d1Eligible: number;
  d1: number;
  d7Eligible: number;
  d7: number;
}
interface ActionRow {
  action: keyof typeof actions;
  installs: number;
  total: number;
}
interface Build {
  build: string;
  mode: string;
  installs: number;
  starts: number;
  turns: number;
  reconnects: number;
  replies: number;
  ms: number;
}
interface Health {
  route: string;
  build: string;
  status: number;
  reason: string;
  requests: number;
  clients: number;
  recovered: number;
  repeat: number;
  last_ms: number;
  recent: number;
}
interface Crash {
  build: string;
  signal: number;
  exception: number;
  frames: string;
  termination: string | null;
  exception_code: string | null;
  os_build: string | null;
  stack: string | null;
  reports: number;
  installs: number;
  lastDay: number;
}
export interface Insights {
  filter: InsightFilter;
  cohort: Cohort;
  actions: ActionRow[];
  builds: Build[];
  health: Health[];
  crashes: Crash[];
  limits: number;
  failures: number;
  requests: number;
  dailyTranslations: {day: string; count: number}[];
  dailyHealth: {day: string; count: number}[];
}

export async function insights(db: D1Database, now: number, filter: InsightFilter): Promise<Insights> {
  const end = Math.floor(now / DAY_MS),
    start = end - filter.days + 1;
  const activity = `SELECT a.* FROM ios_action_days a LEFT JOIN apple_ads_installs i USING(install_hash)
    WHERE a.day BETWEEN ?1 AND ?2 AND (?3='all' OR (?3='ads')=(i.install_hash IS NOT NULL))`;
  const activityQuery = (sql: string) =>
    db.prepare(`WITH activity AS (${activity}) ${sql}`).bind(start, end, filter.source);
  const stage = (condition: string) => `max(CASE WHEN ${condition} AND total>0 THEN 1 ELSE 0 END)`;
  const reached = (name: string) => stage(`action='${name}'`);
  const cohortSQL = `, installs AS (SELECT install_hash, min(cohort) cohort, max(onboarded) existing,
    ${reached("open")} opened, ${reached("onboarding")} onboarding, ${reached("mic")} mic, ${reached("listening")} started,
    ${reached("firstAttemptReply")} firstAttemptReply, ${reached("firstAttemptExchange")} firstAttemptExchange,
    ${reached("firstReply")} replied, ${reached("exchange")} exchange,
    ${stage("action IN ('paywallSettings','paywallLimit')")} paywall, ${reached("offers")} offers, ${reached("checkout")} checkout,
    ${stage("action='open' AND day=cohort+1")} d1, ${stage("action='open' AND day=cohort+7")} d7
    FROM activity WHERE cohort BETWEEN ?1 AND ?2 GROUP BY install_hash)
    SELECT count(*) installs, total(existing) existing,total(onboarding) onboarding,total(mic) mic,total(started) started,
    total(firstAttemptReply) firstAttemptReply, total(firstAttemptExchange) firstAttemptExchange,
    total(replied) replied,total(exchange) exchange,total(paywall) paywall,total(offers) offers,total(checkout) checkout,
    total(EXISTS(SELECT 1 FROM apple_ads_subscriptions s WHERE s.original_install_hash=x.install_hash
      AND s.first_trial_at BETWEEN x.cohort*86400 AND (?2+1)*86400-1)) trial,
    total(EXISTS(SELECT 1 FROM apple_ads_subscriptions s WHERE s.original_install_hash=x.install_hash
      AND s.first_paid_at BETWEEN x.cohort*86400 AND (?2+1)*86400-1)) paid,
    total(cohort+1<?2) d1Eligible,total(d1 AND cohort+1<?2) d1,
    total(cohort+7<?2) d7Eligible,total(d7 AND cohort+7<?2) d7 FROM installs x WHERE opened=1`;
  const [cohort, actions, builds, health, volumes, crashes, dailyHealth, dailyTranslations] = await db.batch<Record<string, unknown>>([
    activityQuery(cohortSQL),
    activityQuery(
      "SELECT action,count(DISTINCT install_hash) installs,sum(total) total FROM activity WHERE total>0 GROUP BY action ORDER BY total DESC",
    ),
    activityQuery(`SELECT build,mode,count(DISTINCT install_hash) installs,
      total(CASE WHEN action='listening' THEN total END) starts,
      total(CASE WHEN action IN ('turnOffline','turnOnline','turnTyped') THEN total END) turns,
      total(CASE WHEN action='reconnect' THEN total END) reconnects,total(CASE WHEN action='firstReply' THEN total END) replies,
      total(CASE WHEN action='firstReplyMs' THEN total END) ms FROM activity GROUP BY build,mode ORDER BY build DESC,mode`),
    db
      .prepare(
        `WITH failures AS (SELECT route,build,status,reason,client,sum(requests) n,max(last_ms) last
       FROM broker_outcomes WHERE day BETWEEN ?1 AND ?2 AND status>=400 GROUP BY route,build,status,reason,client)
       SELECT route,build,status,reason,sum(n) requests,count(nullif(client,'')) clients,
       total(CASE WHEN client!='' THEN n-1 END) repeat,
       total(client!='' AND EXISTS(SELECT 1 FROM broker_outcomes b WHERE b.client=f.client AND b.route=f.route
         AND b.status BETWEEN 200 AND 299 AND b.last_ms>f.last)) recovered,
       total(client!='' AND last>=?3) recent,max(last) last_ms FROM failures f
       GROUP BY route,build,status,reason ORDER BY (status>=500) DESC,requests DESC,last_ms DESC LIMIT 100`,
      )
      .bind(start, end, now - DAY_MS),
    db
      .prepare(
        `SELECT total(requests) requests,total(CASE WHEN status=429 THEN requests END) limits,
      total(CASE WHEN status>=500 THEN requests END) failures FROM broker_outcomes WHERE day BETWEEN ? AND ?`,
      )
      .bind(start, end),
    db
      .prepare(
        `SELECT build,signal,exception,frames,termination,exception_code,os_build,stack,count(*) reports,count(DISTINCT install_hash) installs,max(day) lastDay
      FROM ios_crashes LEFT JOIN ios_crash_details USING(install_hash,report) WHERE day BETWEEN ? AND ?
      GROUP BY build,signal,exception,frames,termination,exception_code,os_build,stack
      ORDER BY reports DESC,lastDay DESC LIMIT 50`,
      )
      .bind(start, end),
    db.prepare(`SELECT day,sum(CASE WHEN status>=500 THEN requests ELSE 0 END) n FROM broker_outcomes
      WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day`).bind(start, end),
    activityQuery(`SELECT day,count(DISTINCT install_hash) n FROM activity
      WHERE action='firstReply' AND total>0 GROUP BY day ORDER BY day`),
  ]);
  const translationsByDay = new Map(dailyTranslations.results.map(r => [Number(r.day), Number(r.n)]));
  const failedByDay = new Map(dailyHealth.results.map(r => [Number(r.day), Number(r.n)]));
  const series = (counts: Map<number, number>) => Array.from({ length: filter.days }, (_, i) => ({
    day: new Date((start + i) * DAY_MS).toISOString().slice(0, 10), count: counts.get(start + i) ?? 0,
  }));
  const totals = volumes.results[0];
  return {
    filter,
    dailyHealth: series(failedByDay),
    dailyTranslations: series(translationsByDay),
    cohort: cohort.results[0] as unknown as Cohort,
    actions: actions.results as unknown as ActionRow[],
    builds: builds.results as unknown as Build[],
    health: health.results as unknown as Health[],
    crashes: crashes.results as unknown as Crash[],
    requests: Number(totals.requests),
    limits: Number(totals.limits),
    failures: Number(totals.failures),
  };
}
