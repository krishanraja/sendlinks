# Recipient page mock (I-29, D20)

**Approved and built, 2026-11-14.** A record of the mock Krish approved; the live page is described in
`web/recipient/README.md`. Nothing in this folder is deployed or wired to `sendlinks-open`.

- `recipient-page.html`: one page, Mindmake only. `?state=ready|password|gone`,
  `?theme=light|dark` (otherwise it follows the device).
- `renders/`: phone (390 wide) and desktop (1280 wide), light and dark, at 2x.

The data in it is the real phone-check link's (an mp4 of 1.6 MB, open until 21 Nov); the
recipient address is a placeholder.

What it is for: the click on "Play the video" is the open, so a mail scanner that fetches the
page spends nothing; the password form replaces POSTing JSON; the line under the button says
plainly that opening is reported.

The three steps that waited on Krish's yes (the public page, the `/l/` path on mindmake.co, the change to
the live function's environment) were done on 2026-11-14 (`docs/STATE.md`).
