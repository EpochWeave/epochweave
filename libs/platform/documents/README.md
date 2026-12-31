# @ew/platform/documents

Quotes, invoices, receipts and other papers of a record, as PDF.

A document is described as data: which fields, which lists of linked records, which totals, in which stages. `DocumentService` checks
that the person may read the record, writes the values the way people read them, and gives the finished text to `drawPdf`, which only
draws. The preview in the Builder uses the same text, so it cannot differ from the PDF.

How a layout is described: [docs/specs/documents.md](../../../docs/specs/documents.md). Decision:
[ADR 0047](../../../docs/adr/0047-branded-documents.md).
