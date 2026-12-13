import { exports as workers } from "cloudflare:workers";
import { createExecutionContext, env } from "cloudflare:test";
import { SignJWT, exportJWK, exportPKCS8, generateKeyPair, jwtVerify, type JWTPayload, type JWK } from "jose";
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import staff, { type ConsoleEnv } from "../src/staff/console";
import { StaffBids } from "../src/staff/bids";
import { StaffExperiments } from "../src/staff/experiments";
import { StaffReports } from "../src/staff/reports";
import { hash } from "../src/broker";
import { referenceHash } from "../src/staff/observations";
import broker from "../src/index";

const origin = "https://admin-lively.cautela.hk";
const audience = crypto.randomUUID();
const support = crypto.randomUUID();
const analyst = crypto.randomUUID();
const idp = crypto.randomUUID();
const issuer = "https://test-lively.cloudflareaccess.com";
const reports = new StaffReports(createExecutionContext(), env);
const bindings: ConsoleEnv = {
  BIDS: new StaffBids(createExecutionContext(), env),
  STAFF_READ_LIMIT: { limit: async () => ({ success: true }) }, REPORTS: reports, STAFF_ACCESS_ISSUER: issuer,
  STAFF_ACCESS_AUD: audience, STAFF_IDP_ID: idp, STAFF_SUPPORT_IDS: support, STAFF_ANALYST_IDS: analyst,
};
const staffEmail = "staff@example.com";
const assertions = new Map<string, string>();
let signingKey: CryptoKey;
let jwk: JWK;

async function sign(subject: string, overrides: JWTPayload = {}, privateKey = signingKey) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ iss: issuer, aud: [audience], iat: now, exp: now + 3600, nbf: now,
    type: "app", sub: subject, email: staffEmail, ...overrides })
    .setProtectedHeader({ alg: "RS256", kid: "staff-test" }).sign(privateKey);
}

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  signingKey = pair.privateKey;
  jwk = { ...await exportJWK(pair.publicKey), alg: "RS256", kid: "staff-test" };
  for (const id of [support, analyst]) assertions.set(id, await sign(id));
});
beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async url => {
    if (String(url) !== issuer + "/cdn-cgi/access/certs") return new Response(null, { status: 503 });
    return Response.json({ keys: [jwk] });
  });
});
afterEach(() => vi.restoreAllMocks());

function context(id: string, aud = audience, email = staffEmail, overrides: Record<string, unknown> = {}) {
  const ctx = createExecutionContext();
  Object.defineProperty(ctx, "access", { value: { aud, getIdentity: async () => ({
    user_uuid: id, email, idp: { id: idp, type: "cloudflare" }, iat: Math.floor(Date.now() / 1000), ...overrides,
  }) } });
  return ctx;
}
function staffRequest(path: string, id: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Cf-Access-Jwt-Assertion", assertions.get(id)!);
  return new Request(origin + path, { ...init, headers });
}
function get(path: string, id: string) {
  return staff.fetch(staffRequest(path, id), bindings, context(id));
}
function lookup(path: string, query: string, id = support, initiator = origin) {
  return staff.fetch(staffRequest(path, id, { method: "POST", headers: { Origin: initiator },
    body: new URLSearchParams({ q: query }) }), bindings, context(id));
}

describe("staff access", () => {
  it("requires a platform-authenticated human in the configured application and role, on every route", async () => {
    for (const path of ["/", "/users", "/subscriptions", "/overview", "/console.css"]) {
      const req = staffRequest(path, support, { headers: { "Cf-Access-Authenticated-User-Email": staffEmail, Authorization: "Bearer customer" } });
      for (const ctx of [createExecutionContext(), context(support, "another-app"), context(crypto.randomUUID()), context(support, audience, "")]) {
        expect((await staff.fetch(req, bindings, ctx)).status).toBe(403);
      }
      expect((await staff.fetch(req, { REPORTS: reports, BIDS: bindings.BIDS, STAFF_READ_LIMIT: bindings.STAFF_READ_LIMIT }, context(support))).status).toBe(403);
      expect((await staff.fetch(new Request("https://alternate.workers.dev" + path), bindings, context(support))).status).toBe(404);
      if (path !== "/") expect((await broker.fetch(new Request("https://lively.cautela.hk" + path), env)).status).toBe(404);
    }
  });

  it("maps only the pinned OTP mailbox and provider to current grants and audits its real subject", async () => {
    const email = "operator@example.net";
    const otpProvider = crypto.randomUUID();
    const otpSubject = crypto.randomUUID();
    const policy = { ...bindings, STAFF_OTP_IDP_ID: otpProvider, STAFF_OTP_EMAIL: email, STAFF_OTP_ROLE_SUBJECT: analyst };
    const identity = (mailbox: string, provider = otpProvider) =>
      context(otpSubject, audience, mailbox, { idp: { id: provider, type: "onetimepin" } });
    const request = async (path: string, mailbox: string) => new Request(origin + path, {
      headers: { "Cf-Access-Jwt-Assertion": await sign(otpSubject, { email: mailbox }) },
    });
    const audit = vi.spyOn(console, "info");
    const overview = await request("/overview", email);
    expect((await staff.fetch(overview, policy, identity(email))).status).toBe(200);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ operator: otpSubject, outcome: "viewed" }));
    expect((await staff.fetch(await request("/users", email), policy, identity(email))).status).toBe(403);

    const other = "another@example.net";
    expect((await staff.fetch(await request("/overview", other), policy, identity(other))).status).toBe(403);
    expect((await staff.fetch(overview, policy, identity(other))).status).toBe(403);
    expect((await staff.fetch(overview, policy, identity(email, idp))).status).toBe(403);
    expect((await staff.fetch(overview, policy, identity(email, crypto.randomUUID()))).status).toBe(403);
    for (const key of ["STAFF_OTP_IDP_ID", "STAFF_OTP_EMAIL", "STAFF_OTP_ROLE_SUBJECT", "STAFF_ANALYST_IDS"]) {
      expect((await staff.fetch(overview, { ...policy, [key]: "" }, identity(email))).status).toBe(403);
    }
  });

  it("denies missing, mismatched and stale staff identities before invoking any report", async () => {
    const reportsCalled = vi.fn(() => { throw Error("Unexpected report access"); });
    const guarded = { ...bindings, REPORTS: { account: reportsCalled, subscriptions: reportsCalled,
      findSubscriptions: reportsCalled, timeline: reportsCalled, overview: reportsCalled } };
    const now = Math.floor(Date.now() / 1000);
    for (const path of ["/", "/users", "/subscriptions", "/console.css"]) {
      const req = staffRequest(path, support);
      const missingAssertion = new Request(origin + path, { headers: { "Cf-Access-Authenticated-User-Email": staffEmail } });
      const scenarios = [
        [missingAssertion, guarded, context(support)],
        [req, guarded, createExecutionContext()],
        [req, guarded, context(support, "another-audience")],
        [req, guarded, context(support, audience, staffEmail, { idp: { id: crypto.randomUUID(), type: "cloudflare" }, amr: ["hwk"] })],
        [req, guarded, context(support, audience, staffEmail, { idp: undefined })],
        [req, guarded, context(support, audience, staffEmail, { iat: now - 4 * 3600 })],
        [req, guarded, context(support, audience, staffEmail, { iat: now + 600 })],
        [req, guarded, context(support, audience, staffEmail, { iat: undefined })],
        [req, guarded, context(analyst)],
        [req, { ...guarded, STAFF_SUPPORT_IDS: "" }, context(support)],
        [req, { ...guarded, STAFF_IDP_ID: undefined }, context(support)],
        [req, { ...guarded, STAFF_ACCESS_ISSUER: undefined }, context(support)],
        [req, { ...guarded, STAFF_ACCESS_ISSUER: "https://untrusted.example" }, context(support)],
        [req, { ...guarded, STAFF_ACCESS_ISSUER: "https://unavailable.cloudflareaccess.com" }, context(support)],
      ] as const;
      for (const [request, policy, ctx] of scenarios) {
        expect((await staff.fetch(request, policy, ctx)).status).toBe(403);
      }
    }
    expect(reportsCalled).not.toHaveBeenCalled();
  });

  it("rejects invalid signatures, wrong claims, expired assertions and service credentials", async () => {
    const now = Math.floor(Date.now() / 1000);
    const other = await generateKeyPair("RS256");
    const rejected = [
      await sign(support, {}, other.privateKey),
      await sign(support, { iss: "https://different.cloudflareaccess.com" }),
      await sign(support, { aud: "different-app" }),
      await sign(support, { exp: now - 1 }),
      await sign(support, { exp: undefined }),
      await sign(support, { nbf: now + 300 }),
      await sign(support, { iat: now - 5 * 3600 }),
      await sign(support, { type: "org" }),
      await sign("", { email: undefined, common_name: "service" }),
      await sign(crypto.randomUUID()),
      "invalid",
    ];
    for (const assertion of rejected) {
      const req = new Request(origin + "/users", { headers: { "Cf-Access-Jwt-Assertion": assertion } });
      expect((await staff.fetch(req, bindings, context(support))).status).toBe(403);
    }
  });

  it("enforces both roles before querying and gives each a usable home", async () => {
    const spy = vi.spyOn(reports, "account");
    try {
      expect((await lookup("/users", "a@b.co", analyst)).status).toBe(403);
      expect(spy).not.toHaveBeenCalled();
      expect((await get("/subscriptions", analyst)).status).toBe(403);
      expect((await get("/overview", support)).status).toBe(403);
      expect(await (await get("/", analyst)).text()).toContain("<h1>Overview</h1>");
      expect(await (await get("/", support)).text()).toContain("<h1>Users</h1>");
      expect(await (await get("/", analyst)).text()).not.toContain('href="/users"');
    } finally { spy.mockRestore(); }
  });

  it("restricts both bid reads and same-origin bid edits to explicit Ads managers", async () => {
    const manager = crypto.randomUUID();
    assertions.set(manager, await sign(manager));
    const target = { campaignId: 113, groupId: 217, keywordId: 812, name: 'live <translator>', groupName: 'Conversation',
      campaignName: 'Category', amount: '2.00', inherited: false, version: crypto.randomUUID(), kind: 'Exact match' };
    const bids = { get: vi.fn(async () => target), list: vi.fn(async () => ({ campaigns: [{id:113,name:'Category'}],
      campaign: {id:113,name:'Category'}, groups: [{name:'Conversation',targets:[target]}] })),
      update: vi.fn(async (_key, _version, amount: string) => ({ state: 'saved' as const, target: { ...target, amount } })) };
    const policy = { ...bindings, BIDS: bids, STAFF_ADS_MANAGER_IDS: manager };
    const path = '/bids/113/217/812';
    const read = (path: string, id: string) => staff.fetch(staffRequest(path,id),policy,context(id));
    const write = (id: string, originHeader: string, body: string) => staff.fetch(staffRequest(path,id,{ method: 'POST',
      headers:{Origin:originHeader,'Content-Type':'application/x-www-form-urlencoded'},body }),policy,context(id));
    const form = new URLSearchParams({version:target.version,amount:'3.25'}).toString();
    for (const id of [support, analyst]) {
      expect((await read('/bids',id)).status).toBe(403);
      expect((await read(path,id)).status).toBe(403);
      expect((await write(id,origin,form)).status).toBe(403);
      expect(await (await read('/',id)).text()).not.toContain('href="/bids"');
    }
    expect(bids.get).not.toHaveBeenCalled();
    expect(bids.list).not.toHaveBeenCalled();
    expect(await (await read('/',manager)).text()).toContain('live &lt;translator&gt;');
    expect((await read('/users',manager)).status).toBe(403);
    const detail = await (await read(path,manager)).text();
    expect(detail).toContain(target.version);
    for (const [host,body] of [['https://other.example',form],[origin,form+'&amount=100'],[origin,form+'x'.repeat(2048)]]) {
      expect((await write(manager,host,body)).status).toBe(400);
    }
    expect(bids.update).not.toHaveBeenCalled();
    const saved=await write(manager,origin,form);
    expect(await saved.text()).toContain('Saved in Apple Ads. The max per tap is now $3.25.');
    expect(bids.update).toHaveBeenCalledExactlyOnceWith({campaignId:113,groupId:217,keywordId:812},target.version,'3.25');
    expect((await broker.fetch(new Request('https://lively.cautela.hk'+path,{method:'POST',body:form}),env)).status).toBe(404);
  });

  it("throttles authorized staff reads before reaching the service binding", async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const res = await staff.fetch(staffRequest("/users", support, { method: "POST",
      headers: { Origin: origin }, body: new URLSearchParams({ q: "user@example.com" }) }),
      { ...bindings, STAFF_READ_LIMIT: { limit } }, context(support));
    expect(res.status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: support });
    expect(res.headers.get("Retry-After")).toBe("60");
  });

  it("requires paywall manager access and a same-origin form to publish an offering", async () => {
    const policy = { ...bindings, STAFF_PAYWALL_MANAGER_IDS: support, EXPERIMENTS: new StaffExperiments(createExecutionContext(),env) };
    const post = (id: string, originHeader: string, revision: string) => staff.fetch(staffRequest("/paywalls", id, {method:"POST",
      headers:{Origin:originHeader,"Content-Type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({id:"plans-v1",action:"start",revision})}),policy,context(id));
    expect((await post(analyst,origin,"1")).status).toBe(403);
    expect((await post(support,"https://other.example","1")).status).toBe(400);
    expect((await post(support,origin,"1")).status).toBe(200);
    expect((await post(support,origin,"1")).status).toBe(409);
    expect((await policy.EXPERIMENTS.list())[0].state).toBe("running");
  });

  it("starts and ends daily allowance tests through the manager form with revision checks", async () => {
    const experiments = new StaffExperiments(createExecutionContext(), env);
    const policy = { ...bindings, STAFF_PAYWALL_MANAGER_IDS: support, EXPERIMENTS: experiments };
    const config = await experiments.allowance();
    async function submit(actor: string, action: string, revision: number, signedIn = 20) {
      return staff.fetch(staffRequest("/paywalls", actor, {method:"POST",
        headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"},
        body:new URLSearchParams({action,revision:String(revision),id:"time-study",percent:"25",signed_out_minutes:"3",
          signed_in_minutes:String(signedIn)})}),policy,context(actor));
    }
    expect((await submit(analyst,"start-allowance",config.revision)).status).toBe(403);
    expect((await submit(support,"start-allowance",config.revision,2)).status).toBe(400);
    const started = await submit(support,"start-allowance",config.revision);
    expect(started.status).toBe(200);
    expect(await started.text()).toContain("End allowance test");
    expect((await submit(support,"stop-allowance",config.revision)).status).toBe(409);
    const active = await experiments.allowance();
    expect(active).toMatchObject({active:1,signed_in_minutes:20,percent:25});
    expect((await submit(support,"stop-allowance",active.revision)).status).toBe(200);
    expect((await experiments.allowance()).active).toBe(0);
  });

  it("serves the overview over RPC when Cloudflare authenticates the analyst without reporting a sign-in method", async () => {
    const res = await staff.fetch(staffRequest("/", analyst), { ...bindings, REPORTS: workers.StaffReports }, context(analyst));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<h1>Overview</h1>");
  });

  it("accepts only bounded same-origin form searches and disables caching on successes and failures", async () => {
    const responses = [
      await lookup("/users", "a@b.co", support, "https://sibling.example"),
      await lookup("/users", "x".repeat(3000)),
      await get("/users?q=private", support),
      await staff.fetch(staffRequest("/users", support, { method: "POST", body: "q=foo" }), bindings, context(support)),
    ];
    for (const res of responses) expect(res.status).toBe(400);
    for (const res of [...responses, await get("/users", support), await get("/users", analyst)]) {
      expect(res.headers.get("Cache-Control")).toContain("no-store");
      expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
      expect(res.headers.get("Referrer-Policy")).toBe("same-origin");
    }
  });
});

const cols = "INSERT INTO subscription_observations (subscription_key,lookup_hash,store,product,event,observed_ms,period_end_ms)";

describe("staff reports through the console", () => {
  beforeEach(async () => {
    await env.DB.batch(["users", "subscription_observations", "subscription_events", "apple_ads_installs", "app_usage_days"].map(t => env.DB.prepare("DELETE FROM " + t)));
  });

  it("finds just the requested user and reports usable sessions without exposing stored credentials", async () => {
    const id = crypto.randomUUID(), secret = crypto.randomUUID(), email = 'a&b@example.com';
    await env.DB.prepare("INSERT INTO users (id,email,apple_sub,apple_refresh_token,free_pro) VALUES (?,?,?,?,1)")
      .bind(id, email, secret, secret).run();
    const now = Math.floor(Date.now() / 1000);
    for (const expires of [now + 1000, now - 1]) {
      await env.DB.prepare("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)")
        .bind(crypto.randomUUID(), id, expires).run();
    }
    const log = vi.spyOn(console, "info");
    try {
      for (const q of [id, email.toUpperCase()]) {
        const html = await (await lookup("/users", q)).text();
        expect(html).toContain("a&amp;b@example.com");
        expect(html).toContain("<dt>Unexpired sessions</dt><dd>1</dd>");
        expect(html).toContain("Granted");
        expect(html).not.toContain(secret);
      }
      expect(await (await lookup("/users", "a&b")).text()).toContain("No matching user");
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ operator: support, action: "users_lookup", outcome: "found" }));
      expect(JSON.stringify(log.mock.calls)).not.toContain(email);
      const result = await reports.account(id);
      expect(Object.keys(result!)).not.toContain("apple_refresh_token");
    } finally { log.mockRestore(); }
  });

  it("imports legacy production payments for exact lookup with unknown plan and expiry", async () => {
    const reference = String(Math.floor(Math.random() * 1e12));
    const key = await hash("apple-ads-subscription:" + reference);
    const at = Math.floor(Date.now() / 1000);
    await env.DB.prepare("INSERT INTO apple_ads_subscriptions (subscription_hash,first_paid_at) VALUES (?,?)")
      .bind(key, at).run();
    // Reapply the data import from the migration against a preexisting payment.
    const migration = env.TEST_MIGRATIONS.find(m => m.name.startsWith("0007_"))!;
    const backfill = migration.queries.find(q => q.includes("FROM apple_ads_subscriptions"))!;
    await env.DB.prepare(backfill).run();
    expect(await reports.subscription(reference)).toMatchObject({
      store: "apple", event: "First payment", product: null, period_end_ms: null, observed_ms: at * 1000,
    });
    const html = await (await lookup("/subscriptions", reference)).text();
    expect(html).toContain("<dt>Original transaction ID</dt><dd>Not on file</dd>");
    expect(html).toContain('<span class="status unknown">Unknown</span>');
  });

  it("pages and filters every subscription and finds one outside the first page", async () => {
    const reference = String(Math.floor(Math.random() * 1e12));
    const now = Date.now();
    const rows = await Promise.all(Array.from({ length: 53 }, async (_, i) => {
      const key = await referenceHash("apple", i === 0 ? reference : String(i));
      return env.DB.prepare(`${cols} VALUES (?,?,?,?,'Subscribed',?,?)`)
        .bind(key, key, i % 2 ? "play" : "apple", i === 0 ? "older-plan" : "hk.cautela.lively.pro.monthly", now + i, now + 86_400_000);
    }));
    await env.DB.batch(rows);
    await env.DB.prepare("UPDATE subscription_observations SET status = 'active'").run();
    const first = await reports.subscriptions({ store: null, status: null, page: 1 });
    expect(first).toMatchObject({ total: 53, counts: { active: 53 } });
    expect(first.rows).toHaveLength(50);
    expect(await (await get("/subscriptions", support)).text()).not.toContain("older-plan");
    const second = await (await get("/subscriptions?status=active&page=2", support)).text();
    expect(second).toContain("older-plan");
    expect(second).toContain("Page 2 of 2");
    expect((await reports.subscriptions({ store: "play", status: null, page: 1 })).total).toBe(26);
    expect(await (await get("/subscriptions?store=apple&status=&page=", support)).text()).toContain("1–27 of 27");
    for (const bad of ["?store=amazon", "?page=0", "?q=" + reference, "?store=apple&store=play"]) {
      expect((await get("/subscriptions" + bad, support)).status).toBe(400);
    }
    expect(await (await lookup("/subscriptions", reference)).text()).toContain("older-plan");
    expect(await (await lookup("/subscriptions", "%")).text()).toContain("No matching subscription");
    const key = await referenceHash("apple", reference);
    await env.DB.prepare(`INSERT INTO subscription_events (subscription_key,dedupe,store,event,detail,transaction_ref,amount_milli,currency,occurred_ms)
      VALUES (?,'t1','apple','Renewed',NULL,'2000000000000777',9990,'USD',?)`).bind(key, now).run();
    const page = await get("/subscriptions/" + key, support);
    expect(page.status).toBe(200);
    expect(await page.text()).toMatch(/Renewed[\s\S]*\$9\.99[\s\S]*2000000000000777/);
    expect(await (await lookup("/subscriptions", "2000000000000777")).text()).toContain("<h2>Timeline</h2>");
    expect((await get("/subscriptions/" + "0".repeat(32), support)).status).toBe(404);
    expect((await get("/subscriptions/" + "0".repeat(32), analyst)).status).toBe(403);
  });

  it("aggregates UTC creation dates, complimentary grants and stores independently of sign-ins", async () => {
    const day = 86400000, today = Math.floor(Date.now() / day) * day;
    const timestamps = [today - 14 * day, today - 13 * day, today, today];
    await env.DB.batch(timestamps.map((at, i) => env.DB.prepare("INSERT INTO users (id,email,created_at,free_pro) VALUES (?,?,?,?)")
      .bind(crypto.randomUUID(), crypto.randomUUID() + "@example.com", at / 1000, i % 2)));
    await env.DB.prepare("INSERT INTO subscription_observations (subscription_key,lookup_hash,store,product,event,observed_ms,period_end_ms) VALUES (?1,NULL,'play',NULL,'Expired',?2,NULL)")
      .bind(crypto.randomUUID(), today).run();
    const overview = await reports.overview();
    expect(overview).toMatchObject({ accounts: timestamps.length, grants: 2, stores: [{ store: "play", count: 1 }] });
    expect(overview.activeSubscriptions).toBe(0);
    expect(overview.days.map(d => d.count)).toEqual([1, ...Array(12).fill(0), 2]);
    expect(await (await get("/overview", analyst)).text()).not.toContain("@example.com");
  });

  it("reports distinct new bid keywords before their names arrive and preserves their cohorts afterward", async () => {
    const campaignId = Number(env.APPLE_ADS_CAMPAIGN_IDS.split(",")[0]);
    const adGroupId = 8732, first = 991271, second = 991272;
    const installs = [first, first, second, null];
    for (const keywordId of installs) {
      vi.mocked(fetch).mockResolvedValueOnce(Response.json({ attribution: true, campaignId, adGroupId, keywordId }));
      const id = crypto.randomUUID();
      const response = await broker.fetch(new Request("https://lively.cautela.hk/v1/apple-ads/attribution", {
        method: "POST", headers: { "Lively-Attribution-ID": id }, body: btoa(id),
      }), env);
      expect(await response.json()).toEqual({ attributed: true });
    }
    const before = await reports.overview();
    expect(before.adDays.reduce((sum, day) => sum + day.count, 0)).toBe(installs.length);
    expect(before.ads).toEqual(expect.arrayContaining([
      { keyword: `Keyword ${first}`, installs: 2, paid: 0 },
      { keyword: `Keyword ${second}`, installs: 1, paid: 0 },
      { keyword: "Unreported keyword", installs: 1, paid: 0 },
    ]));
    const name = "translation " + crypto.randomUUID();
    const keys = await generateKeyPair("ES256", { extractable: true });
    const client = { clientId: "report-client", teamId: "report-team", keyId: "report-key",
      adAccountId: "321", privateKey: await exportPKCS8(keys.privateKey) };
    const configured = { ...env, APPLE_ADS_REPORTING: JSON.stringify(client) };
    let queriedIDs: number[][] = [];
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const sync = () => broker.scheduled({} as ScheduledController, configured);
    await expect(sync()).rejects.toThrow("503");
    expect((await reports.overview()).ads).toEqual(before.ads);
    const originalFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) => {
      // Construct the actual Workers Request so its supported redirect modes are exercised.
      expect(new Request(url, init).redirect).toBe("manual");
      if (String(url) === "https://appleid.apple.com/auth/oauth2/token") {
        const form = new URLSearchParams(String(init?.body));
        const signature = await jwtVerify(form.get("client_secret")!, keys.publicKey, {
          issuer: client.teamId, subject: client.clientId, audience: "https://appleid.apple.com",
        });
        expect(signature.protectedHeader.kid).toBe(client.keyId);
        expect(form.get("scope")).toBe("searchadsorg");
        return Response.json({ access_token: "reader-token" });
      }
      if (String(url) !== "https://api.ads.apple.com/v1/keywords/query") return originalFetch(url, init);
      expect(new Headers(init?.headers).get("X-AP-Context")).toBe("adAccountId=321");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer reader-token");
      const { filters } = JSON.parse(String(init?.body));
      queriedIDs.push(filters[0].value);
      // Return a real term only among deleted keywords. A wrong ad group must never relabel the other ID.
      return Response.json({ result: filters[1].value ? [
        { id: first, campaignId, adGroupId, text: name, matchType: "EXACT" },
        { id: second, campaignId, adGroupId: adGroupId + 1, text: "wrong group", matchType: "BROAD" },
      ] : [] });
    });
    await sync();
    expect(queriedIDs).toEqual([[first, second], [first, second]]);
    const html = await (await get("/overview?view=acquisition", analyst)).text();
    expect(html).toContain(name);
    expect(html).not.toContain(`Keyword ${first}`);
    expect(html).toContain(`Keyword ${second}`);
    expect((await reports.overview()).ads).toContainEqual({ keyword: name, installs: 2, paid: 0 });
    queriedIDs = [];
    await sync();
    expect(queriedIDs).toEqual([[second], [second]]);
  });

  it("keeps headline metrics across reports and moves cohort and diagnostic detail behind report links", async () => {
    const home = await (await get("/overview", analyst)).text();
    expect(home.indexOf('aria-label="Summary"')).toBeLessThan(home.indexOf('aria-label="Overview reports"'));
    expect(home).toContain("Daily active installations");
    expect(home).not.toContain("Diagnostic signature");
    for (const [view, heading] of [["activation", "iOS acquisition and activation"], ["acquisition", "Apple Ads keywords"], ["reliability", "iOS crash reports"]]) {
      const link = home.match(new RegExp('href="([^"]*[?]view=' + view + '[^"]*)"'));
      expect(link).toBeTruthy();
      const page = await (await get(link![1].replaceAll("&amp;", "&").split("#")[0], analyst)).text();
      expect(page).toContain('aria-label="Summary"');
      expect(page).toContain(heading);
      expect(page).not.toContain("<h2>Daily active installations</h2>");
    }
    const filtered = await (await get("/overview?source=ads&days=7", analyst)).text();
    expect(filtered).toContain('value="ads" selected');
    expect((await get("/overview?view=activity&view=reliability", analyst)).status).toBe(400);
    expect((await get("/overview?view=unknown", analyst)).status).toBe(400);
  });

  it("turns offline lifecycle uploads into distinct UTC cohorts and completed sessions on the analyst overview", async () => {
    const today = Math.floor(Date.now() / 86_400_000);
    const ios = crypto.randomUUID();
    const day = (offset: number, opens = 1, closes = 0, seconds = 0) => ({ day: today + offset, opens, closes, seconds });
    async function upload(platform: string, days: ReturnType<typeof day>[], id: string = crypto.randomUUID()) {
      return broker.fetch(new Request("https://lively.cautela.hk/v1/app-usage", {
        method: "POST", headers: { "Lively-Usage-ID": id }, body: JSON.stringify({ platform, days }),
      }), env);
    }

    expect(await (await get("/overview", analyst)).text()).toContain("No app activity received in the last 30 days.");
    expect((await upload("macos", [day(-30), day(-29)])).status).toBe(204);
    expect(await (await get("/overview", analyst)).text()).toContain("No app activity received for today.");
    for (const offset of [-7, -6]) await upload("android", [day(offset)]);
    await upload("ios", [day(-6, 2), day(0, 3, 2, 150)], ios);
    // Stale replay, differently cased ID, and a retry after a lost acknowledgement.
    await upload("ios", [day(0)], ios.toUpperCase());
    await upload("ios", [day(0, 3, 2, 150)], ios);
    // A foreground session that crosses midnight can be active with zero opens today.
    await upload("android", [day(-1), day(0, 0, 1, 450)]);
    await upload("macos", [day(1)]);
    const { usage } = await reports.overview();
    expect(usage).toMatchObject({ dau: 2, wau: 3, mau: 5 });
    expect(usage.days.map(d => d.count)).toEqual([0, 0, 0, 0, 0, 0, 1, 2, 0, 0, 0, 0, 1, 2]);
    expect(usage.today).toEqual([
      { platform: "android", installs: 1, opens: 0, closes: 1, seconds: 450 },
      { platform: "ios", installs: 1, opens: 3, closes: 2, seconds: 150 },
    ]);
    const html = await (await get("/overview", analyst)).text();
    expect(html).toContain("3m 20s"); // (150 + 450) / 3 completed sessions
    expect(html).not.toContain(ios);
    const stored = await env.DB.prepare("SELECT * FROM app_usage_days").all();
    expect(JSON.stringify(stored.results)).not.toContain(ios.toLowerCase());
    expect(stored.results.every(r => Number(r.day) >= today - 29)).toBe(true);
    expect((await get("/overview", support)).status).toBe(403);
  });

  it("keeps subscription history through scheduled cleanup", async () => {
    const now = Date.now();
    const old = now - 91 * 86_400_000;
    await env.DB.batch([[old, null], [old, now + 1000], [now, null]].map(([at, end], i) =>
      env.DB.prepare("INSERT INTO subscription_observations (subscription_key,lookup_hash,store,product,event,observed_ms,period_end_ms) VALUES (?,NULL,'play',NULL,'Active',?,?)")
        .bind(String(i), at, end)));
    await broker.scheduled({} as ScheduledController, env);
    expect((await reports.subscriptions({ store: null, status: null, page: 1 })).total).toBe(3);
  });
});
