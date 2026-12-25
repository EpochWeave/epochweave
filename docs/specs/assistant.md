# The assistant: questions and build changes from any page

Owner's direction, 2026-12-25 ("one assistant, not modes"; "implement all the way"). Decisions in
ADR 0037. Work package WP-39.

## 1. One assistant

A panel that opens from the sidebar on any page, for every member. It does two things, picked by
what is asked, with no mode switch:

- **Asking** ("how much did we sell last week?", "which clinics owe over 30 days?"): it reads the
  workspace as the person, with the same commands people and agents use, and answers in words, with
  links to the records it used and, when it helps, a small table. Nothing changes.
- **Changing the setup** ("add a reason field when a delivery is late"): it drafts the change and
  shows it as a proposal: the records, fields, stages and rules it adds or changes. "Review" opens
  Build with AI on that proposal, where it is checked and tested, and nothing is added until Apply.
  Only people who manage the workspace's setup (manageMetadata) get proposals; others are told who
  can make the change.

Changing records ("mark these deliveries delivered") is not in this work: the assistant says where
to do it.

## 2. What it may do

- It may run only read-only commands that are offered to AI agents, as the person asking: their
  roles and record access apply, so it sees exactly what they could see. It never runs a command
  that changes anything; the server refuses one even if the model asks.
- Commands that cost AI tokens, hold secrets or are about the assistant itself are not offered:
  `ai.*`, `composer.*`, `assistant.*`, and any command whose name mentions a secret.
- At most 8 steps per question (looking up a command's input, running one, answering). Results it
  reads are cut to a fixed size.
- Links in an answer point only to records that appeared in what it read; others are dropped, so it
  cannot link to records it made up.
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

- `assistant.ask({ thread?, message, page? })`: answers, or proposes; stores both sides.
- `assistant.threads()`: the person's conversations.
- `assistant.thread({ id })`: one conversation's messages.
- `assistant.forget({ id })`: delete a conversation.

## 6. Not in this work

- Changing records from the assistant, even with confirmation.
- Streaming answers word by word: each answer arrives whole.
- Sharing a conversation with someone else.
