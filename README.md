# SendLinks

Expiring, revocable, view-limited links to resources, created by the Mindmake engine for any
venture and opened by the person it was meant for. The result it exists for: whatever goes to a
customer goes as a link that ends when it should, and the sender knows whether it was opened.
Every file Krish sends should open first time, and tell him so ([`docs/NORTH_STAR.md`](docs/NORTH_STAR.md)); where it stands and
the next step are in [`NOW.md`](NOW.md). Modelled on Bitwarden Send (text, file or url;
expiry; max views; optional password; revoke), rebuilt lean on the Mindmaker OS Supabase project.

The engine (Control Center today; any caller with a bearer) asks for a link, puts it in whatever it is sending, and
can later ask whether it was opened. Sending the message itself stays with the existing send lanes
and their approvals; SendLinks never emails anyone.

## What it guarantees

This is what `main` does. The fixes of 19 and 21 December 2026 are not live until the deploy in
[`docs/STATE.md`](docs/STATE.md), "Next action".

- A link is a 43 character random token. Only its SHA-256 is stored, so a database read cannot
  produce a working link.
- Every link expires: 7 days by default, 90 days at most.
- Files stay in private buckets and stream through SendLinks itself, so no Storage URL ever
  reaches the recipient and the last byte leaving is what writes the download receipt. PDFs,
  images, plain text, mp4 and mp3 open in the browser; anything else downloads, sandboxed.
- Video and audio can be played and seeked on a phone: the open route answers byte ranges
  (`Accept-Ranges: bytes`, `206` with `Content-Range`). A piece starting at byte 0 is an open and
  spends a view; a later piece spends nothing and is served while anyone has opened the link in the
  last 30 minutes, the last view a limit allows included, until the link expires or is revoked (phones
  change address and agent mid-file). Read-once
  and password links ignore ranges and stay whole file, one spend. With ranges, the download
  receipt is the last byte of the file served in any piece, once per viewer per 30 minutes.
- Optional `max_views` (1 means read once), optional password (bcrypt, locks after 10 wrong tries).
- Chat unfurlers and scanners that name themselves (Slack, LinkedIn, WhatsApp, Googlebot, `HEAD`,
  curl) see the title only and never spend a view. Mail scanners that pose as browsers (Outlook
  Safe Links, Proofpoint, Mimecast) land on the recipient page, whose load spends nothing; only the
  click opens the link. A link used at its `sendlinks-open` address directly, as every link made
  before 14 November 2026 is, has no such page: a scanner can spend its view and see the content.
- If the content cannot be handed over (Storage error), the view is given back and the
  recipient gets a 503 to retry.
- Every open, refused open and preview is written to an append-only event log. A refused later piece
  of a file and a visit to a closed link's page are not. IPs are kept only as a
  hash salted with the token, so one visitor cannot be followed across links.
- It is not end-to-end encrypted, unlike Bitwarden Send: the engine holds the content, so the
  protection is the token, private storage and expiry.

## API

Base: `$SUPABASE_URL/functions/v1/sendlinks-api`, where `SUPABASE_URL` is the Mindmaker OS project's
address, held in the caller's environment. It is never written
in this public repository.
Auth: `Authorization: Bearer sl_...` (one bearer per caller, see docs/DEPLOY.md).

### Create a link: `POST /links`

JSON body:

| field | | |
|---|---|---|
| `venture` | required | an active `public.ventures.id`, e.g. `mindmake`, `pulse`, `heartside` |
| `kind` | required | `url`, `text` or `file` |
| `title` | required | shown to the recipient and to unfurlers, up to 200 chars |
| `url` | for `url` | https only |
| `text` | for `text` | up to 100,000 chars |
| `bucket`, `path` | for `file` | an object that already exists in an allowed bucket: `content-library`, or `sendlinks` under this venture's prefix |
| `file_name` | | download name, defaults to the last path segment; characters outside `A-Z a-z 0-9 space . _ ( ) -` become `-` |
| `message` | | short note shown with text links |
| `recipient_email`, `recipient_name` | | who it is for, so opens can be read back per person |
| `purpose` | | e.g. `lead-magnet`, `client-delivery`, `workshop-pack` |
| `ref` | | your idempotency key, unique per caller |
| `on_duplicate` | | `error` (default, 409) or `reissue`: new token on the existing link, old token stops working; a link that is no longer active is not reissued (409 `link_inactive`) |
| `expires_in_hours` or `expires_at` | | default 168 hours, max 90 days |
| `max_views` | | 1 to 100,000 |
| `password` | | recipient must POST it (see below) |
| `metadata` | | any JSON you want back later |

To upload instead, send `multipart/form-data` with a `file` part (up to 25 MB) and a `meta` part
holding the same JSON minus `kind`, `bucket` and `path`. The file goes to the private `sendlinks`
bucket under `<venture>/<yyyy-mm>/<uuid>/`.

Response `201` (or `200` on reissue):

```json
{ "ok": true, "link_id": "8f0c...", "url": "https://mindmake.co/l/Qm9...", "expires_at": "...", "state": "active", "reissued": false }
```

Errors: `401 unauthorized`, `409 duplicate_ref | link_inactive`, `400 unknown_venture | venture_not_allowed |
bucket_not_allowed | object_not_found | bad_expiry | invalid`, `413 file_size`.

### Read a link: `GET /links/{link_id}`

State (`active`, `expired`, `revoked`, `exhausted`, `locked`), receipts, and the latest 50 events.
A caller only ever sees its own links. Any other id answers `404 not_found`, and so do the `sent` and
`revoke` routes below.

```json
"receipts": {
  "opened": true,  "first_opened_at": "...", "last_opened_at": "...", "opens": 2,
  "downloaded": true, "first_downloaded_at": "...", "last_downloaded_at": "...", "downloads": 1,
  "previews": 3, "denied": 0
}
```

- **Open receipt**: the recipient opened the link (unfurlers and named scanners excluded).
- **Download receipt**: every byte of the file reached them. A tab closed mid-file is logged as
  `download_incomplete` and does not count.
- **Read receipt**: not built. The recipient page is live but does not report time on page, so
  `opened` plus `downloaded` is the signal.

### List links with receipts: `GET /links`

Query: `venture`, `recipient_email`, `purpose`, `since` (ISO time), `opened` (`true`/`false`),
`limit` (max 200). Newest first. `GET /links?purpose=proposal&opened=false` is the follow-up list.

### Receipt webhook: `PUT /webhook` with `{"url": "https://...", "secret": "16+ chars"}`

Every open, download, incomplete download and refusal on this caller's links is POSTed to the URL
as JSON (`type: sendlinks.receipt`, `event`, `link_id`, `ref`, `recipient_email`, `receipts`, ...)
with header `X-SendLinks-Secret: <secret>`, so an n8n Webhook node with Header Auth can check it.
`DELETE /webhook` stops it. Delivery is fire and forget through pg_net; the stored receipts
are the record.

### Mark sent: `POST /links/{link_id}/sent` with optional `{"message_id": "..."}`

Call it once the message carrying the link has gone. The link's life then counts from the send:
`expires_at` moves to now plus the life it was made with, so a link drafted on Monday and sent on
Thursday still has its full week. The first call wins; a later call changes nothing and answers
with the first (`first: false`, same `sent_at` and `expires_at`). A link that is already revoked,
expired, used up or locked answers `409 link_inactive` and stays dead. A link never marked keeps
the expiry it was made with. `sent_at` shows in `GET /links/{id}` and `GET /links`.

```json
{ "ok": true, "first": true, "link_id": "8f0c...", "sent_at": "...", "expires_at": "...", "state": "active" }
```

### Revoke: `POST /links/{link_id}/revoke` with `{"reason": "..."}`

## Opening a link

A new link opens the recipient page (`web/recipient/`, live at `mindmake.co/l/{token}`, Mindmake
branding only): it shows the title, kind, size and expiry without spending a view, takes the password,
and opens the content only on the click. The page, and any caller that skips it, talks to
`$SUPABASE_URL/functions/v1/sendlinks-open/{token}`:

`GET .../{token}/meta`: the card the page shows; spends nothing.
`GET .../{token}`: a url link redirects to its target, a file link streams the file, a text link
returns plain text. `POST .../{token}` with `{"password": "..."}` streams a file link and returns JSON
(`kind`, `title`, `url` or `text`) for the others; a password link always opens this way.
Refusals: `404` unknown, `410` expired, withdrawn or used up, `401` password needed,
`403` wrong password or a later piece with no open in the last 30 minutes, `423` locked, `503` try again (view refunded).

## From n8n

**Not connected.** The n8n bearer was revoked on 14 November 2026, so the n8n credential `SendLinks`
and the Vault secret `sendlinks_n8n_bearer` no longer authenticate. To use n8n again, mint it a new
bearer on Krish's yes (`docs/DEPLOY.md` section 4) and store it as a **Header Auth** credential
limited to the SendLinks domain. Then, on an HTTP Request node, `POST`, URL as above, JSON body:

```json
{
  "venture": "mindmake",
  "kind": "file",
  "title": "AI readiness guide",
  "bucket": "content-library",
  "path": "guides/ai-readiness.pdf",
  "recipient_email": "{{ $json.email }}",
  "purpose": "lead-magnet",
  "ref": "lead-magnet:{{ $json.lead_id }}",
  "on_duplicate": "reissue",
  "expires_in_hours": 336
}
```

Use `{{ $json.url }}` from the response in the email draft. A `ref` per send makes retries safe.

## Develop

`tests/run-local.sh` builds a throwaway Postgres database with the Supabase pieces the migration
needs, applies `supabase/migrations/`, runs the SQL tests, then drives both HTTP handlers against
it with a fake Storage and runs the recipient page's script. Needs `psql`, a local Postgres and Deno.
`tests/breakages.sh` plants known faults in a copy and fails if the suite misses one.

Before you change or judge any one part, read its entry in
[`docs/QUALITY_MANUAL.md`](docs/QUALITY_MANUAL.md).

```
supabase/migrations/   schema and the SQL engine (all rules live here)
supabase/functions/    sendlinks-api, sendlinks-open, _shared (HTTP layer, wiring, tests)
tests/                 local harness, SQL tests, page tests and the planted faults
web/                   recipient/ (the live page's source), mock/ (the approved mock, a record)
docs/                  STATE.md (current truth), QUALITY_MANUAL.md (what good is, part by part), DECISIONS.md,
                       DEPLOY.md, NORTH_STAR.md, HARNESS_CONTEXT.md (the shared route list), history/LOG.md (past)
```
