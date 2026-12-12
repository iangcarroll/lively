import { hash, identify, json, type Caller, type Env } from "./broker";
import { listeningPending, reconcileListening } from "./listening-usage";

export interface Allowance {
  signed_out_minutes: number;
  signed_in_minutes: number;
  experiment: string | null;
  arm: "A" | "B";
}

export interface AllowanceSettings {
  revision: number;
  active: number;
  id: string;
  percent: number;
  signed_out_minutes: number | null;
  signed_in_minutes: number | null;
}
export interface AllowanceResult {
  experiment: string; arm: string; tier: string; minutes: number; listeners: number; reached_limit: number;
}

// A run is independent of the paywall assignment. An account keeps its limit
// across devices. Changing either treatment or allocation starts a new cohort.
export async function allowanceFor(caller: Caller, env: Env): Promise<Allowance> {
  const base: Allowance = { signed_out_minutes: Number(env.PER_INSTALL_MINUTES_PER_DAY),
    signed_in_minutes: Number(env.PER_USER_MINUTES_PER_DAY), experiment: null, arm: "A" };
  const config = await env.DB.prepare("SELECT * FROM allowance_settings WHERE singleton=1 AND active=1").first<AllowanceSettings>();
  if (!config || config.signed_out_minutes === null || config.signed_in_minutes === null) return base;
  const { id, percent, signed_out_minutes, signed_in_minutes } = config;
  const fingerprint = await hash(JSON.stringify([id, percent, base.signed_out_minutes, base.signed_in_minutes, signed_out_minutes, signed_in_minutes]));
  const experiment = id + "-" + config.revision + "-" + fingerprint.slice(0, 8);
  const bucket = parseInt((await hash(experiment + ":" + (caller.userHash ?? caller.installHash))).slice(0, 8), 16) % 100;
  return bucket < percent ? { experiment, arm: "B", signed_out_minutes, signed_in_minutes } : { ...base, experiment };
}

export async function getAllowance(request: Request, env: Env, now: number) {
  const caller = await identify(request, env, now);
  if (caller instanceof Response) return caller;
  return json(200, await allowanceFor(caller, env));
}

export async function observeAllowance(db: D1Database, caller: Caller, policy: Allowance, hit: boolean) {
  if (!policy.experiment) return;
  await db.prepare(`INSERT INTO allowance_cohorts(experiment,arm,tier,subject,minutes,reached_limit)
    VALUES (?,?,?,?,?,?) ON CONFLICT(experiment,tier,subject) DO UPDATE SET
    reached_limit=max(reached_limit,excluded.reached_limit)`).bind(policy.experiment, policy.arm,
    caller.userHash ? "signed-in" : "signed-out", caller.userHash ?? caller.installHash,
    caller.userHash ? policy.signed_in_minutes : policy.signed_out_minutes, Number(hit)).run();
}

export async function reserveListening(env: Env, caller: Caller, now: number, limit: number, chunk: number) {
  const { DB: db } = env;
  const day = Math.floor(now / 86_400_000);
  const account = caller.userHash ?? null;
  const subject = account ?? caller.installHash;
  // Keep the existing denylist hash as a prefix, but match each usage log
  // to exactly one reservation, even across concurrent keys or sign-in.
  const id = subject + ":" + crypto.randomUUID();
  const size = Math.min(chunk, limit);

  async function reserve(fullOnly: boolean) {
    const statements = [];
    if (account) {
      // Carry this device's anonymous use into today's account allowance once.
      statements.push(db.prepare("UPDATE listening_grants SET user_hash=? WHERE day=? AND install_hash=? AND user_hash IS NULL")
        .bind(account, day, caller.installHash));
    }
    // Active keys reserve their full duration. Count completed streams by
    // audio seconds. Bound credit for expired keys without a log to at most
    // one day's allowance, even if the provider silently drops usage records.
    const minimum = fullOnly ? Math.max(1, size) : 1;
    const insert = statements.length;
    statements.push(db.prepare(`INSERT INTO listening_grants(id, day, install_hash, user_hash, seconds, issued_ms)
      SELECT ?1,?2,?3,?4,available,?8 FROM (
        SELECT min(?5, ?6 - coalesce(sum(coalesce(used_seconds,seconds)),0)
          - max(0,coalesce(sum(unreported*seconds),0)-?6)) AS available
        FROM listening_grants WHERE day=?2 AND ${account ? "user_hash=?4" : "install_hash=?3"})
      WHERE available>=?7 RETURNING seconds`).bind(id, day, caller.installHash, account, size, limit, minimum, now));
    // Read pending holds in the same transaction. A simultaneous settlement
    // must not turn a failed reservation into a spurious daily paywall.
    if (!fullOnly) statements.push(listeningPending(db, day, !!account, subject, now));
    const result = await db.batch<{seconds: number}>(statements);
    const seconds = result[insert].results[0]?.seconds ?? 0;
    return { id, seconds, pending: !seconds && !fullOnly && result[insert + 1].results.length > 0 };
  }

  // No Soniox lookup on the ordinary path. Before shortening or denying a
  // key, settle previous reservations and atomically try the remainder again.
  const grant = await reserve(true);
  if (grant.seconds) return grant;
  await reconcileListening(env, day, !!account, subject, now);
  return reserve(false);
}
