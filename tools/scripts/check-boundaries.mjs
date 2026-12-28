#!/usr/bin/env node
// Negative test for the dependency rules (AGENTS.md "Repository structure", docs/adr/0001, 0003).
// Writes probe files that break each rule, lints them, and fails unless ESLint rejects every probe
// with the expected rule. Probes are always removed, even on failure.
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PROBE = '__boundary_probe__.ts';

/** Each case: where the probe goes, what it imports, and the rule that must reject it. */
const cases = [
  {
    name: 'platform must not depend on ui',
    dir: 'libs/platform/change-pipeline/src/application',
    code: "import * as forbidden from '@ew/ui/tokens';\nexport const probe = forbidden;\n",
    rule: '@nx/enforce-module-boundaries',
  },
  {
    name: 'kernel must not depend on platform',
    dir: 'libs/kernel/kernel-ts/src/application',
    code: "import * as forbidden from '@ew/platform/layering';\nexport const probe = forbidden;\n",
    rule: '@nx/enforce-module-boundaries',
  },
  {
    name: 'a module must not reach platform internals',
    dir: 'modules/fixture-calc/src',
    code: "import * as forbidden from '@ew/platform/layering';\nexport const probe = forbidden;\n",
    rule: '@nx/enforce-module-boundaries',
  },
  {
    name: 'nothing imports a module',
    dir: 'libs/platform/change-pipeline/src/application',
    code: "import * as forbidden from '../../../../../modules/fixture-calc/src/module';\nexport const probe = forbidden;\n",
    rule: 'no-restricted-imports',
  },
  {
    name: 'domain code must not import NestJS',
    dir: 'libs/platform/change-pipeline/src/domain',
    code: "import * as forbidden from '@nestjs/common';\nexport const probe = forbidden;\n",
    rule: 'no-restricted-imports',
  },
];

const failures = [];
// The Nx boundary rule reads the cached project graph and silently skips itself without one
// (fresh checkouts, CI). Build the graph first so the rule really runs.
execFileSync('npx', ['nx', 'show', 'projects'], { stdio: 'ignore', env: { ...process.env, NX_NO_CLOUD: 'true' } });

for (const c of cases) {
  if (!existsSync(c.dir)) {
    failures.push(`${c.name}: probe directory ${c.dir} does not exist (update this check)`);
    continue;
  }
  const file = join(c.dir, PROBE);
  try {
    writeFileSync(file, c.code);
    let report = '[]';
    try {
      report = execFileSync('npx', ['eslint', '--no-cache', '--format', 'json', file], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      // ESLint exits 1 when it finds problems; the JSON report is still on stdout.
      report = e.stdout || '[]';
    }
    if (/No cached ProjectGraph/.test(report)) {
      failures.push(`${c.name}: the Nx project graph is missing, so the boundary rule was skipped`);
      continue;
    }
    // Anything printed before the JSON report (warnings) is ignored.
    const results = JSON.parse(report.slice(report.indexOf('[')));
    const rules = new Set(results.flatMap((r) => r.messages.map((m) => m.ruleId)));
    if (rules.has(c.rule)) console.log(`ok: ${c.name} (rejected by ${c.rule})`);
    else failures.push(`${c.name}: expected ${c.rule} to reject ${file}, got ${[...rules].join(', ') || 'no error'}`);
  } finally {
    rmSync(file, { force: true });
  }
}

if (failures.length > 0) {
  console.error('Boundary check failed. The dependency rules are not being enforced:\n' + failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}
console.log(`boundaries: ok (${cases.length} forbidden imports rejected)`);
