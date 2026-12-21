Status: Three delivery faults are fixed in `main` and not live: a download longer than 30 seconds was cut off, the last viewer a limit allows could not play a video through, and an upload stayed behind when creating its link failed. The full test suite now runs on every pull request.

Changed: a fleet check found that files on slow connections arrived broken while the view was spent, and that pull requests ran no product test. The closeout fold also checked for an old hook, so the next note would have failed on main; it now reads the expected hash from the harness's own workflow.

Next: on Krish's yes, a session applies `20261221234000_sendlinks_ranges_last_view` and then deploys `sendlinks-api` and `sendlinks-open` from `main` (`docs/DEPLOY.md` sections 1 and 3); done when the deployed sources match `main`, "sendlinks receipt write failed" included, and a canary file link still streams.

North Star check (2026-12-21): holds.
