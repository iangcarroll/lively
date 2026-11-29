import { importPKCS8, SignJWT } from "jose";
import type { Env } from "./broker";

interface ReportingClient {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKey: string;
  adAccountId: string;
}

interface Keyword {
  id: number;
  campaignId: number;
  adGroupId: number;
  text: string;
  matchType: string;
}

async function accessToken(client: ReportingClient): Promise<string> {
  const key = await importPKCS8(client.privateKey, "ES256");
  const assertion = await new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: client.keyId })
    .setIssuer(client.teamId).setSubject(client.clientId).setAudience("https://appleid.apple.com")
    .setIssuedAt().setExpirationTime("5m").sign(key);
  const response = await fetch("https://appleid.apple.com/auth/oauth2/token", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({ grant_type: "client_credentials", scope: "searchadsorg",
      client_id: client.clientId, client_secret: assertion }),
  });
  if (!response.ok) throw Error(`Apple Ads token request failed (${response.status})`);
  const { access_token } = await response.json<{ access_token?: string }>();
  if (!access_token) throw Error("Apple Ads returned no access token");
  return access_token;
}

export async function appleAdsConnection(env: Env) {
  if (!env.APPLE_ADS_REPORTING) throw Error("Apple Ads credentials unavailable");
  const client: ReportingClient = JSON.parse(env.APPLE_ADS_REPORTING);
  const token = await accessToken(client);
  return { accountId: Number(client.adAccountId), headers: { Authorization: `Bearer ${token}`,
    "X-AP-Context": `adAccountId=${client.adAccountId}`, "Content-Type": "application/json" } };
}

/** Runs off the install path. The view joins by ID, so a successful retry also labels earlier cohorts. */
export async function resolveAppleAdsKeywords(env: Env): Promise<void> {
  if (!env.APPLE_ADS_REPORTING) return;
  const { results: missing } = await env.DB.prepare(`SELECT DISTINCT i.keyword_id AS id,
    i.campaign_id AS campaignId, i.ad_group_id AS adGroupId FROM apple_ads_installs i
    LEFT JOIN apple_ads_keywords k USING (campaign_id, ad_group_id, keyword_id)
    WHERE i.keyword_id IS NOT NULL AND k.keyword_id IS NULL ORDER BY i.keyword_id`)
    .all<Pick<Keyword, "id" | "campaignId" | "adGroupId">>();
  if (!missing.length) return;
  const { headers } = await appleAdsConnection(env);
  for (let offset = 0; offset < missing.length; offset += 50) {
    const batch = missing.slice(offset, offset + 50);
    const wanted = new Map(batch.map(row => [row.id, row]));
    // Apple excludes deleted keywords by default. They can still have attributed installs.
    for (const deleted of [false, true]) {
      if (!wanted.size) break;
      const response = await fetch("https://api.ads.apple.com/v1/keywords/query", {
        method: "POST", headers, redirect: "manual", signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ filters: [
          { field: "id", operator: "IN", value: [...wanted.keys()] },
          { field: "deleted", operator: "EQUALS", value: deleted },
        ], pagination: { pageSize: wanted.size } }),
      });
      if (!response.ok) throw Error(`Apple Ads keyword query failed (${response.status})`);
      const { result } = await response.json<{ result: Keyword[] }>();
      const writes = [];
      for (const row of result) {
        const expected = wanted.get(row.id);
        if (!expected || row.campaignId !== expected.campaignId || row.adGroupId !== expected.adGroupId ||
            !row.text?.trim() || !["EXACT", "BROAD"].includes(row.matchType)) continue;
        writes.push(env.DB.prepare(`INSERT INTO apple_ads_keywords (campaign_id, ad_group_id, keyword_id, keyword, match_type)
          VALUES (?, ?, ?, ?, ?) ON CONFLICT(campaign_id, ad_group_id, keyword_id) DO NOTHING`)
          .bind(row.campaignId, row.adGroupId, row.id, row.text, row.matchType));
        wanted.delete(row.id);
      }
      if (writes.length) await env.DB.batch(writes);
    }
  }
}
