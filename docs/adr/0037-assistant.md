# 0037. The assistant: one panel for questions and changes; changes run only when the person confirms

Date: 2026-12-25. Status: accepted, pending human review (owner's direction 2026-12-25, "one
assistant, not modes", "implement all the way"; spec: docs/specs/assistant.md).

## Context

People could build with AI on one page (Build with AI) and could ask nothing about their data
inside the app; only outside agents over MCP could read it. The owner wanted questions and setup
changes from one assistant, available on every page, without modes.

## Decisions

1. **One assistant; the request decides.** The model answers each step with one of: look up a
   command's input, run a command, answer, or propose a setup change. People never pick a mode.
2. **Steps are structured answers, not provider tool calls.** The AI gateway already asks for
   answers in a given shape and checks them, for every provider and the test fake. The loop sends
   the model's step and the command's result back as messages. No provider-specific tool calling is
   added, and the loop is bounded (8 steps).
3. **Each command says whether the assistant may use it; changes need the person's tap.** Command
   definitions gain `ai` (required) and `destructive`. Reads with `ai: true` run as the person
   through the same bus, so roles and record rules apply. A change the model asks for is never run:
   the server checks its input and keeps it as a proposed action in the conversation for 15
   minutes, and `assistant.confirm` runs it once, as the person, when they tap Confirm. The model
   saying "the person asked for it" is not trusted, because it can misread a request and because
   text inside records can carry instructions. Destructive commands get a red card naming every
   record, and a parity check refuses a deleting command offered without the mark.
4. **Proposals reuse the composer.** A setup change is drafted by `composer.draft` against the
   workspace's objects (it reuses what exists) and matched with catalog modules by
   `composer.suggestModules`. It is shown, checked, tested and applied in the Build with AI studio,
   the same screen onboarding uses, which replaces the old Build with AI page.
5. **Links only to what was read.** Record links in an answer are kept only when their id appeared
   in a command result of that answer, so a link can't point to an invented record.
6. **Conversations are private rows.** `ew.assistant_threads` holds one person's conversation in
   one workspace (messages as JSON, newest 100), under row-level security. Owners do not see other
   people's conversations.

## Consequences

- Answers are as good as the commands: a question no read command can answer gets "I can't find
  that", not a guess.
- Each question can take several model calls; they count towards the workspace's monthly tokens.
- Every change costs the person one tap; changes without confirmation, even small ones, are left for a later per-person option.
