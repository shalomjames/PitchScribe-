# Local preview testing (phone) — no Fly deploy, no production data

Mirrors the earlier 3D-hands preview workflow (run the app from this
workspace, open a temporary URL on the phone) adapted for a feature that
needs the API server: static-file previews back then used an obscure nginx
subpath on this sandbox's Railway domain (and a `python -m http.server`
over `dist/` on :3001). The full app needs root-relative asset/API paths,
so the preview is exposed through a **Cloudflare quick tunnel** to the
local dev server instead.

## How it works

```
iPhone browser ──▶ https://<random>.trycloudflare.com ──▶ cloudflared (sandbox)
  ──▶ http://127.0.0.1:3456  tsx server.ts (this branch, dev mode)
        ├─ Vite dev middleware serves the React app (same origin as /api)
        ├─ LOCAL_TEST_MODE=true (dev only): fake local user, in-memory jobs,
        │  MIDIs written to ./local-test-data/midi/ — no Supabase/R2 touched
        ├─ FFmpeg extraction (unchanged): mono 44.1 kHz MP3
        └─ Dettato provider → Modal endpoint (proxy-token from env only)
```

Safety guards: local mode requires `LOCAL_TEST_MODE=true` **and**
`NODE_ENV != production` (production image sets `NODE_ENV=production`, so
it can never activate there); the frontend fake session requires
`VITE_LOCAL_TEST_MODE=true` at dev-server start (not in any prod build);
no Supabase/R2 calls are made in local mode (`getSupabaseAdmin()` is never
reached on the transcribe path); Modal token lives only in the dev
server's process env (created scoped to env `main`, deleted after the
preview session).

## Run it

The Vite **dev** server OOMs in this sandbox (~1 GiB cgroup), so the preview
actually used is the **production-static build** served by the same
`server.ts` (like the earlier `dist/` python preview, plus the API):
build once with the local-mode frontend flag baked in, then run the server
with both local-test flags (the second flag is the explicit opt-in that
permits local mode under `NODE_ENV=production` static serving; production
Fly deployments set neither flag).

```bash
# 1) Modal proxy token for the local server only (file in /tmp, never in repo)
modal workspace proxy-tokens create --name pitchscribe-dettato-local-preview --json > /tmp/proxy-token.json
modal workspace proxy-tokens allow <TOKEN_ID> main

# 2) Build + run (this branch) with local test mode + Dettato provider
# IMPORTANT: blank out VITE_API_URL / VITE_SUPABASE_* — the committed
# .env.production would otherwise bake the PRODUCTION backend/Supabase URLs
# into the preview bundle and the phone would call production cross-origin.
VITE_LOCAL_TEST_MODE=true VITE_API_URL= VITE_SUPABASE_URL= \
VITE_SUPABASE_ANON_KEY= VITE_SUPABASE_PUBLISHABLE_KEY= npm run build
LOCAL_TEST_MODE=true LOCAL_TEST_ALLOW_PRODUCTION_STATIC=true \
VITE_LOCAL_TEST_MODE=true NODE_ENV=production \
TRANSCRIPTION_PROVIDER=dettato ALLOW_PROVIDER_OVERRIDE=true \
MODAL_PROXY_TOKEN_ID=… MODAL_PROXY_TOKEN_SECRET=… \
DETTATO_MODAL_URL=https://shalomjames50--pitchscribe-dettato-lab-transcribe-api.us-east.modal.run \
PORT=3456 npx tsx server.ts

# (Alternative on a machine with more RAM: skip NODE_ENV=production + the
#  ALLOW_PRODUCTION_STATIC flag and the pre-build; tsx server.ts then serves
#  the Vite dev middleware directly. Same env otherwise, plus DISABLE_HMR=true.)

# 3) Tunnel (separate shell)
cloudflared tunnel --url http://127.0.0.1:3456 --no-autoupdate
# → prints https://<random>.trycloudflare.com — open on the phone
```

Phone test: sign-in is bypassed (local test user), go to Audio
Transcription, upload a song ≤20 MB (larger files use the R2 signed-URL
path, unavailable in local mode), pick **Dettato (test)** in the engine
toggle, transcribe, then check tracks/notes/transpose/speed in the player.
Mirelo comparison: load a historical Mirelo `.mid` via Import MIDI Score,
or use the sample songs — Mirelo live transcription is offline.

Limits of the preview: in-memory jobs (lost on server restart), songs
library backed by Supabase is unavailable (503s are tolerated by the UI),
no accounts/credits (clip limit 900 s, no credit gate), single process.

Teardown: stop tunnel + dev server, `modal workspace proxy-tokens delete
<TOKEN_ID>`, optionally `rm -rf local-test-data/`.
