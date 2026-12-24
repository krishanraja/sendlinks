#!/usr/bin/env bash
# Proves the suite can fail. Each entry puts one fault back into a copy of this repository, and the
# named test must then fail. An entry whose text is no longer in the file fails too: point it at the
# new code, or delete it with the rule it guarded.
# Needs what tests/run-local.sh needs, plus perl. It uses its own database.
set -euo pipefail
cd "$(dirname "$0")/.."

export SENDLINKS_TEST_DB=${SENDLINKS_BREAKAGE_DB:-sendlinks_breakage} NO_COLOR=1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
count=0; missed=0

# breaks "<the test or SQL assertion that must fail>" <file> "<text now>" "<text with the fault>"
breaks() {
  count=$((count + 1))
  rm -rf "$work/copy" && mkdir "$work/copy"
  cp -R supabase tests web "$work/copy/"
  if ! NOW="$3" FAULT="$4" perl -0pi -e 'BEGIN { $n = 0 } $n += s/\Q$ENV{NOW}\E/$ENV{FAULT}/; END { exit($n ? 0 : 1) }' "$work/copy/$2"; then
    echo "OUT OF DATE  $1: the text to break is not in $2"; missed=$((missed + 1)); return
  fi
  if bash "$work/copy/tests/run-local.sh" >"$work/log" 2>&1; then
    echo "NOT CAUGHT   $1"; missed=$((missed + 1))
  elif grep -qF -e "$1 ... FAILED" -e "ERROR:  $1" "$work/log"; then
    echo "caught       $1"
  else
    echo "WRONG REASON $1"; tail -15 "$work/log"; missed=$((missed + 1))
  fi
}

http=supabase/functions/_shared/sendlinks.ts
page=web/recipient/index.html

# Faults this repository has had (793e904, 0edc138, 3bf3e5c).
breaks "the last allowed view continues" supabase/migrations/20261221234000_sendlinks_ranges_last_view.sql \
  "not in ('active', 'exhausted')" "not in ('active')"
breaks "a transfer slower than the answer limit still arrives whole" supabase/functions/_shared/runtime.ts \
  "clearTimeout(timer);" ""
breaks "video and audio play without a sandbox, so the browser's player can fetch them" $http \
  '/^(video|audio)\//i.test(contentType)' 'false'
breaks "a receipt that does not land is written to the log, and the recipient keeps the file" $http \
  'console.error("sendlinks receipt write failed", linkId, e instanceof Error ? e.message : String(e));' 'void e;'
# Promises in README.md.
breaks "second mark is not first" supabase/migrations/20261114171820_sendlinks_sent.sql \
  "if v_link.sent_at is not null then" "if false then"
breaks "a storage failure refunds the view" $http \
  "await deps.db.refundView(String(r.link_id), e instanceof Error ? e.message : String(e));" "void e;"
breaks "unfurlers see the title and spend nothing" $http \
  "(!asJson && PREVIEW_UA_RE.test(ua ?? \"\"))" "false"
breaks "a read-once file ignores ranges: whole file, one spend, then gone" $http \
  "range.fromStart && Number(r.max_views) !== 1" "range.fromStart"
breaks "loading the page asks for the card and nothing else, whatever the link holds" $page \
  '    show("ready");
    // Nothing is opened' '    show("ready"); postOpen(null);
    // Nothing is opened'

[ "$missed" -eq 0 ] && echo "All $count planted faults were caught."
exit $((missed > 0))
