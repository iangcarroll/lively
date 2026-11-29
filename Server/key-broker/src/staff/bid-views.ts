import { escape, page, type Access } from "./views";
import type { BidBook, BidTarget, BidUpdate } from "./bids";

export function bidPath(target: BidTarget) {
  return `/bids/${target.campaignId}/${target.groupId}/${target.keywordId ?? "default"}`;
}
const dollars = (amount: string) => `$${escape(amount)}`;
const listPath = (id: number) => `/bids?campaign=${id}`;
const back = (id: number) => `<a class="back" href="${listPath(id)}">Back to campaign bids</a>`;

export function bidListPage(access: Access, book: BidBook) {
  const intro = '<p class="intro">Manage maximum bids per tap for Lively campaigns.</p>';
  if (!book.campaign) return page("bids", access, intro + '<p class="empty">No manual cost-per-tap campaigns are available.</p>');
  const picker = `<form class="bid-picker" action="/bids" method="get"><label for="campaign">Campaign</label>
    <div class="field"><select name="campaign" id="campaign">${book.campaigns.map(c =>
      `<option value="${c.id}"${c.id === book.campaign!.id ? " selected" : ""}>${escape(c.name)}</option>`).join("")}</select>
    <button type="submit">Show bids</button></div></form>`;
  const groups = book.groups.map(group => `<section class="panel"><h2>${escape(group.name)}</h2>
    <table class="bid-table"><thead><tr><th>Target</th><th class="num">Max per tap</th><th><span class="sr-only">Action</span></th></tr></thead>
    <tbody>${group.targets.map(t => `<tr><td>${escape(t.name)}<small>${escape(t.kind)}${t.inherited ? " · Uses group default" : ""}</small></td>
    <td class="num">${dollars(t.amount)}</td><td><a href="${bidPath(t)}" aria-label="Edit ${escape(t.name)} bid">Edit</a></td></tr>`).join("")}</tbody></table></section>`).join("");
  return page("bids", access, intro + picker + (groups || '<p class="empty">No manual ad groups are available for this campaign.</p>'));
}

type BidNotice = BidUpdate["state"];
export function bidEditPage(access: Access, t: BidTarget, notice?: BidNotice) {
  const messages: Record<BidNotice, string> = {
    saved: `Saved in Apple Ads. The max per tap is now ${dollars(t.amount)}.`,
    stale: "The bid changed since you opened it. Review the current bid before saving.",
    invalid: "Enter a positive USD amount with up to two decimal places.",
    rejected: "Apple Ads declined this bid. Review the amount and try again.",
    unconfirmed: "Apple Ads did not confirm the update. Reload the bid before trying again.",
    busy: "Another bid update is in progress. Reload the bid in a moment.",
  };
  const blocked = notice === "unconfirmed" || notice === "busy";
  return page("bids", access, `<p class="intro">${escape(t.campaignName)} <span>·</span> ${escape(t.groupName)}</p>
    <section class="panel detail bid-detail"><small>${escape(t.kind)}</small><h2>${escape(t.name)}</h2>
    ${notice ? `<p class="bid-notice" role="status">${messages[notice]}</p>` : ""}
    <dl><div class="entry"><dt>${blocked ? "Last confirmed max per tap" : "Current max per tap"}</dt>
    <dd>${dollars(t.amount)}${t.inherited ? " · Group default" : ""}</dd></div></dl>
    ${blocked ? `<a class="back" href="${bidPath(t)}">Reload bid</a>` : `<form class="search" method="post" action="${bidPath(t)}">
    <input type="hidden" name="version" value="${escape(t.version)}"><label for="amount">New max per tap (USD)</label>
    <div class="field"><input id="amount" name="amount" type="text" inputmode="decimal" required
    autocomplete="off" value="${escape(t.amount)}"><button type="submit">Save bid</button></div>
    ${t.keywordId === null ? '<p class="sub">Applies to traffic that uses this ad group’s default bid.</p>' : ""}</form>`}
    </section>${back(t.campaignId)}`);
}

export function bidUnavailable(access: Access, missing = false) {
  return page("bids", access, `<p class="intro">${missing ? "This bid is no longer available to edit." : "Apple Ads bids are temporarily unavailable."}</p>
    <a class="back" href="/bids">View campaign bids</a>`);
}
