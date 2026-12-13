import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hash, REGIONS, type Env, type Region } from "../src/broker";
import worker from "../src/index";
import { defaultFilter, insights } from "../src/staff/insights";

const start = Date.UTC(2026, 11, 11, 12);
const minute = 60_000;
let now: number;
let install: string;
let config: Env;
let keys: { client_reference_id: string; max_session_duration_seconds: number; expires_in_seconds: number }[];
let lookups: URL[];
let logs: (url: URL) => Response;
let failJP: boolean;
const page = (usage_logs: unknown[], next_page_cursor: string | null = null) =>
  Response.json({ usage_logs, next_page_cursor });
const usage = (index: number, ms: number) => ({
  client_reference_id: keys[index].client_reference_id,
  input_audio_duration_ms: ms,
});

beforeEach(async () => {
  now = start;
  install = crypto.randomUUID();
  config = { ...env };
  keys = [];
  lookups = [];
  logs = () => page([]);
  failJP = false;
  await env.DB.batch(
    ["listening_grants", "counters", "broker_outcomes"].map((t) => env.DB.prepare("DELETE FROM " + t)),
  );
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/usage-logs") {
      lookups.push(url);
      return logs(url);
    }
    if (failJP && url.origin === REGIONS.jp.api) return new Response("", { status: 503 });
    const key = JSON.parse(String(init?.body));
    keys.push(key);
    return Response.json({
      api_key: crypto.randomUUID(),
      expires_at: new Date(now + key.expires_in_seconds * 1000).toISOString(),
    });
  });
});
afterEach(() => vi.restoreAllMocks());

async function request(region: Region = "us") {
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request("https://broker.test/v1/soniox/key", {
      method: "POST",
      headers: { "Lively-Install-ID": install, "Lively-Region": region, "CF-Connecting-IP": "192.0.2.1" },
    }),
    config,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return {
    status: res.status,
    retry: Number(res.headers.get("Retry-After")),
    ...(await res.json<{ max_session_seconds?: number; plan?: string; limit_scope?: string; region?: string }>()),
  };
}

it.each([
  [34, 2, 7],
  [17, 14, 16],
])("can start a fourth session after %i, %i and %i seconds", async (...durations) => {
  logs = () => page(keys.map((_, i) => usage(i, durations[i] * 1000)));
  for (const seconds of durations) {
    expect((await request()).status).toBe(200);
    now += seconds * 1000;
  }
  const fourth = await request();
  expect(fourth.status).toBe(200);
  expect(fourth.max_session_seconds).toBe(Number(config.KEY_CHARGE_SECONDS));
});

it("keeps listening after three short connections and stops at the measured daily allowance", async () => {
  const limit = Number(config.PER_INSTALL_MINUTES_PER_DAY) * 60;
  const chunk = Number(config.KEY_CHARGE_SECONDS);
  const durations = [1_001, 0, 35_000, chunk * 1000, chunk * 1000];
  logs = () => page(keys.map((_, i) => usage(i, durations[i])));
  for (const [i, ms] of durations.entries()) {
    expect(await request()).toMatchObject({ status: 200, max_session_seconds: chunk });
    if (i < 2) expect(lookups).toHaveLength(0);
    now += ms + 6_000;
  }
  expect(new Set(keys.map((k) => k.client_reference_id)).size).toBe(keys.length);
  const remaining = limit - durations.reduce((sum, ms) => sum + Math.ceil(ms / 1000), 0);
  expect(await request()).toMatchObject({ status: 200, max_session_seconds: remaining });
  expect(keys.at(-1)?.max_session_duration_seconds).toBe(remaining);
  now += remaining * 1000;
  durations.push(remaining * 1000);
  expect(await request()).toMatchObject({ status: 429, plan: "free", limit_scope: "listening" });
  const health = await insights(config.DB, now, defaultFilter);
  expect(health.health).toMatchObject([{ reason: "listening_quota", requests: 1 }]);
  now += 86_400_000;
  expect(await request()).toMatchObject({ status: 200, max_session_seconds: chunk });
});

it("holds live keys, coalesces retries and recovers a delayed zero-audio stream", async () => {
  config.PER_INSTALL_MINUTES_PER_DAY = "1";
  const first = await request();
  now += 1000;
  const attempts = await Promise.all([request(), request(), request()]);
  for (const attempt of attempts) {
    expect(attempt.status).toBe(429);
    expect(attempt.plan).toBeUndefined();
    expect(attempt.retry).toBeGreaterThan(0);
    expect(attempt.retry).toBeLessThanOrEqual(60);
  }
  expect(lookups).toHaveLength(1);
  expect(keys).toHaveLength(1);
  const health = await insights(config.DB, now, defaultFilter);
  expect(health.health).toMatchObject([{ reason: "listening_pending", requests: attempts.length }]);
  now += attempts[0].retry * 1000;
  logs = () => page([usage(0, 0)]);
  const resumed = await Promise.all([request(), request(), request()]);
  expect(resumed.filter((r) => r.status === 200).map((r) => r.max_session_seconds)).toEqual([
    first.max_session_seconds,
  ]);
  expect(keys).toHaveLength(2);
});

it("releases an unopened key only after the latest stream end and log grace, bounding missing-log credit", async () => {
  config.PER_INSTALL_MINUTES_PER_DAY = "1";
  const first = await request();
  now += (keys[0].expires_in_seconds + first.max_session_seconds!) * 1000;
  expect((await request()).status).toBe(429);
  now += minute;
  expect(await request()).toMatchObject({ status: 200, max_session_seconds: first.max_session_seconds });
  now += 10 * minute;
  expect(await request()).toMatchObject({ status: 429, limit_scope: "listening" });
  expect(keys).toHaveLength(2);
});

it("replaces a provisional missing-log credit when a late usage record arrives", async () => {
  config.PER_INSTALL_MINUTES_PER_DAY = "1";
  await request();
  now += 5 * minute;
  expect((await request()).status).toBe(200);
  logs = () => page([usage(0, 35_000), usage(1, 5_000)]);
  now += minute;
  expect((await request()).max_session_seconds).toBe(60 - 35 - 5);
});

it("looks up the actual minting project across failover and uses exact references on later pages", async () => {
  config.PER_INSTALL_MINUTES_PER_DAY = "3";
  failJP = true;
  expect((await request("jp")).region).toBe("us");
  failJP = false;
  now += 10_000;
  logs = (url) =>
    url.searchParams.has("cursor")
      ? page([usage(0, 7_500)])
      : page([{ client_reference_id: "unrelated", input_audio_duration_ms: 1 }], "next");
  expect((await request("jp")).max_session_seconds).toBe(Number(config.KEY_CHARGE_SECONDS));
  expect(lookups.map((u) => u.origin)).toEqual([REGIONS.us.api, REGIONS.us.api]);
  expect(lookups[1].searchParams.get("cursor")).toBe("next");
  expect(lookups[1].searchParams.get("start_time")).toBe(lookups[0].searchParams.get("start_time"));
  now += 90_000;
  logs = () => page([usage(0, 0), usage(1, 90_000)]);
  expect((await request()).max_session_seconds).toBe(180 - 8 - 90);
  expect(lookups.at(-1)?.origin).toBe(REGIONS.jp.api);
});

it("settles EU and Japan streams against one allowance using each project's own logs", async () => {
  config.PER_INSTALL_MINUTES_PER_DAY = "4";
  expect((await request("eu")).region).toBe("eu");
  now += 90_000;
  expect((await request("jp")).region).toBe("jp");
  now += 60_000;
  logs = (url) => url.origin === REGIONS.eu.api ? page([usage(0, 90_000)]) : page([usage(1, 60_000)]);
  expect(await request("us")).toMatchObject({ region: "us", max_session_seconds: 240 - 90 - 60 });
  const projects = vi.mocked(fetch).mock.calls.flatMap(([input, init]) => {
    const url = new URL(String(input));
    return url.pathname === "/v1/usage-logs" ? [[url.origin, new Headers(init?.headers).get("Authorization")]] : [];
  });
  expect(Object.fromEntries(projects)).toEqual({
    [REGIONS.eu.api]: `Bearer ${config.SONIOX_API_KEY_EU}`,
    [REGIONS.jp.api]: `Bearer ${config.SONIOX_API_KEY_JP}`,
  });
});

it("never credits unavailable, malformed, or incomplete usage and retries later", async () => {
  config.PER_INSTALL_MINUTES_PER_DAY = "1";
  await request();
  now += 5 * minute;
  for (const broken of [
    () => {
      throw new Error("offline");
    },
    () => new Response("", { status: 403 }),
    () => Response.json({}),
    () => page([{}]),
    () => page([usage(0, -1000)]),
    () => page([], "more"),
  ]) {
    logs = broken;
    expect((await request()).status).toBe(429);
    now += minute;
  }
  expect(keys).toHaveLength(1);
  logs = () => page([usage(0, 15_000)]);
  expect((await request()).max_session_seconds).toBe(45);
});

it("preserves the charge on pre-migration keys without unique references", async () => {
  config.PER_INSTALL_MINUTES_PER_DAY = "1";
  await env.DB.prepare("INSERT INTO listening_grants(id, day, install_hash, seconds) VALUES (?,?,?,?)")
    .bind(crypto.randomUUID(), Math.floor(now / 86_400_000), await hash("install:" + install), 60)
    .run();
  expect(await request()).toMatchObject({ status: 429, limit_scope: "listening" });
  expect(lookups).toHaveLength(0);
});

it("keeps the independent IP cap even when the provider reports no audio", async () => {
  config.PER_IP_MINUTES_PER_DAY = config.PER_INSTALL_MINUTES_PER_DAY = "1";
  await request();
  logs = () => page([usage(0, 0)]);
  now += minute;
  expect(await request()).toMatchObject({ status: 429, limit_scope: "network" });
  expect(keys).toHaveLength(1);
});
