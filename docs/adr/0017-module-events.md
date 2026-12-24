# 0017. Module event contracts: typed events declared as data

Status: Accepted, approved by the owner on 2026-12-24. Date: 2026-12-24.

## Context

Modules need to tell the rest of a workspace that something happened ("an order was placed", "a
payslip was approved") so workspaces and other modules can react without reaching into the
module's internals. Partner modules ship no server code (ADR 0004), so publishing cannot depend on
TypeScript, and a workspace must not be able to fake a module's events.

## Decision

- A module's manifest declares the events it publishes as data: a name, a version and the payload
  fields with engine value types (text, number, bool, date, datetime, money). The full type is
  `<module key>.<name>`; a version's meaning never changes, a breaking change is a new version. It
  also lists the events of modules it requires that it listens to; install refuses a module that
  listens to an event no installed module publishes, or to one of a module it does not require.
- The platform builds each declaration into a bus contract (exactly the declared fields, each of
  its type or empty) and registers every event any registry module declares. Two declarations of
  one type and version with different payloads stop the server: the registry is broken.
- A module publishes with a `publishEvent` workflow step in its own workflows. The change pipeline
  refuses the step in any workflow that the declaring module does not define, checks each payload
  formula against the declared type, and the engine checks ownership again when the step runs. The
  event goes to the outbox like record events (written once per step, even on replay) and carries
  the run's actor, so loop limits and "a run does only what its person may" hold.
- Workspaces start workflows with a `moduleEvent` trigger naming `<module>.<name>@<version>`,
  with an optional condition; formulas see the payload as `event`, typed from the declaration.
- Official modules' server code will publish through the same contracts when module services run
  in the platform; until then the workflow step is the only way, for every tier.

## Consequences

Events are part of a module's public contract, reviewed with it, and readable by the composer and
the workflow editor without running module code. Payloads hold values, not records: a listener
that needs more reads records through ordinary steps, with its own access.
