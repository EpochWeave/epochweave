# WP-47: files and photos

Status: implemented with the package. Review pending: tenant isolation, permissions, and what is
kept and deleted. Decision: ADR 0046.

A record can hold files and photos: a signed delivery note, pictures of a damaged tent. The files
live in S3-compatible object storage; the database keeps what each file is and which record holds it.

## Fields

Two field types, `file` and `image`, each holding several files (`maxFiles`, 10 unless set, at most 20).
The value is a list the server writes: `[{ "id", "name", "type", "size" }]`. Someone saving a record
sends `[{ "id" }]`; the rest comes from the upload. Formulas, filters, groups and spreadsheet imports
do not read them.

## An upload

1. `files.start` `{ object, field, record?, name, size }`: checks the field, the right to create or
   change the record, the count and the size, and answers with a link that accepts exactly that many
   bytes of one key for 15 minutes.
2. The browser sends the bytes straight to storage, with progress. On a weak connection it tries
   again; the link stays valid.
3. `files.finish` `{ id }`: the server reads the stored size and the first bytes, and decides what the
   file is **from its content**. Something not allowed is deleted and refused.
4. For an image, the worker turns it upright, writes it again without any metadata (location, camera,
   time) and makes a preview of at most 480 px. Until then nobody can open it, its uploader
   included.
5. Saving the record attaches the file, in the record's own transaction. A file belongs to one field
   of one record.

## What is allowed

| Kind      | Types                                                                                       |
| --------- | ------------------------------------------------------------------------------------------- |
| Images    | JPEG, PNG, WebP, up to 40 megapixels. An iPhone sends its photos as JPEG when asked for one |
| Documents | PDF; Word, Excel and PowerPoint (`.docx`, `.xlsx`, `.pptx`, without macros); text and CSV   |

25 MB per file. HTML, SVG, scripts, programs, archives and old Office files are refused, whatever
their name says.

## Opening a file

`files.links` `{ object, records }` answers with links for every file of those records (at most 100
records), for records the person may read. A link is signed, names one key, and works for
5 to 10 minutes: within five minutes the same link is given again, so a browser does not load a picture twice.

- Links lead to the storage's own address, never the app's, so a file cannot run as a page of the app.
- Documents are sent as downloads. Only images made by the worker are shown in the page.

## Permissions

Access follows the record: who may read it may open its files, who may change it may add and remove
them. An upload not yet attached belongs to the person who made it: only they can finish or attach it.

## Where files live, and when they go

`<workspace id>/<file id>/<original | preview | upload>` in one private bucket. Row-level security
covers `ew.files`, and every key is built from the workspace of the caller, never from input.

| When                                  | Then                                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------- |
| A file is taken off a record          | Its row goes in the same transaction, and its deletion from storage is queued |
| A record is deleted                   | Nobody can open its files. They stay, because the record can be restored      |
| Sample data is removed                | Its files are deleted: those records cannot be restored                       |
| A workspace is deleted                | Everything under its prefix is queued for deletion in the same transaction    |
| An upload is not attached in 24 hours | The worker deletes it                                                         |
| A record write fails                  | The upload stays unattached, and goes after 24 hours                          |

Deletions are a queue in Postgres (`ew.file_removals`). The worker empties a prefix, then removes
the entry, and tries again if it stops half way.

## Copies

- **Export:** Settings > Data and deletion > Files downloads one ZIP with every file, in a folder per
  object and record. The JSON export names each file as before.
- **Sandbox with records:** the worker copies each file into the sandbox's own prefix. Nothing is
  shared, so deleting on one side never affects the other.
- **Sample data:** a value `{ "$file": "samples/tent.jpg" }` names a file in the module's package. It is
  stored like an upload.
- **Backup:** the nightly job copies new files to the off-site storage, then backs up the database,
  then mirrors deletions. Deleted files are kept there as long as the database backups. Restoring
  brings back the files the restored database names and storage no longer has.

## Failure cases

| Case                                      | Result                                                                       |
| ----------------------------------------- | ---------------------------------------------------------------------------- |
| No storage is configured                  | File fields say so; everything else works. Production does not start without |
| The connection drops during an upload     | Three more tries by itself, then a Retry button; the form keeps its values   |
| More bytes than announced, or another key | Storage refuses: size and key are part of the signature                      |
| A picture is damaged or too large         | Marked as unreadable; the form says so and it can be removed                 |
| The worker stops while processing         | Another starts it again; it writes the same keys                             |
| Storage is down when a file is removed    | The record saves; the deletion waits in the queue                            |

## Acceptance tests

1. Upload, finish, save, open: for a document and a photo, through real S3.
2. A photo with a location comes out upright and without it, with a preview.
3. Content decides the type: a page named `photo.jpg` is refused and deleted; so are a zip, an SVG,
   a macro document and a program.
4. Too large, too many, the wrong field, someone else's upload, a file of another record: refused.
5. One workspace can neither attach, finish nor open another's file, and its links stay in its prefix.
6. Someone who may not read the record gets no link; a deleted record gives none; a restored one does.
7. Removing a file, removing sample data, deleting a workspace and an abandoned upload each empty
   storage; a failure half way is finished by the next run.
8. A sandbox gets its own copies. The ZIP export holds every file. Sample data with a photo loads.
9. In the browser: add a photo on a phone, with progress, a dropped connection and a retry.
10. In the smoke test: files survive a backup and restore.
