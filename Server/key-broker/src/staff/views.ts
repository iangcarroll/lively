import { trend } from "./charts";
import { activationPanels, reliabilityPanels } from "./insight-views";
import { planTitles } from "../offerings";
import { paidLeader, revenueLeader, type PaywallRow } from "./paywalls";
import type { Store } from "./observations";
import type { Account, Overview, Subscription, SubscriptionEvent, SubscriptionList, Timeline, Usage } from "./reports";

export type Section = "overview" | "users" | "subscriptions" | "bids" | "paywalls";
export interface Access { analyst: boolean; support: boolean; adsManager: boolean; paywallManager?: boolean }

export function escape(value: string | number) {
  return String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

const number = (value: number) => value.toLocaleString("en-US");
const date = (ms: number, year = true) => new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}),
}).format(ms);
const storeName = (store: Store) => store === "apple" ? "App Store" : "Google Play";
const labels: Record<Section, string> = { overview: "Overview", users: "Users", subscriptions: "Subscriptions", bids: "Apple Ads", paywalls: "Paywalls" };

export function page(section: Section, access: Access, content: string) {
  const links = (Object.keys(labels) as Section[]).filter(k => k === "paywalls" ? access.paywallManager : k === "bids" ? access.adsManager : k === "overview" ? access.analyst : access.support)
    .map(k => `<a href="/${k}"${section === k ? ' aria-current="page"' : ""}>${labels[k]}</a>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${labels[section]} · Lively staff</title><link rel="stylesheet" href="/console.css"></head>
<body><header><div class="top"><a class="brand" href="/" aria-label="Lively staff home"><span class="mark" aria-hidden="true"><b>A</b><i>文</i></span>Lively</a>
<span class="division">Staff console</span><a class="logout" href="/cdn-cgi/access/logout">Sign out</a></div>
<nav aria-label="Staff console">${links}</nav></header><main><h1>${labels[section]}</h1>${content}</main></body></html>`;
}

function metric(label: string, value: number, caption: string) {
  return `<div><span class="metric-label">${label}</span><strong>${number(value)}</strong><small>${caption}</small></div>`;
}

function sessionLength(seconds: number, closes: number) {
  if (!closes) return "—";
  const mean = Math.round(seconds / closes);
  if (mean < 60) return mean + "s";
  return Math.floor(mean / 60) + "m " + mean % 60 + "s";
}

function sessions(data: Usage) {
  const names = { ios: "iOS", android: "Android", macos: "macOS" };
  const summary = (label: string, installs: number, opens: number, closes: number, seconds: number) =>
    `<tr><th scope="row">${label}</th><td class="num">${number(installs)}</td><td class="num">${number(opens)}</td>
    <td class="num">${number(closes)}</td><td class="num">${sessionLength(seconds, closes)}</td></tr>`;
  const total = (key: "opens" | "closes" | "seconds") => data.today.reduce((n, row) => n + row[key], 0);
  const table = `<div class="scroll"><table><thead><tr><th>Platform</th><th class="num">Active installs</th>
    <th class="num">Opens</th><th class="num">Closes</th><th class="num">Avg. session</th></tr></thead><tbody>
    ${data.today.map(r => summary(names[r.platform], r.installs, r.opens, r.closes, r.seconds)).join("")}
    </tbody><tfoot>${summary("Total", data.dau, total("opens"), total("closes"), total("seconds"))}</tfoot></table></div>`;
  return `<details class="report-detail"><summary>Sessions today <span>${number(data.dau)} active installations</span></summary>
    ${data.today.length ? table : '<p class="empty">No app activity received for today.</p>'}
    <small>Average session length uses observed foreground exits.</small></details>`;
}

function paywallPanel(rows: PaywallRow[], followUp: PaywallRow[]) {
  const runs = [...new Set(rows.map(row => row.experiment))];
  return runs.length ? runs.map(id => paywallResults(id, rows.filter(row => row.experiment === id), followUp.filter(row => row.experiment === id))).join("") : paywallResults("plans-v1", [], []);
}

function paywallResults(id: string, rows: PaywallRow[], followUp: PaywallRow[]) {
  const groups = new Map<string, PaywallRow[]>();
  for (const row of rows) {
    if (!groups.has(row.segment)) groups.set(row.segment, []);
    groups.get(row.segment)!.push(row);
  }
  const table = (group: PaywallRow[]) => {
    const leader = paidLeader(group);
    return `<p>${leader ? "Paid conversion leader · " + leader : "No clear paid conversion leader yet."}</p>
      <div class="scroll"><table><thead><tr><th>Variant</th><th>Assigned</th><th>Viewed</th><th>Checkout</th><th>Trial starts</th><th>Trial to paid</th><th>Paid / mature</th><th>Paid rate</th><th>14-day gross</th><th>Gross / mature install</th></tr></thead><tbody>${group.map(r =>
        `<tr><th>${r.variant}<small class="plan-names">${escape((JSON.parse(r.plans) as string[]).map(plan => planTitles[plan]).join(" + "))}</small></th><td>${number(r.enrolled)}</td><td>${number(r.views)}</td><td>${number(r.checkouts)}</td><td>${number(r.trials)}</td><td>${r.convertedTrials} / ${r.matureTrials}</td>
        <td>${r.paid} / ${r.mature}</td><td>${r.mature ? (100*r.paid/r.mature).toFixed(1) + "%" : "—"}</td>
        <td>${Object.entries(r.gross).map(([ccy, amt]) => escape(ccy) + " " + number(amt)).join("<br>") || "—"}</td><td>${Object.entries(r.gross).map(([ccy, amt]) => escape(ccy) + " " + (amt / r.mature).toFixed(2)).join("<br>") || "—"}</td></tr>`).join("")}</tbody></table></div>`;
  };
  const keywordLeaders = Array.from(groups).flatMap(([name, group]) => {
    const currency = name.match(/ · ([A-Z]{3})$/)?.[1];
    if (!currency || !name.startsWith("Apple Ads · ")) return [];
    return [`<tr><th>${escape(name.slice(12,-6))}</th><td>${escape(currency)}</td><td>${number(group.reduce((n,r) => n + r.mature, 0))}</td>
      <td>${paidLeader(group) ?? "—"}</td><td>${revenueLeader(group,currency) ?? "—"}</td></tr>`];
  });
  const retention = (group: PaywallRow[]) => group.length ? `<div class="scroll"><table><thead><tr><th>Variant</th><th>Mature installs</th><th>Paid</th><th>Paid twice</th><th>Auto-renew off</th><th>Billing issue</th><th>Refund</th><th>Expired</th><th>60-day gross / install</th></tr></thead><tbody>${group.map(r =>
    `<tr><th>${r.variant}</th><td>${r.mature}</td><td>${r.paid}</td><td>${r.repeatPayers}</td><td>${r.canceled}</td><td>${r.billing}</td><td>${r.refund}</td><td>${r.expired}</td><td>${Object.entries(r.gross).map(([ccy,amt]) =>
      escape(ccy) + " " + (amt/r.mature).toFixed(2)).join("<br>") || "—"}</td></tr>`).join("")}</tbody></table></div>`
    : '<p class="empty">No cohort has reached 60 days.</p>';
  return `<section class="panel"><h2>Paywall experiment · ${escape(id)}</h2>

    ${!rows.length ? '<p class="empty">No installations enrolled yet.</p>' :
      `${table(groups.get("All installs") ?? [])}
      <details><summary>60-day follow-up</summary>${retention(followUp.filter(r => r.segment==="All installs"))}</details>
      <small>Each install counts once. Paid rate uses the first 14 days of cohorts enrolled at least 14 days ago. Gross includes verified charges before fees and refunds, in the original currency.</small>
      ${keywordLeaders.length ? `<h3>Leaders by Apple Ads keyword</h3><div class="scroll"><table><thead><tr><th>Keyword</th><th>Store currency</th><th>Mature installs</th><th>Paid leader</th><th>Highest observed gross / install</th></tr></thead><tbody>${keywordLeaders.join("")}</tbody></table></div>` : ""}
      ${Array.from(groups, ([name, group]) => name === "All installs" ? "" : `<details><summary>${escape(name)}</summary>${table(group)}<h3>60-day follow-up</h3>${retention(followUp.filter(r => r.segment===name))}</details>`).join("")}
      <small>Keyword comparisons use Apple Ads attribution. A lead requires separation of all three variants’ 99% intervals at this snapshot. Keyword results are exploratory.</small>`}</section>`;
}

export function overviewPage(access: Access, data: Overview, view = "activity") {
  const total = data.stores.reduce((n, s) => n + s.count, 0);
  const recent = data.days.reduce((n, d) => n + d.count, 0);
  const stores = (["apple", "play"] as const).map(store => `<div class="entry"><span>${storeName(store)}</span>
    <b>${number(data.stores.find(s => s.store === store)?.count ?? 0)}</b></div>`).join("");
  const ads = data.ads.length ? `<table><thead><tr><th>Keyword</th><th class="num">Attributed installs</th>
    <th class="num">Paid subscriptions</th></tr></thead><tbody>${data.ads.map(a => `<tr><td>${escape(a.keyword)}</td>
    <td class="num">${number(a.installs)}</td><td class="num">${number(a.paid)}</td></tr>`).join("")}</tbody></table>`
    : '<p class="empty">No attributed installs in this period.</p>';
  const today = new Date(data.now).toISOString().slice(0, 10);
  const since = date(Date.parse(data.days[0].day), false) + " – " + date(data.now, false) + " UTC";
  const adCount = data.adDays?.reduce((sum, d) => sum + d.count, 0);
  const tabs = [["activity", "Activity"], ["activation", "Activation & Pro"], ["acquisition", "Acquisition"], ["reliability", "Reliability"]];
  const filter = data.insights?.filter;
  const nav = tabs.map(([key, label]) => {
    const params = new URLSearchParams({ view: key });
    if (filter && (key === "activation" || key === "reliability")) params.set("days", String(filter.days));
    if (filter && key === "activation") params.set("source", filter.source);
    return `<a href="/overview?${escape(params.toString())}#reports"${key === view ? ' aria-current="page"' : ""}>${label}</a>`;
  }).join("");
  const activity = () => `<div class="trend-pair"><section class="panel"><div class="heading"><h2>Daily active installations</h2><span>14 days</span></div>
    <p class="sub">${since} · Today is partial</p>
    ${data.usage.mau ? trend(data.usage.days, "Active installations", "line", today) : '<p class="empty">No app activity received in the last 30 days.</p>'}
    <div class="chart-foot"><b>${number(data.usage.wau)}</b> active in the last 7 days</div></section>
    <section class="panel"><div class="heading"><h2>Account registrations</h2><span>14 days</span></div>
    <p class="sub">${since} · Today is partial</p>${trend(data.days, "Registrations", "bars", today)}
    <div class="chart-foot"><b>${number(recent)}</b> registrations in this period · ${number(data.accounts)} total accounts</div></section></div>
    ${sessions(data.usage)}`;
  const acquisition = () => `<section class="panel"><div class="heading"><h2>Verified Apple Ads installs</h2><span>14 days</span></div>
    <p class="sub">${since} · Today is partial</p>${trend(data.adDays ?? [], "Verified Apple Ads installs", "line", today)}
    <details><summary>Apple Ads keywords</summary><p class="sub">Top five by attributed installs in the last 14 UTC days, with subsequent first payments.</p>${ads}</details></section>
    <details class="report-detail"><summary>Subscriptions by store <span>${number(total)} records</span></summary>
    <div class="stores">${stores}</div><small>Includes ended subscriptions on file. ${number(data.grants)} accounts have complimentary Pro.</small></details>
    `;
  const experiments = () => `    <details class="report-detail"><summary>Paywall experiments</summary>${paywallPanel(data.paywalls ?? [], data.paywallFollowUp ?? [])}</details>
    ${data.allowances?.length ? `<section class="panel"><h2>Daily free time tests</h2><div class="scroll"><table>
      <thead><tr><th>Test</th><th>Variant</th><th>Sign-in state</th><th>Daily minutes</th><th>Listeners</th><th>Reached limit</th><th>Limit rate</th></tr></thead>
      <tbody>${data.allowances.map(r => `<tr><th>${escape(r.experiment)}</th><td>${escape(r.arm)}</td><td>${escape(r.tier)}</td><td>${r.minutes}</td>
      <td>${number(r.listeners)}</td><td>${number(r.reached_limit)}</td><td>${(100*r.reached_limit/r.listeners).toFixed(1)}%</td></tr>`).join("")}</tbody>
      </table></div><small>Each installation or signed-in account counts once per test, starting with a listening request.</small></section>` : ""}
    `;
  let report: string;
  switch (view) {
    case "activation": report = (data.insights ? activationPanels(data.insights, data.now) : "") + experiments(); break;
    case "acquisition": report = acquisition(); break;
    case "reliability": report = data.insights ? reliabilityPanels(data.insights, data.now) : ""; break;
    default: report = activity();
  }
  return page("overview", access, `<div class="overview"><p class="overview-date">${date(data.now)} UTC</p>
    <section class="headline" aria-label="Summary">
    ${metric("Monthly active", data.usage.mau, "Distinct installations · 30 days")}
    ${adCount === undefined ? "" : metric("Ad-attributed installs", adCount, "Verified Apple Ads · 14 days")}
    ${data.activeSubscriptions === undefined ? "" : metric("Active subscriptions", data.activeSubscriptions, "Current store status")}
    </section><div id="reports" class="report-tabs" role="navigation" aria-label="Overview reports">${nav}</div>
    ${report}</div>`);
}

function lookup(action: string, label: string, placeholder: string, hint: string) {
  return `<section class="panel search"><form method="post" action="/${action}" autocomplete="off"><label for="q">${label}</label>
    <div class="field"><input id="q" name="q" placeholder="${placeholder}" required maxlength="254" spellcheck="false" autocapitalize="none" aria-describedby="hint"><button>Look up</button></div>
    <small id="hint">${hint}</small></form></section>`;
}
function row(label: string, value: string) {
  return `<div class="entry"><dt>${label}</dt><dd>${escape(value)}</dd></div>`;
}

export function accountPage(access: Access, account?: Account | null) {
  const form = lookup("users", "Email address or user ID", "name@example.com", "Use the exact email or Lively user ID from the support request.");
  let result = "";
  if (account === null) result = '<section class="panel"><h2>No matching user</h2><p class="sub">Check the email or user ID and try again.</p></section>';
  if (account) {
    const methods = ["Email code", ...(account.apple ? ["Apple"] : []), ...(account.google ? ["Google"] : [])];
    result = `<section class="panel detail"><h2>${escape(account.email)}</h2><dl>
      ${row("User ID", account.id)}${row("Created", date(account.created_at * 1000) + " UTC")}
      ${row("Sign-in methods", methods.join(", "))}${row("Unexpired sessions", number(account.sessions))}
      ${row("Complimentary Pro", account.free_pro ? "Granted" : "No grant")}
      ${account.apple_email_disabled ? row("Apple email forwarding", "Disabled") : ""}</dl>
      <small>Store purchases are separate. Look up a store reference under Subscriptions.</small></section>`;
  }
  return page("users", access, `<p class="intro">Find an account for a customer support request.</p>${form}${result}`);
}

function productName(product: string | null) {
  if (!product) return "Lively Pro";
  const plan = /\.pro\.(\w+)$/.exec(product)?.[1];
  return plan ? planTitles[plan] ?? product : product;
}
const time = (ms: number) => new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}).format(ms);
const money = (currency: string, milli: number) => {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(milli / 1000);
  } catch {
    return `${currency} ${(milli / 1000).toFixed(2)}`;
  }
};
const charges = (sub: Subscription) => Object.entries(sub.charges).map(([ccy, amt]) => escape(money(ccy, amt))).join("<br>") || "—";

export const statusLabels: Record<Subscription["status"], string> = {
  active: "Active", trial: "Free trial", canceled: "Auto-renew off", grace: "Grace period", billing: "Billing issue",
  paused: "Paused", pending: "Pending", expired: "Expired", refunded: "Refunded", unknown: "Unknown",
};
const badge = (status: Subscription["status"]) => `<span class="status ${status}">${statusLabels[status]}</span>`;
const detailHref = (sub: Subscription) => `/subscriptions/${sub.key}`;

function subscriptionTable(rows: Subscription[]) {
  return `<div class="scroll"><table class="subs"><thead><tr><th>Subscription</th><th>Status</th><th>Plan</th>
    <th>Started</th><th>Renews or ends</th><th class="num">Recorded charges</th><th>Last event <small>UTC</small></th></tr></thead>
    <tbody>${rows.map(r => `<tr><td><a href="${detailHref(r)}">${r.reference ? escape(r.reference) : "Reference not on file"}</a>
      <small>${storeName(r.store)}${r.account_token ? " · token " + escape(r.account_token.slice(0, 8)) : ""}</small></td>
      <td>${badge(r.status)}</td><td>${escape(productName(r.product))}</td>
      <td>${r.started_ms ? date(r.started_ms) : "—"}</td><td>${r.period_end_ms ? date(r.period_end_ms) : "—"}</td>
      <td class="num">${charges(r)}</td><td>${escape(r.event)}<small>${date(r.observed_ms)}</small></td></tr>`).join("")}</tbody></table></div>`;
}

function lookupForm() {
  return lookup("subscriptions", "Find a subscription", "Transaction ID, GPA order ID or app account token",
    "Paste an App Store original or later transaction ID from the customer’s receipt, a Google Play order ID, or an app account token.");
}

function listHref(store: Store | null, status: Subscription["status"] | null, page = 1) {
  const query = new URLSearchParams();
  if (store) query.set("store", store);
  if (status) query.set("status", status);
  if (page > 1) query.set("page", String(page));
  const text = query.toString();
  return "/subscriptions" + (text ? "?" + text : "");
}

export function subscriptionsPage(access: Access, list: SubscriptionList) {
  const { filter, counts } = list;
  const all = Object.values(counts).reduce((n, c) => n + (c ?? 0), 0);
  const stores = ([[null, "All stores"], ["apple", "App Store"], ["play", "Google Play"]] as const).map(([store, label]) =>
    `<a href="${listHref(store, filter.status)}"${filter.store === store ? ' aria-current="true"' : ""}>${label}</a>`).join("");
  const statuses = [`<a href="${listHref(filter.store, null)}"${filter.status === null ? ' aria-current="true"' : ""}>All <b>${number(all)}</b></a>`,
    ...(Object.keys(statusLabels) as Subscription["status"][]).filter(s => counts[s] || filter.status === s).map(s =>
      `<a href="${listHref(filter.store, s)}"${filter.status === s ? ' aria-current="true"' : ""}>${statusLabels[s]} <b>${number(counts[s] ?? 0)}</b></a>`)].join("");
  const first = (filter.page - 1) * list.pageSize;
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));
  const pager = list.total > list.pageSize ? `<div class="pager" role="navigation" aria-label="Pages">
    ${filter.page > 1 ? `<a href="${listHref(filter.store, filter.status, filter.page - 1)}">Newer</a>` : "<span></span>"}
    <span>Page ${number(filter.page)} of ${number(pages)}</span>
    ${filter.page < pages ? `<a href="${listHref(filter.store, filter.status, filter.page + 1)}">Older</a>` : "<span></span>"}</div>` : "";
  const body = list.rows.length ? subscriptionTable(list.rows)
    : `<p class="empty">${all ? "No subscriptions on this page." : "No production subscriptions received yet."}</p>`;
  return page("subscriptions", access, `<p class="intro">Every production App Store and Google Play subscription Lively has heard about, with its event history.</p>
    ${lookupForm()}
    <section class="panel"><div class="filters"><div class="segmented" aria-label="Store">${stores}</div>
    <div class="chips" aria-label="Status">${statuses}</div></div>
    <p class="sub">${list.total ? `${number(first + 1)}–${number(first + list.rows.length)} of ${number(list.total)}, most recently updated first.` : ""}</p>
    ${body}${pager}
    <small>Status comes from the latest store notification or check. A paid-through status past its period end shows as expired. Recorded charges include verified payments received since history began; Google Play charges need the order lookup to succeed.</small></section>`);
}

export function subscriptionSearchPage(access: Access, query: string, matches: Subscription[]) {
  const body = matches.length ? subscriptionTable(matches)
    : '<p class="sub">Check the ID and try again. Only production purchases Lively has received are included.</p>';
  return page("subscriptions", access, `<p class="intro">Every production App Store and Google Play subscription Lively has heard about, with its event history.</p>
    ${lookupForm()}<section class="panel"><h2>${matches.length ? `${number(matches.length)} matching subscription${matches.length === 1 ? "" : "s"}` : "No matching subscription"}</h2>
    <p class="sub">Results for ${escape(query)}</p>${body}<a class="back" href="/subscriptions">All subscriptions</a></section>`);
}

function timelineTable(events: SubscriptionEvent[]) {
  if (!events.length) return '<p class="empty">No events recorded.</p>';
  return `<div class="scroll"><table class="timeline"><thead><tr><th>When <small>UTC</small></th><th>Event</th><th>Plan</th>
    <th class="num">Amount</th><th>Transaction or order</th><th>Period end</th></tr></thead><tbody>
    ${events.map(e => `<tr><td>${time(e.occurred_ms)}</td><td><b>${escape(e.event)}</b>${e.detail ? `<small>${escape(e.detail)}</small>` : ""}</td>
      <td>${escape(productName(e.product))}</td>
      <td class="num">${e.amount_milli != null && e.currency ? escape(money(e.currency, e.amount_milli)) + (e.trial ? "<small>Free trial</small>" : "") : "—"}</td>
      <td class="mono">${e.transaction_ref ? escape(e.transaction_ref) : "—"}</td>
      <td>${e.period_end_ms ? date(e.period_end_ms) : "—"}</td></tr>`).join("")}</tbody></table></div>`;
}

export function subscriptionDetailPage(access: Access, data: Timeline) {
  const s = data.subscription;
  const ended = s.period_end_ms != null && s.period_end_ms < Date.now();
  const facts = `<dl>${row("Store", storeName(s.store))}
    ${row(s.store === "apple" ? "Original transaction ID" : "Order ID", s.reference ?? "Not on file")}
    ${row("App account token", s.account_token ?? "None")}
    ${row("Started", s.started_ms ? date(s.started_ms) + " UTC" : "Unknown")}
    ${row(ended ? "Ended" : "Renews or ends", s.period_end_ms ? date(s.period_end_ms) + " UTC" : "Unknown")}
    ${row("Last update", time(s.observed_ms) + " UTC · " + s.event)}</dl>`;
  const paid = Object.entries(s.charges);
  return page("subscriptions", access, `<a class="back top-back" href="/subscriptions">All subscriptions</a>
    <section class="panel detail"><div class="heading"><h2>${escape(productName(s.product))} · ${storeName(s.store)}</h2>${badge(s.status)}</div>
    ${facts}<div class="entry"><dt>Recorded charges</dt><dd>${paid.length ? paid.map(([ccy, amt]) => escape(money(ccy, amt))).join(" · ") : "None recorded"}</dd></div>
    <small>The app account token is the paywall experiment reference or Apple Ads attribution ID the app attached to the purchase. It is not a Lively account.</small></section>
    <section class="panel"><h2>Timeline</h2><p class="sub">Newest first. Each store notification is one event; Google Play checks add an event only when the state changes.</p>
    ${timelineTable(data.events)}</section>
    ${data.related.length ? `<section class="panel"><h2>Other subscriptions with this app account token</h2>${subscriptionTable(data.related)}</section>` : ""}`);
}
