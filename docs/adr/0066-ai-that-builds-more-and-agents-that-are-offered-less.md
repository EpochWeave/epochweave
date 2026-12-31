# 0066. AI that builds more, and agents that are offered less

Date: 2026-12-31. Status: accepted. Extends ADR 0008, ADR 0016, ADR 0037 and ADR 0038.

## Context

Build with AI made records, stages and rules. Totals, the invoice, the report and the reminder were still made by hand afterwards, although
people name them in the same breath. An AI app that connects with an agent's key was given all 148 tools, about 43,000 tokens to read, also
when its role could only look, and nothing told it which tools delete. An answer of the assistant arrived whole, after a silence. The AI step
of a workflow could write a text and nothing else.

## Decision

**The blueprint also says amounts, documents, reports and workflows, in people's words.** Plain code turns each into the metadata that the
Builder makes: a calculated field is the same model, a document the same layout. What a blueprint names and is not there is a problem in
words, never a guess. The model writes formulas over names in brackets, `[Quantity] * [Unit price]`, the way people write them in a
spreadsheet; the compiler puts them in the engine's stricter terms (0 beside an amount is an amount, ROUND takes decimals, days between
dates). Email and messages need an account of the client, so the model leaves them out and says so.

**Examples run with the amounts.** A scenario that adds a line sees the total of its order change, as a save would do it.

**A draft that does not pass the checks goes back to the model once**, with what they found, before anyone sees it. The better of the two is
kept. A second try costs about ten US cents; a person finding it out costs more.

**An agent is offered the tools its role can use.** A command says what it needs and, where it does one thing to records, which. What is only
for someone at a screen (their own layout and sign-ins, secrets, keys) is not offered at all. A viewer gets about 55 tools in 10,000 tokens.
The list is a menu and not the protection: every call checks access as before, so a command that was left out can still be asked for by name.

**Every tool says whether it may delete or take away.** AI apps ask their person before they run one that does. A test fails when a command
with such a name lacks the mark, whether or not the assistant may use it.

**A command may say how far it is.** `POST commands/<name>/live` passes that on, one line of JSON each, and ends with the result or the
error. The assistant says what it looks at and then its words as the model writes them.

**An AI step can answer questions about its data**: a text, a number, a date, yes or no, or one of some choices, which can be those of a
field. Later steps use each answer like any value. What the data does not say is empty.

**An answer that was cut off gets twice the room once**, up to a limit. Asking for the same again would be cut off, and paid for, again.

## Consequences

- A person who may change one record that was shared with them, and nothing else, does not find "change a record" in an AI app's list.
- Reports and lists made by AI use the simple shapes. Statements, pivots and conditions on several measures are made in the Builder.
- A scheduled workflow made by AI compares days with dates, not with a date and time, and takes at most 100 records a run.
- New fields that AI adds to a record that exists are never required: the records that are there would no longer save.
- Signing in from an AI app (OAuth) is still not built.
