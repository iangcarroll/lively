import { planTitles } from "../offerings";
import { paidLeader, revenueLeader, type PaywallRow } from "./paywalls";
import type { Account, Observation, Overview, Usage } from "./reports";

export type Section = "overview" | "users" | "subscriptions" | "bids" | "paywalls";
export interface Access { analyst: boolean; support: boolean; adsManager: boolean; paywallManager?: boolean }

export function escape(value: string | number) {
  return String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

const number = (value: number) => value.toLocaleString("en-US");
const date = (ms: number, year = true) => new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}),
}).format(ms);
const storeName = (store: Observation["store"]) => store === "apple" ? "App Store" : "Google Play";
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

function chart(days: Overview["days"], series: string) {
  const max = Math.max(1, ...days.map(d => d.count));
  const bars = days.map((d, i) => {
    const height = 98 * d.count / max;
    const x = 14 + i * 51;
    const label = date(Date.parse(d.day), false);
    return `<g><title>${label} · ${number(d.count)} ${series.toLowerCase()}</title>
      <rect x="${x}" y="${123 - height}" width="30" height="${height}" rx="4"></rect>
      <text class="value" x="${x + 15}" y="${115 - height}">${number(d.count)}</text>
      <text class="day" x="${x + 15}" y="146">${Number(d.day.slice(-2))}</text></g>`;
  }).join("");
  return `<svg role="img" aria-label="${series} by UTC day. ${days.map(d => `${d.day}, ${d.count}`).join(". ")}" viewBox="0 0 720 154">
    <path d="M4 25H716 M4 74H716 M4 123H716" class="grid"/>${bars}</svg>`;
}

function sessionLength(seconds: number, closes: number) {
  if (!closes) return "—";
  const mean = Math.round(seconds / closes);
  if (mean < 60) return mean + "s";
  return Math.floor(mean / 60) + "m " + mean % 60 + "s";
}

function appUsage(data: Usage) {
  const names = { ios: "iOS", android: "Android", macos: "macOS" };
  const summary = (label: string, installs: number, opens: number, closes: number, seconds: number) =>
    `<tr><th scope="row">${label}</th><td class="num">${number(installs)}</td><td class="num">${number(opens)}</td>
    <td class="num">${number(closes)}</td><td class="num">${sessionLength(seconds, closes)}</td></tr>`;
  const total = (key: "opens" | "closes" | "seconds") => data.today.reduce((n, row) => n + row[key], 0);
  const table = `<div class="scroll"><table><thead><tr><th>Platform</th><th class="num">Active installs</th>
    <th class="num">Opens</th><th class="num">Closes</th><th class="num">Avg. session</th></tr></thead><tbody>
    ${data.today.map(r => summary(names[r.platform], r.installs, r.opens, r.closes, r.seconds)).join("")}
    </tbody><tfoot>${summary("Total", data.dau, total("opens"), total("closes"), total("seconds"))}</tfoot></table></div>`;
  return `<section class="panel"><div class="heading"><h2>App usage</h2><span>UTC</span></div>
    <p class="sub">Each installation counts once per period, including signed-out use.</p>
    <div class="metrics usage-metrics">${metric("Daily active", data.dau, "Today")}
    ${metric("Weekly active", data.wau, "Last 7 days")}${metric("Monthly active", data.mau, "Last 30 days")}</div>
    ${data.mau ? `<h3>Daily active installations</h3>${chart(data.days, "Active installations")}
    <small>${date(Date.parse(data.days[0].day), false)} – ${date(Date.parse(data.days.at(-1)!.day), false)} UTC</small>
    <h3>Sessions today</h3>${data.today.length ? table : '<p class="empty">No app activity received for today.</p>'}
    <small>Closes count observed exits from the foreground. Average session length uses those closes.</small>`
    : '<p class="empty">No app activity received in the last 30 days.</p>'}</section>`;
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

export function overviewPage(access: Access, data: Overview) {
  const total = data.stores.reduce((n, s) => n + s.count, 0);
  const recent = data.days.reduce((n, d) => n + d.count, 0);
  const stores = (["apple", "play"] as const).map(store => `<div class="entry"><span>${storeName(store)}</span>
    <b>${number(data.stores.find(s => s.store === store)?.count ?? 0)}</b></div>`).join("");
  const ads = data.ads.length ? `<table><thead><tr><th>Keyword</th><th class="num">Attributed installs</th>
    <th class="num">Paid subscriptions</th></tr></thead><tbody>${data.ads.map(a => `<tr><td>${escape(a.keyword)}</td>
    <td class="num">${number(a.installs)}</td><td class="num">${number(a.paid)}</td></tr>`).join("")}</tbody></table>`
    : '<p class="empty">No attributed installs in this period.</p>';
  return page("overview", access, `<p class="intro">App usage, account growth and store activity <span>·</span> ${date(data.now)} UTC</p>
    ${appUsage(data.usage)}
    ${data.allowances?.length ? `<section class="panel"><h2>Daily free time tests</h2><div class="scroll"><table>
      <thead><tr><th>Test</th><th>Variant</th><th>Sign-in state</th><th>Daily minutes</th><th>Listeners</th><th>Reached limit</th><th>Limit rate</th></tr></thead>
      <tbody>${data.allowances.map(r => `<tr><th>${escape(r.experiment)}</th><td>${escape(r.arm)}</td><td>${escape(r.tier)}</td><td>${r.minutes}</td>
      <td>${number(r.listeners)}</td><td>${number(r.reached_limit)}</td><td>${(100*r.reached_limit/r.listeners).toFixed(1)}%</td></tr>`).join("")}</tbody>
      </table></div><small>Each installation or signed-in account counts once per test, starting with a listening request.</small></section>` : ""}
    ${paywallPanel(data.paywalls ?? [], data.paywallFollowUp ?? [])}
    <section class="metrics" aria-label="Summary">
    ${metric("Registered users", data.accounts, "Current Lively accounts")}
    ${metric("Recorded subscriptions", total, "Production store records on file")}
    ${metric("Complimentary Pro", data.grants, "Accounts with a Pro grant")}</section>
    <div class="split"><section class="panel"><div class="heading"><h2>Account registrations</h2><span>14 days</span></div>
    <div class="chart-total"><strong>${number(recent)}</strong> registrations</div>${chart(data.days, "Registrations")}
    <small>${date(Date.parse(data.days[0].day), false)} – ${date(data.now, false)} UTC · Current accounts by creation date</small></section>
    <section class="panel"><h2>Subscriptions by store</h2><p class="sub">Latest production record per subscription.</p>
    <div class="stores">${stores}</div><small>Includes ended subscriptions on file.</small></section></div>
    <section class="panel"><h2>Apple Ads keywords</h2><p class="sub">Top five by attributed installs in the last 14 UTC days, with subsequent first payments.</p>${ads}</section>`);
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
  if (product.endsWith(".pro.monthly")) return "Pro monthly";
  if (product.endsWith(".pro.yearly")) return "Pro yearly";
  return product;
}
function observations(records: Observation[]) {
  return `<div class="scroll"><table><thead><tr><th>Store</th><th>Plan</th><th>Last store update</th><th>Period end</th><th>Record date <small>UTC</small></th></tr></thead>
    <tbody>${records.map(r => `<tr><td>${storeName(r.store)}</td><td>${escape(productName(r.product))}</td><td>${escape(r.event)}</td>
    <td>${r.period_end_ms == null ? "Unavailable" : date(r.period_end_ms)}</td><td>${date(r.observed_ms)}</td></tr>`).join("")}</tbody></table></div>`;
}

export function subscriptionsPage(access: Access, recent: Observation[], match?: Observation | null) {
  const search = lookup("subscriptions", "Store reference", "Original transaction ID or GPA order ID",
    "Use the App Store original transaction ID or the latest recorded Google Play order ID.");
  const heading = match === undefined ? "Recent store records" : match ? "Matching subscription" : "No matching subscription";
  const body = match === null ? '<p class="sub">Check the reference. This console only includes production records received by Lively.</p>'
    : match ? observations([match]) : recent.length ? observations(recent)
    : '<p class="empty">No production store records received yet.</p>';
  return page("subscriptions", access, `<p class="intro">Review the latest store information Lively has received for a purchase.</p>${search}
    <section class="panel"><h2>${heading}</h2>${match === undefined ? '<p class="sub">Up to 20 recent production records from the App Store and Google Play, one per subscription.</p>' : ""}
    ${body}${match !== undefined ? '<a class="back" href="/subscriptions">View recent store records</a>' : ""}</section>`);
}
