# 0050. A field can take its value from the linked record, and keep it

Date: 2026-12-27. Status: accepted, pending human review (WP-51). Extends ADR 0019.

## Context

A line of a quote or an invoice starts with the price of the thing it names, may be changed by hand,
and must not move when the price list does. A calculated field cannot do that: it follows its source for
good and nobody can type in it.

## Decision

A field may say `fillFrom: "<link>.<field>"`. When a record is saved with the field left empty, or its
link now points elsewhere and the field was not typed in the same save, the value is copied from the
linked record, before rules and calculations run. From then on it is the record's own value.

Copying needs read rights on the linked record; without them the field stays empty and the usual rules
speak. The two fields must be of the same type, which the change pipeline checks.

## Consequences

- An empty value cannot be kept in such a field while its source has one.
- Changing the source never changes records that were already filled.
