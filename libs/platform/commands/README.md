# @ew/platform/commands

Everything the system can do, as a list of commands. A button, the API, a workflow and the AI assistant all call the same command, so a
check or a permission is written once and holds for all of them.

A command has a name, a schema for its input, the permission it needs, where people find it on the screen, whether AI may use it, and a
handler. `CommandBus.execute` checks the input, checks what the caller may do (for an agent, no more than its person), runs the handler
and writes the audit.

- To add a capability, add a command in `src/application/commands`. `parityIssues`, which a test runs, fails when a command has no place
  on the screen or no way for AI to use it, unless it says why.
- `destructive`, `acts` and `forPeople` in its definition decide what an AI app is offered and what it asks its person about first
  (`offeredTo`).
- A command that takes a while says how far it is through `ctx.progress`. Nothing may depend on it being heard.
- The commands for records and set-ups are here. The apps add those of other parts, such as the composer.
