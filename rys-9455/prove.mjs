// Proof for RYS-9455: loads the live /tree page in headless Chrome, reads back what it drew (every box by
// column, and which box each edge comes from), fetches /api/tree at the same moment, and checks that the
// page draws exactly the API's tree in the order Person → Goal → Agent → State → Branch → Ticket → PR.
// The expectation is worked out here from the raw /api/tree JSON, without flotilla's own code.
// Usage: node prove.mjs <base url> <out dir>
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const base = process.argv[2] ?? "http://127.0.0.1:4517";
const out = process.argv[3] ?? ".";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn("google-chrome", ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${mkdtempSync(join(tmpdir(), "prove-"))}`, "--remote-debugging-port=0", "--window-size=1400,1000", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise((res, rej) => {
  let buf = "";
  chrome.stderr.on("data", (d) => { buf += d; const m = /DevTools listening on (ws:\S+)/.exec(buf); if (m) res(m[1]); });
  setTimeout(() => rej(new Error("chrome did not start")), 20000);
});
const port = new URL(wsUrl).port;
const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let seq = 0;
const pending = new Map();
ws.addEventListener("message", (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const cdp = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expr) => (await cdp("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.result.value;

await cdp("Page.enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: 1400, height: 1000, deviceScaleFactor: 2, mobile: false });
await cdp("Page.navigate", { url: `${base}/tree` });
// Live: the page draws when /api/tree/stream sends the tree.
for (let i = 0; i < 60 && !(await evaluate(`!!document.querySelector("#tree svg") && /^Updated/.test(document.getElementById("updated").textContent)`)); i++) await sleep(500);
const status = await evaluate(`document.getElementById("updated").textContent`);

async function shoot(name) {
  const h = await evaluate(`Math.ceil(document.documentElement.scrollHeight)`);
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1400, height: h, deviceScaleFactor: 2, mobile: false });
  await sleep(400);
  const shot = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(join(out, name), Buffer.from(shot.result.data, "base64"));
}
await shoot("tree-live-default.png");
// "Show finished work" on, so every row of /api/tree is drawn and can be compared one for one.
await evaluate(`(function(){ var b = document.getElementById("showdone"); if (!b.checked) b.click(); return b.checked; })()`);
await sleep(500);
await shoot("tree-live.png");

// What the page drew, read from the live SVG.
const drawn = await evaluate(`(function () {
  var svg = document.querySelector("#tree svg");
  var nodes = svg.children[1], edges = svg.children[0];
  var cols = [].slice.call(nodes.querySelectorAll("text.col")).map(function (t) { return { name: t.textContent, x: +t.getAttribute("x") }; });
  var boxes = [].slice.call(nodes.children).filter(function (g) { return g.tagName === "g"; }).map(function (g) {
    var r = [].slice.call(g.querySelectorAll("rect")).filter(function (r) { return r.getAttribute("class") !== "ring"; })[0];
    return { x: +r.getAttribute("x"), w: +r.getAttribute("width"), y: +r.getAttribute("y") + 8, label: g.querySelector("text").textContent, cls: g.getAttribute("class") };
  });
  var lines = [].slice.call(edges.children).map(function (p) { var m = /^M(\\S+) (\\S+)H\\S+V(\\S+)H(\\S+)$/.exec(p.getAttribute("d")); return { x1: +m[1], y1: +m[2], y2: +m[3], x2: +m[4] }; });
  return { cols: cols, boxes: boxes, lines: lines };
})()`);
const api = await (await fetch(`${base}/api/tree`)).json();
ws.close();
chrome.kill();

// ---- The drawn tree, rebuilt from boxes and edges.
const colX = drawn.cols.map((c) => c.x);
const colOf = (b) => colX.indexOf(b.x);
const parentOf = (b) => {
  const e = drawn.lines.find((l) => l.x2 === b.x && l.y2 === b.y);
  return e && drawn.boxes.find((p) => p.x + p.w === e.x1 && p.y === e.y1);
};
const kids = (p) => drawn.boxes.filter((b) => parentOf(b) === p).sort((a, b) => a.y - b.y);
const person = drawn.boxes.find((b) => colOf(b) === 0);
const rowsOf = (agent) => kids(agent).flatMap((st) => kids(st).flatMap((br) => kids(br).map((it) => { const pr = kids(it)[0]; return `${st.label} | ${br.label} | ${it.label} | ${pr ? pr.label : ""}`; })));
const drawnTops = kids(person).map((t) => colOf(t) === 1
  ? { goal: `${t.label} (${t.cls})`, agents: kids(t).map((a) => ({ agent: a.label, cols: [colOf(t), colOf(a)], rows: rowsOf(a) })) }
  : { goal: null, agents: [{ agent: t.label, cols: [colOf(t)], rows: rowsOf(t) }] });

// ---- What /api/tree says should be drawn: worked out here from the raw JSON.
const STATES = [["done", "Done"], ["now", "Now"], ["you", "On you"], ["left", "Left"]];
const rowsFor = (branches) => STATES.flatMap(([s, S]) => branches.flatMap((b) => b.items.filter((i) => i.s === s).map((i) => `${S} | ${b.label} | ${i.l} | ${i.r ?? ""}`)));
const want = [];
const byGoal = new Map();
for (const o of api.owners) {
  const goals = o.goals.filter((g) => g.label);
  for (const g of goals) {
    let top = byGoal.get(g.label);
    if (!top) byGoal.set(g.label, (top = { goal: `${g.label} (${g.cls})`, agents: [] })), want.push(top);
    top.agents.push({ agent: o.label, cols: [1, 2], rows: rowsFor(o.branches.filter((b) => b.goal !== "" && (b.goal === g.label || (b.goal == null && g === goals[0])))) });
  }
  const none = o.branches.filter((b) => !goals.length || b.goal === "");
  if (none.some((b) => b.items.length)) want.push({ goal: null, agents: [{ agent: o.label, cols: [2], rows: rowsFor(none) }] });
}

const same = JSON.stringify(drawnTops) === JSON.stringify(want);
const goalBoxes = drawn.boxes.filter((b) => colOf(b) === 1).map((b) => b.label);
const report = {
  page: `${base}/tree`,
  status,
  columns: drawn.cols.map((c) => c.name),
  goalBoxes,
  oneBoxPerGoal: new Set(goalBoxes).size === goalBoxes.length,
  matchesApi: same,
  drawn: drawnTops,
  api: want,
};
writeFileSync(join(out, "proof.json"), JSON.stringify(report, null, 2));
writeFileSync(join(out, "api-tree.json"), JSON.stringify(api, null, 2));
const text = (tops) => tops.map((t) => [t.goal ? `Goal box: ${t.goal}` : null, ...t.agents.flatMap((a) => [`${t.goal ? "  " : ""}Agent: ${a.agent} (column ${a.cols.at(-1)})`, ...a.rows.map((r) => `${t.goal ? "    " : "  "}${r}`)])].filter(Boolean).join("\n")).join("\n");
writeFileSync(join(out, "drawn.txt"), text(drawnTops) + "\n");
writeFileSync(join(out, "api-expected.txt"), text(want) + "\n");
console.log(`columns: ${report.columns.join(" → ")}`);
console.log(`goal boxes: ${goalBoxes.join(", ")} (one per goal: ${report.oneBoxPerGoal})`);
console.log(`page status: ${status}`);
console.log(`drawn tree matches /api/tree: ${same}`);
console.log(text(drawnTops));
process.exit(same && report.oneBoxPerGoal ? 0 : 1);
