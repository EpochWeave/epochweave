# Branded documents (quotes, invoices, receipts)

Decisions: [ADR 0047](../adr/0047-branded-documents.md), and [ADR 0063](../adr/0063-checks-documents-and-reports-that-fit-the-work.md)
for several tables on one document. Code: `libs/platform/documents`.

A record becomes a PDF with the business's logo: a quote, an invoice, a receipt, a delivery note. It
is downloaded from the record, or attached to an email a workflow sends.

## A layout is data

A `document` component describes one document of one object. It changes through the change pipeline,
like any other part of the setup, from the Builder or a module.

| Part         | What it prints                                                                        |
| ------------ | ------------------------------------------------------------------------------------- |
| `name`       | Its name in menus ("Quote"), and the heading unless `heading` is set                  |
| `stages`     | The stages it is offered in, such as a receipt only once paid. Every stage unless set |
| `party`      | Who it is for: a linked record, by its name, and some of its fields under it          |
| `fields`     | Details with their labels, such as dates and references                               |
| `lines`      | A table of the records that are part of this one: which columns, in the order entered |
| `totals`     | Amounts of the record under the table; the last one stands out                        |
| `notes`      | Fixed text (terms) or a text field of the record                                      |
| `signatures` | Up to three lines to sign, such as "Received by"                                      |
| `footer`     | One line at the bottom of every page                                                  |

`party` and `fields` may follow links: `booking.customer` is the customer of the payment's booking.
The top always shows the logo, the business's name, address, contacts and tax number from
Settings > General, and the record's own number. The business's colour is used for the rule and
the heading.

## Amounts

Every amount and number is a stored value, formatted. The document adds nothing up. A total that is
wrong on a document is wrong in the record. An amount stored with more digits than its currency has
is printed with all of them, never rounded.

## Making one

`documents.render` `{ document, id }` answers with a file name and the PDF (base64). `documents.preview`
does the same for a layout that is not saved yet, for people who manage the setup.

- The record is read when it is asked for; nothing is stored.
- A workflow's `sendEmail` step can name up to five `attachments`, each a document and a record. They
  are made when the email is sent, with the rights of the person the workflow runs as.

## Permissions

- You may make a document of a record you may read.
- A document is whole or refused. When it names a linked record, or has lines, that you may not read,
  the answer says which; it never leaves a line out without saying so.

## Limits

500 lines; 20 details; 8 columns; 10 totals; 5 notes of 2,000 characters. Letters: Latin, Greek and
Cyrillic with every accent. Other scripts (Arabic, Chinese) and emoji are printed as an empty box.

The renderer gets text, numbers and the logo's bytes. It has no way to fetch an address, and nothing in
a layout or record is read as a link, an image or a file.

## Failure cases

| Case                                                      | Result                                            |
| --------------------------------------------------------- | ------------------------------------------------- |
| A layout names a field, object or stage that is not there | The pipeline refuses the change and says what     |
| A field a layout uses is removed                          | The same: change the layout first                 |
| The record is not in one of the document's stages         | Refused with the stages it needs                  |
| More than 500 lines                                       | Refused, saying so                                |
| The logo cannot be read                                   | The business's name is printed in its place       |
| A document cannot be made for an email                    | The step fails with the reason; no email goes out |

## Acceptance tests

1. A quote with a customer, lines and totals: the text in the PDF is the stored values, formatted as
   the workspace asks, with accents.
2. 120 lines take several pages; each repeats the column headings, and no line is split or lost.
3. A receipt that follows two links and has no lines; a delivery note with signatures.
4. An amount with four decimals prints all four. A wrong stored total prints as stored.
5. Refused: a record, party or line the person may not read; another workspace; the wrong stage.
6. The pipeline refuses a layout with unknown parts, and removing a field it uses. Rollback works.
7. A web address in a name or note is printed as text and nothing is fetched.
8. A workflow emails a document; the attachment is the same PDF. A refused one sends nothing.
9. In the browser: make a layout in the Builder, preview it, and download the document from a record.
