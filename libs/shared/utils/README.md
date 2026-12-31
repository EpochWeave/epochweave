# @ew/shared/utils

Small things every part needs, for server code only (it uses Node).

- `DomainError`: an error with a stable code that the API passes on. Use it for everything a person can put right.
- `Money`: amounts as whole minor units with their currency. Never use a floating-point number for money.
- `Clock`: take the time from it instead of `new Date()`, so that a test can set it.
- `uuidv7`, `randomToken`, `sha256`; `stableStringify` and `deepEqual` for comparing data.
- `eachApart`: do the same for each workspace, where one that fails must not stop the others.
