# 0057. Rules are made in the Builder as sentences

Date: 2026-12-29. Status: accepted (WP-61, asked for by the owner), pending human review.

## Context

Stages, their conditions, checks on save, numbering, copied values, things that run out and reports all worked, but only a module
or Build with AI could make them. People who set up their own workspace had no screen for any of it.

## Decisions

1. **Screens write the metadata that was there already.** No new kind of component and no new command: the Builder saves flows,
   validation models, field settings and reports through the same change pipeline, so history, rollback and its checks apply.
2. **A check is a sentence**: a field, a comparison, and a value or another field, with the words people read when it is not so. It
   is kept as a formula of a validation model. The Builder reads a formula back only when saving it again would write the same;
   a model that says more is left alone and said to be so.
3. **On save an empty field passes; before a stage it does not.** "Paid is at least 1000" must not refuse a new enquiry, and must
   not let one be confirmed with nothing paid.
4. **Order comes from the list.** The first stage is where records start, and one with no way out is where they end, so neither is
   a setting that could disagree.
5. **A record from before its object had stages is in the first one.** Before, it had no move at all and stayed stuck.
6. **A stage that holds records cannot be removed** in the Builder.

## Consequences

- A check compares one field with one thing. Sums over other records, "either this or that" and conditions on the person still
  need a module or Build with AI.
- Changing the stages of a module replaces them as a whole here, and a later version of the module does not add its new ones.
- A new report starts from one set of figures; more are added while editing it. Statements still come from modules.
