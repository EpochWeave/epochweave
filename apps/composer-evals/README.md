# composer-evals

How well the AI composer (ADR 0016) designs business systems, measured on 103 business
descriptions (`cases/business-descriptions.json`, five in Swahili). Each case runs on the real
platform in a workspace of its own, the way a person uses Build with AI:

1. the model is set up as in Settings, AI (the key sits in a sealed connection);
2. `composer.interview`, then `composer.draft` with every suggested answer accepted;
3. `composer.preview`: the blueprint is compiled, checked by the change pipeline, and its scenarios
   and generated tests run in memory;
4. `composer.apply` when the preview passed.

After the cases it asks the assistant one question and lets a workflow's AI step read one message
(`src/application/everyday.ts`): whether the answers are right, and whether the assistant's words
arrive in pieces. That costs a few cents.

Scores: how many designs were built, how many expected concepts and status flows the designs have
(each case lists the words people might use for them), whether the calculated fields, documents, reports and
workflows a description asks for are there, scenario pass rate, designs bigger than
needed, tokens and time. `report.md` lists every case that was not built and what designs missed.

## Run

Needs Postgres and OpenFGA as for the tests (`pnpm infra:up`), and the model in the environment:

```sh
export EW_EVAL_PROVIDER=anthropic        # or openai (any OpenAI-compatible API)
export EW_EVAL_MODEL=<model id>
export EW_EVAL_API_KEY=<key>             # never on the command line
# optional: EW_EVAL_BASE_URL, EW_EVAL_TOKEN_LIMIT (per eval workspace)
pnpm nx run composer-evals:eval -- --limit 10
```

Options: `--only id,id`, `--limit N`, `--concurrency N` (default 4), `--out dir`, `--no-build`,
`--baseline results.json` with `--fail-on-regression`, and `--allow-private-networks` for a model
server on this machine (never in production). A throwaway database is used unless
`DATABASE_OWNER_URL`, `DATABASE_SYSTEM_URL` and `DATABASE_APP_URL` are set; it is dropped at the end.

## Running on CI

`.github/workflows/composer-evals.yml` has no schedule: it runs only when asked, once the repository has the secret
`EW_EVAL_API_KEY` and the variables `EW_EVAL_PROVIDER` and `EW_EVAL_MODEL`. Results are kept as an
artifact for 90 days and the report appears on the run's summary page.

Cost: a full run is about 1.8 million input and 1.2 million output tokens, about US$16 on Sonnet 5.5
($2 and $10 per million). The log says why the model was asked again, which costs as much as the first time. Output is three quarters of it. Run all cases when the prompt or
model changes on purpose, or to wrap up; check a fix on the cases it concerns (`[evals-only: …]`)
or on the cases the baseline did not build (`[evals-failed]`, `--failed-in baseline.json`), about
US$0.20 a case.

Scheduled and manual runs start only from the default branch. To check the setup from a `build/`
branch, push a commit whose message contains `[evals-smoke]` (the first 3 cases), `[evals-full]` (all), or
`[evals-only: id,id]` (the cases named).

To compare runs, a person reviews a good run and commits its `results.json` as
`apps/composer-evals/baseline.json` (the run's log also prints it between `EW-RESULTS-BEGIN` and
`EW-RESULTS-END`). The current baseline is the 2026-12-24 run of prompt 2026-12-24.2 (rules that count and add up
records) on Claude Sonnet 5.5 (Microsoft Foundry): 90% built, 98.5% of concepts, 100% of flows,
98.8% of tests. Later runs then fail when a rate falls beyond the tolerance
(`TOLERANCE` in `src/domain/score.ts`); cases that stopped being built are listed. Update the
baseline when the prompts (`PROMPT_VERSION`) or the model change on purpose.
