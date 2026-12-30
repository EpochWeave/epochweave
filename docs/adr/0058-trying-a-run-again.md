# 0058. A failed workflow run goes on from where it stopped

Date: 2026-12-29. Status: accepted (WP-62, asked for by the owner), pending human review.

## Context

A run that failed was finished. Whoever saw it had to do the rest by hand, or start the workflow again and have it repeat what
was done: a second record, a second email.

## Decisions

1. **Trying again wakes the same run.** Its journal says what is done, so it goes on at the step that failed; finished steps, the
   branch it took and the items of a list it had done are kept.
2. **It goes on with the workflow as it is now** when that starts from the same kind of record and still has every finished step
   with the same type. That is what makes putting a mistake right useful. Otherwise it keeps the steps it started with.
3. **It still acts for the person it acted for.** Who tried it again is kept in its journal (`#again`) and gives no rights.
4. **An approval that nobody answered in time is asked again**, with as long to answer as before.
5. Whoever started the run, or may change workflows, can try it again: the same people who can cancel one. Only a person or an
   agent acting for one does; the platform never does so by itself beyond its own retries.

## Consequences

- The step that failed may have reached the other service before it failed, such as a payment that timed out. It is sent again with
  the same key, so a service that keeps keys does it once. One that does not may do it twice.
- The run sees its record as it was when it started; steps that change records read them fresh.
- A step added before the ones that were finished is done when the run goes on, after them.
