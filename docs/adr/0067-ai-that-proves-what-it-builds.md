# 0067. AI that builds from every block and proves what it built, and parts that follow their whole

Date: 2026-12-31. Status: accepted. Extends ADR 0016, ADR 0048, ADR 0049 and ADR 0066.

## Context

Whole systems were built the way a client would ask for them, once by an AI app through MCP and once by Build with AI, and then used with amounts
worked out by hand. Designs that passed all their own examples were still wrong in use:

- Two people sold the last parts at the same moment and stock went below nothing: the rule stood on the sale, and read the stock.
- A hire was extended and kept its old price: a line cannot read the record it is part of, so the design copied the days once.
- The model worked around blocks the platform has and nobody had told it about: things that can run out, numbers, locked stages, moves for one
  role.
- Two totals of one record that called their sums by the same name got the same amount.
- An AI app was told nothing about how to build, and a refusal did not say why.

## Decision

**A blueprint can use every block that keeps a record right.** Limits over a period, numbers the system gives, values nobody else may have,
starting values, reminders, photos and files, stages that lock with what stays open, and moves for some roles. A limit may be one of each, such as a
room or a stylist, without a field that says so.

**A design says what was asked for, and what does it.** Each requirement names the parts that do it, or says what is missing and what to do instead.
People see this list first in Build with AI, before anything is added.

**Plain code reviews the design, as an engineer reviews another's.** It finds rules that no example shows refusing anything, amounts that no example
checks, requirements met by something that is not there, rules in a place where they cannot hold, and copies that go stale. These are remarks and stop
nothing. The model gets them once with everything that failed, and an AI app gets them from the preview.

**A design is written in two parts, and corrected in small ones.** Records and rules come first and are checked; documents, reports, workflows and
examples build on them. A correction, and a change that people ask for, says only what changes, so everything else stays exactly as it was. An answer
that keeps arriving may take ten minutes; one that falls silent is given up on after three.

**A rule about what other records add up to is held against those records too** (ADR 0065) whenever a design has one.

**A calculated field may read the record that its own is part of**: `[Pieces] * [Price] * [Hire.Days]`. When that record changes, its parts are worked
out again in the same save, then everything above them. Only the `parent` link is followed: a line has one order, while a customer may have a hundred
thousand. For other links a value is still copied (ADR 0050). The model names the links it
`follows`; one written by hand, as in the accounting module, reads without following. Before a part is done being saved, its whole is held and read once more, so a change made
at the same moment is not missed. The Builder offers these fields beside the record's own.

**AI apps are told how to work here when they connect**, and `composer.guide` gives them the text the model gets. `metadata.resolved` can be asked for in
brief or for one object, `metadata.schema` says how a component is written, and a refusal comes with its reasons.

**What a new record starts with is filled in by the server**, not only by the form, so it holds for AI apps, workflows and imports.

## Consequences

- Changing a record with many parts works each of them out in the same save. Hundreds are fine; a record with tens of thousands of parts would be slow to
  change.
- Who changes a record at the moment one of its parts is saved is asked to reload, as before.
- A design takes the model several minutes and between US$0.30 and US$0.70. The screen says what it is at.
- A price that is copied to a line can still be typed over. A field that only the system fills in, once, does not exist yet.
- The review knows the mistakes it was taught. A design should still be tried with the client's own amounts.
