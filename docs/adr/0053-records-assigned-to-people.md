# 0053. A record can be assigned to people, who then have its maker's rights

Date: 2026-12-29. Status: accepted (WP-57, asked for by the owner), pending human review.

## Context

Clients give work to someone: a job to a cleaner, a lead to a seller. There was no field for a person of the workspace, and a
role that sees "their own" records meant only the ones they had typed in themselves.

## Decisions

1. **A field type `person`** holds the account of someone of the workspace. The platform checks on every save that they belong to
   it. When they leave, the record keeps them as "Someone who left".
2. **`assigns: true` on that field gives the one chosen the rights of the record's maker.** So a role with read and update of its
   own records works on what is assigned to it. Without it the field only names someone ("Checked by"). The Builder ticks it for a
   new field and says what it does.
3. **The right follows the value.** It is worked out from the record at each check, in lists, counts, search and reports as in
   single reads, and never stored beside it, so it cannot be stale. The permission store's model is unchanged: the person is
   passed as the record's owner, like its maker.
4. **`@me` in a filter** is whoever asks, so one saved view of "my jobs" serves everybody. **My work** lists what is assigned to
   you and not in a final stage, of every kind of record.

## Consequences

- Whoever may change a record may assign it, and so let someone else in. Whoever may create one may do the same with theirs.
- Someone with rights on their own records can lose sight of one by assigning it away, unless they made it.
- Build with AI does not offer the type yet: its questions and scores were set without it.
