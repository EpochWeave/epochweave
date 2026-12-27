# 0046. Files go straight to S3-compatible storage; the database decides who may touch them

Date: 2026-12-27. Status: accepted, pending human review (WP-47).

## Context

Records need files and photos, sent from phones on weak connections. The API and worker must stay
stateless, and a file someone uploads must never be able to act as part of the app.

## Decisions

1. **The browser talks to storage directly**, with links the API signs: one key, one exact size, a
   few minutes. The API never carries the bytes, so a slow upload does not hold it and it needs no
   long timeouts. The bucket needs a CORS rule, and the app's content security policy names the
   storage address. The one exception is the ZIP export, which streams through the API.
2. **A private bucket with the workspace id as prefix**, and `ew.files` under row-level security as
   the only way to a key.
3. **Checked after upload, from content.** The allowed types are a short list recognised by their
   first bytes. Nothing is served before it is checked.
4. **Images are always decoded and encoded again** by the worker, with `@napi-rs/image` (MIT). That
   removes location data and anything hidden in the file, and refuses oversized pictures before
   decoding. `sharp` was not possible: its libvips is LGPL, outside our licences.
5. **Deletions are queued in the transaction that causes them.** Storage has no transactions with
   Postgres; the queue makes storage follow, however often a worker stops.
6. **The value in the record repeats the file's name, type and size**, written by the server. They never
   change, and lists and exports need no join.
7. **`aws4fetch` (MIT, one small file) signs requests** instead of the AWS SDK and its hundred
   packages. We use seven plain S3 calls. `yazl` (MIT) writes the ZIP as a stream.
8. **SeaweedFS (Apache-2.0) for development and CI**; production uses a hosted bucket, so files do not
   depend on the server's disk. MinIO is AGPL.

## Consequences

- Any S3-compatible provider works if it supports signed PUT with a fixed length, CORS and
  CopyObject; the smoke test proves the calls against SeaweedFS.
- Files are not scanned for viruses. Documents are only ever sent as downloads.
- A database restored from an old backup can miss files deleted since, unless the off-site copy
  still has them; both are kept for the same number of days.
