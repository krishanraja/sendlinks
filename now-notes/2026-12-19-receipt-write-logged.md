Status: A download receipt write that fails after the file has streamed is now logged as "sendlinks receipt write failed" in the sendlinks-open function log instead of being swallowed; no SQL or behaviour change for recipients.
Changed: The false-green sweep found the streamed-file receipt write ended in an empty catch, so a failed recordDownload or recordRangeDownload left no trace anywhere.
Next: Deploy sendlinks-open with Krish's yes so the logging reaches production, then run bash tests/run-local.sh where Postgres and Deno are installed.
North Star check (2026-12-19): holds.
