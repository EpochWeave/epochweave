/**
 * The subset of semver module manifests use: versions "MAJOR.MINOR.PATCH[-pre]" and ranges
 * "1.2.3", "^1.2.3", "~1.2.3", ">=1.2.3", "*", or several joined by spaces (all must hold).
 */
export interface Version {
  major: number;
  minor: number;
  patch: number;
  pre: string | undefined;
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

export function parseVersion(text: string): Version {
  const m = VERSION.exec(text.trim());
  if (!m) throw new Error(`Invalid version "${text}"`);
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] };
}

export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  for (const k of ['major', 'minor', 'patch'] as const) {
    if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === undefined) return 1; // 1.0.0 > 1.0.0-beta
  if (y.pre === undefined) return -1;
  return x.pre < y.pre ? -1 : 1;
}

function satisfiesOne(version: string, range: string): boolean {
  if (range === '*' || range === '') return true;
  const v = parseVersion(version);
  const op = /^(\^|~|>=|<=|>|<|=)?(.*)$/.exec(range);
  const kind = op?.[1] ?? '=';
  const target = op?.[2] ?? range;
  const t = parseVersion(target);
  const cmp = compareVersions(version, target);
  switch (kind) {
    case '=':
      return cmp === 0;
    case '>=':
      return cmp >= 0;
    case '>':
      return cmp > 0;
    case '<=':
      return cmp <= 0;
    case '<':
      return cmp < 0;
    case '~':
      return cmp >= 0 && v.major === t.major && v.minor === t.minor;
    case '^':
      if (cmp < 0) return false;
      if (t.major > 0) return v.major === t.major;
      if (t.minor > 0) return v.major === 0 && v.minor === t.minor;
      return v.major === 0 && v.minor === 0 && v.patch === t.patch;
    default:
      return false;
  }
}

export function satisfies(version: string, range: string): boolean {
  return range
    .trim()
    .split(/\s+/)
    .every((part) => satisfiesOne(version, part));
}
