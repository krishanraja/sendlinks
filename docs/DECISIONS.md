# Decisions

Append only. Newest at the bottom.

## D1 2026-10-22: Lean rebuild of Send, not the Bitwarden server

The Drive folder `sendlinks` is an unmodified copy of `bitwarden/server` (C#, SQL Server, about
fifteen services). Krish chose a lean SendLinks app on the existing Mindmaker OS Supabase project,
as part of the engine that sends resources for the ventures. Rejected: mirroring the whole
codebase (AGPL plus the restricted `bitwarden_license` tree, trademark rules, none of it fits the
stack) and extracting the Send module in .NET. No Bitwarden code or marks are used.

## D2 2026-10-22: No end-to-end encryption

Status: the "60 second signed URLs" below are superseded by D8: files stream through `sendlinks-open`
and no Storage URL reaches the recipient. The rest of D2 stands. (Marked 2026-11-14; the entry below is unchanged.)

Bitwarden Send encrypts in the sender's client and keeps the key in the URL fragment. Here the
sender is the engine, which already holds the plaintext, so client-side encryption would protect
nothing. Protection is an unguessable token stored only as a hash, private buckets, 60 second
signed URLs, expiry and view limits. Revisit if a human ever sends secrets through it directly.

## D3 2026-10-22: Own schema, rules in SQL, functions over SUPABASE_DB_URL

Status: the connection half is superseded by D7. The functions reach Postgres through PostgREST
wrappers, not `SUPABASE_DB_URL`; only the local test harness still connects directly. The own
schema and the rules in SQL stand. (Marked 2026-10-27; the entry below is unchanged.)

Follows the `lozatron` and `compound` pattern. Every rule (validation, scoping, idempotency, view
counting, password lockout) is a `sendlinks.*` SQL function, so it is testable in plain Postgres
and atomic under `for update`. The edge functions connect over `SUPABASE_DB_URL`, so the schema
is never added to the PostgREST exposed schemas and the anon key cannot reach it.

## D4 2026-10-22: Idempotency by ref, recovery by reissue

Tokens cannot be recovered from their hash. A caller that loses a response retries with the same
`ref` and `on_duplicate: reissue`, which rotates the token on the same link and keeps its history.

## D5 2026-10-22: No recipient page in the first slice

Supabase serves function responses as plain text on its own domain, so a branded page needs
Vercel, and it is a material visual surface that needs a rendered mock and Krish's approval first.
The first slice therefore redirects url and file links straight to their target, returns text
links as plain text, and takes passwords by POST. Previews never spend views, which keeps scanners
from burning read-once links that announce themselves.

## D6 2026-10-22: Fixes from the independent review

No critical findings. Fixed: a view spent before delivery failed (IDN urls are stored punycoded;
a Storage error refunds the view and returns 503); uploads are scoped to their venture's prefix;
the unfurler pattern no longer catches phones like Cubot; a ref race returns 409 instead of 500;
dead links are not reissued and reissued uploads are removed; download names are restricted to a
safe character set; error details no longer expose constraint names. Accepted risk: mail
scanners posing as browsers spend views until the recipient page adds a click-through (D5).

## D7 2026-10-22: The functions reach Postgres through PostgREST, not a direct connection

The live canary showed about one request in three hanging on its first query until the gateway's
150 second limit: each request boots a fresh worker and its direct connection over SUPABASE_DB_URL
sometimes never completes. The functions now call nine `public.sendlinks_*` wrappers over HTTPS
with a 10 second timeout. The wrappers are security invoker and executable by the service role
only, so the rules stay in the `sendlinks` schema and the anon key still reaches nothing.

## D8 2026-10-22: Receipts by streaming files, pushed by pg_net

Krish asked for open, download and read receipts. Files now stream through `sendlinks-open`
instead of redirecting to a signed Storage URL: the function sees the last byte leave and records
`downloaded`, or `download_incomplete` when the recipient stops early. Receipts are pushed to a
caller's webhook by a pg_net trigger with a shared-secret header, and listed by `GET /links`.
Read receipts need the recipient page and are deferred with it. Nothing is pushed to Krish: the
OS is pull-only (architecture 0a, 2026-09-06).

## D9 2026-10-22: Every venture is told through the standards registry

Krish asked that all ventures know SendLinks is how proposals, files and resources reach
customers. The fleet learns rules from `standards_registry`, rendered nightly into the digest
every agent loads, so the rule is DEL-002 (scope all, pre-check), next to DEL-001.

## D10 2026-11-14: A link's life counts from the send, first mark wins (fleet I-28, D19)

Links are made while a message is drafted and can wait days before it goes, so their week was
spent before the recipient saw them. The caller now marks the send (`POST /links/{id}/sent`); the
first mark moves `expires_at` to the send plus the life the link was made with. Later marks
answer with the first, so a retry or a second caller cannot stretch a link, and a dead link is
not revived. A link never marked keeps its original expiry, so callers that do not mark lose
nothing. Rejected: counting from the first open (a scanner's fetch would start the clock) and
letting the caller pass its own send time (it could extend a link at will).

## D11 2026-11-14: The upload sweep picks in SQL and deletes through the Storage API (fleet 2.6)

Supabase blocks deleting `storage.objects` rows from SQL (`storage.protect_delete`), and a row
deleted that way would orphan the bytes anyway. `sendlinks.sweep_expired_uploads` therefore
picks (only the `sendlinks` bucket, only objects whose every link's expiry has passed, never an
object with no link), records the sweep on each link, and returns the paths; the operator removes
them through the Storage API and a second dry run must list nothing. A revoked link whose expiry
is still ahead keeps its file until that expiry passes: the rule is every link expired, not
merely dead.

## D12 2026-12-21: A limit counts opens, so the last allowed view plays through

A player reads a file in pieces, and only the piece that starts at byte 0 spends a view. The byte range
rule of 2026-11-14 said an exhausted link gives out nothing, and spending the last view is what exhausts
a link, so the last allowed viewer always got a broken video. An exhausted link now serves later pieces
while an open is under 30 minutes old, as an active link does. Accepted: in that window anyone holding the
address can ask for the pieces after byte 0 without spending, which was already true of every active link;
a link that must be seen once uses `max_views: 1` and stays whole file, one spend. Revoking or expiry
still stops everything at once. Rejected: tying the pieces to the opener's address or agent, which broke
phones (`20261114175146_sendlinks_ranges_any_viewer`).
