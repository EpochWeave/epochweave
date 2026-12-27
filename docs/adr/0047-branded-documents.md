# 0047. Documents are data, rendered to PDF by pdfmake in the server

Date: 2026-12-27. Status: accepted, pending human review (WP-48).

## Context

Clients need quotes, invoices, receipts and delivery notes that look like theirs. Until now a record
could only be printed from the browser.

## Choosing the renderer

Measured on this machine (Node 24, one A4 table with an embedded font, after a first run):

|                        | pdfkit 0.21.0 | pdfmake 0.3.16         | @react-pdf/renderer 4.9.2 |
| ---------------------- | ------------- | ---------------------- | ------------------------- |
| Licence                | MIT           | MIT (one BlueOak part) | MIT                       |
| Installed size         | 12 MB         | 24 MB                  | 27 MB                     |
| Packages               | 12            | 16                     | 57                        |
| 20 lines               | 26 ms         | 31 ms                  | 48 ms                     |
| 500 lines              | 66 ms         | 148 ms                 | 750 ms                    |
| Peak memory, 500 lines | 129 MB        | 181 MB                 | 240 MB                    |
| Repeated headings      | own code      | built in               | by position on the page   |

A headless browser was not measured: it adds hundreds of megabytes to the image and a process that can
reach the network.

**pdfmake.** It is pdfkit with the parts we would otherwise write: tables that break across pages with
repeated headings, "page 1 of 3", and measuring text.

## Decisions

1. **A `document` component describes the parts, not the drawing.** Every document has the same good
   arrangement, so a layout is short, cannot be broken, and can be drawn better later without changing
   clients' layouts. Free positioning can come when a client needs it.
2. **Roboto 2.137, from `roboto-fontface` (Apache-2.0)**, is put into every document. The newer Roboto
   inside pdfmake is under the SIL Open Font Licence, which is not on our list, so it is not used.
3. **The renderer gets finished text.** Reading and formatting happen first, in code that does not know
   about PDF. The renderer cannot calculate, look anything up or fetch.
4. **The same formatting code as the screen** (`@ew/shared/contracts`), moved out of the web app, so a
   document and the page beside it show the same amount.
5. **Made when asked for, in the API.** Documents of ordinary length take tens of milliseconds. Nothing
   is stored, so nothing has to be kept in step or cleaned up. The longest allowed (500 lines) keeps
   its server busy for about a quarter of a second; a queue would cost every short one more than that.
6. **Whole or refused**: a document never silently leaves out what its reader may not see.

## Consequences

- A document can differ from one made earlier, because the record changed. Keep the sent one by
  attaching it to a file field when that matters.
- Adding a script such as Arabic means adding a font.
