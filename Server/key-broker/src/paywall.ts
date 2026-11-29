import { overLimit } from "./auth";
import { error, hash, INSTALL_ID, json, networkOf, type Env } from "./broker";
import { attributionHash } from "./apple-ads";
import type { SignedTransaction } from "./appstore";

import { offerings, type Variant } from "./offerings";

interface Decision {
  id: string; state: string; winner: Variant | null; offerings: string;
  a: number; b: number; c: number; reference: string | null; variant: Variant | null;
}

// Active/paused assignments are sticky across placements and late attribution.
// Otherwise a keyword rule wins over a placement rule, then platform, then newest.
const decision = (eligible: string, allowNew: string) => `SELECT e.*, c.reference, c.variant FROM paywall_experiments e
  LEFT JOIN paywall_cohort c ON c.experiment=e.id AND c.install_hash=?1 AND c.platform=?2
  WHERE (c.reference IS NOT NULL AND e.state IN ('running','paused'))
    OR (${allowNew}=1 AND (e.state='rollout' OR (e.state='running' AND ${eligible}=1)) AND e.platform IN ('all',?2) AND e.placement IN ('all',?3)
    AND (e.keyword_id IS NULL OR (?2='ios' AND e.keyword_id=(SELECT keyword_id FROM apple_ads_installs WHERE install_hash=?1))))
  ORDER BY (c.reference IS NOT NULL AND e.state IN ('running','paused')) DESC,
    (e.keyword_id IS NOT NULL) DESC,(e.placement!='all') DESC,(e.platform!='all') DESC,e.created_ms DESC,e.id LIMIT 1`;

export async function paywall(request: Request, env: Env, now: number): Promise<Response> {
  const id = request.headers.get("Lively-Paywall-ID") ?? "";
  const platform = request.headers.get("Lively-Platform") ?? "";
  const action = request.headers.get("Lively-Paywall-Action");
  const placement = request.headers.get("Lively-Placement") ?? "";
  if (!INSTALL_ID.test(id) || !["ios", "macos", "android"].includes(platform) ||
      !["settings", "limit"].includes(placement) || !["assign", "received", "view", "checkout"].includes(action ?? "")) {
    return error(400, "invalid_paywall", "Invalid paywall request.");
  }
  const minute = Math.floor(now / 60000);
  const ip = await hash("ip:" + networkOf(request.headers.get("CF-Connecting-IP") ?? "local"));
  if (await overLimit(env, [{ key: `paywall:${ip}:${minute}`, limit: 240, resetsAt: (minute + 1) * 60000 }])) {
    return error(429, "rate_limited", "Try again later.", 60);
  }
  const install = await attributionHash(id);
  // The client asks only after the store catalog and subscription state are ready.
  if (action === "assign") {
    let allowNew = true;
    if (platform === "android") {
      const version = request.headers.get("Lively-Play-Version") ?? "";
      const live = (env.PAYWALL_PLAY_PRODUCTION_BUILDS ?? "").split(",").map(value => value.trim());
      allowNew = /^\d+$/.test(version) && live.includes(version);
      if (await env.DB.prepare("SELECT 1 FROM paywall_play_test_installs WHERE install_hash=?").bind(install).first()) {
        return json(200, { experiment: null, plans: offerings.A });
      }
    }
    const currency = request.headers.get("Lively-Store-Currency") ?? "";
    const eligible = request.headers.get("Lively-Trial-Eligible") === "1" ? 1 : 0;
    // Batch makes rule selection, enrollment and the returned decision atomic,
    // including two first opens racing a staff pause or winner rollout.
    const [, result] = await env.DB.batch<Decision>([
      env.DB.prepare(`INSERT INTO paywall_cohort(reference,experiment,install_hash,platform,variant,reserved_ms,placement,storefront_currency)
        SELECT ?4,id,?1,?2,CASE WHEN ?5 % (a+b+c) < a THEN 'A' WHEN ?5 % (a+b+c) < a+b THEN 'B' ELSE 'C' END,?6,?3,?8
        FROM (${decision("?7", "?9")}) WHERE state='running' AND reference IS NULL ON CONFLICT DO NOTHING`)
        .bind(install, platform, placement, crypto.randomUUID(), crypto.getRandomValues(new Uint32Array(1))[0], now, eligible, /^[A-Z]{3}$/.test(currency) ? currency : null, Number(allowNew)),
      env.DB.prepare(decision("?4", "?5")).bind(install, platform, placement, eligible, Number(allowNew)),
    ]);
    const row = result.results[0];
    if (!row || (row.state !== "rollout" && !row.variant)) return json(200, { experiment: null, plans: offerings.A });
    const rollout = row.state === "rollout";
    const variant = rollout ? row.winner! : row.variant!;
    return json(200, { experiment: rollout ? null : row.id, reference: rollout ? null : row.reference,
      plans: JSON.parse(row.offerings)[variant] });
  }
  const reference = request.headers.get("Lively-Paywall-Reference") ?? "";
  if (!INSTALL_ID.test(reference)) return error(400, "invalid_reference", "Missing offering reference.");
  const signal = action === "checkout" ? ", checkout=1" : action === "view" ? ", viewed=1" : "";
  // A reserved response can time out before reaching the device. Start follow-up
  // only when the app confirms delivery, renders the offer or opens checkout.
  await env.DB.prepare(`UPDATE paywall_cohort SET enrolled_ms=coalesce(enrolled_ms,?),
    placement=CASE WHEN enrolled_ms IS NULL THEN ? ELSE placement END ${signal}
    WHERE reference=? AND install_hash=? AND platform=?`)
    .bind(now, placement, reference.toLowerCase(), install, platform).run();
  return new Response(null, { status: 204 });
}

export async function recordOrder(env: Env, reference: string, store: "play" | "apple", order: string, product: string,
  started: number, purchased: number, trial: boolean, amount: number, currency?: string) {
  if (!order || !Number.isSafeInteger(started) || !Number.isSafeInteger(purchased) || purchased < started ||
      !Number.isSafeInteger(amount) || amount < 0 || (amount > 0 && !/^[A-Z]{3}$/.test(currency ?? ""))) return;
  const orderHash = await hash(store + ":order:" + order);
  const ref = reference.toLowerCase();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO paywall_orders(order_hash,reference,product,purchased_ms,trial,amount_milli,currency)
    SELECT ?,reference,?,?,?,?,? FROM paywall_cohort WHERE reference=? AND reserved_ms<=?
    AND (${store === "play" ? "platform='android'" : "platform IN ('ios','macos')"})
    ON CONFLICT(order_hash) DO NOTHING`).bind(orderHash, product, purchased, Number(trial), amount, currency ?? null, ref, started),
    // A verified purchase with the checkout reference also proves delivery,
    // even when both client telemetry requests were lost.
    env.DB.prepare(`UPDATE paywall_cohort SET enrolled_ms=? WHERE reference=? AND reserved_ms<=?
      AND (enrolled_ms IS NULL OR enrolled_ms>?) AND EXISTS (
        SELECT 1 FROM paywall_orders WHERE order_hash=? AND reference=?)`).bind(started, ref, started, started, orderHash, ref),
  ]);
}

export async function recordPaywallApple(env: Env, t: SignedTransaction) {
  if (t.environment !== "Production" || t.inAppOwnershipType !== "PURCHASED" ||
      t.type !== "Auto-Renewable Subscription" || t.revocationDate || !INSTALL_ID.test(t.appAccountToken ?? "") ||
      !t.transactionId || t.price == null || !t.purchaseDate) return;
  const started = t.originalPurchaseDate ?? (t.transactionId === t.originalTransactionId ? t.purchaseDate : undefined);
  if (started) await recordOrder(env, t.appAccountToken!, "apple", t.transactionId, t.productId,
    started, t.purchaseDate, t.price === 0 && t.offerType === 1, t.price, t.currency);
}

export async function recordLifecycle(env: Env, reference: string, store: "apple" | "play",
  kind: "canceled" | "billing" | "refund" | "expired", occurred: number) {
  if (!INSTALL_ID.test(reference) || !Number.isSafeInteger(occurred)) return;
  await env.DB.prepare(`INSERT INTO paywall_lifecycle(reference,kind,occurred_ms)
    SELECT reference,?,? FROM paywall_cohort WHERE reference=? AND reserved_ms<=?
    AND ${store === "play" ? "platform='android'" : "platform IN ('ios','macos')"}
    ON CONFLICT(reference,kind) DO UPDATE SET occurred_ms=min(occurred_ms,excluded.occurred_ms)`)
    .bind(kind,occurred,reference.toLowerCase(),occurred).run();
}
