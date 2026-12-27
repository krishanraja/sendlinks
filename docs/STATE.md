# State

The one current-truth file for SendLinks. Updated at every phase change.

Updated: 2026-12-27 (both functions and the last migration released and read back that day). Rows keep the date of their own evidence.

## Outcome

The engine can create a link to a resource for any active venture, put it in a send, and later
read whether the recipient opened and downloaded it. Links expire, can be read-once, password
protected and revoked. Every venture's agents are told this is how things reach customers (DEL-002).

## Phase

Live on Mindmaker OS. Control Center is the only caller. The recipient page is live at `mindmake.co/l/<link>`.

| | status | evidence |
|---|---|---|
| Schema and SQL engine | live | migrations `20261022120252_sendlinks_core`, `20261022122402_sendlinks_receipts` in history (the hand-written duplicate row was deleted on Krish's approval); eight migrations in history, 4 tables, 21 functions; anon cannot use the schema, and neither anon nor authenticated can run a wrapper (read live on 2026-12-27) |
| `sendlinks-api`, `sendlinks-open` | live, verify_jwt off, same source as `main` | deployed 2026-12-27 on Krish's yes ("yes, put the SendLinks repairs live now"): api v16, open v15, source read back and equal to `main` at 139ad14. Checked on the live service after the deploy: a 252,349 byte test PDF arrived byte-identical whole and in two pieces, its opens and downloads were recorded, a link sent in November still answers 410 expired, a made-up link 404, the api without a key 401. The rollback is commit d374cd1 for the api and 6e41b4c for open, both compared with the live source before the deploy. Not checked live: a large file on a slow line (the test file fits in buffers, so slowing it proved nothing), and making a link on the new api. Before that (versions are the numbers of the day): api v9 deployed 2026-11-14 for the sent route (v8, the 2026-10-22 code, is the rollback; its source was read before the deploy); v9 source read back through the Management API and answers 401 without a bearer; open redeployed 2026-11-14 for byte ranges (the live v5 source matched this repository's code before it, read through the Management API); live canary 2026-10-22: 20/20 JSON creates and 10/10 uploads 201 (slowest 5.1 s cold); read-once text 200 then 410; unfurler preview spends nothing; uploaded file streams back byte-identical; content-library file 2,055,849 bytes in 1.9 s |
| Byte ranges (phone video playback and seeking) | live 2026-11-14: migration applied, `sendlinks-open` v6 | migration `20261114123717_sendlinks_ranges` (`continue_link`, `record_range_download`); the open route answers `206` with `Content-Range` and `Accept-Ranges: bytes`. Before it, every request got `200` and the whole file, so seeking failed and iPhone Safari was expected not to play an mp4 inline (code reading, 2026-11-14). Local tests: 10 SQL suites, 23 HTTP steps, including a continuation from another IP or agent refused and read-once and password links unchanged; three mutations each fail the suite. Live phone check not run: it needs a canary bearer, and minting one is a wall |
| Slow downloads, last views, lost uploads | live 2026-12-27 | Found by reading and proved on a local database. (1) The 30 second limit on Storage also cut the transfer, so a file that took longer arrived broken and a read-once link was spent; it now covers only the wait for an answer. (2) A link with a view limit refused every later piece once its last view was spent, so that viewer's video stopped; migration `20261227153446_sendlinks_ranges_last_view` (D12). (3) An upload stayed for good when creating its link failed; it is removed when the database says it rolled back, and logged and kept when the outcome is unknown. These three are proved by the local tests, not yet by a real case on the live service. Each `bytes=0-` request still spends a view, so a player that asks twice (Android, 2026-11-14) uses two: give a video link a limit with room, or none |
| Receipts | live | canary link: opened and downloaded recorded, events `created`, `opened`, `downloaded` |
| Receipt webhooks | live | pg_net delivered 4 POSTs for 2 canary links (open and download each) |
| `sendlinks` bucket | live | private, 26214400 byte limit |
| Sent marks: a link's life counts from the send (I-28, D19) | live 2026-11-14 | migration `20261114171820_sendlinks_sent` in history (19 functions, 12 wrappers, none open to anon or signed-in users, read live); `POST /links/{id}/sent`, first call wins, dead links stay dead. Local tests: 11 SQL blocks, 24 HTTP steps; a mutation dropping the first-call guard fails the suite (PR #7). The Control Center half is not built: no code there calls the route, and none of its links carries a sent mark (read 2026-12-21) |
| Bearers | `control-center` scoped to `{mindmake}`; `n8n` revoked (both 2026-11-14, on Krish's approval) | `control-center` had made only Mindmake links (5 of 5); after the change `ventures` reads `{mindmake}`, it is still active, and Control Center's `read_send_link` still reads its link. `n8n` was last used 2026-10-22 and had one link; after `revoked_at` was set, its Vault bearer no longer authenticates. Its n8n credential `SendLinks` is now dead and can be deleted in n8n. Canary bearers revoked |
| Control Center caller | live | `api/_sendLinks.ts` creates asset links for growth-mindmake emails (venture `mindmake`); the harness connector tools `make_send_link` and `read_send_link` (`api/harness/_sendlinks-mcp.ts`) mint a file link and read its opens back. Same routes, fields and bearer as `sendlinks-api` |
| n8n credential | dead since 2026-11-14 (its bearer is revoked) | as set up on 2026-10-22: `SendLinks` (httpHeaderAuth, id `SNBwrviRkkamYMfN`), restricted to the project's own host (`$SUPABASE_URL`); bearer copied Vault to n8n without leaving the shell; listed back through the n8n MCP |
| DEL-002 standard | active in `standards_registry`, scope all, pre-check | inferred: reaches agents in the next nightly digest (renderer `regenerate-standards-digest.py` on the VPS, not readable from here) |
| Tests | pass, and now in CI | `tests/run-local.sh`: every migration, the SQL suites, 28 HTTP steps, 3 runtime tests, a lost-receipt test and 4 recipient page tests, 0 failed on 2026-12-24. `tests/breakages.sh`: 9 planted faults, all caught that day. `.github/workflows/tests.yml` runs both on every pull request and on `main`, on Postgres 17 |
| Live phone check of an mp4 link (inline playback, seeking, time to first frame) | Android pass 2026-11-14 (plays inline, about 5 s to start); iPhone not yet | Krish's Android, 2026-11-14: a broken video, twice. Cause 1: later byte ranges were bound to one ip and agent (migration `20261114175146_sendlinks_ranges_any_viewer`, PR #11). Cause 2, the one his second try still hit: the `sandbox` CSP gave Chrome's video page origin 'null', so its fetch of the file was blocked as cross-origin; video and audio now go without the sandbox (`sendlinks-open` v7, 2026-11-14, PR #14). After both, emulated Android Chrome (Playwright, Pixel 7) on the live link: start 206, tail 206 (the file's index is at the end), seek 206, video ready (state 4, 19.3 s), no error. Link `2b99f43a-133b-4cb7-943d-89cfc2a35557`; its opens include my replays. Result: Android plays, about 5 s to load (Krish, 2026-11-14). The file's index sits at its end, so the player needs three requests (start, tail, seek), each a database call, a signed URL and a Storage fetch; moving the index to the front when a video is uploaded would cut one. iPhone not yet |
| Recipient page (branded, password form, read receipts) | live 2026-11-14 at `mindmake.co/l/<link>` (Krish: "yes to both") | Served by `krishanraja/mindmake` (PR #300: `public/l/index.html`, `/l/config.js` from its `SENDLINKS_OPEN_BASE` env var, `/l/` noindex and no-referrer; all of that repository's gates green). `SENDLINKS_PUBLIC_BASE=https://mindmake.co/l` set on the project, so new links point at the page; links made before keep their old address. Production check, emulated Pixel 7: card in 1.5 s, video playable 3.3 s after Play, no errors. A fresh link from `make_send_link` came out as `https://mindmake.co/l/...`, and loading its page wrote only a `previewed` event. Mindmake branding only; other ventures need their own page |
| Expired upload sweep (2.6) | run 2026-11-14 on Krish's approval | migration `20261114175147_sendlinks_sweep` (PR #8). Dry run 18 files, 614 bytes, all 2026-10-22 canary; the real run marked 18 links (18 `upload_swept` events); the Storage API removed 18 objects; a second dry run lists 0. Kept: the two one-pager PDFs and the phone-check video (3 objects left in `sendlinks`) |

## Live facts (read 2026-10-22)

- Project "Mindmaker OS" (`$SUPABASE_PROJECT_REF`), Postgres 17.
- Active ventures: circle, full-time, heartside, legibility, mindmake, mm-ctrl, publication, pulse,
  signal-noise.
- The edge runtime's direct Postgres connections hung on about one request in three; the functions
  use PostgREST instead (D7).
- `skill-deliveries` is a public bucket whose zip links never expire: the first flow to move (open item 5
  has what changed since).

## Open items

1. Rotate the n8n API key that was pasted into chat on 2026-10-22 (n8n Settings, API). It created
   the `SendLinks` credential and is no longer needed by SendLinks; the credential keeps working
   after rotation.
2. Delete the dead n8n credential `SendLinks` in n8n (its bearer was revoked 2026-11-14).
3. Run the sweep again: four links have expired uploads not yet swept (read 2026-12-21). Krish's yes comes before the removal: `select sendlinks.sweep_expired_uploads()` (dry), then `(false)` and remove the paths through the Storage API.
4. Closed: links minted by `make_send_link` are now kept in `growth_asset_links`, so Control Center's
   30-minute read follows their opens (control-center `api/harness/_sendlinks-mcp.ts`,
   `recordConnectorLink`, read 2026-12-21).
5. `skill-deliveries` is still public (read 2026-12-21), but the writer is found and fixed: control-center
   `api/skills/ship.ts` now stores a signed link that ends. Three older rows of
   `public.skill_deliveries.zip_url` still hold public URLs. Way out: a session reissues those three zips as
   links, then Krish says yes to making the bucket private.
6. Have Control Center mark sends (`POST /links/{id}/sent`), in `krishanraja/control-center`.

Control Center documents this service in its own `docs/app/tools/links.md`; the architecture-doc
item from 2026-10-22 is closed by that page.

## Next action

The iPhone check. The 14 November check link has expired, so a session makes a fresh mp4 link, Krish opens it on
an iPhone (inline playback, seeking, time to first frame), and the result goes in the table above.
