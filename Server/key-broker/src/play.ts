/**
 * Lively Pro: Google Play subscriptions, checked with the Play Developer API.
 *
 * Play Billing gives the Android app a purchase token for each subscription
 * purchase. Unlike an App Store transaction, the token isn't signed data the
 * broker can check by itself, so the app sends it with each key request:
 *
 *   POST /v1/soniox/key
 *   Lively-Play-Purchase: <Purchase.getPurchaseToken()>
 *
 * and the broker asks Google about it:
 *
 *   GET https://androidpublisher.googleapis.com/androidpublisher/v3/applications/
 *       {PLAY_PACKAGE_NAME}/purchases/subscriptionsv2/tokens/{token}
 *
 * authenticating as the service account in GOOGLE_PLAY_SERVICE_ACCOUNT (its
 * JSON key file) with an RS256 JWT exchanged for an OAuth access token. The
 * access token is kept until a minute before it expires.
 *
 * A purchase is Pro while it's active, in its grace period, or cancelled but
 * paid through, and a line item for one of PLAY_PRODUCT_IDS hasn't expired.
 * Google's answer is kept for a few minutes per token, so a key every few
 * minutes doesn't ask Google every time. If Google can't be reached or errors,
 * the caller just gets the plan it would have without the purchase.
 *
 * Like an App Store transaction, a token can be copied, so Pro usage is
 * charged to `play:<hash of the token>`, wherever it's used. Refunds and
 * revocations expire the subscription at Google, so the next check sees them.
 *
 * Without GOOGLE_PLAY_SERVICE_ACCOUNT, the header is ignored.
 */

import { waitUntil } from "cloudflare:workers";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { recordLifecycle, recordOrder } from "./paywall";
import { observePlay, playNotifications } from "./staff/observations";
import { error, hash, INSTALL_ID, type Env } from "./broker";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";

/** How long Google's answer about a token is kept, and how long a failure to get one is. */
const VERIFIED_TTL_MS = 5 * 60_000;
const UNAVAILABLE_TTL_MS = 30_000;

/** Purchase tokens are opaque but URL-safe, and a few hundred characters at most. */
const PURCHASE_TOKEN = /^[A-Za-z0-9._-]{1,2048}$/;

const ENTITLED_STATES = new Set(["SUBSCRIPTION_STATE_ACTIVE", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "SUBSCRIPTION_STATE_CANCELED"]);

/** An entitled Play subscription. `id` is what Pro usage is charged to. */
export interface PlaySubscription {
  id: string;
  productId: string;
  /** ms since the epoch. */
  expiryTime: number;
}

/** The fields of a SubscriptionPurchaseV2 that the broker uses. */
export interface SubscriptionPurchaseV2 {
  subscriptionState?: string;
  testPurchase?: object;
  startTime?: string;
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  latestOrderId?: string;
  lineItems?: { productId?: string; expiryTime?: string; latestSuccessfulOrderId?: string; offerPhase?: { freeTrial?: object } }[];
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

/** Answers per package and token hash. `undefined` means not entitled. */
const verified = new Map<string, { subscription: PlaySubscription | undefined; until: number }>();
let accessToken: { account: string; token: string; expiresAt: number } | undefined;

/** Tests only. */
export function resetPlayCaches(): void {
  verified.clear();
  accessToken = undefined;
}

/** An entitled Pro subscription from the request's `Lively-Play-Purchase` header, if it has one. */
export async function proPlayPurchase(request: Request, env: Env, now: number): Promise<PlaySubscription | undefined> {
  if (!env.GOOGLE_PLAY_SERVICE_ACCOUNT?.trim()) return undefined;
  const token = request.headers.get("Lively-Play-Purchase")?.trim();
  if (!token || !PURCHASE_TOKEN.test(token)) return undefined;

  const tokenHash = await hash(`play:${token}`);
  const cacheKey = `${env.PLAY_PACKAGE_NAME}:${tokenHash}`;
  const cached = verified.get(cacheKey);
  if (cached && cached.until > now) return entitled(cached.subscription, now);

  const purchase = await fetchPurchase(token, env, now);
  if (purchase === "unavailable") {
    verified.set(cacheKey, { subscription: undefined, until: now + UNAVAILABLE_TTL_MS });
    return undefined;
  }
  if (purchase) {
    // Only fresh provider checks update reporting. A reporting outage must
    // never change the customer's entitlement or expose a purchase token.
    if (purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId) {
      waitUntil(recordPlayOrders(env, purchase, token, now).catch(() => console.error("Play order reporting failed")));
    }
    await observePlay(env, purchase, tokenHash, now).catch(() => console.error("Play reporting write failed"));
  }
  const subscription = purchase ? proSubscriptionOf(purchase, `play:${tokenHash}`, env, now) : undefined;
  verified.set(cacheKey, { subscription, until: now + VERIFIED_TTL_MS });
  return subscription;
}

/** A cached subscription stops counting when its period ends, even before the cache does. */
function entitled(subscription: PlaySubscription | undefined, now: number): PlaySubscription | undefined {
  return subscription && subscription.expiryTime > now ? subscription : undefined;
}

/** The Pro line item of an entitled purchase, if it has one. */
export function proSubscriptionOf(purchase: SubscriptionPurchaseV2, id: string, env: Env, now: number): PlaySubscription | undefined {
  if (!ENTITLED_STATES.has(purchase.subscriptionState ?? "")) return undefined;
  if (purchase.testPurchase && env.PLAY_ALLOW_TEST_PURCHASES !== "true") return undefined;
  const products = list(env.PLAY_PRODUCT_IDS);
  for (const item of purchase.lineItems ?? []) {
    const expiryTime = Date.parse(item.expiryTime ?? "");
    if (item.productId && products.includes(item.productId) && expiryTime > now) {
      return { id, productId: item.productId, expiryTime };
    }
  }
  return undefined;
}

/** Google's record of the purchase; undefined if Google says the token is bad. */
async function fetchPurchase(token: string, env: Env, now: number): Promise<SubscriptionPurchaseV2 | undefined | "unavailable"> {
  try {
    const bearer = await getAccessToken(env, now);
    if (!bearer) return "unavailable";
    const url = `${API}/${encodeURIComponent(env.PLAY_PACKAGE_NAME)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`;
    const response = await fetch(url, { headers: { Authorization: `Bearer ${bearer}` } });
    if (response.ok) return (await response.json()) as SubscriptionPurchaseV2;
    if (response.status === 400 || response.status === 404 || response.status === 410) return undefined;
    // 401 means the access token went bad early; 403 means the service account lacks access in Play Console.
    if (response.status === 401) accessToken = undefined;
    console.error("Google Play returned", response.status);
    return "unavailable";
  } catch (e) {
    console.error("Google Play request failed", e);
    return "unavailable";
  }
}

/** An OAuth access token for the service account, from the cache when it has a minute left. */
async function getAccessToken(env: Env, now: number): Promise<string | undefined> {
  const account = parseServiceAccount(env.GOOGLE_PLAY_SERVICE_ACCOUNT ?? "");
  if (!account) {
    console.error("GOOGLE_PLAY_SERVICE_ACCOUNT isn't a service account key");
    return undefined;
  }
  if (accessToken && accessToken.account === account.client_email && accessToken.expiresAt - 60_000 > now) return accessToken.token;

  const iat = Math.floor(now / 1000);
  const assertion = await signJWT({ iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }, account.private_key);
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!response.ok) {
    console.error("Google OAuth returned", response.status);
    return undefined;
  }
  const body = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof body.access_token !== "string") return undefined;
  const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 3600;
  accessToken = { account: account.client_email, token: body.access_token, expiresAt: now + expiresIn * 1000 };
  return accessToken.token;
}

function parseServiceAccount(value: string): ServiceAccount | undefined {
  try {
    const parsed = JSON.parse(value) as Partial<ServiceAccount>;
    if (typeof parsed.client_email !== "string" || typeof parsed.private_key !== "string") return undefined;
    return { client_email: parsed.client_email, private_key: parsed.private_key };
  } catch {
    return undefined;
  }
}

/** An RS256 JWT, signed with a PKCS #8 PEM key like the one in a service account key file. */
async function signJWT(claims: object, privateKeyPEM: string): Promise<string> {
  const der = base64(privateKeyPEM.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, ""));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const header = base64url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const payload = base64url(new TextEncoder().encode(JSON.stringify(claims)));
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${base64url(new Uint8Array(signature))}`;
}

function list(value: string): string[] {
  return value.split(",").map((s) => s.trim()).filter(Boolean);
}

function base64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

interface PlayOrder {
  orderId: string;
  purchaseToken: string;
  state: string;
  createTime: string;
  lineItems: {
    productId: string;
    total?: { currencyCode?: string; units?: string; nanos?: number };
    subscriptionDetails?: { offerPhase?: string; offerPhaseDetails?: { freeTrialDetails?: object } };
  }[];
}

// Subscription state also includes grace periods and free trials. Use the
// successful order's actual payment, never the plan's advertised renewal price.
export async function recordPlayOrders(env: Env, purchase: SubscriptionPurchaseV2, token: string, now: number) {
  const id = purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? "";
  const start = Date.parse(purchase.startTime ?? "");
  if (!INSTALL_ID.test(id)) return;
  const reference = id.toLowerCase();
  if (purchase.testPurchase) {
    await env.DB.prepare(`INSERT INTO paywall_play_test_installs(install_hash)
      SELECT install_hash FROM paywall_cohort WHERE platform='android' AND reference=? ON CONFLICT DO NOTHING`)
      .bind(reference).run();
    return;
  }
  if (!Number.isFinite(start) || !await env.DB.prepare("SELECT 1 FROM paywall_cohort WHERE platform='android' AND reference=? AND reserved_ms<=?")
    .bind(reference, start).first()) return;
  for (const item of purchase.lineItems ?? []) {
    const orderId = item.latestSuccessfulOrderId;
    if (!item.productId || !list(env.PLAY_PRODUCT_IDS).includes(item.productId) || !orderId) continue;
    if (await env.DB.prepare("SELECT 1 FROM paywall_orders WHERE order_hash=?")
      .bind(await hash("play:order:" + orderId)).first()) continue;
    const charge = await fetchCharge(env, orderId, token, item.productId, now);
    if (!charge) continue;
    await recordOrder(env, reference, "play", orderId, item.productId, start, Math.max(start, charge.created),
      charge.trial, charge.amount, charge.currency);
  }
}

/** The actual payment of a successful order for `product`, or undefined if Google has no matching charge. */
async function fetchCharge(env: Env, orderId: string, token: string, product: string, now: number) {
  const bearer = await getAccessToken(env, now);
  if (!bearer) throw Error("Missing Play reporting credentials");
  const response = await fetch(`${API}/${encodeURIComponent(env.PLAY_PACKAGE_NAME)}/orders/${encodeURIComponent(orderId)}`, {
    headers: { Authorization: "Bearer " + bearer }, signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error("Play order lookup failed");
  const order = await response.json<PlayOrder>();
  if (order.orderId !== orderId || order.purchaseToken !== token ||
      !["PROCESSED", "PARTIALLY_REFUNDED", "REFUNDED", "PENDING_REFUND"].includes(order.state)) return undefined;
  const line = order.lineItems.find(line => line.productId === product);
  if (!line?.total || !line.subscriptionDetails) return undefined;
  const amount = Math.round(Number(line.total.units ?? 0) * 1000 + (line.total.nanos ?? 0) / 1e6);
  const trial = line.subscriptionDetails.offerPhase === "FREE_TRIAL" || !!line.subscriptionDetails.offerPhaseDetails?.freeTrialDetails;
  return { amount, currency: line.total.currencyCode, trial: amount === 0 && trial, created: Date.parse(order.createTime) };
}

/** Staff timeline entry for a real-time notification, with the order's charge when the notification is a payment. */
async function observePush(env: Env, purchase: SubscriptionPurchaseV2, token: string, now: number,
  message: { messageId?: string; eventTimeMillis?: string; subscriptionNotification?: { notificationType?: number };
    voidedPurchaseNotification?: { orderId?: string; refundType?: number } }) {
  const type = message.subscriptionNotification?.notificationType;
  const voided = message.voidedPurchaseNotification;
  const tokenHash = await hash(`play:${token}`);
  const occurred = Number(message.eventTimeMillis);
  const observed = Number.isSafeInteger(occurred) && occurred > 0 && occurred <= now ? occurred : now;
  const label = voided ? "Refunded" : playNotifications[type ?? 0] ?? (type ? `Notification ${type}` : "Notification");
  let charge: Awaited<ReturnType<typeof fetchCharge>>;
  const products = list(env.PLAY_PRODUCT_IDS);
  const item = purchase.lineItems?.find(item => item.productId && products.includes(item.productId) && item.latestSuccessfulOrderId);
  if (!voided && [1, 2, 4].includes(type ?? 0) && item && !purchase.testPurchase) {
    charge = await fetchCharge(env, item.latestSuccessfulOrderId!, token, item.productId!, now)
      .catch(() => { console.error("Play order reporting failed"); return undefined; });
  }
  await observePlay(env, purchase, tokenHash, now, {
    dedupe: "play:push:" + (message.messageId ?? `${tokenHash}:${voided ? "voided" : type}:${observed}`),
    label, observed, refunded: !!voided,
    detail: voided ? (voided.refundType === 2 ? "Partial refund or chargeback" : "Refund or chargeback") + (voided.orderId ? " · " + voided.orderId : "") : undefined,
    amount: charge?.amount, currency: charge?.currency, trial: charge?.trial,
  });
}

const pushKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
export async function playNotification(request: Request, env: Env, now: number): Promise<Response> {
  if (!env.PLAY_PUSH_EMAIL) return error(503, "push_disabled", "Play notifications are disabled.");
  try {
    const token = request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
    const { payload } = await jwtVerify(token ?? "", pushKeys, {
      algorithms: ["RS256"], issuer: "https://accounts.google.com",
      audience: "https://lively.cautela.hk/v1/play/notifications", requiredClaims: ["exp"],
    });
    if (payload.email !== env.PLAY_PUSH_EMAIL || payload.email_verified !== true) throw Error();
  } catch { return error(401, "invalid_push", "Invalid push identity."); }
  let message;
  try {
    const envelope = await request.json<{ message: { data: string; messageId?: string } }>();
    message = JSON.parse(atob(envelope.message.data));
    if (typeof envelope.message.messageId === "string") message.messageId = envelope.message.messageId;
  } catch { return error(400, "invalid_message", "Invalid notification."); }
  const update = message?.subscriptionNotification;
  const voided = message?.voidedPurchaseNotification;
  const token = update?.purchaseToken ?? voided?.purchaseToken;
  if (message?.packageName === env.PLAY_PACKAGE_NAME && typeof token === "string" && PURCHASE_TOKEN.test(token)) {
    const purchase = await fetchPurchase(token, env, now);
    if (purchase === "unavailable") return error(503, "play_unavailable", "Retry later.");
    if (purchase) {
      await recordPlayOrders(env, purchase, token, now);
      const reference = purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId;
      const product = purchase.lineItems?.some(item => item.productId && list(env.PLAY_PRODUCT_IDS).includes(item.productId));
      if (reference && !purchase.testPurchase && product) {
        const kind = voided?.productType === 1 ? "refund" : update?.notificationType === 3 ? "canceled" :
          [5,6].includes(update?.notificationType) ? "billing" : update?.notificationType === 13 ? "expired" : null;
        if (kind) await recordLifecycle(env, reference, "play", kind, Number(message.eventTimeMillis));
      }
      if (product) await observePush(env, purchase, token, now, message).catch(() => console.error("Play reporting write failed"));
    }
  }
  return new Response(null, { status: 204 });
}
