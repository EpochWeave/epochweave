# 0065. A check can hold against other records too

Date: 2026-12-31. Status: accepted, pending human review (WP-71). Extends ADR 0048 and ADR 0063.

## Context

A check runs when its own record is saved. A figure that other records make, such as what is in stock, is changed by saving those, so a
check of it never stopped what broke it. Whether a sale may go below what is there differs from client to client, and so does what is
counted: stock, a budget, a credit limit, places on a course.

## Decision

**The Builder asks it for each check.** "In stock is at least 0" has the choice "Refuse other records that would break it". It is offered
only for figures that other records make, and is on from the start for them. The model names those checks in `alwaysHold`.

**It is asked when the figure is worked out, in the same transaction.** The record that is counted is held by then, so of two sales of the
last one, one is refused. It counts for every way to save, delete or bring back a record: a person, a file, many at once, a workflow.

**A shortage from before can be made good.** A record that did not pass before the change lets through what does not take it further off.
It can also be edited itself meanwhile.

**The refusal names the record** that would be broken, only to someone who may see it and its name.

## Consequences

- Working all records out again after a change of the setup does not refuse anything: what is short then is shown as it is.
- A person without a right to the figure can find it out by trying quantities. That is what refusing means; leave the check off if it matters.
- A check written by hand, in a form that the Builder does not show, lets every change through once it is broken, until it holds again.
