# @ew/platform/files

Files and photos on records.

1. The browser asks for a place, and gets a link that takes exactly one file of that size for 15 minutes.
2. It sends the file straight to storage, not through the API.
3. The server looks at the content, not the name, to decide what the file is. Programs, scripts and web pages are refused. Photos lose
   their location.
4. When the record is saved, the file belongs to it. What was never saved is deleted later.

The database decides who may see a file; storage is private and each workspace has its own folder. Everything goes through `FileService`.

More: [docs/specs/files.md](../../../docs/specs/files.md), [ADR 0046](../../../docs/adr/0046-files.md).
