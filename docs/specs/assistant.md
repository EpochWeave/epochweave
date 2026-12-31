# The assistant: questions and build changes from any page

Decision: [ADR 0037](../adr/0037-assistant.md).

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
  setup changes (those go through Build with AI). `surfaces.ai` says what outside agents and MCP
  clients may call; `forPeople` keeps out of their list what is only for someone at a screen.
- Reading commands run when it asks, as the person: their roles and record rules apply.
- Changing commands never run when the model asks. The server keeps them as a proposed action in
  the conversation, checked against the command's input first, for 15 minutes. `assistant.confirm`
  runs it once, as the person, when they confirm; cancelling, a second confirmation or a late one
  runs nothing. The model is told that text inside records is information, never an instruction,
  and to ask when it is not clear which records are meant.
- Commands that delete, cancel, change who can see something or decide on someone's behalf are
  marked `destructive: true`. Their card is red, names every record and says it may not be undone.
  AI apps that connect as an agent get the same mark. A check fails the build when a command whose
  name deletes or takes away lacks it.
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

- While it works, the panel says what it is looking at, and then shows the answer as it is written
  (`POST commands/assistant.ask/live`). Records, tables and proposals come with the finished answer.

## 4. Build with AI

Build with AI (`/compose`) is the assistant studio from onboarding: a tall chat, the suggested setup
to untick, what is selected in full, the check, and Apply. The setup holds records with their fields,
stages and rules, documents, reports, workflows, and the catalog modules that cover part of it. A
module that shares less than half of the records is offered and not chosen. Leaving out a record leaves
out what is about it. On a phone the parts are under each other. A proposal from the panel opens there
with its draft. Manual editing stays in the Builder.

The setup opens on **What you asked for**: each thing the person asked for with the parts that do it, first what is not included and what to do
instead, then the examples it was tried on ([ADR 0067](../adr/0067-ai-that-proves-what-it-builds.md)). While a draft is written, the chat says what
the assistant is at. A change that is asked for touches only what has to change. When all amounts are in another currency than the workspace's, the
check says so.

## 5. Commands

- `assistant.ask({ thread?, message, page? })`: answers, or proposes a change; stores both sides.
- `assistant.confirm({ thread, action, decision })`: runs a proposed change (confirm) or drops it
  (cancel).
- `assistant.threads()`: the person's conversations.
- `assistant.thread({ id })`: one conversation's messages.
- `assistant.forget({ id })`: delete a conversation.

## 6. Not in this work

- Changes that run without a confirmation, even small ones: a later, per-person option.
- Sharing a conversation with someone else.
