import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, expect, it } from "vitest";
import broker from "../src/index";
import { DAY_MS } from "../src/app-usage";
import { recordAppleAdsPurchase } from "../src/apple-ads";
import { recordOutcome } from "../src/broker-health";
import { insights, defaultFilter } from "../src/staff/insights";
import { activationPanels, reliabilityPanels } from "../src/staff/insight-views";

const now = Date.now(),
  today = Math.floor(now / DAY_MS);
const build = "2026120401",
  first = today - 9;
const post = (path: string, body: unknown, id: string, header = "Lively-Paywall-ID") =>
  broker.fetch(
    new Request("https://broker.example/v1/" + path, {
      method: "POST",
      headers: { [header]: id },
      body: JSON.stringify(body),
    }),
    env,
  );
const metrics = (id: string, day: number, counts: Record<string, number>, version = build) =>
  post("ios-metrics", { day, cohort: first, onboarded: false, build: version, counts }, id);
beforeEach(async () => {
  await env.DB.batch(
    [
      "ios_action_days",
      "ios_crashes",
      "broker_outcomes",
      "apple_ads_installs",
      "apple_ads_subscriptions",
      "counters",
    ].map((t) => env.DB.prepare("DELETE FROM " + t)),
  );
});

it("projects offline replays, upgrades, mature retention and signed purchase outcomes into an acquisition cohort", async () => {
  const id = crypto.randomUUID(),
    other = crypto.randomUUID(),
    original = crypto.randomUUID();
  expect(
    (
      await metrics(id, first, {
        open: 2,
        onboarding: 1,
        mic: 2,
        firstAttemptReply: 1,
        listening: 1,
        turnOnline: 3,
        firstReply: 1,
        firstReplyMs: 1200,
        exchange: 1,
      })
    ).status,
  ).toBe(204);
  await metrics(id, first, { open: 1, mic: 1, turnOnline: 1 });
  await metrics(id, first + 1, { open: 1, paywallSettings: 1, offers: 1, checkout: 1 });
  await metrics(id, first + 7, { open: 1 }, "2026120402");
  await metrics(other, first, { open: 1, settings: 1 });
  const { attributionHash } = await import("../src/apple-ads");
  await env.DB.prepare("INSERT INTO apple_ads_installs VALUES(?,?,?,?,?,?,?,?)")
    .bind(await attributionHash(id), "token", 1, 1, null, "Click", "Download", first * 86400)
    .run();
  const purchase = {
    productId: "hk.cautela.lively.pro.yearly_trial",
    bundleId: "hk.cautela.lively",
    signedDate: now,
    environment: "Production",
    type: "Auto-Renewable Subscription",
    inAppOwnershipType: "PURCHASED",
    appAccountToken: id,
    transactionId: original,
    originalTransactionId: original,
    purchaseDate: (first + 1) * DAY_MS,
    price: 0,
    offerType: 1,
  };
  await recordAppleAdsPurchase(
    { ...purchase, transactionId: "renewal", price: 4990, purchaseDate: (first + 8) * DAY_MS },
    env,
  );
  await recordAppleAdsPurchase(purchase, env);
  const result = await insights(env.DB, now, { ...defaultFilter, source: "ads" });
  expect(result.cohort).toMatchObject({
    installs: 1,
    started: 1,
    replied: 1,
    firstAttemptReply: 1,
    firstAttemptExchange: 0,
    exchange: 1,
    trial: 1,
    paid: 1,
    d1: 1,
    d7: 1,
    d7Eligible: 1,
  });
  expect(result.dailyTranslations.reduce((total, day) => total + day.count, 0)).toBe(1);
  expect(result.actions.find((a) => a.action === "turnOnline")).toMatchObject({ installs: 1, total: 3 });
  expect(result.builds).toHaveLength(2);
  expect((await insights(env.DB, now, { ...defaultFilter, source: "unattributed" })).cohort).toMatchObject({
    installs: 1,
    replied: 0,
    trial: 0,
    paid: 0,
  });
  expect((await insights(env.DB, now, { days: 7, source: "all" })).cohort.installs).toBe(0);
  expect(activationPanels(result, now)).toContain("1.2 s");
});

it("charts returning translators even if no installation joined in the reporting window", async () => {
  const id = crypto.randomUUID();
  await metrics(id, first, { open: 1 });
  await metrics(id, today, { firstReply: 3 });
  const result = await insights(env.DB, now, { days: 7, source: "all" });
  expect(result.cohort.installs).toBe(0);
  expect(result.dailyTranslations.at(-1)?.count).toBe(1);
  expect(activationPanels(result, now)).toContain('aria-label="Installs completing a speech translation by UTC day.');
  expect(reliabilityPanels(result, now)).toContain('class="partial-zero"');
});

it("deduplicates diagnostics by installation and report while grouping symbolication frames across installs", async () => {
  const id = crypto.randomUUID(),
    crash = {
      id: "a".repeat(64),
      day: today,
      build,
      signal: 11,
      exception: 1,
      frames: [crypto.randomUUID() + "+3f"],
    };
  for (const install of [id, id, crypto.randomUUID()])
    expect((await post("ios-crashes", crash, install, "Lively-Usage-ID")).status).toBe(204);
  expect(
    (await post("ios-crashes", { ...crash, frames: ["unexpected text"] }, id, "Lively-Usage-ID")).status,
  ).toBe(400);
  expect((await metrics(id, today, { freeform: 1 })).status).toBe(400);
  const result = await insights(env.DB, now, defaultFilter);
  expect(result.crashes).toMatchObject([{ reports: 2, installs: 2, frames: crash.frames[0] }]);
  expect(reliabilityPanels(result, now)).toContain(crash.frames[0]);
  expect(await env.DB.prepare("SELECT install_hash FROM ios_crashes LIMIT 1").first("install_hash")).not.toBe(
    id,
  );
});

it("enriches a legacy crash on replay, retaining one report and only validated diagnostic fields", async () => {
  const id = crypto.randomUUID(), frame = crypto.randomUUID() + "+42";
  const crash = { id: "b".repeat(64), day: today, build, signal: 9, exception: 10, frames: [frame] };
  const details = { termination: "FRONTBOARD 0x8badf00d", osBuild: "24A5430a", exceptionCode: "0x0", stack: [frame] };
  expect((await post("ios-crashes", crash, id, "Lively-Usage-ID")).status).toBe(204);
  const partial = { ...crash, details: { ...details, termination: "private text", stack: [frame, "private text"] } };
  expect((await post("ios-crashes", partial, id, "Lively-Usage-ID")).status).toBe(204);
  const initial = await insights(env.DB, now, defaultFilter);
  expect(initial.crashes).toMatchObject([{ reports: 1, termination: null, os_build: details.osBuild, stack: frame }]);
  for (const body of [{ ...crash, details }, crash, partial]) {
    expect((await post("ios-crashes", body, id, "Lively-Usage-ID")).status).toBe(204);
  }
  const result = await insights(env.DB, now, defaultFilter);
  expect(result.crashes).toMatchObject([{ reports: 1, termination: details.termination, stack: frame }]);
  expect(reliabilityPanels(result, now)).toContain(details.termination);
  expect((await metrics(id, today, { speechFreeLimit: 1, speechProviderRequest: 2 })).status).toBe(204);
  expect((await insights(env.DB, now, defaultFilter)).actions).toEqual(expect.arrayContaining([
    { action: "speechFreeLimit", installs: 1, total: 1 }, { action: "speechProviderRequest", installs: 1, total: 2 },
  ]));
});

it("groups repeated failures by cause and build and resolves only later successes on the same route", async () => {
  const ids = Array.from({ length: 3 }, () => crypto.randomUUID()),
    route = "/v1/soniox/key";
  const req = (id: string) =>
    new Request("https://broker.example" + route, {
      headers: { "Lively-Install-ID": id, "User-Agent": "Lively/" + build },
    });
  const denied = () => Response.json({ error: "rate_limited", limit_scope: "listening" }, { status: 429 });
  for (const id of [...ids, ids[0]]) await recordOutcome(env, req(id), route, now - 1000, denied());
  await recordOutcome(env, req(ids[0]), route, now, new Response());
  const result = await insights(env.DB, now, defaultFilter);
  expect(result).toMatchObject({
    limits: 4,
    requests: 5,
    health: [{ reason: "listening_quota", requests: 4, clients: 3, repeat: 1, recent: 3, recovered: 1 }],
  });
  expect(reliabilityPanels(result, now)).toContain("3 installs affected");
  expect(result.dailyHealth.at(-1)?.count).toBe(0);
  const ctx = createExecutionContext();
  const res = await broker.fetch(
    new Request("https://broker.example/v1/apple-ads/attribution", { method: "POST" }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  expect(res.status).toBe(400);
  await recordOutcome(env, req(ids[0]), route, now, new Response(null, { status: 503 }));
  const afterFailure = await insights(env.DB, now, defaultFilter);
  expect(afterFailure.dailyHealth.at(-1)?.count).toBe(1);
  expect(
    afterFailure.health.some(
      (row) => row.route === "/v1/apple-ads/attribution" && row.clients === 0,
    ),
  ).toBe(true);
});
