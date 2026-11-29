import { createExecutionContext, env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { paywall, recordLifecycle, recordOrder } from "../src/paywall";
import { recordPlayOrders } from "../src/play";
import { offerings } from "../src/offerings";
import { attributionHash } from "../src/apple-ads";
import { StaffExperiments } from "../src/staff/experiments";
import { paidLeader, revenueLeader, paywallReport, type PaywallRow } from "../src/staff/paywalls";

const DAY = 86_400_000;
const start = Date.now() - 20 * DAY;
const service = new StaffExperiments(createExecutionContext(), env);
function call(id: string, action = "assign", reference = "", placement = "settings", platform = "ios", now = start, playVersion = "123") {
  return paywall(new Request("https://broker.test/v1/paywall", { method: "POST", headers: {
    "Lively-Paywall-ID": id, "Lively-Paywall-Action": action, "Lively-Paywall-Reference": reference,
    "Lively-Store-Currency":"USD", "Lively-Trial-Eligible":"1", "Lively-Placement": placement, "Lively-Platform": platform,
    "Lively-Play-Version": playVersion,
  } }), { ...env, PAYWALL_PLAY_PRODUCTION_BUILDS: "122,123" }, now);
}
async function assign(id: string, placement = "settings", platform = "ios", now = start) {
  return (await call(id, "assign", "", placement, platform, now)).json<{ experiment: string | null; reference: string; plans: string[] }>();
}
async function create(id: string, options: Record<string,string> = {}) {
  const fields = Object.fromEntries(Object.entries(offerings).flatMap(([v, plans]) => [
    [v+"1", plans[0]], [v+"2", plans[1]], [v+"weight","1"],
  ]));
  return service.create({ ...fields, id, platform: "all", placement: "all", keyword: "", ...options });
}

beforeEach(async () => {
  await env.DB.batch([
    ...["paywall_lifecycle","paywall_orders","paywall_cohort","paywall_play_test_installs","apple_ads_installs"].map(t => env.DB.prepare("DELETE FROM " + t)),
    env.DB.prepare("DELETE FROM paywall_experiments WHERE id!='plans-v1'"),
    env.DB.prepare("UPDATE paywall_experiments SET state='paused',revision=1,winner=NULL WHERE id='plans-v1'"),
  ]);
});

describe("paywall delivery", () => {
  it("starts follow-up at confirmed delivery after a lost assignment response and recovers lost client telemetry from a receipt", async () => {
    await service.change("plans-v1", 1, "start");
    const id = crypto.randomUUID(), checkoutOnly = crypto.randomUUID();
    const reservation = await assign(id);
    const other = await assign(checkoutOnly);
    expect(await paywallReport(env.DB, start + 30 * DAY)).toEqual([]);
    expect(await assign(id, "limit", "ios", start + 10 * DAY)).toEqual(reservation);
    await call(id, "received", reservation.reference, "limit", "ios", start + 10 * DAY);
    await call(id, "view", reservation.reference, "limit", "ios", start + 11 * DAY);
    await recordOrder(env, other.reference, "apple", "verified", "monthly", start + DAY, start + DAY, false, 4990, "USD");
    const early = await paywallReport(env.DB, start + 15 * DAY);
    expect(early.find(row => row.segment === "Placement · limit")).toMatchObject({ mature: 0, enrolled: 1 });
    expect(early.find(row => row.segment === "Placement · settings")).toMatchObject({ mature: 1, paid: 1, gross: {USD: 4.99} });
    const mature = await paywallReport(env.DB, start + 24 * DAY);
    expect(mature.find(row => row.segment === "Placement · limit")).toMatchObject({ mature: 1, views: 1, paid: 0 });
  });

  it("admits production Play versions and excludes a verified license tester from past and future cohorts", async () => {
    await service.change("plans-v1", 1, "start");
    const id = crypto.randomUUID();
    for (const version of ["", "124"]) {
      const response = await call(id, "assign", "", "settings", "android", start, version);
      expect(await response.json()).toMatchObject({ experiment: null });
    }
    const assigned = await assign(id, "settings", "android");
    const upgraded = await call(id, "assign", "", "settings", "android", start, "124");
    expect(await upgraded.json()).toEqual(assigned);
    await call(id, "view", assigned.reference, "settings", "android");
    expect((await paywallReport(env.DB, start + 14 * DAY))[0]).toMatchObject({ enrolled: 1, mature: 1 });
    await recordPlayOrders(env, { testPurchase: {}, externalAccountIdentifiers: { obfuscatedExternalAccountId: assigned.reference } }, "test", start);
    expect(await paywallReport(env.DB, start + 14 * DAY)).toEqual([]);
    expect((await assign(id, "settings", "android")).experiment).toBeNull();
  });

  it("starts paused, keeps concurrent assignments sticky across placements, and rolls out without mixing cohorts", async () => {
    const id = crypto.randomUUID();
    expect(await assign(id)).toMatchObject({experiment:null,plans:offerings.A});
    expect(await service.change("plans-v1",1,"start")).toBe("saved");
    const [first,second] = await Promise.all([assign(id),assign(id,"limit")]);
    expect(first).toEqual(second);
    expect(first.reference).toBeTruthy();
    expect(Object.values(offerings)).toContainEqual(first.plans);
    expect(await service.change("plans-v1",1,"pause")).toBe("conflict");
    expect(await service.change("plans-v1",2,"pause")).toBe("saved");
    expect(await assign(id)).toEqual(first);
    expect((await assign(crypto.randomUUID())).experiment).toBeNull();
    expect(await service.change("plans-v1",3,"rollout-C")).toBe("saved");
    expect(await assign(id)).toMatchObject({experiment:null,reference:null,plans:offerings.C});
    expect(await service.change("plans-v1",4,"end")).toBe("saved");
    expect((await assign(id)).plans).toEqual(offerings.A);
  });

  it("targets known keywords and placements, preserves a late-attributed user's cohort and isolates successive runs", async () => {
    const id = crypto.randomUUID(), late = crypto.randomUUID();
    expect(await create("travel", {platform:"ios",placement:"limit",keyword:"123"})).toBe("saved");
    expect(await create("travel")).toBe("conflict");
    expect(await create("bad", {A1:"unknown"})).toBe("invalid");
    expect(await create("bad", {Aweight:"0"})).toBe("invalid");
    await service.change("travel",1,"start");
    await service.change("plans-v1",1,"start");
    const original = await assign(late,"limit");
    for (const value of [id,late]) await env.DB.prepare("INSERT INTO apple_ads_installs(install_hash,token_hash,campaign_id,ad_group_id,keyword_id,received_at) VALUES (?,?,1,2,123,1)")
      .bind(await attributionHash(value),crypto.randomUUID()).run();
    expect((await assign(late,"limit")).reference).toBe(original.reference);
    expect((await assign(id,"limit")).experiment).toBe("travel");
    expect((await assign(crypto.randomUUID(),"limit","android")).experiment).toBe("plans-v1");
    await service.change("plans-v1",2,"end");
    const next = await assign(late,"limit");
    expect(next.experiment).toBe("travel");
    expect(next.reference).not.toBe(original.reference);
    await call(late,"view",original.reference);
    await call(id,"checkout",next.reference);
    expect(await env.DB.prepare("SELECT checkout,viewed FROM paywall_cohort WHERE reference=?").bind(next.reference).first())
      .toEqual({checkout:0,viewed:0});
  });

  it("counts each install and store order once, with late keyword names, mature denominators and currency-specific gross", async () => {
    await service.change("plans-v1",1,"start");
    const id = crypto.randomUUID(), cohort = await assign(id);
    const variant = Object.entries(offerings).find(([,v]) => v.join() === cohort.plans.join())![0];
    for (let i=0;i<2;i++) {
      await call(id,"view",cohort.reference); await call(id,"checkout",cohort.reference);
      await recordOrder(env,cohort.reference,"apple","trial","yearly_trial",start+10,start+10,true,0);
      await recordOrder(env,cohort.reference,"apple","order","yearly_trial",start+10,start+7*DAY,false,39990,"USD");
    }
    await recordOrder(env,cohort.reference,"apple","late","weekly",start+10,start+14*DAY,false,2990,"USD");
    await recordOrder(env,cohort.reference,"apple","restored","monthly",start-1,start+DAY,false,4990,"EUR");
    await recordOrder(env,cohort.reference,"play","wrong store","weekly",start+10,start+DAY,false,2990,"EUR");
    await env.DB.prepare("INSERT INTO apple_ads_installs(install_hash,token_hash,campaign_id,ad_group_id,keyword_id,received_at) SELECT ?,?,campaign_id,ad_group_id,keyword_id,1 FROM apple_ads_keywords LIMIT 1")
      .bind(await attributionHash(id),crypto.randomUUID()).run();
    expect((await paywallReport(env.DB,start+10*DAY)).find(r=>r.segment==="All installs")).toMatchObject({mature:0,paid:0,trials:1,gross:{}});
    const rows = await paywallReport(env.DB,start+14*DAY);
    for (const row of rows) expect(row).toMatchObject({variant,enrolled:1,views:1,checkouts:1,trials:1,mature:1,paid:1,matureTrials:1,convertedTrials:1,gross:{USD:39.99}});
    await recordLifecycle(env,cohort.reference,"apple","billing",start+30*DAY);
    await recordLifecycle(env,cohort.reference,"apple","billing",start+40*DAY);
    expect(await paywallReport(env.DB,start+59*DAY,60)).toEqual([]);
    expect((await paywallReport(env.DB,start+60*DAY,60))[0]).toMatchObject({mature:1,paid:1,repeatPayers:1,billing:1,gross:{USD:42.98}});
    expect(rows.some(row=>row.segment.startsWith("Apple Ads · "))).toBe(true);
    expect(paidLeader(rows.filter(r=>r.segment==="All installs"))).toBeNull();
  });

  it("compares revenue per install within currency, including nonpayers, without promoting a tie or mixed currency", () => {
    const rows = [{variant:"A",mature:100,gross:{USD:100}},{variant:"B",mature:20,gross:{USD:60}},
      {variant:"C",mature:10,gross:{}}] as PaywallRow[];
    expect(revenueLeader(rows,"USD")).toBe("B");
    rows[0].gross.USD = 300;
    expect(revenueLeader(rows,"USD")).toBeNull();
    rows[2].gross.EUR = 50;
    expect(revenueLeader(rows,"USD")).toBeNull();
  });

  it("labels only a separated paid leader and withholds it for sparse, immature or tied arms", () => {
    const row = (variant: string, mature: number, paid: number) => ({variant,mature,paid} as PaywallRow);
    expect(paidLeader([row("A",500,100),row("B",500,200),row("C",500,120)])).toBe("B");
    expect(paidLeader([row("A",10,1),row("B",10,2),row("C",10,0)])).toBeNull();
    expect(paidLeader([row("A",500,100),row("B",500,100),row("C",0,0)])).toBeNull();
  });
});
