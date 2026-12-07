// A local stand-in for the Boat API (NOT the real Boat fleet), enough for `flotilla ui` to list,
// label and launch sandboxes. Sandboxes live in memory; POST /standin/sandboxes adds one from outside.
import { createServer } from "node:http";
const port = Number(process.argv[2] ?? 7799);
const boxes = new Map();
let n = 0;
const log = (...a) => console.log(new Date().toISOString(), ...a);
const json = (res, status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
const add = (body) => {
  const id = `bx_standin_${++n}`;
  const box = { id, name: body.name, state: body.state ?? "ready", labels: body.labels ?? {}, createdAt: new Date().toISOString(), network: { mode: "open" } };
  boxes.set(id, box);
  return box;
};
createServer(async (req, res) => {
  let raw = ""; for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : undefined;
  const u = new URL(req.url, "http://x");
  const path = u.pathname.replace(/^\/api\/v1/, "");
  const m = req.method;
  log(m, u.pathname + u.search);
  if (path === "/standin/sandboxes" && m === "POST") return json(res, 201, add(body));
  if (path === "/standin/sandboxes" && m === "GET") return json(res, 200, [...boxes.values()]);
  if (path === "/ai-proxy") return json(res, 200, { enabled: true });
  if (path === "/credential-profiles") return m === "GET" ? json(res, 200, { profiles: [] }) : json(res, 201, { profile: { id: `prof_${body?.name}`, name: body?.name, connected: [] } });
  if (path.startsWith("/credential-profiles/")) return json(res, 200, { ok: true });
  if (path === "/environments") return m === "GET" ? json(res, 200, { environments: [] }) : json(res, 200, { environments: [{ id: `env_${body?.name}`, name: body?.name, safeForThirdParties: true, proxyAiCredentials: false, credentialProfileId: null }] });
  if (path.startsWith("/environments/")) return json(res, 200, { environment: {} });
  if (path === "/sandboxes" && m === "POST") { const b = add(body); return json(res, 202, { id: b.id }); }
  if (path === "/sandboxes" && m === "GET") {
    const label = u.searchParams.get("label");
    const [k, v] = label ? label.split("=") : [];
    const list = [...boxes.values()].filter((b) => !label || b.labels?.[k] === v);
    return json(res, 200, { sandboxes: list, pageInfo: { hasMore: false } });
  }
  const s = /^\/sandboxes\/([^/?]+)(\/[a-z-]+)?/.exec(path);
  if (s) {
    const box = boxes.get(s[1]);
    if (!box) return json(res, 404, { error: "no such sandbox" });
    if (!s[2] && m === "GET") return json(res, 200, box);
    if (!s[2] && m === "PATCH") { Object.assign(box, body, { labels: { ...box.labels, ...(body?.labels ?? {}) } }); return json(res, 200, box); }
    if (!s[2] && m === "DELETE") { boxes.delete(s[1]); return json(res, 200, {}); }
    // A box labelled standin.working=1 reports one prompt still running (an agent turn in progress).
    if (s[2] === "/events") return json(res, 200, { events: box.labels?.["standin.working"] === "1" ? [{ id: `ev_${box.id}`, type: "prompt", timestamp: Date.parse(box.createdAt), data: { prompt: "Do the work item", status: "running" } }] : [] });
    if (s[2] === "/conversations") return json(res, 200, { conversations: [] });
    if (s[2] === "/commands") return json(res, 200, { exitCode: 0, stdout: "0\nok\n", stderr: "" });
    if (s[2] === "/usage") return json(res, 200, { usage: [] });
  }
  log("  -> 404 (not stood in)");
  return json(res, 404, { error: `not stood in: ${m} ${path}` });
}).listen(port, "127.0.0.1", () => log(`Boat stand-in on http://127.0.0.1:${port}/api/v1`));
