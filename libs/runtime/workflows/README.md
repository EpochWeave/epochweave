# @ew/runtime/workflows

Durable workflows on Postgres ([ADR 0012](../../../docs/adr/0012-workflows-on-postgres.md)).

- **Owner:** platform team
- **Tags:** scope:runtime, type:lib

- `WorkflowEngine.triggerHandlers()`: event handlers that start runs from record events (exactly
  once, in the inbox transaction), with trigger conditions as formulas.
- `WorkflowEngine.tick()`: run due runs (leased, so several workers can share the work). A run
  replays from its journal; finished steps are not repeated; creates are idempotent by derived id;
  updates and transitions are skipped when the record moved on.
- Steps: record create, update, transition and find; command; branch; iterator; delay; approval;
  form. Values may contain `{ "$formula": "..." }` evaluated by the logic engine with `record`,
  `before`, earlier step outputs, `item` and `today` in scope.
- `WorkflowEngine.startManually`, `.tasks` (`WorkflowTasks`: approvals and forms) and `.history` (`RunHistory`:
  runs, their steps, cancelling): used by the workflow commands.
- `WorkflowTriggers`: schedules (`fire`, five-field cron in a time zone) and signed webhooks
  (`receive`, secrets sealed with `@ew/platform/secrets`), kept in line with metadata by `sync`
  (after each change) and `heal` (worker).
- `WORKFLOW_MIGRATIONS`: runs, journal and tasks under row-level security.

The engine starts and picks up runs (`workflow-engine.ts`); `execution.ts` takes one run through its steps and
`journal.ts` remembers what is finished.
