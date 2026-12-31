# 0064. Workflows of a workspace run in a lane of their own, and old events are deleted

Date: 2026-12-31. Status: accepted, pending human review (WP-70). Extends ADR 0012 and ADR 0052.

## Context

A worker took twenty due runs, whoever they were of, and did them one after another. One slow run, such as a request to a service that
does not answer, held up every other workspace. The hold on the later runs could end before their turn, and then a second worker could
start the same run. With two workers, runs of one workspace could also go side by side, and two that look for a record and make it when it
is not there could both make it.

Delivered events, what was handled of them, and expired sign-in steps were never deleted.

## Decision

**A lane for each workspace.** Its runs go in their order, one at a time, in one worker at a time. Lanes go side by side, eight in a worker
unless `WORKFLOW_LANES` says otherwise. A workspace gives way after twenty runs. Runs are taken under one advisory lock, so that workers
see each other's lanes.

**A hold is kept while the work goes on.** It is renewed every half minute, for the run and those behind it. A run is looked at again when
its turn comes: one that was cancelled, or whose hold was lost, is left alone. A worker that stops sees its lanes through first.

**One workspace that fails does not stop the rest.** Jobs that go through all workspaces (schedules, reminders, syncs of triggers, polls
of connected services, deletions) give each its turn and throw the first failure at the end, so that it is still logged. The schedules of
a workspace whose setup does not load are tried again after five minutes.

**Housekeeping.** Every six hours the worker deletes, in batches, events that were delivered more than `KEEP_EVENTS_DAYS` ago (30 unless
set), what was handled of them, webhook deliveries of that age, and sign-in steps that ran out that long ago. An event whose delivery
failed stays. `ew_system` gets the right to delete from those three tables of the platform.

## Consequences

- A workspace with one long run waits for it. A run that waits for an answer, a time or a person gives its place up, so this is only for
  steps that work for long.
- More workers add lanes, not speed within one workspace.
- Records, the audit log, runs and notifications are never deleted by this. How long runs and notifications are kept is still open.
