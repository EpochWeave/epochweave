# Interfaces

Spec for ADR 0051. How to write one: [the kit](../../libs/ui/interface-kit/README.md).

## Manifest

| Part      | What it says                                                                                                        |
| --------- | ------------------------------------------------------------------------------------------------------------------- |
| `needs`   | What is shown: `text`, `number`, `money`, `choice`, `date`, or `state` (yes when a field has one value or is empty) |
| `options` | What a workspace may change: `words`, a `switch`, a `choice`                                                        |
| `sends`   | What people can send: `row` (the record they picked), `text`, `phone`, `date`                                       |

`like` lists words that suggest a field, for the first guess. A person checks it.

## From code to a client

1. `ew-module interface pack <dir> --key <publisher.key>` builds and signs it. `publish` uploads it with a publishing token.
2. Staff approve it under Interfaces in the console. The registry signs it.
3. In a workspace: Builder > Interfaces > Set up. Match the fields, change the choices, save. It is in the sidebar.
4. A newer version shows as "Try version ..." to people who may change screens.

## Commands

`interfaces.available`, `interfaces.get`, and `screens.save` with `interface` in its props.

## Must hold

- A package changed after signing, one with a wrong manifest, or one over 2 MB is refused.
- Nothing is offered or served before approval.
- A screen is refused when a need is unmatched, a field is missing, or its type does not fit.
- The frame cannot read the app, call any address, keep anything, go to another page, or save without a press inside it.
