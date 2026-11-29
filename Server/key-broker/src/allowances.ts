import { hash, identify, json, type Caller, type Env } from "./broker";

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

export async function reserveListening(db: D1Database, caller: Caller, day: number, limit: number, chunk: number) {
  const id = crypto.randomUUID();
  const account = caller.userHash ?? null;
  const statements = [];
  if (account) {
    // Carry this device's anonymous use into today's account allowance once.
    statements.push(db.prepare("UPDATE listening_grants SET user_hash=? WHERE day=? AND install_hash=? AND user_hash IS NULL")
      .bind(account, day, caller.installHash));
  }
  // D1 serializes a batch, including selecting the remaining seconds and
  // reserving them. An odd final minute can still be consumed.
  statements.push(db.prepare(`INSERT INTO listening_grants(id, day, install_hash, user_hash, seconds)
    SELECT ?1,?2,?3,?4,available FROM (SELECT min(?5,?6-coalesce(sum(seconds),0)) AS available
      FROM listening_grants WHERE day=?2 AND ${account ? "user_hash=?4" : "install_hash=?3"})
    WHERE available>0 RETURNING seconds`).bind(id, day, caller.installHash, account, chunk, limit));
  const result = await db.batch<{seconds: number}>(statements);
  return { id, seconds: result[result.length - 1].results[0]?.seconds ?? 0 };
}
