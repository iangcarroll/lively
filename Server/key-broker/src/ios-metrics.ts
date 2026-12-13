import { overLimit } from "./auth";
import { attributionHash } from "./apple-ads";
import { DAY_MS, readBatch } from "./app-usage";
import { error, hash, INSTALL_ID, networkOf, type Env } from "./broker";

export const actions = {
  open: "App opened",
  onboarding: "Onboarding completed",
  settings: "Settings opened",
  languages: "Language picker opened",
  address: "Address lookup opened",
  typed: "Typed text submitted",
  mic: "Listening requested",
  firstAttemptReply: "First listening attempts with a translated line",
  firstAttemptExchange: "First listening attempts with a two-way exchange",
  listening: "Microphone started",
  turnOnline: "Online translated lines",
  turnOffline: "On-device translated lines",
  turnTyped: "Typed translated lines",
  exchange: "Two-way speech exchanges",
  firstReply: "Sessions with a first translated line",
  firstReplyMs: "Time to first translated line",
  reconnect: "Reconnects while listening",
  recovered: "Reconnects restored",
  fallback: "On-device fallbacks",
  micDenied: "Microphone permission denied",
  micFailed: "Microphone start failed",
  credentials: "Missing provider credentials",
  speechFailed: "Speech stopped · unspecified reason",
  speechFreeLimit: "Speech stopped · daily free limit",
  speechKeyService: "Speech stopped · key service denied request",
  speechAuthentication: "Speech stopped · provider rejected credentials",
  speechProviderBudget: "Speech stopped · provider balance or budget",
  speechProviderRequest: "Speech stopped · provider rejected request",
  speechOnDevice: "Speech stopped · on-device recognizer",
  translationFailed: "Translation failed",
  paywallSettings: "Paywall opened from Settings",
  paywallLimit: "Paywall opened at free limit",
  offers: "Store offers displayed",
  unavailable: "Store products unavailable",
  checkout: "Checkout started",
  canceled: "Checkout canceled",
  pending: "Checkout pending",
  purchaseFailed: "Purchase failed",
  restore: "Restore requested",
} as const;

export async function recordIOSMetrics(request: Request, env: Env, now: number): Promise<Response> {
  const id = request.headers.get("Lively-Paywall-ID") ?? "";
  const b = await readBatch(request);
  const invalid = () => error(400, "invalid_metrics", "Invalid iOS daily counters.");
  if (
    !INSTALL_ID.test(id) ||
    !b ||
    typeof b !== "object" ||
    !("counts" in b) ||
    !b.counts ||
    typeof b.counts !== "object" ||
    Array.isArray(b.counts) ||
    !("build" in b) ||
    typeof b.build !== "string" ||
    !/^\d{1,16}$/.test(b.build) ||
    !("day" in b) ||
    typeof b.day !== "number" ||
    !Number.isSafeInteger(b.day) ||
    !("cohort" in b) ||
    typeof b.cohort !== "number" ||
    !Number.isSafeInteger(b.cohort) ||
    b.cohort < 0 ||
    b.cohort > b.day ||
    !("onboarded" in b) ||
    typeof b.onboarded !== "boolean"
  )
    return invalid();
  const mode = "mode" in b ? b.mode : "app";
  if (mode !== "app" && mode !== "online" && mode !== "offline") return invalid();
  const today = Math.floor(now / DAY_MS);
  const entries = Object.entries(b.counts);
  if (
    !entries.length ||
    entries.some(
      ([k, v]) =>
        !Object.hasOwn(actions, k) ||
        !Number.isSafeInteger(v) ||
        v < 0 ||
        v > (k === "firstReplyMs" ? DAY_MS : 100000),
    )
  )
    return invalid();
  if (b.day > today + 1) return invalid();
  if (b.day < today - 29) return new Response(null, { status: 204 });
  const install = await attributionHash(id),
    minute = Math.floor(now / 60000);
  const network = await hash(networkOf(request.headers.get("CF-Connecting-IP") ?? "local"));
  if (
    await overLimit(env, [
      { key: `ios-metrics:install:${install}:${minute}`, limit: 60, resetsAt: (minute + 1) * 60000 },
      { key: `ios-metrics:network:${network}:${minute}`, limit: 600, resetsAt: (minute + 1) * 60000 },
    ])
  )
    return error(429, "rate_limited", "Try again later.", 60);
  await env.DB.prepare(
    `INSERT INTO ios_action_days(day, build, install_hash, cohort, onboarded, mode, action, total)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, key, value FROM json_each(?7) WHERE true
    ON CONFLICT(day,build,install_hash,mode,action) DO UPDATE SET total=max(total,excluded.total)`,
  )
    .bind(b.day, b.build, install, b.cohort, Number(b.onboarded), mode, JSON.stringify(b.counts))
    .run();
  return new Response(null, { status: 204 });
}

const binaryFrame = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\+[a-f\d]{1,16}$/;
function frames(value: unknown, max: number): value is string[] {
  return Array.isArray(value) && value.length <= max && value.every(v => typeof v === "string" && binaryFrame.test(v));
}

function readCrashDetails(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const d = value as Record<string, unknown>;
  const field = (v: unknown, pattern: RegExp) => typeof v === "string" && pattern.test(v) ? v : null;
  const termination = field(d.termination, /^[A-Z][A-Z0-9_]{0,31} 0x[0-9a-f]{1,16}$/);
  const exceptionCode = field(d.exceptionCode, /^0x[0-9a-f]{1,16}$/);
  const osBuild = field(d.osBuild, /^\d{2,3}[A-Z]\d{1,6}[a-z]?$/);
  const stack = Array.isArray(d.stack)
    ? d.stack.filter(v => typeof v === "string" && binaryFrame.test(v)).slice(0, 24).join(" ")
    : "";
  return termination || exceptionCode || osBuild || stack ? { termination, exceptionCode, osBuild, stack } : null;
}

export async function recordCrash(request: Request, env: Env, now: number): Promise<Response> {
  const id = request.headers.get("Lively-Usage-ID") ?? "";
  const b = await readBatch(request);
  if (
    !INSTALL_ID.test(id) ||
    !b ||
    typeof b !== "object" ||
    !("id" in b) ||
    typeof b.id !== "string" ||
    !/^[a-f0-9]{64}$/.test(b.id) ||
    !("build" in b) ||
    typeof b.build !== "string" ||
    !/^\d{1,16}$/.test(b.build) ||
    !("day" in b) ||
    typeof b.day !== "number" ||
    !Number.isSafeInteger(b.day) ||
    b.day > Math.floor(now / DAY_MS) + 1 ||
    !("signal" in b) ||
    !code(b.signal) ||
    !("exception" in b) ||
    !code(b.exception) ||
    !("frames" in b) ||
    !frames(b.frames, 5)
  ) {
    return error(400, "invalid_crash", "Invalid crash summary.");
  }
  if (b.day >= Math.floor(now / DAY_MS) - 29) {
    const install = await hash("ios-crash:" + id.toLowerCase());
    const minute = Math.floor(now / 60000);
    const ip = await hash(networkOf(request.headers.get("CF-Connecting-IP") ?? "local"));
    if (
      await overLimit(env, [
        { key: `crash:${install}:${minute}`, limit: 60, resetsAt: (minute + 1) * 60000 },
        { key: `crash-net:${ip}:${minute}`, limit: 300, resetsAt: (minute + 1) * 60000 },
      ])
    )
      return error(429, "rate_limited", "Try again later.", 60);
    const report = env.DB.prepare("INSERT INTO ios_crashes VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING")
      .bind(b.day, install, b.id, b.build, b.signal, b.exception, b.frames.join(" "));
    // An older client may already have sent this report. Enrich it atomically on replay.
    const details = readCrashDetails("details" in b ? b.details : null);
    if (details) {
      await env.DB.batch([report, env.DB.prepare(`INSERT INTO ios_crash_details
        (install_hash, report, termination, exception_code, os_build, stack) VALUES(?,?,?,?,?,?)
        ON CONFLICT(install_hash, report) DO UPDATE SET
          termination=coalesce(termination, excluded.termination),
          exception_code=coalesce(exception_code, excluded.exception_code),
          os_build=coalesce(os_build, excluded.os_build),
          stack=CASE WHEN stack='' THEN excluded.stack ELSE stack END`)
        .bind(install, b.id, details.termination, details.exceptionCode, details.osBuild, details.stack)]);
    } else {
      await report.run();
    }
  }
  return new Response(null, { status: 204 });
}

function code(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255;
}
