# 0048. Calculated fields made in the Builder, kept right across records

Date: 2026-12-27. Status: accepted. Extends ADR 0019.

## Context

The engine and the save path could already fill fields from models, but only a module or a change set
could describe one. Totals followed their lines one level up and no further, and adding a model left
existing records as they were until someone saved them.

## Decisions

1. **One field, one model.** The Builder writes `model:custom.<object>_<field>` with that field as its
   only output. The formula is kept exactly as typed; empty values are handled around it
   (`exceptions`, and `emptyIsZero`), so it can be opened and changed again. Models of modules in
   another shape are shown, not edited.
2. **Changes follow what is summed, not only `parent` links.** When a record is saved, the records that
   sum it through a link are worked out again, and so on. This replaces the "one level only" of ADR 0019. It ends because the pipeline refuses circles.
3. **Order by need.** The calculations of one object run in the order they use each other, not by name.
4. **Existing records in the background**, noted in the transaction that commits the change, so it
   can never be forgotten. One row per object with how far it is; a changed calculation resets it.
5. **No events from background work.** A new total is not something that happened to the customer.
6. **Locked records only gain values.** A new formula must not rewrite issued documents.
7. **Existing records are read in the order of their ids**, so a batch costs the same in an object of a
   hundred records and of a million.
8. **A save and its totals commit together.** Before, the totals followed in transactions of their own, so
   a total that could not be worked out left the change behind although the save was refused. Row locks
   are now `FOR NO KEY UPDATE`, which lets others add lines meanwhile.

## Consequences

- A record that is summed often (a big customer) is written each time one of its records changes, and
  those saves wait for each other.
- A module upgrade that changes a calculation now works through existing unlocked records.
- Formulas read fields of the record they are part of ([ADR 0067](0067-ai-that-proves-what-it-builds.md)), and of no other linked record.
