# Interfaces

Spec for ADR 0051. How to write one: [the kit](../../libs/ui/interface-kit/README.md).

## Manifest

| Part      | What it says                                                                                                                                    |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `needs`   | What is shown: `text`, `number`, `money`, `choice`, `date`, `photos`, or `state` (yes when a field has one value or is empty)                   |
| `options` | What a workspace may change: `words`, a `list` of words, a `switch`, a `choice`                                                                 |
| `sends`   | What people send: `row` (the record they picked), `text`, `phone`, `date`, `time`, `choice`; `total` and `items` are worked out by the platform |
| `order`   | In `sends`: people send several records with a quantity each; says which need is the price                                                      |
| `once`    | In `sends`: answers only one person can have together                                                                                           |
| `rules`   | When rules can run, in the interface's words, and the rules it starts with                                                                      |

`like` lists words that suggest a field, for the first guess. A person checks it.

## Rules

| When                    | Then                                                           |
| ----------------------- | -------------------------------------------------------------- |
| a record is shown       | hide it, put a label on it                                     |
| an item is added        | stop and say                                                   |
| the total is worked out | take off a percentage, add a charge                            |
| something is sent       | stop and say, change a choice, take what was sold off a number |

A rule about an item changes that item's part of the total, one about the order changes the whole. Each works on the amounts
before any other rule. More than this is a workflow on the record that was saved.

## From code to a client

1. `ew-module interface pack <dir> --key <publisher.key>` builds and signs it. `publish` uploads it with a publishing token.
2. Staff approve it under Interfaces in the console. The registry signs it.
3. In a workspace: Settings > Interfaces > Set up. Data, Look and Logic say what it shows, how it looks and what
   it does. Save. It is in the sidebar.
4. A newer version shows as "Try version ..." to people who may change screens.

## Commands

`interfaces.available`, `interfaces.get`, `interfaces.send`, and `screens.save` with `interface` in its props.

## Must hold

- A package changed after signing, one with a wrong manifest, or one over 2 MB is refused.
- Nothing is offered or served before approval.
- A screen is refused when a need is unmatched, a field is missing, or its type does not fit.
- The frame cannot read the app, call any address, keep anything, go to another page, or save without a press inside it.
- What was sent is saved whole or not at all, at the prices and by the rules the server reads.
- The page is told nothing it did not ask for: not hidden records, not who has a time, not what the server's rules look at.
