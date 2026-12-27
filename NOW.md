---
repo: krishanraja/sendlinks
product: SendLinks
as_of: 2026-12-27
head: 11454a8
lifecycle: live
production_url: none (two Supabase edge functions on the Mindmaker OS project)
state_doc: docs/STATE.md
history_log: docs/history/LOG.md
truth_files: [docs/STATE.md, docs/DECISIONS.md, docs/NORTH_STAR.md]
authority_order: [docs/NORTH_STAR.md, docs/STATE.md, docs/DECISIONS.md, README.md]
steward: https://github.com/krishanraja/ai-harness/blob/main/docs/steward/RUNBOOK.md
---

# sendlinks: where it is right now

## What it is

Expiring, revocable, view-limited links to a file, text or url, made by the engine for any venture, with open and download receipts (`README.md`). The full current truth is `docs/STATE.md`; this file points.

## Who it is for and why it matters for Mindmake

Krish's engine: every file that reaches a customer goes as a tracked link (DEL-002), so Control Center knows who opened what was sent.

## Where it is right now (as of 2026-12-27)

<!-- north-star-state {"week_of":"2026-12-21","week_target":null,"current":null,"current_as_of":null,"current_source":null,"urgency":4,"urgency_reason":"not measured yet"} --> **North Star number: U4, not measured.** Files Krish sends that open first time and tell him so: 100 in 100 by 29 March 2027. Counting failed opens and lost receipts comes first.

- The repairs of 19 and 21 December are live, on Krish's yes. Large files on slow connections should no longer be cut off, the last person a view limit allows can finish a video, a failed upload is cleaned up, and a download record that fails to save now leaves a line in the log. A test file came back identical and its download was recorded, and a link sent in November still says it has expired. A large file on a slow connection has not been tried on the live service. The two older lines here that call these fixes not live, dated 2026-12-21, are out of date. (2026-12-27)
- The two lines in the North Star file that say which of Krish's goals this project helps, and what the project is for, are now plain sentences that make sense to someone who has never seen it. The North Star, its number, target and date are unchanged. (2026-12-25)
- Krish set the first North Star number: every file he sends opens first time, on any phone or computer, and he is told when it does, by 29 March 2027. Later: half the buyers who open a file reply within a week. (2026-12-25)
- The quality manual is at docs/QUALITY_MANUAL.md, with a pass mark, a check and a next step for each part. Every pull request now checks it, runs the recipient page's own script, and plants nine known faults that the suite must catch. Nothing live changed. (2026-12-24)
- Three delivery faults are fixed in `main` and not live: a download longer than 30 seconds was cut off, the last viewer a limit allows could not play a video through, and an upload stayed behind when creating its link failed. The full test suite now runs on every pull request. (2026-12-21)
- **Live, and in use.** `sendlinks-api`, `sendlinks-open` and the recipient page at `mindmake.co/l/<link>` serve every link Control Center makes, the last one on 14 December. All seven migrations are applied; no wrapper is open to anon or signed-in users. (Mindmaker OS, read-only, 2026-12-21)
- **Merged but not live: the receipt-write log line (#35, 2026-12-19).** The deployed `sendlinks-open` dates from 2026-11-14 and still swallows a failed receipt write, so a lost download receipt leaves no trace today. (Source read back, 2026-12-21)
- **Built but unused: sent marks.** None of the links Control Center has made carries one, so a link's life still counts from the draft and not from the send. (Read 2026-12-21)
- **One caller.** Control Center holds the only working bearer, scoped to `mindmake`. The n8n bearer was revoked on 2026-11-14.
- **Video on phones:** Android passed on 2026-11-14. iPhone was never checked, and the check link has expired.

## What changed recently

- 2026-12-24 the lost-receipt fix of 19 December had no test and now has one. The README said a used-up link gives out no later piece of a file, which stopped being true in `main` on 21 December.
- 2026-12-21 a fleet check found that files on slow connections arrived broken while the view was spent, and that pull requests ran no product test. The closeout fold also checked for an old hook, so the next note would have failed on main; it now reads the expected hash from the harness's own workflow.
- 2026-12-21 the documents were checked against the live project. They called a merged fix live because nobody had read back the deployment, and still asked Krish to approve a page that went live on 14 November.
- 2026-12-19 The false-green sweep found the streamed-file receipt write ended in an empty catch, so a failed recordDownload or recordRangeDownload left no trace anywhere. Fixed in code (#35); the deploy is the next step below.

Earlier changes are in `docs/history/LOG.md`.

## What is next and what is waiting on Krish

- Next (2026-12-27): a session makes a fresh mp4 link with `make_send_link`, Krish opens it on an iPhone, and the result goes in `docs/STATE.md`.
- Hold: sent marks. A session in `krishanraja/control-center` calls `POST /links/{id}/sent` when a message goes; done when a sent link reads back `sent_at`.
- Hold: the iPhone check. A session makes a fresh mp4 link with `make_send_link`; Krish opens it on an iPhone; the result goes in `docs/STATE.md`.
- Hold: the expired upload sweep. Four links have expired uploads waiting (2026-12-21). A session runs the dry run and Krish's yes clears the removal (`docs/STATE.md`, open item 3).
- Hold: `skill-deliveries` is still a public bucket. Way out in `docs/STATE.md`, open item 5; making it private is Krish's yes.
- Hold: the n8n API key pasted into chat on 2026-10-22 has no record of being rotated. Krish rotates it in n8n and deletes the dead `SendLinks` credential there.
- Hold: the 2026-12-20 step "verify that the repository administration publisher sees no pending changes" is not confirmed. Its last change landed as #38 on 2026-12-20; a session in ai-harness clears it by running the publisher's check.
- North Star check (2026-12-27): holds.

## Read next

- `docs/NORTH_STAR.md`: the North Star, its number and what counts.
- `docs/STATE.md`: the current truth, with evidence and the open items.
- `docs/DECISIONS.md`: why it is built this way.
- `docs/DEPLOY.md`: every production step and its readback.
- `README.md`: the API and what a link guarantees.

## Do not trust

- `web/mock/`: the approved mock of 2026-11-14, kept as a record. The live page is `krishanraja/mindmake` `public/l/`; its source here is `web/recipient/`.
- Function version numbers written before 2026-12-21 (`sendlinks-api` v9, `sendlinks-open` v8): the platform now lists the same deployments as 14 and 13. Judge a deployment by its date and source.
