import { exportJWK, importPKCS8, SignJWT } from "jose";
import { createExecutionContext, env } from "cloudflare:test";
import { StaffReports } from "../src/staff/reports";
import { afterEach, beforeAll, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { hash, type Env } from "../src/broker";
import worker from "../src/index";
import { resetPlayCaches, type SubscriptionPurchaseV2 } from "../src/play";

const DAY = 86_400_000;
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const PLAY_API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/sh.ian.lively/purchases/subscriptionsv2/tokens/";

/** A throwaway service account, and its public key to check the broker's JWTs with. */
let serviceAccount: string;
let publicKey: CryptoKey;
let local: Env;

/** Play's answer per purchase token; a number is an HTTP error status. */
let orders: Map<string, object>;
let purchases: Map<string, SubscriptionPurchaseV2 | number>;
let oauthStatus: number;
let fetchMock: Mock<typeof fetch>;

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  publicKey = pair.publicKey;
  const pkcs8 = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8)).replace(/.{64}/g, "$&\n")}\n-----END PRIVATE KEY-----\n`;
  serviceAccount = JSON.stringify({
    type: "service_account",
    project_id: "lively-test",
    private_key: pem,
    client_email: "broker@lively-test.iam.gserviceaccount.com",
    token_uri: TOKEN_URL,
  });
});

beforeEach(() => {
  resetPlayCaches();
  purchases = new Map();
  orders = new Map();
  oauthStatus = 200;
  local = { ...env, GOOGLE_PLAY_SERVICE_ACCOUNT: serviceAccount };
  fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === TOKEN_URL) {
      if (oauthStatus !== 200) return new Response("nope", { status: oauthStatus });
      const assertion = new URLSearchParams(String(init?.body)).get("assertion") ?? "";
      if (!(await verifyJWT(assertion))) return new Response("bad assertion", { status: 400 });
      return Response.json({ access_token: "google-access-token", expires_in: 3599, token_type: "Bearer" });
    }
    if (url === "https://www.googleapis.com/oauth2/v3/certs") {
      return Response.json({ keys: [{ ...await exportJWK(publicKey), kid: "push-test", alg: "RS256" }] });
    }
    if (url.includes("/orders/")) {
      const order = orders.get(decodeURIComponent(url.split("/orders/")[1]));
      return order ? Response.json(order) : new Response(null,{status:404});
    }
    if (url.startsWith(PLAY_API)) {
      if (new Headers(init?.headers).get("Authorization") !== "Bearer google-access-token") return new Response("", { status: 401 });
      const answer = purchases.get(decodeURIComponent(url.slice(PLAY_API.length)));
      if (answer === undefined) return Response.json({ error: { code: 404 } }, { status: 404 });
      if (typeof answer === "number") return new Response("error", { status: answer });
      return Response.json(answer);
    }
    return Response.json({ api_key: `temp:${crypto.randomUUID()}`, expires_at: "2026-10-20T12:05:30Z" });
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(fetchMock);
});

afterEach(() => vi.restoreAllMocks());

async function verifyJWT(jwt: string): Promise<boolean> {
  const [header, payload, signature] = jwt.split(".");
  if (!signature) return false;
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, fromBase64url(signature), new TextEncoder().encode(`${header}.${payload}`));
  const claims = JSON.parse(new TextDecoder().decode(fromBase64url(payload))) as { iss?: string; scope?: string; aud?: string };
  return (
    ok &&
    JSON.parse(new TextDecoder().decode(fromBase64url(header))).alg === "RS256" &&
    claims.iss === "broker@lively-test.iam.gserviceaccount.com" &&
    claims.scope === "https://www.googleapis.com/auth/androidpublisher" &&
    claims.aud === TOKEN_URL
  );
}

function fromBase64url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

/** A fresh purchase token that Play knows as `purchase`. */
function token(purchase?: SubscriptionPurchaseV2 | number): string {
  const t = `${crypto.randomUUID().replace(/-/g, "")}.AO-J1Oz_${crypto.randomUUID()}`;
  if (purchase !== undefined) purchases.set(t, purchase);
  return t;
}

function purchase(overrides: Partial<SubscriptionPurchaseV2> = {}): SubscriptionPurchaseV2 {
  return {
    subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
    lineItems: [{ productId: "sh.ian.lively.pro.monthly", expiryTime: new Date(Date.now() + 29 * DAY).toISOString() }],
    ...overrides,
  };
}

function keyRequest(playPurchase?: string): Request {
  const headers: Record<string, string> = { "Lively-Install-ID": crypto.randomUUID(), "CF-Connecting-IP": randomIP() };
  if (playPurchase !== undefined) headers["Lively-Play-Purchase"] = playPurchase;
  return new Request("https://broker.test/v1/soniox/key", { method: "POST", headers, cf: { country: "US" } } as RequestInit);
}

function randomIP(): string {
  return `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`;
}

async function planOf(response: Response): Promise<string> {
  expect(response.status).toBe(200);
  return (await response.json<{ plan: string }>()).plan;
}

function sentToSoniox(): { client_reference_id: string; max_session_duration_seconds: number } {
  const call = fetchMock.mock.calls.filter(([url]) => String(url).includes("soniox")).at(-1) as [string, RequestInit];
  return JSON.parse(call[1].body as string);
}

function callsTo(prefix: string): number {
  return fetchMock.mock.calls.filter(([url]) => String(url).startsWith(prefix)).length;
}

describe("Google Play subscriptions", () => {
  it("reports fresh production checks by order ID including expired purchases, without retaining tokens", async () => {
    const reports = new StaffReports(createExecutionContext(), env);
    const order = "GPA.3333-2222-1111-44444..2";
    const lineItems = [{ ...purchase().lineItems![0], latestSuccessfulOrderId: order }];
    const t = token(purchase({ lineItems }));
    expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("pro");
    expect(await reports.subscription(order.toLowerCase())).toMatchObject({ store: "play", event: "Active" });
    purchases.set(t, purchase({ lineItems, subscriptionState: "SUBSCRIPTION_STATE_EXPIRED" }));
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 6 * 60_000);
    expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("free");
    expect(await reports.subscription(order)).toMatchObject({ event: "Expired" });
    expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("free");
    const rows = await env.DB.prepare("SELECT * FROM subscription_observations").all();
    const events = await env.DB.prepare("SELECT * FROM subscription_events").all();
    expect(JSON.stringify([rows.results, events.results])).not.toContain(t);
    const found = (await reports.subscription(order))!;
    expect(found.reference).toBe("GPA.3333-2222-1111-44444");
    // Repeated checks only add an event when the state changes.
    expect((await reports.timeline(found.key))!.events.map(e => e.event)).toEqual(["Expired", "Active"]);
    const testOrder = "GPA.3333-2222-1111-77777";
    await worker.fetch(keyRequest(token(purchase({ testPurchase: {}, latestOrderId: testOrder }))), local);
    expect(await reports.subscription(testOrder)).toBeNull();
  });

  it("processes authenticated renewal pushes while the app is closed and deduplicates verified trial and paid orders", async () => {
    const now = Date.now(), start = now - 8*DAY, reference = crypto.randomUUID(), id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO paywall_cohort(reference,experiment,install_hash,platform,variant,reserved_ms,placement) VALUES (?,'plans-v1',?,'android','B',?,'settings')")
      .bind(reference,await hash(id),start-100).run();
    const productId = "sh.ian.lively.pro.yearly_trial";
    const line = {productId, expiryTime:new Date(now+DAY).toISOString(), latestSuccessfulOrderId:"GPA.trial"};
    const subscription = purchase({lineItems:[line],startTime:new Date(start).toISOString(),externalAccountIdentifiers:{obfuscatedExternalAccountId:reference}});
    const purchaseToken = token(subscription);
    const put = (orderId: string, trial: boolean) => orders.set(orderId,{orderId,purchaseToken,state:"PROCESSED",
      createTime:new Date(trial?start:now).toISOString(),lineItems:[{productId,total:{currencyCode:"EUR",units:trial?"0":"39",nanos:trial?0:990000000},
        subscriptionDetails:{offerPhaseDetails:trial?{freeTrialDetails:{}}:{baseDetails:{}}}}]});
    put("GPA.trial",true);
    const path = "https://lively.cautela.hk/v1/play/notifications", email = "push@example.test";
    const key = await importPKCS8(JSON.parse(serviceAccount).private_key, "RS256");
    async function push(sender: string, notificationType = 2, messageId?: string) {
      const jwt = await new SignJWT({email:sender,email_verified:true}).setProtectedHeader({alg:"RS256",kid:"push-test"})
        .setIssuedAt().setExpirationTime("10m").setIssuer("https://accounts.google.com").setAudience(path).sign(key);
      return worker.fetch(new Request(path,{method:"POST",headers:{Authorization:"Bearer "+jwt},body:JSON.stringify({message:{messageId,
        data:btoa(JSON.stringify({packageName:env.PLAY_PACKAGE_NAME,eventTimeMillis:String(Date.now()),subscriptionNotification:{purchaseToken,notificationType}}))}})}),
        {...local,PLAY_PUSH_EMAIL:email});
    }
    expect((await push("different@example.test")).status).toBe(401);
    expect((await push(email, 4, "m1")).status).toBe(204);
    line.latestSuccessfulOrderId = "GPA.paid";
    put("GPA.paid",false);
    expect((await push(email, 2, "m2")).status).toBe(204);
    expect((await push(email, 2, "m2")).status).toBe(204);
    const reports = new StaffReports(createExecutionContext(), env);
    const [staffView] = await reports.findSubscriptions(reference);
    expect(staffView).toMatchObject({ account_token: reference, reference: "GPA.paid", charges: { EUR: 39990 }, status: "active" });
    expect((await reports.timeline(staffView.key))!.events.map(e => [e.event, e.transaction_ref, e.amount_milli, e.currency, e.trial]))
      .toEqual([["Renewed", "GPA.paid", 39990, "EUR", 0], ["Purchased", "GPA.trial", 0, "EUR", 1]]);
    // A second notification about the same order doesn't count its charge again.
    expect((await push(email, 1, "m3")).status).toBe(204);
    expect((await reports.subscription(reference))!.charges).toEqual({ EUR: 39990 });
    // A voided purchase stays refunded when Google later reports it expired.
    const voided = async (messageId: string, data: object) => {
      const jwt = await new SignJWT({email,email_verified:true}).setProtectedHeader({alg:"RS256",kid:"push-test"})
        .setIssuedAt().setExpirationTime("10m").setIssuer("https://accounts.google.com").setAudience(path).sign(key);
      return worker.fetch(new Request(path,{method:"POST",headers:{Authorization:"Bearer "+jwt},body:JSON.stringify({message:{messageId,
        data:btoa(JSON.stringify({packageName:env.PLAY_PACKAGE_NAME,eventTimeMillis:String(Date.now()),...data}))}})}),{...local,PLAY_PUSH_EMAIL:email});
    };
    expect((await voided("m4", {voidedPurchaseNotification:{purchaseToken,orderId:"GPA.paid",productType:1,refundType:1}})).status).toBe(204);
    subscription.subscriptionState = "SUBSCRIPTION_STATE_EXPIRED";
    expect((await voided("m5", {subscriptionNotification:{purchaseToken,notificationType:13}})).status).toBe(204);
    expect((await reports.subscription(reference))!.status).toBe("refunded");
    expect(await env.DB.prepare("SELECT sum(amount_milli) AS gross,sum(trial) AS trials,count(*) AS orders FROM paywall_orders WHERE reference=?")
      .bind(reference).first()).toEqual({gross:39990,trials:1,orders:2});
    subscription.testPurchase = {};
    line.latestSuccessfulOrderId = "GPA.test"; put("GPA.test",false);
    expect((await push(email)).status).toBe(204);
    expect(await env.DB.prepare("SELECT count(*) FROM paywall_orders WHERE reference=?").bind(reference).first("count(*)")).toBe(2);
    expect(await env.DB.prepare("SELECT install_hash FROM paywall_play_test_installs WHERE install_hash=?").bind(await hash(id)).first("install_hash")).toBe(await hash(id));
  });

  it("continues granting Pro for each configured Play product", async () => {
    for (const productId of env.PLAY_PRODUCT_IDS.split(",")) {
      const t = token(purchase({ lineItems: [{ productId, expiryTime: new Date(Date.now() + DAY).toISOString() }] }));
      expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("pro");
    }
  });

  it("does not grant Play Pro for products configured only for Apple", async () => {
    for (const productId of env.APP_STORE_PRODUCT_IDS.split(",")) {
      const t = token(purchase({ lineItems: [{ productId, expiryTime: new Date(Date.now() + DAY).toISOString() }] }));
      expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("free");
    }
  });

  it("gives an active subscription Pro, charged to the purchase token", async () => {
    const t = token(purchase());
    expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("pro");
    const sent = sentToSoniox();
    expect(sent.client_reference_id).toBe(await hash(`subscription:play:${await hash(`play:${t}`)}`));
    expect(sent.max_session_duration_seconds).toBe(7200);
  });

  it.each<[string, Partial<SubscriptionPurchaseV2>]>([
    ["in grace period", { subscriptionState: "SUBSCRIPTION_STATE_IN_GRACE_PERIOD" }],
    ["cancelled but paid through", { subscriptionState: "SUBSCRIPTION_STATE_CANCELED" }],
    ["yearly", { lineItems: [{ productId: "sh.ian.lively.pro.yearly", expiryTime: new Date(Date.now() + 300 * DAY).toISOString() }] }],
  ])("gives Pro to a subscription %s", async (_, overrides) => {
    expect(await planOf(await worker.fetch(keyRequest(token(purchase(overrides))), local))).toBe("pro");
  });

  it.each<[string, Partial<SubscriptionPurchaseV2>]>([
    ["expired", { subscriptionState: "SUBSCRIPTION_STATE_EXPIRED" }],
    ["on hold", { subscriptionState: "SUBSCRIPTION_STATE_ON_HOLD" }],
    ["paused", { subscriptionState: "SUBSCRIPTION_STATE_PAUSED" }],
    ["pending", { subscriptionState: "SUBSCRIPTION_STATE_PENDING" }],
    ["active but past its expiry", { lineItems: [{ productId: "sh.ian.lively.pro.monthly", expiryTime: new Date(Date.now() - 1000).toISOString() }] }],
    ["cancelled and past its expiry", { subscriptionState: "SUBSCRIPTION_STATE_CANCELED", lineItems: [{ productId: "sh.ian.lively.pro.monthly", expiryTime: new Date(Date.now() - 1000).toISOString() }] }],
    ["another product's", { lineItems: [{ productId: "sh.ian.lively.tip", expiryTime: new Date(Date.now() + DAY).toISOString() }] }],
    ["line-item-less", { lineItems: [] }],
  ])("ignores an %s subscription", async (_, overrides) => {
    expect(await planOf(await worker.fetch(keyRequest(token(purchase(overrides))), local))).toBe("free");
  });

  it("ignores test purchases unless PLAY_ALLOW_TEST_PURCHASES is true", async () => {
    const t = token(purchase({ testPurchase: {} }));
    expect(await planOf(await worker.fetch(keyRequest(t), { ...local, PLAY_ALLOW_TEST_PURCHASES: "false" }))).toBe("free");
    resetPlayCaches();
    expect(await planOf(await worker.fetch(keyRequest(t), { ...local, PLAY_ALLOW_TEST_PURCHASES: "true" }))).toBe("pro");
  });

  it.each([404, 410, 400])("ignores a token Google answers %i for", async (status) => {
    expect(await planOf(await worker.fetch(keyRequest(token(status)), local))).toBe("free");
  });

  it.each(["", "not a token!", "../../v3/other", "x".repeat(5000)])("ignores %j without asking Google", async (t) => {
    expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("free");
    expect(callsTo(PLAY_API)).toBe(0);
  });

  it("falls back to free when Google errors, and asks again soon", async () => {
    const t = token(503);
    expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("free");
    purchases.set(t, purchase());
    // Still within the short wait after a failure.
    expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("free");
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("pro");
  });

  it("falls back to free when Google can't be reached", async () => {
    const t = token(purchase());
    fetchMock.mockImplementationOnce(async () => {
      throw new TypeError("network down");
    });
    expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("free");
  });

  it("falls back to free when OAuth fails", async () => {
    oauthStatus = 500;
    expect(await planOf(await worker.fetch(keyRequest(token(purchase())), local))).toBe("free");
    expect(callsTo(PLAY_API)).toBe(0);
  });

  it("ignores the header without a service account", async () => {
    const t = token(purchase());
    expect(await planOf(await worker.fetch(keyRequest(t), env))).toBe("free");
    expect(callsTo(TOKEN_URL)).toBe(0);
    expect(callsTo(PLAY_API)).toBe(0);
  });

  it("keeps the access token and Google's answer for a few minutes", async () => {
    const t = token(purchase());
    for (let i = 0; i < 3; i++) expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("pro");
    expect(callsTo(TOKEN_URL)).toBe(1);
    expect(callsTo(PLAY_API)).toBe(1);

    // Another token needs Google's answer, but not another access token.
    expect(await planOf(await worker.fetch(keyRequest(token(purchase())), local))).toBe("pro");
    expect(callsTo(TOKEN_URL)).toBe(1);
    expect(callsTo(PLAY_API)).toBe(2);

    // After a few minutes, Google is asked again, and sees the cancellation.
    purchases.set(t, purchase({ subscriptionState: "SUBSCRIPTION_STATE_EXPIRED" }));
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 6 * 60_000);
    expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("free");
    expect(callsTo(PLAY_API)).toBe(3);
  });

  it("keeps a bad token's answer too", async () => {
    const t = token();
    expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("free");
    expect(await planOf(await worker.fetch(keyRequest(t), local))).toBe("free");
    expect(callsTo(PLAY_API)).toBe(1);
  });

  it("gets a new access token when the old one expires", async () => {
    await worker.fetch(keyRequest(token(purchase())), local);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3600_000);
    await worker.fetch(keyRequest(token(purchase())), local);
    expect(callsTo(TOKEN_URL)).toBe(2);
  });

  it("shares one purchase's budget across installs and IPs", async () => {
    const strict = { ...local, PRO_MINUTES_PER_DAY: "4" };
    const t = token(purchase());
    expect((await worker.fetch(keyRequest(t), strict)).status).toBe(200);
    expect((await worker.fetch(keyRequest(t), strict)).status).toBe(200);
    expect((await worker.fetch(keyRequest(t), strict)).status).toBe(429);
  });
});
