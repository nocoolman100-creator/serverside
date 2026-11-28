# servside

Browser dashboard + API for server-side Luau execution on Roblox. Not affiliated with Roblox.

## Layout
- `index.html` — dashboard, host on GitHub Pages
- `server/` — API, agent daemon, sqlite
- `bootstrap/` — game-side bridge for experiences you own
- `worker.js` — optional Cloudflare CORS relay

## Setup
1. `cd server && cp .env.example .env`, fill the tokens.
2. `npm install && npm start`
3. `curl -X POST $API/admin/keys -H "x-admin-token: $ADMIN_TOKEN" -H 'content-type: application/json' -d '{}'` returns a userId and `ss_live_` key.
4. Paste the API URL and key into the dashboard setup panel.
5. Enable Pages on `main`.

## Execution paths
Bootstrap works today with no exploit: mint a `bs_live_` key, drop `ss_bootstrap.lua` into ServerScriptService, set BASE and KEY, enable HTTP requests, publish.
Agent is the bot farm: run `node src/agent.js` on a box with a patched client and a local executor endpoint, set AGENT_PLACES.

## Agent contract
The daemon POSTs `{ "script": "...", "timeout": 20 }` to `EXECUTOR_URL/execute` and expects the output as text.

## Notes
Keys are hashed, credits decrement per run, concurrency is per plan. Linked accounts can get flagged.