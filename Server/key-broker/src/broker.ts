/**
 * Lively key broker: hands the app short-lived, single-use Soniox keys so the
 * real key never ships in the app.
 *
 *   POST /v1/soniox/key
 *   Lively-Install-ID: <random UUID the app keeps in its Keychain>
 *   Lively-Region: us | jp | eu   (optional; the app's measured best region)
 *   Authorization: Bearer <session token>   (optional; see auth.ts)
 *   Lively-Subscription: <signed App Store transaction>   (optional; see appstore.ts)
 *   Lively-Play-Purchase: <Google Play purchase token>    (optional; see play.ts)
 *   → 200 {api_key, expires_at, expires_in_seconds, max_session_seconds,
 *          region, websocket_url, regions, plan}
 *
 *   POST /v1/soniox/tts-key   (same headers and response)
 *   A Text-to-Speech key, for speaking translations aloud. It isn't single-use:
 *   one connection opens a stream per sentence. `websocket_url` and `regions`
 *   are the TTS hosts. Its keys are counted apart from listening keys.
 *
 * Soniox regions are separate projects with region-scoped keys, so there is
 * one master key per region, and a temporary key works only on its region's
 * WebSocket host.
 *
 * Pro can keep a spare key for KEY_TTL_SECONDS. Free listening keys
 * are minted on demand and have a shorter window to open a stream.
 *
 * Callers may be anonymous. Abuse is bounded by per-install and per-IP limits,
 * a global daily cap and a denylist, all set in wrangler.jsonc. A signed-in
 * caller is limited per account instead of per install, with a bigger daily
 * budget, and isn't held to the per-IP daily budget, so people behind one
 * carrier NAT don't use up each other's time.
 *
 * Pro callers, with an App Store or Google Play subscription or an account with `free_pro`,
 * get the PRO_ limits. A subscription is charged per subscription, wherever
 * it's used, and like an account isn't held to the per-IP daily budget.
 */

import { proSubscription } from "./appstore";
import { authenticate, unauthorized } from "./auth";
import { proPlayPurchase } from "./play";
import { allowanceFor, observeAllowance, reserveListening } from "./allowances";

export interface Env {
  DB: D1Database;
  /** Offline voice pack files (voices.ts), copied from Hugging Face on first request. */
  VOICES: R2Bucket;
  /** Cloudflare Email Service, for sign-in codes. */
  EMAIL: SendEmail;
  EMAIL_FROM: string;
  /** Master keys per region. A region without a key is never offered. */
  SONIOX_API_KEY_US?: string;
  SONIOX_API_KEY_JP?: string;
  SONIOX_API_KEY_EU?: string;
  /** The US key's name before regions existed. */
  SONIOX_API_KEY?: string;
  KEY_TTL_SECONDS: string;
  MAX_SESSION_SECONDS: string;
  KEY_CHARGE_SECONDS: string;
  PER_INSTALL_KEYS_PER_MINUTE: string;
  PER_INSTALL_MINUTES_PER_DAY: string;
  PER_USER_KEYS_PER_MINUTE: string;
  PER_USER_MINUTES_PER_DAY: string;
  TTS_INSTALL_MINUTES_PER_DAY: string;
  TTS_USER_MINUTES_PER_DAY: string;
  PRO_KEYS_PER_MINUTE: string;
  PRO_MINUTES_PER_DAY: string;
  PER_IP_KEYS_PER_MINUTE: string;
  PER_IP_MINUTES_PER_DAY: string;
  GLOBAL_KEYS_PER_DAY: string;
  DENYLIST: string;
  CODE_TTL_SECONDS: string;
  CODE_MAX_ATTEMPTS: string;
  CODES_PER_EMAIL_PER_HOUR: string;
  CODES_PER_EMAIL_PER_DAY: string;
  CODES_PER_IP_PER_HOUR: string;
  SESSION_DAYS: string;
  /** Dedicated, data-free store review account. Never a general sign-in override. */
  APP_REVIEW_EMAIL?: string;
  /** First 128 bits of SHA-256 of `code:<normalized email>:<code>`, as a Worker secret. */
  APP_REVIEW_CODE_HASH?: string;
  /**
   * Sign in with Google (identity.ts): the OAuth web client ID the Android app
   * asks for tokens for. Empty turns it off. Sign in with Apple uses APP_BUNDLE_ID.
   */
  GOOGLE_CLIENT_ID: string;
  /** Optional: a Sign in with Apple key, to revoke the app's access when an account is deleted. */
  APPLE_TEAM_ID?: string;
  APPLE_KEY_ID?: string;
  /** The key's .p8 contents, as a Worker secret. */
  APPLE_PRIVATE_KEY?: string;
  /** Lively Pro. Lists are comma-separated. */
  APP_BUNDLE_ID: string;
  APP_STORE_PRODUCT_IDS: string;
  /** App Store environments whose transactions count: Production, and Sandbox for TestFlight. */
  APP_STORE_ENVIRONMENTS: string;
  APPLE_ADS_CAMPAIGN_IDS: string;
  /** Optional Worker secret containing the Apple Ads OAuth client used for keyword reporting. */
  APPLE_ADS_REPORTING?: string;
  /** Tests only: trust this root (base64 DER) instead of Apple's. */
  APP_STORE_TEST_ROOT?: string;
  /** Google Play: the Android app's package name, and the JSON key of a service account that can read its purchases. */
  PLAY_PUSH_EMAIL?: string;
  PAYWALL_PLAY_PRODUCTION_BUILDS?: string;
  PLAY_PACKAGE_NAME: string;
  PLAY_PRODUCT_IDS: string;
  GOOGLE_PLAY_SERVICE_ACCOUNT?: string;
  /** "true" to count Play's test purchases, as license testers and internal testing make. */
  PLAY_ALLOW_TEST_PURCHASES: string;
  /** Text translation (translate.ts): DeepSeek through this AI Gateway. */
  AI: Ai;
  AI_GATEWAY_ID: string;
  DEEPSEEK_MODEL: string;
  /** Omit if the gateway stores the DeepSeek key itself. */
  DEEPSEEK_API_KEY?: string;
  TRANSLATE_MAX_CHARS: string;
  PER_INSTALL_TRANSLATIONS_PER_MINUTE: string;
  PER_INSTALL_TRANSLATIONS_PER_DAY: string;
  PER_USER_TRANSLATIONS_PER_MINUTE: string;
  PER_USER_TRANSLATIONS_PER_DAY: string;
  PRO_TRANSLATIONS_PER_MINUTE: string;
  PRO_TRANSLATIONS_PER_DAY: string;
  PER_IP_TRANSLATIONS_PER_MINUTE: string;
  PER_IP_TRANSLATIONS_PER_DAY: string;
  GLOBAL_TRANSLATIONS_PER_DAY: string;
}

/** Project bindings and matching hosts from https://docs.soniox.com/data-residency. */
export const REGIONS = {
  us: {
    binding: "SONIOX_API_KEY_US",
    api: "https://api.soniox.com",
    websocket: "wss://stt-rt.soniox.com/transcribe-websocket",
    ttsWebsocket: "wss://tts-rt.soniox.com/tts-websocket",
  },
  jp: {
    binding: "SONIOX_API_KEY_JP",
    api: "https://api.jp.soniox.com",
    websocket: "wss://stt-rt.jp.soniox.com/transcribe-websocket",
    ttsWebsocket: "wss://tts-rt.jp.soniox.com/tts-websocket",
  },
  eu: {
    binding: "SONIOX_API_KEY_EU",
    api: "https://api.eu.soniox.com",
    websocket: "wss://stt-rt.eu.soniox.com/transcribe-websocket",
    ttsWebsocket: "wss://tts-rt.eu.soniox.com/tts-websocket",
  },
} as const;

export type Region = keyof typeof REGIONS;
export const REGION_IDS = Object.keys(REGIONS) as Region[];

/** Countries closer to Tokyo than to Virginia (§4 of Tools/probe/ASIA_LATENCY.md). */
const JP_COUNTRIES = new Set(["JP", "KR", "TW", "HK", "MO", "CN", "MN", "SG", "MY", "TH", "VN", "PH", "ID", "KH", "LA", "MM", "BN", "TL", "AU", "NZ", "GU", "MP", "PW", "FM"]);

export function temporaryKeyURL(region: Region): string {
  return `${REGIONS[region].api}/v1/auth/temporary-api-key`;
}

export function masterKey(env: Env, region: Region): string | undefined {
  const key = env[REGIONS[region].binding] ?? (region === "us" ? env.SONIOX_API_KEY : undefined);
  return key?.trim() || undefined;
}

/**
 * Regions to try, best first: the app's pick if it's one we have a key for,
 * then the geographic default, then the rest.
 */
export function regionOrder(request: Request, env: Env): Region[] {
  const configured = REGION_IDS.filter((r) => masterKey(env, r));
  const asked = request.headers.get("Lively-Region")?.trim().toLowerCase() ?? "";
  const country = (request.cf?.country as string | undefined)?.toUpperCase() ?? "";
  const geo: Region = JP_COUNTRIES.has(country) ? "jp" : request.cf?.continent === "EU" ? "eu" : "us";
  const priority = (region: Region) => region === asked ? 0 : region === geo ? 1 : 2;
  return configured.sort((a, b) => priority(a) - priority(b));
}

export const INSTALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


/** Who's asking, for limits: the install, and the account and subscription if any. */
export interface Caller {
  installHash: string;
  userHash?: string;
  subscriptionHash?: string;
  ipHash: string;
  plan: "free" | "pro";
  /** Whose budget a signed-in or subscribed caller spends: the subscription's, then the account's. */
  owner?: string;
}

/** Identifies the caller, or returns the response that turns them away. */
export async function identify(request: Request, env: Env, now: number): Promise<Caller | Response> {
  const installID = request.headers.get("Lively-Install-ID")?.trim() ?? "";
  if (!INSTALL_ID.test(installID)) {
    return error(400, "bad_install_id", "Send a UUID in the Lively-Install-ID header.");
  }
  const auth = await authenticate(request, env, now);
  // The app drops its token on 401 and asks again anonymously.
  if (auth.state === "invalid") return unauthorized();
  const installHash = await hash(`install:${installID.toLowerCase()}`);
  const userHash = auth.state === "signed_in" ? await hash(`user:${auth.user.id}`) : undefined;
  // Google is only asked when there's no App Store subscription. Play IDs start with `play:`.
  const appStore = await proSubscription(request, env, now);
  const subscriptionID = appStore?.originalTransactionId ?? (await proPlayPurchase(request, env, now))?.id;
  const subscriptionHash = subscriptionID ? await hash(`subscription:${subscriptionID}`) : undefined;
  const ipHash = await hash(`ip:${networkOf(request.headers.get("CF-Connecting-IP") ?? "local")}`);
  const plan = subscriptionID || (auth.state === "signed_in" && auth.user.freePro) ? "pro" : "free";

  for (const subjectHash of [installHash, userHash, subscriptionHash]) {
    if (subjectHash && (await isDenied(env, subjectHash))) return error(403, "denied", "This install can't get keys.");
  }
  const owner = subscriptionHash ? `subscription:${subscriptionHash}` : userHash ? `user:${userHash}` : undefined;
  return { installHash, userHash, subscriptionHash, ipHash, plan, owner };
}

/** Per-minute and per-day budgets for one kind of request. */
export interface Budgets {
  perMinute: number;
  perDay: number;
}

/**
 * The charges for one request: the owner's budgets if signed in or subscribed,
 * else the install's and the IP's daily one; then the IP's per minute and the
 * global daily cap. `prefix` keeps each kind of request's counters apart.
 */
export function chargesFor(
  caller: Caller,
  now: number,
  prefix: string,
  amount: number,
  limits: { owner: Budgets; install: Budgets; ip: Budgets; globalPerDay: number },
): Charge[] {
  const minute = Math.floor(now / 60_000);
  const day = new Date(now).toISOString().slice(0, 10);
  const minuteExpiry = (minute + 2) * 60;
  const dayExpiry = nowSeconds(nextUTCMidnight(now)) + 3600;
  const { owner, installHash, ipHash } = caller;
  const subject: Charge[] = owner
    ? [
        { key: `${prefix}${owner}:min:${minute}`, amount: 1, limit: limits.owner.perMinute, expiresAt: minuteExpiry, window: "minute" },
        { key: `${prefix}${owner}:day:${day}`, amount, limit: limits.owner.perDay, expiresAt: dayExpiry, window: "day" },
      ]
    : [
        { key: `${prefix}install:${installHash}:min:${minute}`, amount: 1, limit: limits.install.perMinute, expiresAt: minuteExpiry, window: "minute" },
        { key: `${prefix}install:${installHash}:day:${day}`, amount, limit: limits.install.perDay, expiresAt: dayExpiry, window: "day" },
        { key: `${prefix}ip:${ipHash}:day:${day}`, amount, limit: limits.ip.perDay, expiresAt: dayExpiry, window: "day" },
      ];
  return [
    ...subject,
    { key: `${prefix}ip:${ipHash}:min:${minute}`, amount: 1, limit: limits.ip.perMinute, expiresAt: minuteExpiry, window: "minute" },
    { key: `${prefix}global:day:${day}`, amount: 1, limit: limits.globalPerDay, expiresAt: dayExpiry, window: "global" },
  ];
}

/**
 * Applies every charge, or none: over any limit, refunds them all and
 * returns the 429/503 to send. `dailyMessage` is for a used-up day.
 */
export async function applyCharges(
  env: Env,
  charges: Charge[],
  now: number,
  plan: Caller["plan"],
  dailyMessage: Record<Caller["plan"], string>,
): Promise<number[] | Response> {
  // One batch is one transaction, so concurrent requests can't both slip under a limit.
  const results = await env.DB.batch<{ value: number }>(
    charges.map((c) =>
      env.DB.prepare(
        "INSERT INTO counters (key, value, expires_at) VALUES (?1, ?2, ?3) " +
          "ON CONFLICT(key) DO UPDATE SET value = value + excluded.value RETURNING value",
      ).bind(c.key, c.amount, c.expiresAt),
    ),
  );
  const totals = results.map((r) => r.results[0]?.value ?? Number.POSITIVE_INFINITY);
  const exceeded = charges.find((c, i) => totals[i] > c.limit);
  if (!exceeded) return totals;
  await refund(env, charges);
  if (exceeded.window === "global") {
    return error(503, "capacity", "Lively has reached today's capacity. Try again later.", secondsUntil(nextUTCMidnight(now), now));
  }
  if (exceeded.window === "minute") {
    return error(429, "rate_limited", "Too many requests this minute.", secondsUntil((Math.floor(now / 60_000) + 1) * 60_000, now));
  }
  // `plan` lets the app offer Pro when a free day runs out.
  return json(
    429,
    { error: "rate_limited", message: dailyMessage[plan], plan, limit_scope: exceeded.key.includes("ip:") ? "network" : "daily" },
    { "Retry-After": String(secondsUntil(nextUTCMidnight(now), now)) },
  );
}

export function issueSonioxKey(request: Request, env: Env, now: number): Promise<Response> {
  return issueKey(request, env, now, "stt");
}

/**
 * Text-to-Speech keys for speaking translations aloud have independent daily budgets.
 */
export function issueSonioxSpeechKey(request: Request, env: Env, now: number): Promise<Response> {
  return issueKey(request, env, now, "tts");
}

/** Each TTS stream is one sentence; Soniox caps a stream's audio at 2 minutes anyway. */
const TTS_STREAM_SECONDS = 120;
// Allow time for the broker response, radio wake-up and WebSocket handshake.
const FREE_KEY_CONNECT_SECONDS = 20;

async function issueKey(request: Request, env: Env, now: number, service: "stt" | "tts"): Promise<Response> {
  const caller = await identify(request, env, now);
  if (caller instanceof Response) return caller;
  const { installHash, userHash, subscriptionHash, plan } = caller;

  // Keys per minute count 1; minutes per day are tracked in charged seconds.
  const limits = readLimits(env);
  const policy = service === "stt" && plan === "free" ? await allowanceFor(caller, env) : null;
  const daySeconds = Math.floor((nextUTCMidnight(now) - now) / 1000);
  const connectSeconds = Math.min(FREE_KEY_CONNECT_SECONDS, limits.keyTTLSeconds);
  if (policy && daySeconds <= connectSeconds + 5) {
    return error(429, "rate_limited", "Try again later.", secondsUntil(nextUTCMidnight(now), now));
  }
  const listening = policy ? await reserveListening(env, caller, now,
    60 * (userHash ? policy.signed_in_minutes : policy.signed_out_minutes),
    Math.min(limits.chargeSeconds, limits.maxSessionSeconds, daySeconds - connectSeconds)) : null;
  if (listening && !listening.seconds && policy) {
    // Both mobile clients retry a short 429 without a plan. Do not tell
    // them to present the daily paywall while a reservation can still settle.
    if (listening.pending) {
      return json(429, { error: "rate_limited", message: "Try again later.", limit_scope: "listening_pending" },
        { "Retry-After": "5" });
    }
    await observeAllowance(env.DB, caller, policy, true).catch(() => console.error("Allowance reporting failed"));
    return json(429, { error: "rate_limited", message: "Today's free translation time is used up.", plan, limit_scope: "listening", allowance: policy },
      { "Retry-After": String(secondsUntil(nextUTCMidnight(now), now)) });
  }
  const charges = chargesFor(caller, now, service === "tts" ? "tts:" : "", listening?.seconds ?? limits.chargeSeconds, {
    owner:
      plan === "pro"
        ? { perMinute: limits.proKeysPerMinute, perDay: limits.proSecondsPerDay }
        : { perMinute: limits.userKeysPerMinute, perDay: policy ? 60 * policy.signed_in_minutes : limits.ttsUserSecondsPerDay },
    install: { perMinute: limits.installKeysPerMinute, perDay: policy ? 60 * policy.signed_out_minutes : limits.ttsInstallSecondsPerDay },
    ip: { perMinute: limits.ipKeysPerMinute, perDay: limits.ipSecondsPerDay },
    globalPerDay: limits.globalKeysPerDay,
  }).filter(c => !listening || c.window !== "day" || c.key.startsWith("ip:"));
  const release = async () => {
    if (listening) await env.DB.prepare("DELETE FROM listening_grants WHERE id=?").bind(listening.id).run();
  };
  const dailyMessage = service === "tts"
    ? { free: "Today's read-aloud time is used up.", pro: "Today's read-aloud time is used up." }
    : { free: "Today's free translation time is used up.", pro: "Today's translation time is used up." };
  const totals = await applyCharges(env, charges, now, plan, dailyMessage);
  if (totals instanceof Response) {
    await release();
    return totals;
  }

  // A session may run only as long as the day's budgets have left, counting this key.
  const remaining = charges
    .map((c, i) => (c.window === "day" ? c.limit - totals[i] + c.amount : Number.POSITIVE_INFINITY))
    .reduce((a, b) => Math.min(a, b));
  const maxSession = Math.max(1, Math.min(listening?.seconds ?? limits.maxSessionSeconds, remaining));
  // Free keys are requested on demand. Limit how long an abandoned key
  // can still open a stream. Resuming an open stream survives key expiry.
  const keyTTL = listening ? connectSeconds : limits.keyTTLSeconds;

  const regions = regionOrder(request, env);
  const minted = await mint(
    env,
    regions,
    service === "tts"
      ? {
          // One connection, a stream per sentence, so not single-use.
          usage_type: "tts_rt",
          expires_in_seconds: limits.keyTTLSeconds,
          max_session_duration_seconds: Math.min(maxSession, TTS_STREAM_SECONDS),
          client_reference_id: subscriptionHash ?? userHash ?? installHash,
        }
      : {
          usage_type: "transcribe_websocket",
          expires_in_seconds: keyTTL,
          single_use: true,
          max_session_duration_seconds: maxSession,
          client_reference_id: listening?.id ?? subscriptionHash ?? userHash ?? installHash,
        },
  );
  if (!minted.ok) {
    await release();
    await refund(env, charges);
    return error(502, "upstream", minted.unreachable ? "Couldn't reach Soniox." : "Soniox didn't issue a key.", minted.unreachable ? 2 : 5);
  }
  if (listening && policy) {
    const expires = Date.parse(minted.expiresAt);
    if (Number.isFinite(expires)) {
      await env.DB.prepare("UPDATE listening_grants SET region=?,expires_ms=? WHERE id=?")
        .bind(minted.region, Math.max(expires, now + keyTTL * 1000), listening.id).run();
    }
    await observeAllowance(env.DB, caller, policy, false).catch(() => console.error("Allowance reporting failed"));
  }

  // `expires_in_seconds` lets the app time the key by its own clock.
  // `regions` lists every region the app may probe and ask for.
  return json(200, {
    api_key: minted.apiKey,
    expires_at: minted.expiresAt,
    expires_in_seconds: keyTTL,
    max_session_seconds: maxSession,
    region: minted.region,
    websocket_url: websocketOf(minted.region, service),
    regions: Object.fromEntries(regions.map((r) => [r, websocketOf(r, service)])),
    plan,
    allowance: policy,
  });
}

function websocketOf(region: Region, service: "stt" | "tts"): string {
  return service === "tts" ? REGIONS[region].ttsWebsocket : REGIONS[region].websocket;
}

type Minted =
  | { ok: true; region: Region; apiKey: string; expiresAt: string }
  | { ok: false; unreachable: boolean };

/** Mints in the first region that issues a key, so one region's outage doesn't stop everyone. */
async function mint(env: Env, regions: Region[], body: object): Promise<Minted> {
  let unreachable = false;
  for (const region of regions) {
    let upstream: Response;
    try {
      upstream = await fetch(temporaryKeyURL(region), {
        method: "POST",
        headers: { Authorization: `Bearer ${masterKey(env, region)}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (e) {
      console.error("Soniox request failed", region, e);
      unreachable = true;
      continue;
    }
    unreachable = false;
    if (!upstream.ok) {
      console.error("Soniox returned", region, upstream.status, await upstream.text());
      continue;
    }
    const json = await upstream.json<{ api_key?: unknown; expires_at?: unknown }>().catch(() => null);
    if (typeof json?.api_key !== "string" || typeof json.expires_at !== "string") {
      console.error("Unexpected Soniox response shape", region);
      continue;
    }
    return { ok: true, region, apiKey: json.api_key, expiresAt: json.expires_at };
  }
  if (regions.length === 0) console.error("No Soniox master key is set");
  return { ok: false, unreachable };
}

export interface Charge {
  key: string;
  amount: number;
  limit: number;
  expiresAt: number;
  window: "minute" | "day" | "global";
}

export async function refund(env: Env, charges: Charge[]): Promise<void> {
  await env.DB.batch(
    charges.map((c) => env.DB.prepare("UPDATE counters SET value = value - ?1 WHERE key = ?2").bind(c.amount, c.key)),
  );
}

/** Install, account and subscription hashes all share the denylist. */
async function isDenied(env: Env, subjectHash: string): Promise<boolean> {
  const listed = env.DENYLIST.split(",").map((s) => s.trim().toLowerCase());
  if (listed.includes(subjectHash)) return true;
  const row = await env.DB.prepare("SELECT 1 FROM denylist WHERE install_hash = ?").bind(subjectHash).first();
  return row !== null;
}

export function readLimits(env: Env) {
  const int = (value: string, name: string) => {
    const n = Number.parseInt(value, 10);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
    return n;
  };
  return {
    keyTTLSeconds: int(env.KEY_TTL_SECONDS, "KEY_TTL_SECONDS"),
    maxSessionSeconds: int(env.MAX_SESSION_SECONDS, "MAX_SESSION_SECONDS"),
    chargeSeconds: int(env.KEY_CHARGE_SECONDS, "KEY_CHARGE_SECONDS"),
    installKeysPerMinute: int(env.PER_INSTALL_KEYS_PER_MINUTE, "PER_INSTALL_KEYS_PER_MINUTE"),
    ttsInstallSecondsPerDay: int(env.TTS_INSTALL_MINUTES_PER_DAY, "TTS_INSTALL_MINUTES_PER_DAY") * 60,
    userKeysPerMinute: int(env.PER_USER_KEYS_PER_MINUTE, "PER_USER_KEYS_PER_MINUTE"),
    ttsUserSecondsPerDay: int(env.TTS_USER_MINUTES_PER_DAY, "TTS_USER_MINUTES_PER_DAY") * 60,
    proKeysPerMinute: int(env.PRO_KEYS_PER_MINUTE, "PRO_KEYS_PER_MINUTE"),
    proSecondsPerDay: int(env.PRO_MINUTES_PER_DAY, "PRO_MINUTES_PER_DAY") * 60,
    ipKeysPerMinute: int(env.PER_IP_KEYS_PER_MINUTE, "PER_IP_KEYS_PER_MINUTE"),
    ipSecondsPerDay: int(env.PER_IP_MINUTES_PER_DAY, "PER_IP_MINUTES_PER_DAY") * 60,
    globalKeysPerDay: int(env.GLOBAL_KEYS_PER_DAY, "GLOBAL_KEYS_PER_DAY"),
  };
}

/** The first 128 bits of SHA-256, as hex. */
export async function hash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest).slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** IPv4 as is; IPv6 by its /64, since one device can rotate through a whole /64. */
export function networkOf(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
  return groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

export function nowSeconds(ms: number): number {
  return Math.floor(ms / 1000);
}

export function nextUTCMidnight(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

export function secondsUntil(time: number, now: number): number {
  return Math.max(1, Math.ceil((time - now) / 1000));
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

export function error(status: number, code: string, message: string, retryAfter?: number): Response {
  return json(status, { error: code, message }, retryAfter ? { "Retry-After": String(retryAfter) } : {});
}
