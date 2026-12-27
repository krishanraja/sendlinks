# Deploy runbook

Target: the Mindmaker OS Supabase project (us-west-2), whose ref is `$SUPABASE_PROJECT_REF` in the
shell that deploys; it is never written in this public repository. Each step below is a
separate production action and needs Krish's approval at the time it runs.

Status: steps 1 to 5 done on 2026-10-22; both functions and all eight migrations last released on
2026-12-27 (docs/STATE.md has the readback). Merging to `main` deploys nothing. Nothing is waiting.

## 1. Apply the migrations

Apply `supabase/migrations/*.sql` in order through the Management API migrations endpoint
(`POST /v1/projects/{ref}/database/migrations`, which records history itself) or `supabase db push`.
`sendlinks_core` creates the `sendlinks` schema. `sendlinks_receipts` adds receipts, webhooks and
nine `public.sendlinks_*` wrappers that only the service role can execute. `sendlinks_ranges`
(2026-11-14) adds `continue_link` and `record_range_download` and their two wrappers, for byte
ranges. `sendlinks_sent` adds sent marks, `sendlinks_ranges_any_viewer` widens who a later byte range is
served to, `sendlinks_sweep` picks expired uploads, and `sendlinks_link_card` adds the recipient page's
card (all 2026-11-14). `sendlinks_ranges_last_view` (2026-12-21) lets the last view a limit allows play
through; it replaces `continue_link` and adds no function. None writes the storage schema.

The endpoint stamps its own version number, the moment it ran. After applying, rename the file in
`supabase/migrations/` to the version the history shows, or `supabase db push` will try to run it again.

Readback:

```sql
select count(*) from information_schema.tables where table_schema = 'sendlinks';      -- 4
select count(*) from pg_proc where pronamespace = 'sendlinks'::regnamespace;          -- 21 since sendlinks_link_card
select count(*) from pg_proc p where pronamespace = 'public'::regnamespace and proname like 'sendlinks\_%'
   and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));  -- 0
select has_schema_privilege('anon', 'sendlinks', 'usage');                            -- false
```

## 2. Create the private bucket

Storage API or dashboard: bucket `sendlinks`, public off, file size limit 26214400 bytes.
Readback: `select id, public, file_size_limit from storage.buckets where id = 'sendlinks';`

## 3. Deploy the two functions without gateway JWT checks

Each function ships its `index.ts` plus `supabase/functions/_shared/sendlinks.ts` and
`supabase/functions/_shared/runtime.ts` (never `supabase/functions/_shared/pg_db_test_only.ts`,
which only the local tests import).

Both authenticate themselves (`sendlinks-api` by bearer hash, `sendlinks-open` is public by design).

```
supabase functions deploy sendlinks-api  --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt
supabase functions deploy sendlinks-open --project-ref "$SUPABASE_PROJECT_REF" --no-verify-jwt
```

Run by an agent, the Supabase CLI refuses both commands until `--yes` is added. Add it only once Krish has said yes
to this deploy.

They use the platform-injected `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, and reach the
database only through PostgREST (D7).
The secret `SENDLINKS_PUBLIC_BASE` is set to `https://mindmake.co/l` (2026-11-14), so new links point at the
recipient page; without it links use the `sendlinks-open` address.

Readback: the function's update time is today and its deployed source matches `main`. Then run the canary
in section 5.

## 4. Mint a bearer per caller

Done for n8n on 2026-10-22 (all ventures; revoked 2026-11-14), written straight into Vault so it never left the database:
`select vault.create_secret(sendlinks.mint_client('n8n', null), 'sendlinks_n8n_bearer', '...')`.
Read it in the SQL editor with
`select decrypted_secret from vault.decrypted_secrets where name = 'sendlinks_n8n_bearer'`.

For another caller, one per caller, scoped to the ventures it may send for:

```sql
select sendlinks.mint_client('vps-agents', null);                -- any active venture
select sendlinks.mint_client('control-center', array['mindmake']);
```

The bearer is shown once. Put it straight into that caller's secret store (n8n credential,
Vercel env). Revoke with `update sendlinks.clients set revoked_at = now() where name = '...'`.

## 5. Canary

With a canary bearer: create a `text` link with `max_views: 1`, open it once (200; from curl pass a
browser `-A` user agent or use POST, since curl counts as a preview), open it again
(410), read `GET /links/{id}` (state `exhausted`, events `created`, `opened`, `denied_exhausted`),
create one `content-library` file link and open it (200, the file streams through `sendlinks-open`
and a `downloaded` event is written once the last byte has gone; no Storage URL reaches the
caller), then revoke the canary client.

## Rollback

Functions: redeploy the previous source first. Deleting `sendlinks-api` or `sendlinks-open` stops Control
Center making links and breaks every link already sent, the mindmake.co page included.
Database: `drop schema sendlinks cascade;` removes everything this migration created and nothing
else. Bucket: empty and delete `sendlinks` through the Storage API. Each of these is a deletion and
needs its own approval.
