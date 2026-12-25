# 0037. The assistant: one panel for questions and setup changes, read-only by construction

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
3. **Read-only by construction.** The assistant runs commands through the same bus as everyone,
   with the person's context, so roles and record rules apply. The server offers and runs only
   commands marked read-only and exposed to AI, minus `ai.*`, `composer.*`, `assistant.*` and
   secret-bearing ones. A request for any other command is answered as an error, never run.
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
- Changing records from the assistant needs a confirmation design and is left for later.
