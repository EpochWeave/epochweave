# @ew/composer/interview

"Build with AI" and the assistant, as commands.

- **Build with AI** (`composerCommands`): `composer.interview` asks questions with suggested answers, `draft` writes the blueprint in two parts
  and `revise` changes only what is asked for, `preview` compiles it, checks it and runs its examples in memory, and `apply` applies it as a change made by AI.
  What does not pass, or is promised and not shown, goes back to the model, which answers with only what it changes. `guide` gives an AI app
  the same text on how to design.
- **The assistant**: answers questions with the reading rights of the person who asks, and proposes changes as cards that run only when
  that person confirms.

The prompts have a version. Raise it when you change one, and judge the change with [composer-evals](../../../apps/composer-evals/README.md).

Decisions: [ADR 0016](../../../docs/adr/0016-ai-composer.md), [ADR 0037](../../../docs/adr/0037-assistant.md),
[ADR 0067](../../../docs/adr/0067-ai-that-proves-what-it-builds.md).
