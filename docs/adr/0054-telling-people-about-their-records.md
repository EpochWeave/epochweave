# 0054. People are told about records that concern them

Date: 2026-12-29. Status: accepted (WP-58, asked for by the owner), pending human review.

## Context

Only approvals reached the bell. A job given to a cleaner, a booking moved by the front desk, a record shared with someone, a
date coming near and a workflow that stopped with an error reached nobody unless they went looking.

## Decisions

1. **The platform tells people by itself** of: a record assigned to them; a record they made or are assigned that someone else
   moved to another stage; a record shared with them; a date with a reminder; and, for whoever may change workflows, a run that
   failed. For anything else a workflow has the step **Notify people**: roles, a person field of the record, or both.
2. **Nobody is told what they did, or about what they may not read.** Each line is written from the record as its reader may
   read it, through the same command the app uses, at the moment it is sent.
3. **A flood is one line.** While a line of the same kind and subject is unread and under an hour old, the next one updates it
   ("12 jobs are assigned to you"), and only the first is emailed. Sample data tells nobody.
4. **A date field says how many days before to remind** (`remind`). The worker sends reminders once a day per workspace, from 7
   in the morning of its time zone, to whoever the record is assigned to or else its maker. Records in a final stage and trial
   copies of a workspace are left out. More than three for one person become one line.
5. **Each person turns kinds off** in My preferences, and email for all of them. Approvals cannot be turned off: work waits on
   them.

## Consequences

- Record lines come from the event relay, so they arrive a moment after the save, exactly once per event even when a delivery is
  repeated; a repeat can only raise the count of a grouped line.
- What a workflow's message says is up to whoever builds it, as with its emails: it can name data its readers may not open.
- The worker reads each workspace's time zone when it checks for reminders, every ten minutes. With very many workspaces that
  wants the time zone kept beside the workspace.
- Text messages and WhatsApp still go through connectors, not this.
