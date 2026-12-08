import { trend } from "./charts";
import { actions } from "../ios-metrics";
import type { Insights } from "./insights";
import { escape } from "./views";

const number = (n: number) => n.toLocaleString("en-US");
const rate = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : "—");
const date = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
const table = (headers: string[], rows: string[][]) =>
  `<div class="scroll"><table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows
    .map(
      (cells) =>
        `<tr><th>${cells[0]}</th>${cells
          .slice(1)
          .map((c) => `<td>${c}</td>`)
          .join("")}</tr>`,
    )
    .join("")}</tbody></table></div>`;
const option = (value: string, label: string, selected: string) =>
  `<option value="${value}"${value === selected ? " selected" : ""}>${label}</option>`;

export function activationPanels(data: Insights, now: number) {
  const { cohort: c, filter: f } = data;
  const cohort = (rows: [string, number][]) => `<ol class="milestones">${rows.map(([name, n]) =>
    `<li><div><span>${name}</span><b>${number(n)}</b><small>${rate(n,c.installs)}</small></div><meter min="0" max="${Math.max(1,c.installs)}" value="${n}" aria-label="${name}">${n}</meter></li>`).join("")}</ol>`;
  const translations = `<h3>Installs completing a speech translation by day</h3>
    <p class="sub">Includes returning installations in this acquisition group. Today is partial.</p>
    ${trend(data.dailyTranslations ?? [], "Installs completing a speech translation", "line", date(now).slice(0,10))}`;
  const start = date(now - (f.days - 1) * 86400000).slice(0, 10);
  return `    <section id="activation" class="panel"><div class="heading"><h2>iOS acquisition and activation</h2><span>${start} – ${date(now).slice(0, 10)} UTC</span></div>
    <form class="insight-filters" action="/overview#reports" method="get"><input type="hidden" name="view" value="activation"><label>Reporting window <select name="days">${[7, 14, 30].map((d) => option(String(d), d + " days", String(f.days))).join("")}</select></label>
    <label>iOS acquisition <select name="source">${option("all", "All installs", f.source)}${option("ads", "Verified Apple Ads", f.source)}${option("unattributed", "No verified ad attribution", f.source)}</select></label><button>Apply</button></form>
    <p class="sub">${number(c.installs)} installations first observed by this version of reporting. ${number(c.existing)} had already completed onboarding. Each milestone counts an installation once.</p>
    ${
      c.installs
        ? `<div class="split funnels"><div><h3>First conversation</h3>${cohort([
            ["App opened", c.installs],
            ["Onboarding completed", c.onboarding],
            ["Listening requested", c.mic],
            ["Microphone started", c.started],
            ["First completed speech translation", c.replied],
            ["Speech translated both ways", c.exchange],
          ])}</div>
    <div><h3>Pro purchase</h3>${cohort([
      ["Paywall opened", c.paywall],
      ["Products displayed", c.offers],
      ["Checkout started", c.checkout],
      ["Store-verified trial", c.trial],
      ["Store-verified first payment", c.paid],
    ])}</div></div>
    ${translations}
    <details><summary>First listening attempt</summary>${table(
      ["Outcome", "Installs", "Of installs that requested listening"],
      [
        ["Translated a speech line", number(c.firstAttemptReply), rate(c.firstAttemptReply, c.mic)],
        ["Translated speech both ways", number(c.firstAttemptExchange), rate(c.firstAttemptExchange, c.mic)],
      ],
    )}
    </details><details><summary>Returned to the app</summary>${table(
      ["UTC day after first observation", "Returned", "Eligible installs", "Return rate"],
      [
        ["Day 1", number(c.d1), number(c.d1Eligible), rate(c.d1, c.d1Eligible)],
        ["Day 7", number(c.d7), number(c.d7Eligible), rate(c.d7, c.d7Eligible)],
      ],
    )}
    <small>Return rates include only completed follow-up days. Trial and payment counts use signed production transactions linked to the installation.</small></details>`
        : `<p class="empty">No instrumented iOS installs in this cohort.</p>${data.dailyTranslations?.some(d => d.count > 0) ? translations : ""}`
    }</section>
    <section id="conversations" class="panel"><h2>Conversation quality by iOS build</h2><p class="sub">All activity in the selected window and acquisition group, including returning installations.</p>
    ${
      data.builds.length
        ? table(
            [
              "Build",
              "Mode",
              "Active installs",
              "Mic starts",
              "Translated lines",
              "Reconnects",
              "Avg. time to first completed line",
            ],
            data.builds.map((b) => [
              escape(b.build),
              b.mode === "app" ? "App-wide" : escape(b.mode),
              number(b.installs),
              number(b.starts),
              number(b.turns),
              number(b.reconnects),
              b.replies ? (b.ms / b.replies / 1000).toFixed(1) + " s" : "—",
            ]),
          )
        : '<p class="empty">No iOS activity recorded for this selection.</p>'
    }
    <details><summary>Action counts and affected installations</summary>${table(
      ["Action", "Occurrences", "Distinct installs"],
      data.actions
        .filter((a) => a.action !== "firstReplyMs")
        .map((a) => [escape(actions[a.action]), number(a.total), number(a.installs)]),
    )}</details></section>
`;
}

export function reliabilityPanels(data: Insights, now: number) {
  const anchor =
    "https://dash.cloudflare.com/1020dc9a8bd7a82cd0801975a100d3ee/workers/services/view/lively-key-broker/production";
  const alerts = data.health.filter((h) => h.recent >= 3 && (h.status >= 500 || h.status === 429));
  return `    <section id="broker-health" class="panel"><div class="heading"><h2>Cloudflare broker health</h2><span>All acquisition sources</span></div>
    <p class="sub">${number(data.requests)} monitored API responses · ${number(data.limits)} rate limits · ${number(data.failures)} server failures</p>
    <form class="insight-filters" action="/overview#reports" method="get"><input type="hidden" name="view" value="reliability"><label>Reporting window <select name="days">${[7,14,30].map(d => option(String(d), d+" days", String(data.filter.days))).join("")}</select></label><button>Apply</button></form>
    <h3>Server failures by day</h3><p class="sub">Recorded responses · UTC · Today is partial</p>${trend(data.dailyHealth ?? [], "Server failures", "bars", date(now).slice(0,10))}
    ${alerts.map((h) => `<p class="attention"><strong>${h.recent} installs affected in the last 24 hours</strong> · ${escape(h.route)} · ${escape(h.reason)} · build ${escape(h.build)}</p>`).join("")}
    <details><summary>Endpoint errors and recovery</summary>${
      data.health.length
        ? table(
            [
              "Endpoint / build",
              "HTTP / reason",
              "Requests",
              "Known installs",
              "Repeat failures",
              "Later success¹",
              "Last seen UTC",
            ],
            data.health.map((h) => [
              escape(h.route) + "<br><small>" + escape(h.build) + "</small>",
              number(h.status) + " · " + escape(h.reason),
              number(h.requests),
              number(h.clients),
              number(h.repeat),
              number(h.recovered),
              date(h.last_ms),
            ]),
          )
        : `<p class="empty">${data.requests ? "No failing responses in this window." : "No broker outcomes recorded in this window."}</p>`
    }
    <small>¹ Installations with a successful response on the same endpoint after their last failure. Requests without an install identifier count only toward requests. <a href="${anchor}/observability/events">Worker events</a> · <a href="${anchor}/metrics">Runtime errors and resource limits</a></small></details></section>
    <section id="crashes" class="panel"><div class="heading"><h2>iOS crash reports</h2><span>All acquisition sources</span></div>
    ${
      data.crashes.length
        ? table(
            ["Build", "Diagnostic signature", "Reports", "Affected installs", "Latest report day UTC"],
            data.crashes.map((x) => [
              escape(x.build),
              `Signal ${x.signal} · Exception ${x.exception}${x.exception_code ? " (" + escape(x.exception_code) + ")" : ""}${x.termination ? "<br>" + escape(x.termination) : ""}${x.os_build ? "<br>OS build " + escape(x.os_build) : ""}<details><summary>Lively frames</summary><code>${x.frames ? escape(x.frames).split(" ").join("<br>") : "No app frame supplied"}</code></details>${x.stack ? `<details><summary>Attributed thread</summary><code>${escape(x.stack).split(" ").join("<br>")}</code></details>` : ""}`,
              number(x.reports),
              number(x.installs),
              date(x.lastDay * 86400000).slice(0, 10),
            ]),
          )
        : '<p class="empty">No crash diagnostics received for this window.</p>'
    }
    <small>MetricKit reports appear after iOS delivers a diagnostic and the app uploads it. Binary UUIDs and text offsets identify frames in the matching release dSYM.</small></section>`;
}
