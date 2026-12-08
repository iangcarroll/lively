export const styles = `
:root{color-scheme:light dark;--bg:#f7f7fa;--card:#fff;--ink:#1c1c23;--muted:#626270;--rule:#dedee6;--accent:#5856d6;--bar:#6866d9;color:var(--ink);background:var(--bg);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
*{box-sizing:border-box}body{margin:0}header,.panel,.metrics{background:var(--card)}header{border-bottom:1px solid var(--rule)}.top,nav,main{max-width:1176px;margin:auto;padding-inline:44px}
.top{height:76px;display:flex;align-items:center;gap:18px}.brand{font-weight:750;font-size:25px;letter-spacing:-1px;color:var(--ink);display:flex;gap:10px;align-items:center;text-decoration:none}
.mark{position:relative;width:36px;height:36px;display:inline-block;border-radius:10px;background:linear-gradient(140deg,#424bd4,#765197 60%,#c45439);isolation:isolate}
.mark b,.mark i{position:absolute;background:white;color:#4846bc;line-height:14px;font:bold 10px/14px system-ui;text-align:center;width:18px;border-radius:5px;left:5px;top:6px}
.mark i{left:14px;top:16px;color:#b33e29}.mark b:after,.mark i:after{content:"";position:absolute;bottom:-3px;left:3px;border-top:5px solid white;border-right:5px solid transparent}.mark i:after{left:auto;right:3px;border-left:5px solid transparent;border-right:0}
.division{border-left:1px solid var(--rule);padding-left:18px;color:var(--muted);font-size:15px}.logout{margin-left:auto;color:var(--muted);font-size:14px}
nav{display:flex;gap:30px}nav a{font-weight:600;font-size:15px;color:var(--muted);padding:8px 0 13px;text-decoration:none;border-bottom:3px solid transparent}
nav a[aria-current]{color:var(--accent);border-color:var(--accent)}a:focus-visible,button:focus-visible,input:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
main{padding-top:38px;padding-bottom:60px}h1,h2,p,dl,dd{margin:0}h1{font-size:clamp(34px,4vw,46px);letter-spacing:-.055em;line-height:1.14}
h2,label{font-size:19px;font-weight:650;letter-spacing:-.025em;line-height:1.35}.intro,.sub,small,.heading span,.chart-total,.entry dt{color:var(--muted)}
.intro{margin:9px 0 27px}.intro span{padding:0 4px}.panel,.metrics{border-radius:17px;border:1px solid var(--rule)}.panel{padding:23px 25px;margin-bottom:18px;min-width:0}
.metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:18px;padding:23px 0}.metrics>div{padding:0 25px}.metrics>div+div{border-left:1px solid var(--rule)}
.metric-label{font-size:14px;font-weight:600}.metrics strong,.chart-total strong{display:block;font-size:36px;letter-spacing:-.055em;font-weight:650;line-height:1.35;font-variant-numeric:tabular-nums}
small,.sub,.heading span,.chart-total{font-size:13px}.sub{margin-top:6px}.split{display:grid;grid-template-columns:1.85fr 1fr;gap:18px}.heading,.entry,.field{display:flex;justify-content:space-between;align-items:center;gap:14px}
.chart-total{margin:10px 0 5px}.chart-total strong{display:inline;color:var(--ink);font-size:25px;margin-right:4px}svg{display:block;width:100%;margin:3px 0 8px;overflow:visible}svg rect{fill:var(--bar)}svg text{text-anchor:middle;fill:var(--muted);font-size:13px}svg .value{font-weight:600;fill:var(--ink)}.grid{stroke:var(--rule);fill:none}
.stores{margin:18px 0}.entry{padding:11px 0;border-bottom:1px solid var(--rule);font-size:15px}.entry b,.num{font-variant-numeric:tabular-nums}.num{text-align:right}
table{width:100%;border-collapse:collapse;margin-top:16px;font-size:14px;text-align:left}th{font-size:12px;color:var(--muted);font-weight:600}th,td{padding:10px 8px;border-bottom:1px solid var(--rule)}th:first-child,td:first-child{padding-left:0}th:last-child,td:last-child{padding-right:0}tbody tr:last-child td{border-bottom:0}
.search label{display:block}.field{max-width:680px;gap:10px;margin:13px 0 7px}input,button{font:inherit;border-radius:9px;padding:10px 14px}
input{min-width:0;flex:1;background:var(--bg);border:1px solid var(--rule);color:var(--ink)}button{border:1px solid transparent;background:#5856d6;color:#fff;font-weight:600;cursor:pointer}button:hover{background:#4946bb}
.detail h2,.entry dd{overflow-wrap:anywhere}.entry dd{text-align:right}.detail dl{margin:12px 0}.back{display:inline-block;color:var(--accent);font-size:14px;margin-top:15px}.empty{margin-top:14px;color:var(--muted)}.scroll{overflow-x:auto}.scroll td{white-space:nowrap}
.usage-metrics{margin:18px 0 0;background:var(--bg)}h3{font-size:15px;letter-spacing:-.015em;margin:20px 0 4px}.scroll+small{display:block;margin-top:8px}tbody th,tfoot th{color:var(--ink);font-size:14px}tfoot{font-weight:650;border-top:1px solid var(--rule)}
.bid-picker{margin-bottom:24px}.bid-picker select{min-width:0;flex:1;padding:10px 14px;font:inherit;color:var(--ink);background:var(--card);border:1px solid var(--rule);border-radius:9px}.bid-picker .field,.bid-detail .field{max-width:430px}.bid-table td:first-child{overflow-wrap:anywhere}.bid-table td small{display:block}.bid-table td:last-child{text-align:right;width:65px}.bid-table a{color:var(--accent)}.bid-detail{max-width:760px}.bid-detail dl{margin:14px 0 22px}.bid-notice{margin:16px 0;padding:10px 14px;border-left:3px solid var(--accent);background:var(--bg)}.sr-only{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}nav{flex-wrap:wrap;column-gap:clamp(14px,3vw,30px)}select:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
@media(max-width:760px){.top,nav,main{padding-inline:20px}.top{height:60px}.split{grid-template-columns:1fr;gap:0}.metrics{padding:14px 0}.metrics>div{padding:0 12px}.metrics strong{font-size:28px}.metrics small{display:block}.panel{padding:18px}main{padding-top:25px}}
@media(max-width:500px){.metrics{display:block;padding:0 16px}.metrics>div{display:grid;grid-template-columns:1fr auto;align-items:center;padding:12px 0}.metrics>div+div{border-left:0;border-top:1px solid var(--rule)}.metrics strong{grid-row:span 2}.metrics small{grid-column:1}.brand{font-size:22px}.top{gap:10px}.division{padding-left:10px}.entry{align-items:baseline}.entry dd{max-width:62%}svg .day{font-size:17px}svg .value{font-size:16px}}
@media(prefers-color-scheme:dark){:root{--bg:#0a0a0c;--card:#1c1c20;--ink:#f3f3f8;--muted:#b2b2c1;--rule:#3d3d46;--accent:#abaaff;--bar:#9492f3}}

.experiment{display:grid;gap:18px;margin-top:18px}.experiment>button{justify-self:start}.experiment .audience{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(210px,100%),1fr));gap:16px}
.experiment label,.experiment-action label{display:grid;align-content:end;gap:5px;font-size:14px}.experiment input,.experiment select,.experiment-action select{min-width:0;max-width:100%;padding:8px 10px;font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--rule);border-radius:8px}
.experiment input[type=number]{width:5rem}.experiment-action{display:flex;gap:12px;align-items:end;margin-top:16px}.experiment-action button{padding:8px 14px}.plan-names{display:block;font-weight:400}
.panel details{padding:.65rem 0;border-top:1px solid var(--rule)}.panel summary{cursor:pointer}
.filters{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center}.segmented{display:inline-flex;border:1px solid var(--rule);border-radius:9px;overflow:hidden}
.segmented a{padding:6px 12px;font-size:14px;font-weight:600;color:var(--muted);text-decoration:none}.segmented a+a{border-left:1px solid var(--rule)}.segmented a[aria-current]{background:var(--accent);color:var(--card)}
.chips{display:flex;flex-wrap:wrap;gap:8px}.chips a{padding:5px 11px;border:1px solid var(--rule);border-radius:99px;font-size:13px;font-weight:600;color:var(--muted);text-decoration:none}
.chips a b{color:var(--ink);font-variant-numeric:tabular-nums;margin-left:3px}.chips a[aria-current]{border-color:var(--accent);color:var(--accent);background:var(--bg)}
.subs td small,.timeline td small{display:block;color:var(--muted);font-size:12px}.subs a{color:var(--accent);font-weight:600;font-variant-numeric:tabular-nums}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}
.status{display:inline-block;padding:2px 9px;border-radius:99px;font-size:12px;font-weight:650;white-space:nowrap;background:var(--st-bg,#ececf1);color:var(--st-ink,#4b4b57)}
.status.active{--st-bg:#dcf3e2;--st-ink:#1d6b35}.status.trial{--st-bg:#e1e7fb;--st-ink:#2c46a8}.status.canceled,.status.paused,.status.pending{--st-bg:#fbefd5;--st-ink:#86580a}
.status.grace,.status.billing{--st-bg:#fde3d3;--st-ink:#a23f0b}.status.refunded{--st-bg:#f9dddd;--st-ink:#9b1f1f}
.pager{display:flex;justify-content:space-between;align-items:center;margin-top:16px;font-size:14px;color:var(--muted)}.pager a{color:var(--accent);font-weight:600}.top-back{margin:12px 0 18px}
@media(prefers-color-scheme:dark){.status{--st-bg:#2c2c34;--st-ink:#c9c9d6}.status.active{--st-bg:#173d24;--st-ink:#8ee0a6}.status.trial{--st-bg:#1f2b58;--st-ink:#a9bbff}
.status.canceled,.status.paused,.status.pending{--st-bg:#46360f;--st-ink:#f4cf7c}.status.grace,.status.billing{--st-bg:#4d2612;--st-ink:#ffb48a}.status.refunded{--st-bg:#4d1818;--st-ink:#ff9d9d}}

.overview-links{display:flex;flex-wrap:wrap;gap:8px 20px;margin:12px 0 20px;font-size:14px}
@media(min-width:761px){.split.funnels{grid-template-columns:1fr 1fr;gap:30px}}
.insight-filters{display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin:16px 0}
.insight-filters label{display:grid;gap:4px}.insight-filters select{font:inherit;padding:5px}
.panel details{margin-top:12px}.panel summary{cursor:pointer}.attention{border-left:3px solid #ba632e;padding-left:10px}
.panel code{overflow-wrap:anywhere}.panel .split>div{min-width:0}

.overview{--teal:#187368;--tint:#edeefb}.overview-date{font-size:14px;color:var(--muted);margin:3px 0 22px}
.headline{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;background:var(--card);border:1px solid var(--rule);border-radius:16px;padding:22px 0}
.headline>div{display:grid;grid-template-rows:subgrid;grid-row:span 3;gap:4px;min-width:0;padding:0 clamp(15px,2.8vw,38px)}.headline>div+div{border-left:1px solid var(--rule)}
.headline .metric-label{color:var(--muted);line-height:1.3}.headline strong{font-size:clamp(32px,4vw,48px);font-variant-numeric:tabular-nums;letter-spacing:-.055em;font-weight:650;line-height:1.13}
.report-tabs{display:flex;align-items:stretch;gap:clamp(15px,3vw,36px);margin:30px 0 20px;border-bottom:1px solid var(--rule);scroll-margin-top:16px}
.report-tabs a{padding:0 0 11px;color:var(--muted);font-size:15px;text-decoration:none;font-weight:600;border-bottom:3px solid transparent}.report-tabs a[aria-current]{color:var(--accent);border-color:var(--accent)}.report-tabs a:hover{color:var(--ink)}
.trend-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.overview .panel{min-width:0}.overview .panel .heading{align-items:baseline}
.overview .heading>span{white-space:nowrap}.trend{margin:16px 0 10px;overflow:visible}.trend text{font:12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;fill:var(--muted)}
.trend text[text-anchor=end]{text-anchor:end}.trend text[text-anchor=start]{text-anchor:start}.trend .guide{stroke:var(--rule);fill:none;stroke-dasharray:3 4}
.plot-fill{fill:var(--tint)}.plot-line{stroke:var(--accent);fill:none;stroke-width:2.6;stroke-linejoin:round;stroke-linecap:round}.plot-dot{fill:var(--accent)}.plot-dot.partial{fill:var(--card);stroke:var(--accent);stroke-width:2}
.trend .partial-zero{stroke:var(--teal);stroke-width:2;stroke-dasharray:3 2}.trend .plot-bar{fill:var(--teal)}.trend .plot-bar.partial{fill:var(--card);stroke:var(--teal);stroke-dasharray:3 2}.chart-foot{border-top:1px solid var(--rule);padding-top:12px;font-size:13px;color:var(--muted)}.chart-foot b{color:var(--ink)}
.report-detail{background:var(--card);border:1px solid var(--rule);border-radius:12px;padding:15px 20px;margin-bottom:12px}.report-detail>summary,.overview .panel summary{cursor:pointer;font-weight:600}.report-detail>summary span{font-weight:400;color:var(--muted);margin-left:8px;font-size:13px}
.report-detail .panel{margin:16px 0 0;border:0;padding:0;box-shadow:none}.milestones{list-style:none;margin:10px 0;padding:0}.milestones li{margin:13px 0}.milestones li>div{display:flex;gap:8px;line-height:1.25;align-items:baseline;font-size:14px}.milestones span{flex:1}.milestones small{width:44px;text-align:right}
.milestones meter{width:100%;height:7px;display:block;margin-top:5px;appearance:none;background:var(--tint);border:0;border-radius:4px}.milestones meter::-webkit-meter-bar{background:var(--tint);border:0;border-radius:4px}.milestones meter::-webkit-meter-optimum-value{background:var(--accent);border-radius:4px}.milestones meter::-moz-meter-bar{background:var(--accent);border-radius:4px}
.overview .insight-filters select{background:var(--card);color:var(--ink);border:1px solid var(--rule);border-radius:7px;padding:7px 10px}.overview .insight-filters button{padding:7px 14px}
@media(max-width:760px){.trend-pair{grid-template-columns:1fr;gap:0}.overview .panel .heading{flex-wrap:wrap;gap:4px 12px}.headline small{font-size:12px}.report-tabs{gap:16px}}
@media(max-width:500px){.headline{padding:15px 0;border-radius:12px}.headline>div{padding:0 9px}.headline .metric-label{font-size:12px}.headline small{font-size:11px;line-height:1.25}.report-tabs{justify-content:space-between;gap:6px;margin-top:24px}.report-tabs a{font-size:13px}.overview .trend text{font-size:15px}}
@media(prefers-color-scheme:dark){.overview{--teal:#70c8b8;--tint:#27273d}}
`;
