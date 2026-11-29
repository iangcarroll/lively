import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "../broker";
import { offerings, type Variant } from "../offerings";

export interface Experiment {
  id: string;
  state: "paused" | "running" | "rollout" | "ended";
  winner: Variant | null;
  platform: string;
  placement: string;
  keyword_id: number | null;
  offerings: string;
  a: number;
  b: number;
  c: number;
  revision: number;
}
export type ExperimentResult = "saved" | "invalid" | "conflict";
const catalog = new Set<string>(Object.values(offerings).flat());

// Only the role-gated staff worker has this binding. Audience, offerings and
// weights are immutable once created so a result always describes one treatment.
export class StaffExperiments extends WorkerEntrypoint<Env> {
  async list(): Promise<Experiment[]> {
    return (await this.env.DB.prepare("SELECT * FROM paywall_experiments ORDER BY created_ms DESC,id").all<Experiment>()).results;
  }

  async create(input: Record<string, string>): Promise<ExperimentResult> {
    const { id, platform, placement, keyword } = input;
    if (!/^[a-z][a-z0-9-]{1,47}$/.test(id ?? "") || !["all","ios","macos","android"].includes(platform) ||
        !["all","settings","limit"].includes(placement) ||
        (keyword && (platform !== "ios" || !/^[1-9]\d{0,14}$/.test(keyword)))) return "invalid";
    const pairs: string[][] = [], weights: number[] = [];
    for (const variant of ["A","B","C"]) {
      const first = input[variant + "1"], second = input[variant + "2"];
      if (!catalog.has(first) || !catalog.has(second) || first === second ||
          ([first, second].includes("yearly") && [first, second].includes("yearly_trial")) ||
          !/^(?:[1-9]\d?|100)$/.test(input[variant + "weight"])) return "invalid";
      pairs.push([first, second]); weights.push(Number(input[variant + "weight"]));
    }
    if (new Set(pairs.map(pair => pair.join(","))).size !== 3) return "invalid";
    const result = await this.env.DB.prepare(`INSERT INTO paywall_experiments
      (id,state,platform,placement,keyword_id,offerings,a,b,c,created_ms) VALUES (?,'paused',?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO NOTHING`).bind(id, platform, placement, keyword ? Number(keyword) : null,
        JSON.stringify({ A: pairs[0], B: pairs[1], C: pairs[2] }), ...weights, Date.now()).run();
    return result.meta.changes ? "saved" : "conflict";
  }

  async change(id: string, revision: number, action: string): Promise<ExperimentResult> {
    const transitions: Record<string, [Experiment["state"], string, Variant | null]> = {
      start: ["running", "paused", null], pause: ["paused", "running", null],
      end: ["ended", "running,paused,rollout", null],
      "rollout-A": ["rollout", "running,paused", "A"], "rollout-B": ["rollout", "running,paused", "B"],
      "rollout-C": ["rollout", "running,paused", "C"],
    };
    if (!Object.hasOwn(transitions, action) || !Number.isSafeInteger(revision)) return "invalid";
    const [next, allowed, winner] = transitions[action];
    const result = await this.env.DB.prepare(`UPDATE paywall_experiments SET state=?,winner=?,revision=revision+1
      WHERE id=? AND revision=? AND instr(',' || ? || ',', ',' || state || ',')>0`)
      .bind(next, winner, id, revision, allowed).run();
    return result.meta.changes ? "saved" : "conflict";
  }
}
