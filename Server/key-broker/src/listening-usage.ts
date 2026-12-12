import { masterKey, REGIONS, type Env, type Region } from "./broker";

// Soniox filters by *end* time. Include the entire possible stream lifetime,
// even if the connection opened at the last instant of the key's validity.
const LOG_GRACE_MS = 60_000;
const POLL_MS = 5_000;

interface Grant {
  id: string;
  region: Region;
  issued_ms: number;
  expires_ms: number;
  seconds: number;
  unreported: number;
}

interface UsagePage {
  usage_logs: { client_reference_id?: string | null; input_audio_duration_ms: number }[];
  next_page_cursor?: string | null;
}

// The reference is bound to a single-use key by the broker. Never accept a
// duration, region, or reference from the app. Limit work on the connect path.
async function regionalUsage(env: Env, region: Region, grants: Grant[], now: number) {
  const key = masterKey(env, region);
  if (!key) return;
  const url = new URL("/v1/usage-logs", REGIONS[region].api);
  const start = Math.min(...grants.map((g) => g.issued_ms)) - 1000;
  const end = Math.min(now, Math.max(...grants.map((g) => g.expires_ms + g.seconds * 1000 + LOG_GRACE_MS)));
  if (start >= end) return;
  url.searchParams.set("start_time", new Date(start).toISOString());
  url.searchParams.set("end_time", new Date(end).toISOString());
  url.searchParams.set("sort", "end_time_desc");
  const signal = AbortSignal.timeout(1500);
  const usage = new Map<string, number>();
  const ids = new Set(grants.map((g) => g.id));
  let complete = false;
  for (let page = 0; page < 3; page++) {
    const response = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${key}` },
      redirect: "manual",
      signal,
    });
    if (response.status !== 200) {
      console.warn("Soniox usage unavailable", region, response.status);
      return;
    }
    const data = await response.json<UsagePage>();
    if (!Array.isArray(data?.usage_logs)) throw Error("Invalid usage page");
    for (const row of data.usage_logs) {
      const id = row.client_reference_id;
      const ms = row.input_audio_duration_ms;
      if (!Number.isSafeInteger(ms) || ms < 0 || (id != null && typeof id !== "string")) {
        throw Error("Invalid usage record");
      }
      if (id && ids.has(id)) usage.set(id, Math.ceil(ms / 1000));
    }
    const cursor = data.next_page_cursor;
    if (cursor == null) {
      complete = true;
      break;
    }
    if (typeof cursor !== "string" || !cursor) throw Error("Invalid cursor");
    if (usage.size === ids.size) break;
    url.searchParams.set("cursor", cursor);
  }

  const updates = [];
  for (const g of grants) {
    const used = usage.get(g.id);
    // A failed connection may never produce a log. Absence is only meaningful
    // after expiry + the longest possible session + ingestion grace, and only
    // if every page of that interval was read successfully.
    if (used === undefined && (g.unreported || !complete || now < g.expires_ms + g.seconds * 1000 + LOG_GRACE_MS))
      continue;
    updates.push(
      env.DB.prepare(
        "UPDATE listening_grants SET used_seconds=min(seconds,?), unreported=? WHERE id=? AND region=? AND (used_seconds IS NULL OR unreported=1)",
      ).bind(used ?? 0, Number(used === undefined), g.id, region),
    );
  }
  if (updates.length) await env.DB.batch(updates);
}

export async function reconcileListening(env: Env, day: number, account: boolean, subject: string, now: number) {
  // Claim a bounded set in one statement so simultaneous retries don't fan
  // out into duplicate project-wide log reads. Revisit previously missing
  // records less often so a late log can correct a provisional credit.
  const { results } = await env.DB.prepare(
    `UPDATE listening_grants SET checked_ms=?1 WHERE id IN (
    SELECT id FROM listening_grants WHERE day=?2 AND ${account ? "user_hash" : "install_hash"}=?3
      AND region IS NOT NULL AND (
        (used_seconds IS NULL AND (checked_ms IS NULL OR checked_ms<=?4))
        OR (unreported=1 AND checked_ms<=?5))
    ORDER BY unreported,checked_ms,issued_ms LIMIT 20
  ) RETURNING id,region,issued_ms,expires_ms,seconds,unreported`,
  )
    .bind(now, day, subject, now - POLL_MS, now - LOG_GRACE_MS)
    .all<Grant>();
  await Promise.all(
    (["us", "jp"] as const).map(async (region) => {
      const grants = results.filter((g) => g.region === region);
      if (!grants.length) return;
      try {
        await regionalUsage(env, region, grants, now);
      } catch {
        // Keep reservations intact on timeout, malformed data or service errors.
        console.warn("Soniox usage check failed", region);
      }
    }),
  );
}

export function listeningPending(db: D1Database, day: number, account: boolean, subject: string, now: number) {
  // A concurrent reservation may still be minting. Legacy reservations have
  // no issue time and cannot produce a matching log.
  return db
    .prepare(
      `SELECT 1 FROM listening_grants
    WHERE day=? AND ${account ? "user_hash" : "install_hash"}=? AND used_seconds IS NULL
      AND coalesce(expires_ms + seconds * 1000, issued_ms) + ? > ? LIMIT 1`,
    )
    .bind(day, subject, LOG_GRACE_MS + POLL_MS, now);
}
