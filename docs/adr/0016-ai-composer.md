# 0016. AI composer: a blueprint compiled into checked, tested change sets

Date: 2026-12-23. Status: accepted.

## Context

People should be able to describe a business system in plain words and get a working one, while
the AI only assists: everything it proposes must be visible, editable and done through the same
commands people use, and nothing it does may bypass the change pipeline. Workspaces choose their
own model provider (ADR 0008).

## Decision

1. **AI gateway** (`@ew/platform/ai-gateway`). A workspace's AI settings name a provider
   (`anthropic`, or `openai` for any OpenAI-compatible API, including local servers), a model and
   a **connection** holding the key. Keys therefore live in connections (sealed, write-only,
   ADR 0014) and every request goes through the guarded outbound client. The gateway asks for
   structured output (a JSON Schema generated from zod), validates the answer, and retries with the
   validation errors at most twice. Every call is logged with its token counts; an optional monthly
   token budget stops calls when reached. Tests and evals use a scripted fake provider. AI
   settings need `manageConnections`.
2. **Composer** (`@ew/composer/*`), five steps, each a command any client can call:
   - _interview_: the model asks a few questions about the description, each with a suggested
     answer;
   - _blueprint_: the model writes a structured blueprint (objects, fields, status flows, views,
     scenarios) in people's words; the blueprint is data the person can edit;
   - _matching_: deterministic suggestions to reuse or link existing objects instead of creating
     duplicates; the person decides;
   - _compile_: plain code (no model) turns the blueprint and decisions into a change set: keys,
     component ids, layer entries;
   - _preview and test_: the change pipeline checks the change set against the whole workspace,
     and scenario tests run on the proposed metadata **in memory** (record rules, status flows,
     validation models), so nothing is stored and no workflow fires.
     Applying is `metadata.apply` with source `ai`, by the person, after the preview.
3. **Scenarios** are a contract (`@ew/shared/contracts`): steps create, update, transition and
   expect (values, states, refusals). They come from the blueprint, plus generated ones: each
   status flow's paths and each required field.
4. Composer commands are registered by the apps (`createPlatform({ commands })`), because platform
   and runtime code may not depend on the composer.

## Rules in blueprints

Objects in a blueprint carry rules: conditions on the record's own fields (filled, empty, equal,
not equal, more or less than a value or another field), checked on every save or before one move.
Plain code compiles them into validation models (`model:<object>.saveRules`, and
`model:<object>.<move>Rules` as that move's guard); neither the model nor people write formula
text. On save a comparison waits until its fields are filled; before a move an empty field fails
it. A condition may read a field or the stage of a record a link points to ("Customer.Credit
limit", "Matter.Status"), one link deep: the model reads the link as a record, and the platform
loads it with the caller's access (a record the person may not read is empty to the rule), so
rules never reveal more than the person could open.

A condition may also count or add up other records ("no two bookings for the same stylist and
slot", "payments cover the total before closing"): filters compare their fields with a value, a
field of this record, or this record. Each becomes a named model input with an `aggregates` spec
the platform computes before the rule runs, leaving the record being saved out. **Counts and sums
run across the whole workspace, not as the caller sees it**, because a uniqueness or capacity
rule that only counted visible records would let people break it; the rule reveals one number at
most, never the records. The owner approved this choice on 2026-12-24. Overlapping time ranges
are a limit on the object, not a rule ([ADR 0067](0067-ai-that-proves-what-it-builds.md)); rules three links deep are not expressible yet, and the composer names them as rules to add later.
Generated tests choose sample values that pass simple rules and skip objects whose rules read
other records.

## Evaluation

`apps/composer-evals` measures the composer on 103 business descriptions through the same
commands people use, with the model set up as people set it up. A reviewed run is the baseline;
the nightly run fails when build rate, concept coverage, flow coverage or scenario pass rate fall
beyond a tolerance. A prompt change bumps `PROMPT_VERSION` and is judged by this run.

## Consequences

- The model never writes metadata directly; a wrong answer at worst produces a blueprint the
  person rejects, or a change set the pipeline refuses.
- Workflows are not run in scenario tests yet (they need a sandbox workspace).
- Calculated fields, documents, reports and workflows were added by [ADR 0066](0066-ai-that-builds-more-and-agents-that-are-offered-less.md).
- Prompts are versioned in code and covered by tests with the fake provider; real-model evals are
  a follow-up.
