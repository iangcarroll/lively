import { WorkerEntrypoint } from "cloudflare:workers";
import { appleAdsConnection } from "../apple-ads-reporting";
import type { Env } from "../broker";

type Money = { amount: string; currency: string };
type Strategy = { bidStrategyType: string; bidStrategyGoal: string; bid?: Money };
type Entity = { id: number; adAccountId: number; deleted: boolean; modificationTime: string };
type Campaign = Entity & { name: string; bidStrategy: Strategy; billingEvent: string };
type Group = Entity & { campaignId: number; name: string; bidStrategy: Strategy; automatedKeywordsOptIn: boolean };
type Keyword = Entity & { campaignId: number; adGroupId: number; text: string; matchType: string; bid?: Money | null };
type Connection = Awaited<ReturnType<typeof appleAdsConnection>>;
export interface BidKey { campaignId: number; groupId: number; keywordId: number | null }
export interface BidTarget extends BidKey {
  campaignName: string; groupName: string; name: string; kind: string; amount: string; version: string; inherited: boolean;
}
export interface BidBook {
  campaigns: { id: number; name: string }[];
  campaign: { id: number; name: string } | null;
  groups: { name: string; targets: BidTarget[] }[];
}
export type BidUpdate = { state: "saved" | "stale" | "invalid" | "unconfirmed" | "rejected" | "busy"; target: BidTarget };
function usd(value: string): string | null {
  if (typeof value !== "string" || !/^\d{1,13}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, cents = ""] = value.split(".");
  const amount = Number(whole) + "." + cents.padEnd(2, "0");
  return amount === "0.00" ? null : amount;
}

class AppleError extends Error {
  constructor(readonly status: number) { super("Apple Ads request failed"); }
}
async function api<T>(c: Connection, path: string, method = "GET", payload?: unknown) {
  const response = await fetch("https://api.ads.apple.com/v1/" + path, { method, headers: c.headers, redirect: "manual",
    signal: AbortSignal.timeout(10000), body: payload === undefined ? undefined : JSON.stringify(payload) });
  if (!response.ok) throw new AppleError(response.status);
  const data = await response.json<{ result: T; error?: unknown; pagination?: { totalCount: number } }>();
  if (data.error || data.result == null) throw Error("Missing Apple Ads result");
  return data;
}
type Filter = { field: string; operator: "EQUALS" | "IN"; value: number | number[] | boolean };
async function query<T extends Entity>(c: Connection, resource: string, filter: Filter) {
  const rows: T[] = [];
  let offset = 0;
  while (true) {
    const data = await api<T[]>(c, resource + "/query", "POST", { filters: [filter, { field: "deleted", operator: "EQUALS", value: false }],
      sorting: [{ field: "id", order: "ASC" }], pagination: { offset, pageSize: 100, fetchTotalCount: true } });
    rows.push(...data.result.filter(r => r.adAccountId === c.accountId && r.deleted === false));
    offset += data.result.length;
    if (!data.result.length || offset >= (data.pagination?.totalCount ?? Infinity)) return rows;
  }
}
function allowed(env: Env) {
  return env.APPLE_ADS_CAMPAIGN_IDS.split(",").map(Number).filter(id => Number.isSafeInteger(id) && id > 0);
}
function manual(s?: Strategy) { return s?.bidStrategyType === "MANUAL_CPT" && s.bidStrategyGoal === "TAP"; }
function makeTarget(c: Campaign, g: Group, k?: Keyword): BidTarget | null {
  const money = k?.bid ?? g.bidStrategy?.bid;
  const amount = money?.currency === "USD" && usd(money.amount);
  if (!manual(c.bidStrategy) || c.billingEvent !== "TAPS" || !manual(g.bidStrategy) || !amount ||
      g.campaignId !== c.id || (k && (k.campaignId !== c.id || k.adGroupId !== g.id))) return null;
  return { campaignId: c.id, campaignName: c.name, groupId: g.id, groupName: g.name, keywordId: k?.id ?? null,
    name: k?.text ?? (g.automatedKeywordsOptIn ? "Search Match default" : "Ad group default"),
    kind: k ? (k.matchType === "EXACT" ? "Exact match" : "Broad match") : "Default bid",
    amount, inherited: Boolean(k && !k.bid), version: [k?.modificationTime ?? "", k?.bid ? "" : g.modificationTime, amount].join("|") };
}
async function entity<T extends Entity>(c: Connection, resource: string, id: number): Promise<T | null> {
  try {
    const { result } = await api<T>(c, resource + "/" + id);
    return result.id === id && result.adAccountId === c.accountId && result.deleted === false ? result : null;
  } catch (e) {
    if (e instanceof AppleError && e.status === 404) return null;
    throw e;
  }
}
function validKey(env: Env, key: BidKey) {
  return allowed(env).includes(key.campaignId) && Number.isSafeInteger(key.groupId) && key.groupId > 0 &&
    (key.keywordId === null || (Number.isSafeInteger(key.keywordId) && key.keywordId > 0));
}
async function current(c: Connection, key: BidKey) {
  const [campaign, group, keyword] = await Promise.all([entity<Campaign>(c, "campaigns", key.campaignId),
    entity<Group>(c, "adgroups", key.groupId), key.keywordId === null ? undefined : entity<Keyword>(c, "keywords", key.keywordId)]);
  return campaign && group && keyword !== null ? makeTarget(campaign, group, keyword) : null;
}

// Private service binding on the Access-protected staff Worker.
export class StaffBids extends WorkerEntrypoint<Env> {
  async list(selected: number | null): Promise<BidBook> {
    const ids = allowed(this.env);
    const empty = { campaigns: [], campaign: null, groups: [] };
    if (!ids.length || (selected !== null && !ids.includes(selected))) return empty;
    const c = await appleAdsConnection(this.env);
    const campaigns = (await query<Campaign>(c, "campaigns", { field: "id", operator: "IN", value: ids }))
      .filter(r => ids.includes(r.id) && manual(r.bidStrategy) && r.billingEvent === "TAPS").sort((a, b) => a.name.localeCompare(b.name));
    const campaign = selected === null ? campaigns[0] : campaigns.find(r => r.id === selected);
    const choices = campaigns.map(({ id, name }) => ({ id, name }));
    if (!campaign) return { ...empty, campaigns: choices };
    const filter: Filter = { field: "campaignId", operator: "EQUALS", value: campaign.id };
    const [groups, keywords] = await Promise.all([query<Group>(c, "adgroups", filter), query<Keyword>(c, "keywords", filter)]);
    return { campaigns: choices, campaign: { id: campaign.id, name: campaign.name }, groups: groups.sort((a, b) => a.name.localeCompare(b.name))
      .flatMap(g => {
        const base = makeTarget(campaign, g);
        if (!base) return [];
        const terms = keywords.filter(k => k.adGroupId === g.id).sort((a, b) => a.text.localeCompare(b.text))
          .map(k => makeTarget(campaign, g, k)).filter((row): row is BidTarget => row !== null);
        return [{ name: g.name, targets: [base, ...terms] }];
      }) };
  }

  async get(key: BidKey) {
    return validKey(this.env, key) ? current(await appleAdsConnection(this.env), key) : null;
  }

  async update(key: BidKey, version: string, input: string): Promise<BidUpdate | null> {
    if (!validKey(this.env, key)) return null;
    const amount = usd(input);
    const c = await appleAdsConnection(this.env);
    // A group default may also be the displayed bid for any inheriting keyword.
    const lease = crypto.randomUUID(), groupId = key.groupId, now = Date.now();
    const lock = await this.env.DB.prepare(`INSERT INTO apple_ads_bid_locks VALUES (?, ?, ?)
      ON CONFLICT(group_id) DO UPDATE SET lease=excluded.lease,expires_at=excluded.expires_at WHERE expires_at<=?`)
      .bind(groupId, lease, now + 60000, now).run();
    try {
      const target = await current(c, key);
      if (!target) return null;
      if (!lock.meta.changes) return { state: "busy", target };
      if (!amount) return { state: "invalid", target };
      if (target.version !== version) return { state: "stale", target };
      if (!target.inherited && amount === target.amount) return { state: "saved", target };
      const bid = { amount, currency: "USD" };
      const group = key.keywordId === null;
      try {
        await api(c, group ? "adgroups/" + groupId : "keywords/" + key.keywordId, "PUT",
          group ? { bidStrategy: { bidStrategyType: "MANUAL_CPT", bidStrategyGoal: "TAP", bid } } : { bid });
      } catch (e) {
        return { state: e instanceof AppleError && [400, 403, 422].includes(e.status) ? "rejected" : "unconfirmed", target };
      }
      const fresh = await current(c, key).catch(() => null);
      if (fresh && fresh.amount === amount && !fresh.inherited) return { state: "saved", target: fresh };
      return { state: "unconfirmed", target: fresh ?? target };
    } finally {
      if (lock.meta.changes) await this.env.DB.prepare("DELETE FROM apple_ads_bid_locks WHERE group_id=? AND lease=?").bind(groupId, lease).run();
    }
  }
}
