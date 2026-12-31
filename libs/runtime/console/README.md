# @ew/runtime/console

What staff can do in the operator console: look after clients and accounts, connectors and interfaces, switch parts of the platform on
and off, announce something, and see its health.

Every change asks for a reason and is written to the staff log in the same transaction. Staff cannot see inside a workspace unless its
owner allows it. `apps/admin-api` uses all of it; the platform itself only reads the switches and announcements.

Decisions: [ADR 0031](../../../docs/adr/0031-operator-console.md),
[ADR 0034](../../../docs/adr/0034-console-operations-and-workspace-lifecycle.md).
