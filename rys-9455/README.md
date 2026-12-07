# Proof for RYS-9455 (goal column first)

Evidence for the pull request on branch `goal-column-first`. **The fleet here ran against a local Boat
stand-in, not the real Boat fleet**: the boat that made it has no Boat API key.

- `tree-live.png`: the live `/tree` page from `flotilla ui` on `goal-column-first`, with "Show finished work" on.
- `tree-live-default.png`: the same page as it first opens (finished work folded).
- `api-tree.json`: `GET /api/tree` at the same moment.
- `drawn.txt` / `api-expected.txt`: the tree the page drew (read back from its SVG: box columns and edges) and
  the tree `/api/tree` says should be drawn (worked out from the raw JSON by `prove.mjs`, without flotilla's code).
  They are identical; `proof.json` holds both and `matchesApi: true`.
- `prove.mjs`: loads `/tree` in headless Chrome over CDP, screenshots it, reads the drawn SVG back, and compares
  it with `/api/tree`. Run: `node prove.mjs http://127.0.0.1:4517 <out dir>`.
- `boat-standin.mjs`: the local Boat API stand-in (sandboxes in memory). `run-server.sh` and
  `flotilla-config.json`: how `flotilla ui` was run (isolated HOME, `boat.apiUrl` pointed at the stand-in,
  no secrets in the config).
