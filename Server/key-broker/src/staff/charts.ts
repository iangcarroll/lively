import { escape } from "./views";

export type DailyCount = { day: string; count: number };

const date = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(Date.parse(iso));

/** Daily UTC counts. An open circle or dashed mark marks the unfinished current day. */
export function trend(days: DailyCount[], title: string, kind: "line" | "bars", today: string) {
  if (!days.length) return "";
  const max = Math.max(2, ...days.map(d => d.count));
  const ceiling = Math.ceil(max / 2) * 2;
  const x = (i: number) => 46 + i * 464 / Math.max(1, days.length - 1);
  const y = (v: number) => 139 - 112 * v / ceiling;
  const points = days.map((d, i) => `${x(i)},${y(d.count)}`);
  const guides = [0, ceiling / 2, ceiling].map(v => `<path class="guide" d="M36 ${y(v)}H520"/><text x="27" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("");
  const mark = days.map((d, i) => {
    const partial = d.day === today;
    const bar = Math.min(18, 300 / days.length);
    const shape = kind === "bars"
      ? `<rect class="plot-bar${partial ? " partial" : ""}" x="${x(i) - bar / 2}" y="${y(d.count)}" width="${bar}" height="${139 - y(d.count)}" rx="2"/>`
      : `<circle class="plot-dot${partial ? " partial" : ""}" cx="${x(i)}" cy="${y(d.count)}" r="${partial ? 4 : 2.6}"/>`;
    const zero = kind === "bars" && partial && d.count === 0
      ? `<line class="partial-zero" x1="${x(i) - bar / 2}" x2="${x(i) + bar / 2}" y1="${y(0)}" y2="${y(0)}"/>` : "";
    return `<g><title>${date(d.day)} · ${d.count}${partial ? " (partial)" : ""}</title>${shape}${zero}</g>`;
  }).join("");
  const ticks = [...new Set([0, Math.floor((days.length - 1) / 2), days.length - 1])].map(i =>
    `<text x="${x(i)}" y="162" text-anchor="${i === 0 ? "start" : i === days.length - 1 ? "end" : "middle"}">${date(days[i].day)}</text>`).join("");
  const aria = escape(title + " by UTC day. " + days.map(d => d.day + " " + d.count + (d.day === today ? " partial" : "")).join(", "));
  return `<svg class="trend ${kind}" role="img" aria-label="${aria}" viewBox="0 0 536 172">${guides}
    ${kind === "line" ? `<polygon class="plot-fill" points="${x(0)},139 ${points.join(" ")} ${x(days.length-1)},139"/><polyline class="plot-line" points="${points.join(" ")}"/>` : ""}
    ${mark}${ticks}</svg>`;
}
