import { createExecutionContext, env } from "cloudflare:test";
import { generateKeyPair, exportPKCS8 } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StaffBids } from "../src/staff/bids";

const account = 123, campaignId = 111, groupId = 222, keywordId = 333;
const key = { campaignId, groupId, keywordId };
const groupKey = { ...key, keywordId: null };
const money = (amount: string) => ({ amount, currency: "USD" });
let service: StaffBids;
beforeAll(async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const client = { clientId: "ads", teamId: "team", keyId: "signer", adAccountId: String(account),
    privateKey: await exportPKCS8(pair.privateKey) };
  service = new StaffBids(createExecutionContext(), { ...env, APPLE_ADS_CAMPAIGN_IDS: String(campaignId), APPLE_ADS_REPORTING: JSON.stringify(client) });
});
afterEach(() => vi.restoreAllMocks());

function apple() {
  const entity = { deleted: false, adAccountId: account, modificationTime: crypto.randomUUID() };
  const strategy = { bidStrategyType: "MANUAL_CPT", bidStrategyGoal: "TAP", bid: money("3") };
  const campaign = { ...entity, id: campaignId, name: "Test campaign", billingEvent: "TAPS", bidStrategy: strategy };
  const group = { ...entity, id: groupId, campaignId, name: "Discovery", automatedKeywordsOptIn: true, bidStrategy: { ...strategy } };
  const keyword = { ...entity, id: keywordId, campaignId, adGroupId: groupId, text: "voice & travel", matchType: "EXACT", bid: null as null | ReturnType<typeof money> };
  const second = { ...keyword, id: keywordId + 1, text: "new term", bid: money("2.25") };
  const rows = { campaigns: [campaign], adgroups: [group], keywords: [keyword, second] };
  const updates: { route: string; body: Record<string, unknown> }[] = [];
  const state = { reject: 0, failVerification: false };
  const offsets: number[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const req = new Request(url, init);
    expect(req.redirect).toBe("manual");
    if (req.url === "https://appleid.apple.com/auth/oauth2/token") return Response.json({access_token:"apple-token"});
    const path = new URL(req.url);
    expect(path.origin).toBe("https://api.ads.apple.com");
    expect(req.headers.get("X-AP-Context")).toBe("adAccountId="+account);
    const [, , type, id] = path.pathname.split("/");
    const collection = rows[type as keyof typeof rows];
    if (req.method === "POST") {
      const { filters, pagination } = await req.json<{filters: {field:string;operator:string;value:unknown}[];pagination:{offset:number}}>();
      expect(filters).toContainEqual(type === "campaigns" ? {field:"id",operator:"IN",value:[campaignId]} :
        {field:"campaignId",operator:"EQUALS",value:campaignId});
      if (type === "keywords") offsets.push(pagination.offset);
      return Response.json({result:collection.slice(pagination.offset,pagination.offset+1),pagination:{totalCount:collection.length}});
    }
    const row = collection.find(r => r.id === Number(id));
    if (!row) return new Response(null,{status:404});
    if (req.method === "GET") {
      if (state.failVerification && updates.length) return new Response(null,{status:403});
      return Response.json({result:row});
    }
    expect(req.method).toBe("PUT");
    const body = await req.json<Record<string,unknown>>();
    updates.push({route:path.pathname,body});
    if (state.reject) return new Response(null,{status:state.reject});
    Object.assign(row,body,{modificationTime:crypto.randomUUID()});
    return Response.json({result:row});
  });
  return { ...rows, campaign, group, keyword, updates, offsets, state };
}

describe("staff Apple Ads bid management", () => {
  it("lists paginated terms and updates an inherited keyword and Search Match independently", async () => {
    const a = apple();
    const book = await service.list(null);
    expect(a.offsets).toEqual([0,1]);
    expect(book.groups[0].targets.map(t=>t.name)).toEqual(["Search Match default","new term",a.keyword.text]);
    const first = (await service.get(key))!;
    expect(first).toMatchObject({amount:"3.00",inherited:true});
    const result = await service.update(key,first.version,"4.5");
    expect(result).toMatchObject({state:"saved",target:{amount:"4.50",inherited:false}});
    expect(a.updates).toEqual([{route:"/v1/keywords/"+keywordId,body:{bid:money("4.50")}}]);
    expect(await service.update(key,first.version,"9")).toMatchObject({state:"stale"});
    const originalGroup = (await service.get(groupKey))!;
    expect(await service.update(groupKey,originalGroup.version,"5.60")).toMatchObject({state:"saved",target:{amount:"5.60"}});
    expect(a.updates[1]).toEqual({route:"/v1/adgroups/"+groupId,body:{bidStrategy:{bidStrategyType:"MANUAL_CPT",bidStrategyGoal:"TAP",bid:money("5.60")}}});
    expect((await service.get(key))!.amount).toBe("4.50");
    expect(a.updates).toHaveLength(2);
  });

  it("validates the target, currency, strategy and current bid before a write", async () => {
    const a = apple();
    const form = (await service.get(key))!;
    for (const input of ["0","-1",".001","1.234","2e3","Infinity",""]) {
      expect(await service.update(key,form.version,input)).toMatchObject({state:"invalid"});
    }
    a.group.bidStrategy.bid = money("3.80");
    expect(await service.update(key,form.version,"4")).toMatchObject({state:"stale",target:{amount:"3.80"}});
    a.keyword.bid = {amount:"20",currency:"HKD"};
    expect(await service.get(key)).toBeNull();
    a.keyword.bid = money("3.00");
    a.keyword.adGroupId++;
    expect(await service.update(key,form.version,"4")).toBeNull();
    a.keyword.adGroupId = groupId;
    a.keyword.deleted = true;
    expect(await service.get(key)).toBeNull();
    a.keyword.deleted = false;
    a.campaign.adAccountId++;
    expect(await service.get(key)).toBeNull();
    a.campaign.adAccountId = account;
    a.group.bidStrategy.bidStrategyType = "MAX_CONVERSIONS";
    expect(await service.update(groupKey,form.version,"4")).toBeNull();
    expect(await service.update({...key,campaignId:campaignId+1},form.version,"4")).toBeNull();
    expect(a.updates).toHaveLength(0);
  });

  it("serializes competing staff updates and reports rejected and unconfirmed writes", async () => {
    const a = apple();
    const target = (await service.get(key))!;
    const concurrent = await Promise.all([service.update(key,target.version,"5"),service.update(key,target.version,"6")]);
    expect(concurrent.map(r=>r?.state)).toContain("saved");
    expect(a.updates).toHaveLength(1);
    const version = (await service.get(key))!.version;
    a.state.reject = 422;
    expect(await service.update(key,version,"7")).toMatchObject({state:"rejected"});
    a.state.reject = 0;
    a.state.failVerification = true;
    // The earlier PUT already exists, so enable verification failure only after a fresh PUT.
    a.updates.length = 0;
    expect(await service.update(key,version,"7")).toMatchObject({state:"unconfirmed"});
    expect(a.updates).toHaveLength(1);
    a.state.failVerification = false;
    expect((await service.get(key))!.amount).toBe("7.00");
  });
});
