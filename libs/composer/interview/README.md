# @ew/composer/interview

"Build with AI" and the assistant, as commands.

- **Build with AI** (`composerCommands`): `composer.interview` asks questions with suggested answers, `draft` and `revise` let the model
  write the blueprint, `preview` compiles it, checks it and runs its examples in memory, and `apply` applies it as a change made by AI.
  A draft that does not pass goes back to the model once with what was found.
- **The assistant**: answers questions with the reading rights of the person who asks, and proposes changes as cards that run only when
  that person confirms.

The prompts have a version. Raise it when you change one, and judge the change with [composer-evals](../../../apps/composer-evals/README.md).

Decisions: [ADR 0016](../../../docs/adr/0016-ai-composer.md), [ADR 0037](../../../docs/adr/0037-assistant.md).
