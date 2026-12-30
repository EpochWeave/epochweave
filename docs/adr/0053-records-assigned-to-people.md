# 0053. A record is assigned with a field that names a person

Date: 2026-12-29. Status: accepted (WP-57, asked for by the owner), pending human review.

## Context

Clients give work to someone: a job to a cleaner, a lead to a seller. There was no field for a person of the workspace. A first
version also gave whoever was chosen the rights of the record's maker, and a page of their work. The owner found that more than
was needed: assigning is attaching a record to a user.

## Decisions

1. **A field type `person`** holds the account of someone of the workspace. It is added, named, required, hidden and shown like
   any field, and an object can have several. The platform checks on every save that the person belongs to the workspace. When they
   leave, the record keeps them as "Someone who left".
2. **It gives no rights.** Who may see and change a record is up to their role and to sharing, as before.
3. **`@me` in a filter** is whoever asks, so one saved view of "my jobs" serves everybody.

## Consequences

- A role that sees only its own records does not see one that is assigned to its holder and made by somebody else. Give the role
  "All", or share the record.
- Whoever is named is told about it (ADR 0054), if they may read the record.
- Build with AI does not offer the type yet: its questions and scores were set without it.
