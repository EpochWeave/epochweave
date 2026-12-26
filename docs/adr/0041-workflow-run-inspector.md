# 0041. Workflow runs are inspected on the canvas: each step's status, input and output

Date: 2026-12-26. Status: accepted (owner's direction 2026-12-26: debug runs the way the reference
CRM does; successful steps green, failed red, pending yellow; see the input and output of each).

## Context

A run kept the workflow as it ran (`definition`), its trigger, and a journal of each step's
output. The editor marked steps on today's canvas with small badges, and showed nothing of what a
step was given, what it gave, or why it failed. The reference CRM keeps, per step, a status and
its result or error, draws the run's own copy of the workflow with each step coloured by status,
and opens a step in a side panel with tabs for its settings, its input (the trigger and earlier
steps' results it could use) and its output.

## Decisions

1. **The journal keeps what a step was given and how it ended.** Each entry gains `input` (the
   step's settings with formulas worked out, recorded before it acts, capped at 64 KB),
   `error` (code, message and details) and `started_at`. A step that ends a run in failure gets a
   `failed` entry, also when retries run out.
2. **Statuses.** Done is a success (green); started or waiting is pending (yellow); failed is red;
   a step the run never reached is not started (grey), or skipped when the run finished without it
   (a branch not taken). A branch or loop takes the worst status of the steps inside it.
3. **The run view.** Choosing a run draws the run's own copy of the workflow, read-only, steps
   coloured by status, with a bar saying when it ran, how it ended, and a way back to editing. Its
   address can be shared (`?run=`). A step opens with three tabs: **Step** (what it does),
   **Input** (what it was given, then what it could use: the trigger and earlier steps' outputs)
   and **Output** (what it gave, or the error). Steps inside branches and loops are listed under
   their block, each loop pass on its own. Running and waiting runs refresh on their own.

## Consequences

- Inputs are as visible as outputs already were, to the same people (members see their own runs;
  people who see all runs see all). A workflow's settings already show what a step sends, so this
  adds the worked-out values, not secrets: connection keys are applied by the connector runtime
  and never pass through a step's input.
- Older runs have outputs but no inputs or errors per step; the view says so.
