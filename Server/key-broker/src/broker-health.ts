import { hash, INSTALL_ID, type Env } from "./broker";
import { DAY_MS } from "./app-usage";

// Track application endpoints, never arbitrary paths or arbitrary header values.
// A separate namespace keeps operational counts independent of product analytics.
const clients: Record<string, string> = {
  "/v1/soniox/key": "Lively-Install-ID",
  "/v1/soniox/tts-key": "Lively-Install-ID",
  "/v1/translate": "Lively-Install-ID",
  "/v1/allowance": "Lively-Install-ID",
  "/v1/apple-ads/attribution": "Lively-Attribution-ID",
  "/v1/paywall": "Lively-Paywall-ID",
  "/v1/app-usage": "Lively-Usage-ID",
  "/v1/ios-metrics": "Lively-Paywall-ID",
  "/v1/appstore/notifications": "",
  "/v1/ios-crashes": "Lively-Usage-ID",
};
const reasons = new Set([
  "capacity",
  "upstream",
  "rate_limited",
  "attribution_unavailable",
  "token_not_ready",
  "invalid_token",
  "products_unavailable",
  "denied",
  "invalid_metrics",
  "invalid_request",
  "bad_install_id",
]);

export async function recordOutcome(
  env: Env,
  request: Request,
  route: string,
  now: number,
  response?: Response,
) {
  if (!Object.hasOwn(clients, route)) return;
  const status = response?.status ?? 500;
  let reason = response ? "http_" + status : "exception";
  if (response && status >= 400 && response.headers.get("Content-Type")?.includes("application/json")) {
    const body = await response
      .json<{ error?: string; limit_scope?: string; plan?: string }>()
      .catch(() => null);
    if (body?.error && reasons.has(body.error)) reason = body.error;
    if (status === 429 && reason === "rate_limited") {
      if (body?.limit_scope === "listening" || body?.limit_scope === "network")
        reason = body.limit_scope + "_quota";
      else if (body?.limit_scope === "listening_pending") reason = "listening_pending";
      else if (body?.plan === "free" || body?.plan === "pro") reason = "daily_quota";
      else if (response.headers.has("Retry-After") && Number(response.headers.get("Retry-After")) <= 60)
        reason = "short_rate_limit";
    }
  }
  const id = clients[route] ? (request.headers.get(clients[route]) ?? "") : "";
  const client = INSTALL_ID.test(id) ? await hash("broker-health:" + id.toLowerCase()) : "";
  const build = /\bLively\/(\d{1,16})\b/.exec(request.headers.get("User-Agent") ?? "")?.[1] ?? "unknown";
  await env.DB.prepare(
    `INSERT INTO broker_outcomes VALUES(?,?,?,?,?,?,1,?)
    ON CONFLICT(day,route,build,client,status,reason) DO UPDATE SET
    requests=requests+1,last_ms=max(last_ms,excluded.last_ms)`,
  )
    .bind(Math.floor(now / DAY_MS), route, build, client, status, reason, now)
    .run();
}
