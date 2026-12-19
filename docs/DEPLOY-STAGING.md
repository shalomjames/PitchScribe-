# Staging deployment runbook — Dettato testing app (Fly.io)

Staging is a **separate** Fly app (`pitchscribe-staging-dettato` in
`fly.staging.toml`, built from `Dockerfile.staging`). It must never use
production Supabase/R2 data. Production app (`fly.toml`, app `2223`) is
untouched by everything here.

## 1. Create the staging Supabase project (separate test data)

Repo migrations alone are NOT a complete schema (base tables predate the
migrations in `supabase/migrations/`). Either:

- **Supabase branching** from the production project (Dashboard →
  Database → Branches; schema copied, choose no production data), or
- **Schema export/import**: prod Dashboard → Database → Schema export
  (SQL), apply to a new staging project; then run
  `supabase/migrations/*.sql` in order on staging.

Then on staging:
- Storage buckets (private): `midi-files`, `sheet-music`
  (app uploads with the service key; downloads are signed/server-mediated).
- Auth: email provider settings copied from prod (confirm email on/off
  as desired for testing; create your own test user).
- Edge functions (optional, for signup-credit/webhook parity):
  `supabase/functions/*` deployed to staging with staging secrets.

## 2. Create a staging R2 bucket

Cloudflare R2 → bucket `pitchscribe-uploads-staging` + API token scoped
to that bucket only (Object Read & Write). Do not reuse prod credentials.

## 3. Create the Modal proxy token for staging (backend secret)

Dashboard → Settings → Proxy Tokens → create, **then allow environment
`main`** (scoped tokens 401 until allowed), or via CLI:

```bash
modal workspace proxy-tokens create --name pitchscribe-dettato-staging --json
modal workspace proxy-tokens allow <TOKEN_ID> main
```

(Alternative CLI if an agent runs the deploy: the token is created and set
as a Fly secret without its secret ever being printed or committed.)

## 4. Local staging env file (never committed)

Create `.env.staging` in the repo root (gitignored; `.dockerignore` has an
exception so the staging image build can read it):

```
VITE_SUPABASE_URL=https://<staging-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<staging anon/publishable key>
VITE_SUPABASE_PUBLISHABLE_KEY=<staging publishable key>
VITE_API_URL=https://pitchscribe-staging-dettato.fly.dev
```

`Dockerfile.staging` copies this over `.env.production` inside the staging
image only. Runtime secrets go to Fly (next step), never into this file
beyond the public VITE_ values above.

## 5. Fly app + secrets + deploy

```bash
fly apps create pitchscribe-staging-dettato   # if taken, pick a unique name and update fly.staging.toml + VITE_API_URL
fly secrets set -a pitchscribe-staging-dettato \
  SUPABASE_URL=https://<staging-ref>.supabase.co \
  SUPABASE_SECRET_KEY=<staging service/secret key> \
  R2_ACCOUNT_ID=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… \
  R2_BUCKET_NAME=pitchscribe-uploads-staging \
  MODAL_PROXY_TOKEN_ID=wk-… MODAL_PROXY_TOKEN_SECRET=ws-…
# optional, only for Mirelo A/B comparison on staging (same Mirelo account credits):
fly secrets set -a pitchscribe-staging-dettato MIRELO_API_KEY=…

fly deploy -c fly.staging.toml
```

`fly.staging.toml` already sets `TRANSCRIPTION_PROVIDER=dettato` and
`ALLOW_PROVIDER_OVERRIDE=true` (the on-screen engine toggle appears only
because of the latter; production has neither).

## 6. Verify (phone-friendly)

```bash
curl https://pitchscribe-staging-dettato.fly.dev/api/transcribe/config
# expect: provider "Dettato (Modal)", defaultProvider "dettato",
#         allowProviderOverride true, hasApiKey true (no secrets leaked)
```

Open the URL on a phone, create a test account (staging Supabase), upload
a song, toggle Mirelo/Dettato, and compare. Test accounts on staging have
separate credits/data from production by construction.

## 7. Teardown

```bash
fly apps destroy pitchscribe-staging-dettato   # staging only — never the prod app in fly.toml
```
