import { experimentsPage } from "./experiment-views";
import type { StaffExperiments } from "./experiments";
import { authorizeStaff, type StaffPolicy } from "./access";
import type { StaffReports } from "./reports";
import { accountPage, overviewPage, subscriptionsPage, type Section } from "./views";
import type { StaffBids } from "./bids";
import { bidEditPage, bidListPage, bidUnavailable } from "./bid-views";
import { styles } from "./styles";

const ORIGIN = "https://admin-lively.cautela.hk";
export interface ConsoleEnv extends StaffPolicy {
  EXPERIMENTS?: Pick<StaffExperiments, "list" | "create" | "change" | "allowance" | "setAllowance">;
  BIDS: Pick<StaffBids, "list" | "get" | "update">;
  STAFF_READ_LIMIT: RateLimit;
  REPORTS: Pick<StaffReports, "overview" | "account" | "recentSubscriptions" | "subscription">;
}

const securityHeaders = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow",
};

function response(body: string, status: number, type = "text/plain") {
  return new Response(body, { status, headers: { ...securityHeaders, "Content-Type": type + "; charset=utf-8" } });
}

// Keep customer searches out of URLs, referrers and audit logs. Accept only a
// same-origin browser form with a bounded body, including chunked uploads.
async function readForm(request: Request) {
  if (request.headers.get("Origin") !== ORIGIN ||
      request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/x-www-form-urlencoded") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let text = "", size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 2048) { await reader.cancel(); return null; }
    text += decoder.decode(value, { stream: true });
  }
  return new URLSearchParams(text + decoder.decode());
}

export default {
  async fetch(request: Request, env: ConsoleEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.origin !== ORIGIN) return response("Not found", 404);
    let operator: string | undefined;
    let action = "authorize";
    let auditBid: Record<string, unknown> | undefined;
    function audit(outcome: string) {
      console.info({ event: "lively_staff_access", operator: operator ?? null, action, outcome, ...auditBid });
    }
    function denied() {
      audit("denied");
      return response("Staff access required.", 403);
    }
    try {
      const staff = await authorizeStaff(request, env, ctx);
      if (!staff) return denied();
      operator = staff.operator;
      const access = staff.access;
      const edit = /^\/bids\/([1-9]\d*)\/([1-9]\d*)\/(default|[1-9]\d*)$/.exec(url.pathname);
      const home: Section = access.analyst ? "overview" : access.support ? "users" : access.adsManager ? "bids" : "paywalls";
      const paths: Record<string, Section> = { "/": home, "/overview": "overview", "/users": "users",
        "/subscriptions": "subscriptions", "/bids": "bids", "/paywalls": "paywalls" };
      const section = edit ? "bids" : Object.hasOwn(paths, url.pathname) ? paths[url.pathname] : undefined;
      if (url.search && !(url.pathname === "/bids" && /^\?campaign=[1-9]\d*$/.test(url.search))) return response("Use the search form.", 400);
      if (url.pathname === "/console.css" && request.method === "GET") return response(styles, 200, "text/css");
      if (!section) return response("Not found", 404);
      action = section;
      if (section === "paywalls" ? !access.paywallManager : section === "bids" ? !access.adsManager : section === "overview" ? !access.analyst : !access.support) return denied();
      if (!(await env.STAFF_READ_LIMIT.limit({ key: operator })).success) {
        audit("rate_limited");
        const res = response("Too many staff requests. Try again in a minute.", 429);
        res.headers.set("Retry-After", "60");
        return res;
      }
      if (section === "paywalls") {
        const service = env.EXPERIMENTS;
        if (!service) return response("Paywall management is unavailable.", 503);
        if (request.method === "GET") {
          audit("viewed"); return response(experimentsPage(access, await service.list(), undefined, await service.allowance()), 200, "text/html");
        }
        if (request.method !== "POST") return response("Method not allowed", 405);
        const form = await readForm(request);
        if (!form) return response("Submit changes from the console.", 400);
        const input = Object.fromEntries(form);
        action = "paywall_update";
        const result = ["start-allowance", "stop-allowance"].includes(input.action) ? await service.setAllowance(input) : input.action === "create" ? await service.create(input)
          : await service.change(input.id, Number(input.revision), input.action);
        audit(result);
        return response(experimentsPage(access, await service.list(), result, await service.allowance()), { saved: 200, invalid: 400, conflict: 409 }[result], "text/html");
      }
      if (section === "bids") {
        try {
          if (!edit && request.method === "GET") {
            const selected = url.searchParams.get("campaign");
            const book = await env.BIDS.list(selected === null ? null : Number(selected));
            audit("viewed");
            return response(bidListPage(access, book), 200, "text/html");
          }
          if (!edit || !["GET", "POST"].includes(request.method)) return response("Method not allowed", 405);
          const key = { campaignId: Number(edit[1]), groupId: Number(edit[2]), keywordId: edit[3] === "default" ? null : Number(edit[3]) };
          auditBid = key;
          if (request.method === "GET") {
            const target = await env.BIDS.get(key);
            audit(target ? "viewed" : "missing");
            return response(target ? bidEditPage(access, target) : bidUnavailable(access, true), target ? 200 : 404, "text/html");
          }
          action = "bid_update";
          const form = await readForm(request);
          if (!form || form.getAll("version").length !== 1 || form.getAll("amount").length !== 1) {
            audit("invalid"); return response("Submit a bid from the console.", 400);
          }
          const result = await env.BIDS.update(key, form.get("version")!, form.get("amount")!.trim());
          if (!result) { audit("missing"); return response(bidUnavailable(access, true), 404, "text/html"); }
          if (result.state === "saved") auditBid = { ...key, amount: result.target.amount, currency: "USD" };
          audit(result.state);
          const status = { saved: 200, invalid: 400, stale: 409, busy: 409, unconfirmed: 502, rejected: 422 }[result.state];
          return response(bidEditPage(access, result.target, result.state), status, "text/html");
        } catch {
          audit("unavailable"); return response(bidUnavailable(access), 503, "text/html");
        }
      }
      let html: string;
      let outcome = "viewed";
      if (request.method === "GET") {
        if (section === "overview") html = overviewPage(access, await env.REPORTS.overview());
        else if (section === "users") html = accountPage(access);
        else html = subscriptionsPage(access, await env.REPORTS.recentSubscriptions());
      } else if (request.method === "POST" && section !== "overview") {
        action += "_lookup";
        const query = (await readForm(request))?.get("q")?.trim();
        if (!query || query.length > 254) { audit("invalid"); return response("Submit a valid lookup from the console.", 400); }
        if (section === "users") {
          const account = await env.REPORTS.account(query);
          outcome = account ? "found" : "no_match";
          html = accountPage(access, account);
        } else {
          const subscription = await env.REPORTS.subscription(query);
          outcome = subscription ? "found" : "no_match";
          html = subscriptionsPage(access, [], subscription);
        }
      } else return response("Method not allowed", 405);
      audit(outcome);
      return response(html, 200, "text/html");
    } catch {
      audit("unavailable");
      return response("Staff console temporarily unavailable. Try again.", 503);
    }
  },
} satisfies ExportedHandler<ConsoleEnv>;
