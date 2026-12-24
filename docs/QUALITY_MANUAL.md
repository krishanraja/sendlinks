# Quality manual

This repository makes links that expire, to a file, a text or a web address, with receipts that say whether the person opened and downloaded it.
11 out of 10 means 50 links all work for real people. They cover a PDF, a text, a web address, a large file on a slow connection and a video, on a real iPhone, Android, Mac and Windows machine, and five go through mail scanners. Every file arrives identical, every video starts within three seconds, no scanner spends a view, and every receipt matches what the testers wrote down. This test was proposed on 24 December 2026 and Krish has not ruled on it.
On 24 December 2026 links are in use and the test has never been run. Three delivery fixes and a lost-receipt fix are merged and not live ([STATE.md](STATE.md)). No iPhone has been tried.

## How to use this

Pick a part and read its entry. Follow [The loop](#the-loop). Change one thing, prove it, then write the new result and its date back into the entry. If something got through, add a row to the misses table.

"Blocks the merge" means the check runs on every pull request, and [AGENTS.md](../AGENTS.md) lets nothing merge with a failed check. Whether GitHub itself would refuse is not recorded here. A merge changes nothing for recipients: a function is live only after [DEPLOY.md](DEPLOY.md).

## The parts

### A file arrives whole

- **Bar.** The bytes that arrive are the bytes that were stored, however slow the connection, up to the 25 MB limit. If storage fails before the first byte, the view is given back.
- **Good.** 22 October 2026: an uploaded file came back byte-identical from the live service ([STATE.md](STATE.md)).
- **Bad.** 21 December 2026: a 30 second limit meant for the wait also cut the transfer, so a slow download broke and a read-once link was spent (793e904). The fix is in `main`. The live version still does this.
- **Check.** Blocks the merge: `bash tests/run-local.sh` sends a slow transfer through a stand-in for storage. `bash tests/breakages.sh` puts the fault back and fails if the suite misses it. Neither uses the real storage or a large file.
- **Judge.** The person who opens the file. A check on the live service needs a canary key, which needs Krish's yes.
- **Last result.** 24 December 2026: passes here. Live, the largest file on record is 2,055,849 bytes, on 22 October 2026.
- **Raise it.** Deploy the fix, on Krish's yes ([STATE.md](STATE.md), "Next action"). The risk is that a bad deploy breaks links already sent, so keep the old source ready to put back. Then fetch a 25 MB file at 1 Mbit a second and compare it with the original.
- **Stop when.** That fetch is identical three times.

### A video plays on a phone

- **Bar.** It plays inside the page, starts within three seconds and can be moved forward and back. The three seconds is proposed, not ruled.
- **Good.** 14 November 2026: Krish's Android plays inline after two fixes ([STATE.md](STATE.md)).
- **Bad.** 14 November 2026: the same phone showed a broken video twice. First, later pieces were tied to one address and browser (d374cd1). Then a security header stopped the browser's own player (0edc138).
- **Check.** Blocks the merge: `bash tests/run-local.sh` asks for a video in pieces, from other addresses and players, and on the last view a limit allows. `bash tests/breakages.sh` puts the header fault and the last view fault back. No real player runs, so neither measures the start.
- **Judge.** Krish, on a real phone. He found both faults that code reading had missed.
- **Last result.** Android, 14 November 2026: plays, about five seconds to start. iPhone: never measured.
- **Raise it.** Try an iPhone with a fresh link, after the deploy. Then move the index to the front of the file when a video is uploaded: the player now needs three requests before it can start.
- **Stop when.** Both phones start within three seconds, twice.

### The page a recipient lands on

- **Bar.** It says what the thing is and when it closes, spends nothing until the click, and gives a reason when the link is closed.
- **Good.** 14 November 2026: the card showed in 1.5 seconds in an emulated phone on the live site, and loading it wrote only a preview ([STATE.md](STATE.md)).
- **Bad.** Before 14 November 2026 a link went straight to its content, so a mail scanner posing as a browser could spend a read-once link ([DECISIONS.md](DECISIONS.md), D5 and D6). Links made before then still open that way.
- **Check.** Blocks the merge: `bash tests/run-local.sh` runs the page's own script in `tests/recipient_page_test.ts` and fails if loading asks for more than the card. It does not see the layout.
- **Judge.** Five recipients' mail systems. Nobody has recorded what they do.
- **Last result.** 24 December 2026: passes. The live page is a copy kept in the mindmake repository. The two files were identical when compared that day (`web/recipient/README.md` says where it is).
- **Raise it.** Compare the two copies automatically. A change here reaches nobody until it is copied there, and no check notices.
- **Stop when.** Five scanners load it and no view is spent.

### Receipts

- **Bar.** Every open is recorded. A complete download is recorded once; for a file fetched in pieces, once per viewer in 30 minutes. A receipt that could not be written says so in the log.
- **Good.** 22 October 2026: a live canary link recorded created, opened and downloaded, and the caller's webhook was called ([STATE.md](STATE.md)).
- **Bad.** Until 19 December 2026 a receipt that failed to save left no trace (3bf3e5c). The live version still does this.
- **Check.** Blocks the merge: `bash tests/run-local.sh` covers opens, cut-off downloads, webhooks and a receipt that fails to save. `bash tests/breakages.sh` makes that last failure silent again and must catch it. Nothing counts receipts lost in real use.
- **Judge.** A recipient who writes down what they did, compared with the record.
- **Last result.** 24 December 2026: passes here. Lost receipts have never been counted.
- **Raise it.** Deploy the log line with the file fix. After two weeks, read how often "sendlinks receipt write failed" appears. If it appears, write the receipt again before giving up.
- **Stop when.** 20 opens written down by hand match 20 receipts.

### Making a link and ending it

- **Bar.** The rules in the [README](../README.md), "What it guarantees": 7 days unless told otherwise, 90 at most. An expired or withdrawn link gives out nothing. A used-up link takes no new open, and a video already opened can go on for 30 minutes. The same `ref` never makes a second link, and a caller makes links only for its own ventures and sees only its own links.
- **Good.** Two requests with one `ref` at the same moment: one wins and the other is told so (`supabase/functions/_shared/sendlinks_test.ts`).
- **Bad.** 22 October 2026: about one request in three hung on its first database call in the live canary, so the functions stopped connecting directly ([DECISIONS.md](DECISIONS.md), D7).
- **Check.** Blocks the merge: `bash tests/run-local.sh` builds the database from every migration on Postgres 17, as the live project runs, then runs `tests/sql/sendlinks_test.sql`. It cannot show whether the live database has the same migrations.
- **Judge.** Control Center, the only caller.
- **Last result.** 24 December 2026: passes. The live database is one migration behind `main` ([STATE.md](STATE.md), 21 December).
- **Raise it.** Have Control Center mark each send with `POST /links/{id}/sent`. Until it does, a link's week starts when the message is drafted.
- **Stop when.** Every link Control Center makes carries a sent mark. Add no new kind of link without a caller asking.

### Clearing expired uploads

- **Bar.** A file goes only when every link to it has expired. A file with no link is never touched.
- **Good.** 14 November 2026: 18 canary files removed on Krish's yes, and a second dry run listed none ([STATE.md](STATE.md)).
- **Bad.** Until 21 December 2026 an upload stayed for good when making its link failed (793e904). The live version still does this, and the clearing job never touches a file with no link.
- **Check.** Blocks the merge: `bash tests/run-local.sh` covers what is picked, the dry run and an upload whose link failed. Nobody is told when files are waiting.
- **Judge.** Krish, before each removal.
- **Last result.** 21 December 2026: four links had expired files waiting ([STATE.md](STATE.md), open item 3).
- **Raise it.** Run the dry run and show him the list. The removal cannot be undone.
- **Stop when.** The dry run lists none.

### Keeping keys out of this public repository

- **Bar.** No key, no access token and no project address in any file, pull request or commit.
- **Good.** The documents write `$SUPABASE_URL` where the address would go.
- **Bad.** Before 14 November 2026 the documents held the database address (c112344). Older commits still do ([history](history/LOG.md)).
- **Check.** Blocks the merge: `bash scripts/check-no-secrets.sh` reads every file for six patterns. It does not read earlier commits or a pull request's text, and a push has already published what it finds.
- **Judge.** Nobody beyond the check. A key that reaches a commit is treated as exposed.
- **Last result.** 24 December 2026: nothing found.
- **Raise it.** Run it before each commit, not after the push.
- **Stop when.** Leave it alone unless a new kind of key comes into use.

## The loop

1. Write the failing test first: SQL rules in `tests/sql/sendlinks_test.sql`, requests in `supabase/functions/_shared/sendlinks_test.ts`, the page in `tests/recipient_page_test.ts`.
2. Make the change, then run the commands under "Checks" in [AGENTS.md](../AGENTS.md).
3. If the fault reached a recipient, add it to `tests/breakages.sh`.
4. Deploy and read back with [DEPLOY.md](DEPLOY.md), sections 1, 3 and 5. Each step needs Krish's yes at the time.
5. Write the live result in [STATE.md](STATE.md) and here.

## Focus on

- The waiting deploy. Recipients still meet faults fixed on 19 and 21 December 2026 (3bf3e5c, 793e904).
- An iPhone. The check has been open since 14 November 2026 ([STATE.md](STATE.md)).
- Files and video. After pieces arrived in 11454a8, four commits repaired delivery: d374cd1, 0edc138, 3bf3e5c and 793e904.

## Avoid

- Calling a merged fix live. The documents did until 21 December 2026, because nobody had read the deployment back (2ac9f2a).
- Tying the pieces of a video to one address or browser. Phones change both ([DECISIONS.md](DECISIONS.md), D12).
- A tight view limit on a video. Each request from the start spends a view, and Android asked twice ([STATE.md](STATE.md)).
- Deleting a function. It breaks every link already sent ([DEPLOY.md](DEPLOY.md), "Rollback").

## Misses that became checks

| Date | What got through | What stops it now |
|---|---|---|
| 22 October 2026 | A storage error spent the view (8d7bc76) | `tests/breakages.sh` puts it back |
| 14 November 2026 | The database address was in the documents (c112344) | `scripts/check-no-secrets.sh` |
| 14 November 2026 | Two faults broke video on a phone (d374cd1, 0edc138) | The video steps in `supabase/functions/_shared/sendlinks_test.ts` |
| 19 December 2026 | A lost receipt left no trace (3bf3e5c). The fix had no test until 24 December | `tests/breakages.sh` puts it back |
| 21 December 2026 | Pull requests ran no product test (793e904) | `.github/workflows/tests.yml` |
| 21 December 2026 | Slow downloads were cut and the last view stopped (793e904) | `tests/breakages.sh` puts both back |
| 21 December 2026 | A merged fix was described as live (2ac9f2a) | No check yet. It needs a read of the live project |

## Open

- Krish: yes or no to the deploy in [STATE.md](STATE.md), "Next action".
- Krish: ten minutes with an iPhone, after the deploy.
- Krish: a North Star for this repository. None is set, so the order of the parts above is this manual's own.
- A session in Control Center: sent marks.
- Not proven: what mail scanners do with a link, how a 25 MB file behaves live, and how many receipts are lost.
