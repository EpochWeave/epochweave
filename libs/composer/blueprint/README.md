# @ew/composer/blueprint

The design of a business system in plain words, and the step that turns it into a real set-up.

A **blueprint** lists objects, fields, calculated amounts, stages, rules, documents, reports, workflows and examples the way a person
would say them. The AI writes it, a person reads and
edits it, and `compileBlueprint` turns it into a change set with ordinary code. The AI therefore never writes a set-up directly. What
cannot be compiled is reported as a problem, never guessed.

- `compile.ts` makes the objects, and `rules.ts` their checks. `calculations.ts`, `documents.ts`, `reports.ts` and `workflows.ts` make the
  rest, with the same contracts as the Builder.
- `limits.ts` and `roles.ts` make what can run out and who may make a move.
- `changes.ts` puts a change into a blueprint and leaves the rest as it was.
- `setup.ts` finds what a name stands for, in the blueprint or in the workspace.
- `formulas.ts` puts a formula as people write it in the engine's terms.

Why it works this way: [ADR 0016](../../../docs/adr/0016-ai-composer.md),
[ADR 0066](../../../docs/adr/0066-ai-that-builds-more-and-agents-that-are-offered-less.md).
