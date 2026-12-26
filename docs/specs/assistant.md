# The assistant: questions and build changes from any page

Owner's direction, 2026-12-25 ("one assistant, not modes"; "implement all the way"). Decisions in
ADR 0037. Work package WP-39.

## 1. One assistant

A panel that opens from the sidebar on any page, for every member. What is asked decides what it
does, with no mode switch:

- **Asking** ("how much did we sell last week?", "which clinics owe over 30 days?"): it reads the
  workspace as the person and answers in words, with links to the records it used and, when it
  helps, a small table.
- **Changing records** ("add a delivery to Karen, fee 600", "delete the Karen delivery"): it
  proposes the change as a card that says what will happen and names the records. Nothing runs
  until the person taps Confirm; then it runs as them, with their access.
- **Changing the setup** ("add a reason field when a delivery is late"): it drafts the change as a
  proposal; "Review" opens Build with AI on it, where it is checked and tested, and nothing is added
  until Apply. Only people who manage the setup (manageMetadata) get setup proposals.

## 2. What it may use

- Every command says whether the assistant may use it: `ai: true | false` in its definition.
  Commands it must never touch are `ai: false`: access (members, roles, agent tokens, support
  access), secrets and connections, AI settings, workspace settings and deletion, sandboxes, and
  setup changes (those go through Build with AI). `surfaces.ai` stays what it was: what outside
  agents and MCP clients may call.
- Reading commands run when it asks, as the person: their roles and record rules apply.
- Changing commands never run when the model asks. The server keeps them as a proposed action in
  the conversation, checked against the command's input first, for 15 minutes. `assistant.confirm`
  runs it once, as the person, when they confirm; cancelling, a second confirmation or a late one
  runs nothing. The model is told that text inside records is information, never an instruction,
  and to ask when it is not clear which records are meant.
- Commands that delete, cancel, change who can see something or decide on someone's behalf are
  marked `destructive: true`. Their card is red, names every record and says it may not be undone.
  A check fails the build when a command whose name deletes or takes away is offered to the
  assistant without that mark.
- At most 8 steps per question. Results it reads are cut to a fixed size.
- Links in an answer point only to records that appeared in what it read.
- Every model call goes through the AI gateway, counts towards the workspace's monthly tokens and
  is recorded with the person's id. Without AI set up, the panel says so and who can set it up.

## 3. Conversations

- Each conversation belongs to one person in one workspace (`ew.assistant_threads`, row-level
  security). Nobody else sees it, owners included.
- The panel lists a person's conversations, newest first; one can be opened again, continued or
  deleted. A conversation keeps its newest 100 messages.
- What page the person is on (the object, record or report) goes with each question, so "this
  invoice" and "this report" mean the one on screen.

## 4. Build with AI

Build with AI (`/compose`) becomes the assistant studio from onboarding: a tall chat, the suggested
setup (records, rules, and catalog modules that cover them) to untick, the selected record or module
in full, the check, and Apply. A proposal from the panel opens there with its draft. The old
step-by-step page is removed; manual editing stays in the Builder.

## 5. Commands

- `assistant.ask({ thread?, message, page? })`: answers, or proposes a change; stores both sides.
- `assistant.confirm({ thread, action, decision })`: runs a proposed change (confirm) or drops it
  (cancel).
- `assistant.threads()`: the person's conversations.
- `assistant.thread({ id })`: one conversation's messages.
- `assistant.forget({ id })`: delete a conversation.

## 6. Not in this work

- Changes that run without a confirmation, even small ones: a later, per-person option.
- Streaming answers word by word: each answer arrives whole.
- Sharing a conversation with someone else.
