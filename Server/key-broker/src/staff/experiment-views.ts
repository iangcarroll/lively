import type { Experiment, ExperimentResult } from "./experiments";
import { escape, page, type Access } from "./views";
import { offerings, planTitles as titles, type Variant } from "../offerings";

function select(name: string, choices: Record<string,string>, initial: string, label = name) {
  return `<select aria-label="${escape(label)}" name="${name}">${Object.entries(choices).map(([id, title]) =>
    `<option value="${escape(id)}"${id === initial ? " selected" : ""}>${escape(title)}</option>`).join("")}</select>`;
}
export function experimentsPage(access: Access, runs: Experiment[], notice?: ExperimentResult) {
  const messages = { saved: "Changes saved.", invalid: "Check the audience, plan choices and weights.", conflict: "The experiment changed or the name is already in use. Review its current settings." };
  const controls = runs.map(run => {
    const options: Record<string, string> = {};
    if (run.state === "paused") options.start = "Start enrollment";
    if (run.state === "running") options.pause = "Pause enrollment";
    if (run.state === "paused" || run.state === "running") {
      for (const v of ["A","B","C"]) options["rollout-" + v] = "Roll out " + v;
    }
    options.end = "End and return to default";
    const plans = JSON.parse(run.offerings) as Record<Variant, string[]>;
    return `<section class="panel"><div class="heading"><h2>${escape(run.id)}</h2><span>${escape(run.state)}${run.winner ? " · " + run.winner : ""}</span></div>
      <p class="sub">${run.platform === "all" ? "All platforms" : escape(run.platform)} · ${run.placement === "all" ? "All placements" : escape(run.placement)}${run.keyword_id ? " · Apple Ads keyword " + run.keyword_id : ""}</p>
      <table><tr><th>Variant</th><th>Plans in display order</th><th>Weight</th></tr>${(["A","B","C"] as const).map((v,i) =>
        `<tr><th>${v}</th><td>${plans[v].map(id => escape(titles[id])).join(" + ")}</td><td>${[run.a,run.b,run.c][i]}</td></tr>`).join("")}</table>
      ${run.state === "ended" ? "" : `<form method="post" class="experiment-action" action="/paywalls"><input type="hidden" name="id" value="${escape(run.id)}">
      <input type="hidden" name="revision" value="${run.revision}"><label>Action ${select("action",options,"")}</label><button>Apply</button></form>`}</section>`;
  }).join("");
  return page("paywalls", access, `<p class="intro">Manage the offers shown in Lively Pro.</p>
    ${notice ? `<p role="status">${messages[notice]}</p>` : ""}${controls}
    <section class="panel"><h2>New experiment</h2><form class="experiment" method="post" action="/paywalls"><input type="hidden" name="action" value="create">
    <div class="audience"><label>Name <input name="id" required pattern="[a-z][a-z0-9-]{1,47}" placeholder="travel-plans-v2"></label>
    <label>Platform ${select("platform",{all:"All platforms",ios:"iOS",android:"Android",macos:"macOS"},"all")}</label>
    <label>Placement ${select("placement",{all:"All placements",settings:"Settings and account",limit:"Daily limit"},"all")}</label>
    <label>Apple Ads keyword ID (optional, iOS) <input name="keyword" inputmode="numeric"></label></div>
    <div class="scroll"><table><tr><th>Variant</th><th>Selected plan</th><th>Alternative</th><th>Weight</th></tr>${(["A","B","C"] as const).map(v =>
      `<tr><th>${v}</th><td>${select(v+"1", titles, offerings[v][0], v+" selected plan")}</td><td>${select(v+"2", titles, offerings[v][1], v+" alternative")}</td>
      <td><input aria-label="${v} weight" name="${v}weight" type="number" min="1" max="100" value="1" required></td></tr>`).join("")}</table></div>
    <button>Create paused experiment</button></form></section>`);
}
