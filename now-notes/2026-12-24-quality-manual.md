Status: The quality manual is at docs/QUALITY_MANUAL.md, with a pass mark, a check and a next step for each part. Every pull request now checks it, runs the recipient page's own script, and plants nine known faults that the suite must catch. Nothing live changed.

Changed: the lost-receipt fix of 19 December had no test and now has one. The README said a used-up link gives out no later piece of a file, which stopped being true in `main` on 21 December.

Next: on Krish's yes, a session applies `20261221234000_sendlinks_ranges_last_view` and then deploys `sendlinks-api` and `sendlinks-open` from `main` (`docs/DEPLOY.md` sections 1 and 3); done when the deployed sources match `main`, "sendlinks receipt write failed" included, and a canary file link still streams.

North Star check (2026-12-24): holds.
