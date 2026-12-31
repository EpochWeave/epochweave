import type { CaseResult, Comparison, Summary } from './score';

export interface RunInfo {
  readonly startedAt: string;
  readonly promptVersion: string;
  readonly model: string;
  readonly caseSet: string;
}

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

/** A short Markdown report of a run: the headline numbers, then what to look at. */
export function markdownReport(
  info: RunInfo,
  summary: Summary,
  results: readonly CaseResult[],
  everyday: readonly { readonly what: string; readonly ok: boolean; readonly got: string }[],
  comparison?: Comparison,
): string {
  const lines: string[] = [
    `# Composer evals, ${info.startedAt.slice(0, 10)}`,
    '',
    `Model ${info.model}, prompts ${info.promptVersion}, ${String(summary.cases)} cases from ${info.caseSet}.`,
    '',
    '| Measure | Value |',
    '| --- | --- |',
    `| Built (passed every check and test) | ${pct(summary.buildRate)} |`,
    `| Preview passed | ${pct(summary.previewPassRate)} |`,
    `| Expected concepts found | ${pct(summary.conceptCoverage)} |`,
    `| Expected status flows found | ${pct(summary.flowCoverage)} |`,
    `| Scenario tests passed | ${pct(summary.scenarioPassRate)} |`,
    `| Designs bigger than needed | ${String(summary.tooBig)} |`,
    `| Objects per design (mean) | ${String(summary.meanObjects)} |`,
    `| Tokens in / out (calls) | ${summary.tokens.input.toLocaleString('en')} / ${summary.tokens.output.toLocaleString('en')} (${String(summary.tokens.calls)}) |`,
    `| Time per case (median) | ${(summary.medianMs / 1000).toFixed(1)} s |`,
    '',
    `Failed at: interview ${String(summary.failedAt.interview)}, draft ${String(summary.failedAt.draft)}, preview ${String(summary.failedAt.preview)}, build ${String(summary.failedAt.build)}.`,
  ];
  if (everyday.length > 0) {
    lines.push('', '## The assistant and AI steps', '', '| What | Right | Answer |', '| --- | --- | --- |');
    for (const e of everyday) lines.push(`| ${cell(e.what)} | ${e.ok ? 'yes' : 'NO'} | ${cell(e.got)} |`);
  }
  if (comparison) {
    lines.push('', '## Against the baseline', '');
    if (comparison.regressions.length === 0 && comparison.newlyFailing.length === 0) lines.push('No regressions.');
    for (const r of comparison.regressions) lines.push(`- Worse: ${r}`);
    for (const r of comparison.improvements) lines.push(`- Better: ${r}`);
    if (comparison.newlyFailing.length > 0) lines.push(`- No longer built: ${comparison.newlyFailing.join(', ')}`);
    if (comparison.newlyBuilt.length > 0) lines.push(`- Now built: ${comparison.newlyBuilt.join(', ')}`);
  }
  const notBuilt = results.filter((r) => !r.built);
  if (notBuilt.length > 0) {
    lines.push('', '## Not built', '', '| Case | Stopped at | Why |', '| --- | --- | --- |');
    for (const r of notBuilt) {
      const why =
        r.error?.message ??
        [
          ...r.problems.slice(0, 2),
          ...(r.scenarios.failedNames.length > 0 ? [`failed: ${r.scenarios.failedNames.slice(0, 3).join('; ')}`] : []),
        ].join(' / ');
      lines.push(`| ${r.id} | ${r.error?.stage ?? 'preview'} | ${cell(why)} |`);
    }
  }
  const failing = results.flatMap((r) => (r.scenarios.failures ?? []).map((f) => ({ id: r.id, ...f })));
  if (failing.length > 0) {
    lines.push('', '## Failed tests', '', '| Case | Test | Written by | Step | What happened |', '| --- | --- | --- | --- | --- |');
    for (const f of failing)
      lines.push(
        `| ${f.id} | ${cell(f.name)} | ${f.origin === 'generated' ? 'our generator' : 'the model'} | ${String(f.step + 1)} | ${cell(f.message)} |`,
      );
  }
  const gaps = results.flatMap(({ id, design: d }) =>
    d ? [{ id, concepts: d.concepts.missing, flows: d.flowsExpected.missing, work: d.missingWork ?? [] }] : [],
  );
  const missing = gaps.filter((g) => g.concepts.length + g.flows.length + g.work.length > 0);
  if (missing.length > 0) {
    lines.push('', '## Missing from designs', '', '| Case | Concepts | Status flows | Other work |', '| --- | --- | --- | --- |');
    for (const g of missing) lines.push(`| ${g.id} | ${g.concepts.join(', ')} | ${g.flows.join(', ')} | ${g.work.join(', ')} |`);
  }
  return `${lines.join('\n')}\n`;
}

function cell(s: string): string {
  const one = s.replace(/\s+/g, ' ').replace(/\|/g, '\\|');
  return one.length > 200 ? `${one.slice(0, 197)}...` : one;
}
