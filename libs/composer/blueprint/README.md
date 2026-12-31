# @ew/composer/blueprint

The design of a business system in plain words, and the step that turns it into a real set-up.

A **blueprint** lists objects, fields, stages, rules and examples the way a person would say them. The AI writes it, a person reads and
edits it, and `compileBlueprint` turns it into a change set with ordinary code. The AI therefore never writes a set-up directly. What
cannot be compiled is reported as a problem, never guessed.

Why it works this way: [ADR 0016](../../../docs/adr/0016-ai-composer.md).
